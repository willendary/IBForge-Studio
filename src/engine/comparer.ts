import {
  CompareDiffItem,
  DataDiffRow,
  FirebirdDatabase,
  RowRecord,
} from './types';
import {
  formatSqlLiteral,
  generateDomainDDL,
  generateExceptionDDL,
  generateGeneratorDDL,
  generateProcedureDDL,
  generateTableDDL,
  generateTriggerDDL,
  generateViewDDL,
} from './ddlGenerator';

/** Compare metadata of sourceDb (reference) -> targetDb (database to be updated) */
export function compareDatabases(
  sourceDb: FirebirdDatabase,
  targetDb: FirebirdDatabase
): CompareDiffItem[] {
  const diffs: CompareDiffItem[] = [];
  let idCounter = 1;
  const nextId = () => `diff-${idCounter++}`;

  // 1. Domains
  for (const sd of sourceDb.domains) {
    const td = targetDb.domains.find((x) => x.name === sd.name);
    if (!td) {
      diffs.push({
        id: nextId(),
        objectType: 'DOMAIN',
        objectName: sd.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${sd.dataType}${sd.notNull ? ' NOT NULL' : ''}`,
        syncSql: generateDomainDDL(sd),
      });
    } else if (td.dataType !== sd.dataType || td.notNull !== sd.notNull || td.defaultValue !== sd.defaultValue) {
      diffs.push({
        id: nextId(),
        objectType: 'DOMAIN',
        objectName: sd.name,
        status: 'MODIFIED',
        sourceDetail: `${sd.dataType}${sd.notNull ? ' NOT NULL' : ''}`,
        targetDetail: `${td.dataType}${td.notNull ? ' NOT NULL' : ''}`,
        syncSql: `ALTER DOMAIN ${sd.name} TYPE ${sd.dataType};`,
      });
    }
  }
  for (const td of targetDb.domains) {
    if (!sourceDb.domains.some((x) => x.name === td.name)) {
      diffs.push({
        id: nextId(),
        objectType: 'DOMAIN',
        objectName: td.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: td.dataType,
        syncSql: `DROP DOMAIN ${td.name};`,
      });
    }
  }

  // 2. Generators
  for (const sg of sourceDb.generators) {
    if (!targetDb.generators.some((x) => x.name === sg.name)) {
      diffs.push({
        id: nextId(),
        objectType: 'GENERATOR',
        objectName: sg.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `Valor atual: ${sg.value}`,
        syncSql: generateGeneratorDDL(sg),
      });
    }
  }
  for (const tg of targetDb.generators) {
    if (!sourceDb.generators.some((x) => x.name === tg.name)) {
      diffs.push({
        id: nextId(),
        objectType: 'GENERATOR',
        objectName: tg.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: `Valor atual: ${tg.value}`,
        syncSql: `DROP SEQUENCE ${tg.name};`,
      });
    }
  }

  // 3. Tables, Columns, Indices
  for (const st of sourceDb.tables) {
    const tt = targetDb.tables.find((x) => x.name === st.name);
    if (!tt) {
      diffs.push({
        id: nextId(),
        objectType: 'TABLE',
        objectName: st.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${st.columns.length} colunas`,
        syncSql: generateTableDDL(st),
      });
      continue;
    }

    // Columns
    for (const sc of st.columns) {
      const tc = tt.columns.find((x) => x.name === sc.name);
      if (!tc) {
        const typeSpec = sc.domain || sc.dataType;
        diffs.push({
          id: nextId(),
          objectType: 'COLUMN',
          objectName: `${st.name}.${sc.name}`,
          status: 'ONLY_IN_SOURCE',
          sourceDetail: `${typeSpec}${sc.notNull ? ' NOT NULL' : ''}`,
          syncSql: `ALTER TABLE ${st.name} ADD ${sc.name} ${typeSpec}${sc.defaultValue ? ` DEFAULT ${sc.defaultValue}` : ''}${sc.notNull && !sc.domain ? ' NOT NULL' : ''};`,
        });
      } else if (tc.dataType !== sc.dataType || tc.notNull !== sc.notNull) {
        diffs.push({
          id: nextId(),
          objectType: 'COLUMN',
          objectName: `${st.name}.${sc.name}`,
          status: 'MODIFIED',
          sourceDetail: `${sc.dataType}${sc.notNull ? ' NOT NULL' : ''}`,
          targetDetail: `${tc.dataType}${tc.notNull ? ' NOT NULL' : ''}`,
          syncSql: `ALTER TABLE ${st.name} ALTER COLUMN ${sc.name} TYPE ${sc.dataType};`,
        });
      }
    }
    for (const tc of tt.columns) {
      if (!st.columns.some((x) => x.name === tc.name)) {
        diffs.push({
          id: nextId(),
          objectType: 'COLUMN',
          objectName: `${st.name}.${tc.name}`,
          status: 'ONLY_IN_TARGET',
          targetDetail: tc.dataType,
          syncSql: `ALTER TABLE ${st.name} DROP ${tc.name};`,
        });
      }
    }

    // Indices
    for (const si of st.indices) {
      const ti = tt.indices.find((x) => x.name === si.name);
      if (!ti) {
        diffs.push({
          id: nextId(),
          objectType: 'INDEX',
          objectName: `${si.name} (${st.name})`,
          status: 'ONLY_IN_SOURCE',
          sourceDetail: `${si.unique ? 'UNIQUE ' : ''}(${si.columns.join(', ')})`,
          syncSql: `CREATE ${si.unique ? 'UNIQUE ' : ''}${si.descending ? 'DESCENDING ' : ''}INDEX ${si.name} ON ${st.name} (${si.columns.join(', ')});`,
        });
      } else if (ti.active !== si.active || ti.columns.join(',') !== si.columns.join(',')) {
        diffs.push({
          id: nextId(),
          objectType: 'INDEX',
          objectName: `${si.name} (${st.name})`,
          status: 'MODIFIED',
          sourceDetail: `${si.active ? 'ACTIVE' : 'INACTIVE'} (${si.columns.join(', ')})`,
          targetDetail: `${ti.active ? 'ACTIVE' : 'INACTIVE'} (${ti.columns.join(', ')})`,
          syncSql: `ALTER INDEX ${si.name} ${si.active ? 'ACTIVE' : 'INACTIVE'};`,
        });
      }
    }
    for (const ti of tt.indices) {
      if (!st.indices.some((x) => x.name === ti.name)) {
        diffs.push({
          id: nextId(),
          objectType: 'INDEX',
          objectName: `${ti.name} (${st.name})`,
          status: 'ONLY_IN_TARGET',
          targetDetail: `(${ti.columns.join(', ')})`,
          syncSql: `DROP INDEX ${ti.name};`,
        });
      }
    }
  }

  for (const tt of targetDb.tables) {
    if (!sourceDb.tables.some((x) => x.name === tt.name)) {
      diffs.push({
        id: nextId(),
        objectType: 'TABLE',
        objectName: tt.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: `${tt.columns.length} colunas`,
        syncSql: `DROP TABLE ${tt.name};`,
      });
    }
  }

  // 4. Views
  for (const sv of sourceDb.views) {
    const tv = targetDb.views.find((x) => x.name === sv.name);
    if (!tv) {
      diffs.push({
        id: nextId(),
        objectType: 'VIEW',
        objectName: sv.name,
        status: 'ONLY_IN_SOURCE',
        syncSql: generateViewDDL(sv),
      });
    } else if (tv.sql.trim() !== sv.sql.trim()) {
      diffs.push({
        id: nextId(),
        objectType: 'VIEW',
        objectName: sv.name,
        status: 'MODIFIED',
        sourceDetail: 'Definição SQL divergente',
        targetDetail: 'Definição SQL divergente',
        syncSql: generateViewDDL(sv),
      });
    }
  }
  for (const tv of targetDb.views) {
    if (!sourceDb.views.some((x) => x.name === tv.name)) {
      diffs.push({
        id: nextId(),
        objectType: 'VIEW',
        objectName: tv.name,
        status: 'ONLY_IN_TARGET',
        syncSql: `DROP VIEW ${tv.name};`,
      });
    }
  }

  // 5. Triggers
  for (const strg of sourceDb.triggers) {
    const ttrg = targetDb.triggers.find((x) => x.name === strg.name);
    if (!ttrg) {
      diffs.push({
        id: nextId(),
        objectType: 'TRIGGER',
        objectName: strg.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${strg.timing} ${strg.events.join('/')} em ${strg.tableName || 'DATABASE'}`,
        syncSql: generateTriggerDDL(strg),
      });
    } else if (ttrg.body.trim() !== strg.body.trim() || ttrg.active !== strg.active) {
      diffs.push({
        id: nextId(),
        objectType: 'TRIGGER',
        objectName: strg.name,
        status: 'MODIFIED',
        sourceDetail: `${strg.active ? 'ACTIVE' : 'INACTIVE'}`,
        targetDetail: `${ttrg.active ? 'ACTIVE' : 'INACTIVE'}`,
        syncSql: generateTriggerDDL(strg),
      });
    }
  }
  for (const ttrg of targetDb.triggers) {
    if (!sourceDb.triggers.some((x) => x.name === ttrg.name)) {
      diffs.push({
        id: nextId(),
        objectType: 'TRIGGER',
        objectName: ttrg.name,
        status: 'ONLY_IN_TARGET',
        syncSql: `DROP TRIGGER ${ttrg.name};`,
      });
    }
  }

  // 6. Procedures
  for (const sp of sourceDb.procedures) {
    const tp = targetDb.procedures.find((x) => x.name === sp.name);
    if (!tp) {
      diffs.push({
        id: nextId(),
        objectType: 'PROCEDURE',
        objectName: sp.name,
        status: 'ONLY_IN_SOURCE',
        syncSql: generateProcedureDDL(sp),
      });
    } else if (tp.body.trim() !== sp.body.trim()) {
      diffs.push({
        id: nextId(),
        objectType: 'PROCEDURE',
        objectName: sp.name,
        status: 'MODIFIED',
        sourceDetail: 'Corpo PSQL modificado',
        targetDetail: 'Corpo PSQL diferente',
        syncSql: generateProcedureDDL(sp),
      });
    }
  }

  // 7. Exceptions
  for (const se of sourceDb.exceptions) {
    const te = targetDb.exceptions.find((x) => x.name === se.name);
    if (!te) {
      diffs.push({
        id: nextId(),
        objectType: 'EXCEPTION',
        objectName: se.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: se.message,
        syncSql: generateExceptionDDL(se),
      });
    } else if (te.message !== se.message) {
      diffs.push({
        id: nextId(),
        objectType: 'EXCEPTION',
        objectName: se.name,
        status: 'MODIFIED',
        sourceDetail: se.message,
        targetDetail: te.message,
        syncSql: `ALTER EXCEPTION ${se.name} ${formatSqlLiteral(se.message)};`,
      });
    }
  }

  return diffs;
}

export function buildSyncScript(diffs: CompareDiffItem[], sourceAlias: string, targetAlias: string): string {
  if (diffs.length === 0) {
    return `/* Nenhuma diferença estrutural encontrada entre ${sourceAlias} e ${targetAlias}. */`;
  }
  const lines = [
    `/* Script de Sincronização de Metadados`,
    ` * Origem (Referência): ${sourceAlias}`,
    ` * Destino (A atualizar): ${targetAlias}`,
    ` * Total de alterações: ${diffs.length}`,
    ` */`,
    '',
  ];
  for (const d of diffs) {
    lines.push(`/* [${d.status}] ${d.objectType} ${d.objectName} */`);
    lines.push(d.syncSql);
    lines.push('');
  }
  lines.push('COMMIT WORK;');
  return lines.join('\n');
}

/** Compare table rows between two databases by primary key */
export function compareTableData(
  sourceDb: FirebirdDatabase,
  targetDb: FirebirdDatabase,
  tableName: string
): DataDiffRow[] {
  const st = sourceDb.tables.find((t) => t.name === tableName);
  const tt = targetDb.tables.find((t) => t.name === tableName);
  if (!st || !tt) return [];

  const pkCols =
    st.constraints.find((c) => c.type === 'PRIMARY KEY')?.columns ||
    st.columns.filter((c) => c.primaryKey).map((c) => c.name);
  const keyCols = pkCols.length > 0 ? pkCols : [st.columns[0]?.name].filter(Boolean);
  const commonCols = st.columns
    .map((c) => c.name)
    .filter((cn) => tt.columns.some((tc) => tc.name === cn));

  const rowKey = (r: RowRecord) => keyCols.map((k) => String(r[k] ?? '')).join('|');
  const sourceMap = new Map(st.rows.map((r) => [rowKey(r), r]));
  const targetMap = new Map(tt.rows.map((r) => [rowKey(r), r]));

  const diffs: DataDiffRow[] = [];

  for (const [k, sRow] of sourceMap.entries()) {
    const tRow = targetMap.get(k);
    if (!tRow) {
      const vals = commonCols.map((c) => formatSqlLiteral(sRow[c] ?? null));
      diffs.push({
        pkKey: k,
        status: 'INSERT',
        sourceRow: sRow,
        syncSql: `INSERT INTO ${tableName} (${commonCols.join(', ')}) VALUES (${vals.join(', ')});`,
      });
    } else {
      const changed = commonCols.filter((c) => (sRow[c] ?? null) !== (tRow[c] ?? null));
      if (changed.length > 0) {
        const sets = changed.map((c) => `${c} = ${formatSqlLiteral(sRow[c] ?? null)}`).join(', ');
        const where = keyCols.map((kc) => `${kc} = ${formatSqlLiteral(sRow[kc] ?? null)}`).join(' AND ');
        diffs.push({
          pkKey: k,
          status: 'UPDATE',
          sourceRow: sRow,
          targetRow: tRow,
          changedColumns: changed,
          syncSql: `UPDATE ${tableName} SET ${sets} WHERE ${where};`,
        });
      }
    }
  }

  for (const [k, tRow] of targetMap.entries()) {
    if (!sourceMap.has(k)) {
      const where = keyCols.map((kc) => `${kc} = ${formatSqlLiteral(tRow[kc] ?? null)}`).join(' AND ');
      diffs.push({
        pkKey: k,
        status: 'DELETE',
        targetRow: tRow,
        syncSql: `DELETE FROM ${tableName} WHERE ${where};`,
      });
    }
  }

  return diffs;
}
