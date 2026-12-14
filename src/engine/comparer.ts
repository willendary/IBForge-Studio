import {
  CompareDiffItem,
  ConstraintDef,
  DataDiffRow,
  FirebirdDatabase,
  FunctionDef,
  GrantDef,
  IndexDef,
  PackageDef,
  RowRecord,
  TableDef,
} from './types';
import {
  formatSqlLiteral,
  generateDomainDDL,
  generateExceptionDDL,
  generateFunctionDDL,
  generateGeneratorDDL,
  generatePackageDDL,
  generateProcedureDDL,
  generateRoleDDL,
  generateTableDDL,
  generateTriggerDDL,
  generateViewDDL,
} from './ddlGenerator';
import { toFirebirdSqlLiteral } from './gridEditEngine';
import { stripSqlComments } from './psqlExprEval';

export interface CompareOptions {
  ignoreCommentsAndWhitespace?: boolean;
}

const RESERVED_IDENTIFIERS = new Set([
  'ACTION', 'ACTIVE', 'ADD', 'ADMIN', 'AFTER', 'ALL', 'ALTER', 'AND', 'ANY', 'AS', 'ASC', 'AT',
  'AUTO', 'AVG', 'BEFORE', 'BEGIN', 'BETWEEN', 'BIGINT', 'BLOB', 'BOOLEAN', 'BY', 'CASE', 'CAST',
  'CHAR', 'CHARACTER', 'CHECK', 'CLOSE', 'COLLATE', 'COLUMN', 'COMMIT', 'COMPUTED', 'CONNECT',
  'CONSTRAINT', 'COUNT', 'CREATE', 'CROSS', 'CURRENT', 'CURRENT_DATE', 'CURRENT_ROLE',
  'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'CURRENT_USER', 'CURSOR', 'DATABASE', 'DATE', 'DAY',
  'DEC', 'DECIMAL', 'DECLARE', 'DEFAULT', 'DELETE', 'DESC', 'DISTINCT', 'DO', 'DOMAIN', 'DOUBLE',
  'DROP', 'ELSE', 'END', 'ESCAPE', 'EXCEPTION', 'EXECUTE', 'EXISTS', 'EXIT', 'EXTERNAL', 'EXTRACT',
  'FALSE', 'FETCH', 'FILE', 'FILTER', 'FLOAT', 'FOR', 'FOREIGN', 'FROM', 'FULL', 'FUNCTION',
  'GENERATOR', 'GLOBAL', 'GRANT', 'GROUP', 'HAVING', 'HOUR', 'IF', 'IN', 'INDEX', 'INNER', 'INPUT',
  'INSENSITIVE', 'INSERT', 'INT', 'INTEGER', 'INTO', 'IS', 'JOIN', 'KEY', 'LEADING', 'LEFT',
  'LEVEL', 'LIKE', 'LONG', 'LOWER', 'MAX', 'MERGE', 'MIN', 'MINUTE', 'MONTH', 'NATIONAL', 'NATURAL',
  'NCHAR', 'NO', 'NOT', 'NULL', 'NUMERIC', 'OF', 'ON', 'ONLY', 'OPEN', 'OPTION', 'OR', 'ORDER',
  'OUTER', 'OUTPUT', 'PACKAGE', 'PARAMETER', 'PLAN', 'POSITION', 'PRECISION', 'PRIMARY', 'PROCEDURE',
  'REAL', 'RECORD_VERSION', 'REFERENCES', 'RELEASE', 'RETURNING', 'RETURNS', 'REVOKE', 'RIGHT',
  'ROLE', 'ROLLBACK', 'ROWS', 'ROW_COUNT', 'SAVEPOINT', 'SCHEMA', 'SECOND', 'SELECT', 'SET',
  'SHADOW', 'SHARED', 'SIMILAR', 'SMALLINT', 'SOME', 'SQLCODE', 'START', 'STATISTICS', 'SUM',
  'SUSPEND', 'TABLE', 'THEN', 'TIME', 'TIMESTAMP', 'TO', 'TRAILING', 'TRANSACTION', 'TRIGGER',
  'TRIM', 'TRUE', 'TYPE', 'UNION', 'UNIQUE', 'UPDATE', 'UPPER', 'USER', 'USING', 'VALUE', 'VALUES',
  'VARCHAR', 'VARIABLE', 'VARYING', 'VIEW', 'WHEN', 'WHERE', 'WHILE', 'WITH', 'WORK', 'YEAR',
]);

/** Safely quote Firebird identifiers when they contain lowercase, spaces, special chars, or reserved words. */
export function quoteSqlIdentifier(name: string): string {
  const clean = name.replace(/^"|"$/g, '');
  if (!clean) return '""';
  if (/^[A-Z][A-Z0-9_$]*$/.test(clean) && !RESERVED_IDENTIFIERS.has(clean)) {
    return clean;
  }
  return `"${clean.replace(/"/g, '""')}"`;
}

function normalizeSqlForCompare(sql: string, ignoreCommentsAndWhitespace: boolean): string {
  const base = ignoreCommentsAndWhitespace ? stripSqlComments(sql) : sql;
  if (ignoreCommentsAndWhitespace) {
    return base.replace(/\s+/g, ' ').trim().toUpperCase();
  }
  return base.replace(/\r\n/g, '\n').trim();
}

function generateConstraintSql(tableName: string, con: ConstraintDef): string {
  const t = quoteSqlIdentifier(tableName);
  const cName = quoteSqlIdentifier(con.name);
  const cols = con.columns.map(quoteSqlIdentifier).join(', ');
  if (con.type === 'PRIMARY KEY') {
    return `ALTER TABLE ${t} ADD CONSTRAINT ${cName} PRIMARY KEY (${cols});`;
  }
  if (con.type === 'UNIQUE') {
    return `ALTER TABLE ${t} ADD CONSTRAINT ${cName} UNIQUE (${cols});`;
  }
  if (con.type === 'FOREIGN KEY' && con.refTable && con.refColumns) {
    const refT = quoteSqlIdentifier(con.refTable);
    const refCols = con.refColumns.map(quoteSqlIdentifier).join(', ');
    const upd = con.onUpdate && con.onUpdate !== 'NO ACTION' ? ` ON UPDATE ${con.onUpdate}` : '';
    const del = con.onDelete && con.onDelete !== 'NO ACTION' ? ` ON DELETE ${con.onDelete}` : '';
    return `ALTER TABLE ${t} ADD CONSTRAINT ${cName} FOREIGN KEY (${cols}) REFERENCES ${refT} (${refCols})${upd}${del};`;
  }
  if (con.type === 'CHECK' && con.checkExpression) {
    return `ALTER TABLE ${t} ADD CONSTRAINT ${cName} CHECK (${con.checkExpression});`;
  }
  return `/* Constraint ${con.name} (${con.type}) */`;
}

function constraintSignature(con: ConstraintDef, ignoreWs: boolean): string {
  return JSON.stringify({
    type: con.type,
    columns: con.columns.map((c) => c.toUpperCase()),
    refTable: con.refTable?.toUpperCase() || '',
    refColumns: (con.refColumns || []).map((c) => c.toUpperCase()),
    onUpdate: con.onUpdate || 'NO ACTION',
    onDelete: con.onDelete || 'NO ACTION',
    check: con.checkExpression ? normalizeSqlForCompare(con.checkExpression, ignoreWs) : '',
  });
}

function generateIndexSql(tableName: string, idx: IndexDef): string {
  const uniqueKw = idx.unique ? 'UNIQUE ' : '';
  const descKw = idx.descending ? 'DESCENDING ' : '';
  const idxName = quoteSqlIdentifier(idx.name);
  const tbl = quoteSqlIdentifier(tableName);
  const target = idx.expression
    ? `COMPUTED BY (${idx.expression})`
    : `(${idx.columns.map(quoteSqlIdentifier).join(', ')})`;
  const cond = idx.condition ? ` WHERE ${idx.condition}` : '';
  const lines = [`CREATE ${uniqueKw}${descKw}INDEX ${idxName} ON ${tbl} ${target}${cond};`];
  if (!idx.active) {
    lines.push(`ALTER INDEX ${idxName} INACTIVE;`);
  }
  return lines.join('\n');
}

function grantKey(g: GrantDef): string {
  return `${g.objectType}:${g.objectName.toUpperCase()}:${g.grantee.toUpperCase()}:${(g.fieldName || '').toUpperCase()}`;
}

function generateGrantSql(g: GrantDef): string {
  const privs = g.privileges.join(', ');
  const fieldPart = g.fieldName ? ` (${quoteSqlIdentifier(g.fieldName)})` : '';
  const kw =
    g.objectType === 'PROCEDURE'
      ? 'PROCEDURE '
      : g.objectType === 'FUNCTION'
        ? 'FUNCTION '
        : g.objectType === 'PACKAGE'
          ? 'PACKAGE '
          : g.objectType === 'GENERATOR'
            ? 'GENERATOR '
            : '';
  const opt = g.withGrantOption ? ' WITH GRANT OPTION' : '';
  if (g.objectType === 'ROLE') {
    return `GRANT ${quoteSqlIdentifier(g.objectName)} TO ${quoteSqlIdentifier(g.grantee)}${opt};`;
  }
  return `GRANT ${privs}${fieldPart} ON ${kw}${quoteSqlIdentifier(g.objectName)} TO ${quoteSqlIdentifier(g.grantee)}${opt};`;
}

function generateRevokeSql(g: GrantDef): string {
  const privs = g.privileges.join(', ');
  const kw =
    g.objectType === 'PROCEDURE'
      ? 'PROCEDURE '
      : g.objectType === 'FUNCTION'
        ? 'FUNCTION '
        : g.objectType === 'PACKAGE'
          ? 'PACKAGE '
          : g.objectType === 'GENERATOR'
            ? 'GENERATOR '
            : '';
  if (g.objectType === 'ROLE') {
    return `REVOKE ${quoteSqlIdentifier(g.objectName)} FROM ${quoteSqlIdentifier(g.grantee)};`;
  }
  return `REVOKE ${privs} ON ${kw}${quoteSqlIdentifier(g.objectName)} FROM ${quoteSqlIdentifier(g.grantee)};`;
}

function funcSignature(fn: FunctionDef, ignoreWs: boolean): string {
  return JSON.stringify({
    kind: fn.kind,
    returnType: fn.returnType.toUpperCase().trim(),
    params: fn.params.map((p) => `${p.name.toUpperCase()}:${p.dataType.toUpperCase().trim()}`),
    moduleName: fn.moduleName || '',
    entryPoint: fn.entryPoint || '',
    body: normalizeSqlForCompare(fn.body || '', ignoreWs),
  });
}

function pkgSignature(pkg: PackageDef, ignoreWs: boolean): string {
  return `${normalizeSqlForCompare(pkg.header, ignoreWs)}|||${normalizeSqlForCompare(pkg.body, ignoreWs)}`;
}

/**
 * Full-coverage Firebird schema comparer (#61).
 * Compares Domains, Generators, Exceptions, Tables, Columns, Constraints, Indices,
 * Views, Functions, Packages, Procedures, Triggers, Roles, and Grants.
 */
export function compareDatabases(
  sourceDb: FirebirdDatabase,
  targetDb: FirebirdDatabase,
  options: CompareOptions = {}
): CompareDiffItem[] {
  const ignoreWs = Boolean(options.ignoreCommentsAndWhitespace);
  const diffs: CompareDiffItem[] = [];
  let idCounter = 1;
  const nextId = () => `diff-${idCounter++}`;

  // 1. Domains
  for (const sd of sourceDb.domains) {
    const td = targetDb.domains.find((x) => x.name.toUpperCase() === sd.name.toUpperCase());
    if (!td) {
      const ddl = generateDomainDDL(sd);
      diffs.push({
        id: nextId(),
        objectType: 'DOMAIN',
        objectName: sd.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${sd.dataType}${sd.notNull ? ' NOT NULL' : ''}`,
        sourceDdl: ddl,
        targetDdl: '',
        syncSql: ddl,
      });
    } else {
      const typeDiff = td.dataType.toUpperCase() !== sd.dataType.toUpperCase();
      const nnDiff = td.notNull !== sd.notNull;
      const defDiff = (td.defaultValue || '').trim() !== (sd.defaultValue || '').trim();
      const chkDiff =
        normalizeSqlForCompare(td.checkConstraint || '', ignoreWs) !==
        normalizeSqlForCompare(sd.checkConstraint || '', ignoreWs);
      if (typeDiff || nnDiff || defDiff || chkDiff) {
        const stmts: string[] = [];
        const dn = quoteSqlIdentifier(sd.name);
        if (typeDiff) stmts.push(`ALTER DOMAIN ${dn} TYPE ${sd.dataType};`);
        if (defDiff) {
          stmts.push(
            sd.defaultValue
              ? `ALTER DOMAIN ${dn} SET DEFAULT ${sd.defaultValue};`
              : `ALTER DOMAIN ${dn} DROP DEFAULT;`
          );
        }
        if (chkDiff) {
          if (td.checkConstraint) stmts.push(`ALTER DOMAIN ${dn} DROP CONSTRAINT;`);
          if (sd.checkConstraint) stmts.push(`ALTER DOMAIN ${dn} ADD CHECK (${sd.checkConstraint});`);
        }
        if (nnDiff) {
          stmts.push(`ALTER DOMAIN ${dn} ${sd.notNull ? 'SET NOT NULL' : 'DROP NOT NULL'};`);
        }
        diffs.push({
          id: nextId(),
          objectType: 'DOMAIN',
          objectName: sd.name,
          status: 'MODIFIED',
          sourceDetail: `${sd.dataType}${sd.notNull ? ' NOT NULL' : ''}`,
          targetDetail: `${td.dataType}${td.notNull ? ' NOT NULL' : ''}`,
          sourceDdl: generateDomainDDL(sd),
          targetDdl: generateDomainDDL(td),
          syncSql: stmts.join('\n'),
        });
      }
    }
  }
  for (const td of targetDb.domains) {
    if (!sourceDb.domains.some((x) => x.name.toUpperCase() === td.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'DOMAIN',
        objectName: td.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: td.dataType,
        sourceDdl: '',
        targetDdl: generateDomainDDL(td),
        syncSql: `DROP DOMAIN ${quoteSqlIdentifier(td.name)};`,
        destructive: true,
      });
    }
  }

  // 2. Generators / Sequences
  for (const sg of sourceDb.generators) {
    if (!targetDb.generators.some((x) => x.name.toUpperCase() === sg.name.toUpperCase())) {
      const ddl = generateGeneratorDDL(sg);
      diffs.push({
        id: nextId(),
        objectType: 'GENERATOR',
        objectName: sg.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `Valor atual: ${sg.value}`,
        sourceDdl: ddl,
        targetDdl: '',
        syncSql: ddl,
      });
    }
  }
  for (const tg of targetDb.generators) {
    if (!sourceDb.generators.some((x) => x.name.toUpperCase() === tg.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'GENERATOR',
        objectName: tg.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: `Valor atual: ${tg.value}`,
        sourceDdl: '',
        targetDdl: generateGeneratorDDL(tg),
        syncSql: `DROP SEQUENCE ${quoteSqlIdentifier(tg.name)};`,
        destructive: true,
      });
    }
  }

  // 3. Exceptions (including ONLY_IN_TARGET)
  for (const se of sourceDb.exceptions) {
    const te = targetDb.exceptions.find((x) => x.name.toUpperCase() === se.name.toUpperCase());
    if (!te) {
      const ddl = generateExceptionDDL(se);
      diffs.push({
        id: nextId(),
        objectType: 'EXCEPTION',
        objectName: se.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: se.message,
        sourceDdl: ddl,
        targetDdl: '',
        syncSql: ddl,
      });
    } else if (te.message !== se.message) {
      diffs.push({
        id: nextId(),
        objectType: 'EXCEPTION',
        objectName: se.name,
        status: 'MODIFIED',
        sourceDetail: se.message,
        targetDetail: te.message,
        sourceDdl: generateExceptionDDL(se),
        targetDdl: generateExceptionDDL(te),
        syncSql: `ALTER EXCEPTION ${quoteSqlIdentifier(se.name)} ${formatSqlLiteral(se.message)};`,
      });
    }
  }
  for (const te of targetDb.exceptions) {
    if (!sourceDb.exceptions.some((x) => x.name.toUpperCase() === te.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'EXCEPTION',
        objectName: te.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: te.message,
        sourceDdl: '',
        targetDdl: generateExceptionDDL(te),
        syncSql: `DROP EXCEPTION ${quoteSqlIdentifier(te.name)};`,
        destructive: true,
      });
    }
  }

  // 4. Tables, Columns, Constraints, Indices
  const orderedSourceTables = topoSortTables(sourceDb.tables);
  for (const st of orderedSourceTables) {
    const tt = targetDb.tables.find((x) => x.name.toUpperCase() === st.name.toUpperCase());
    if (!tt) {
      const ddl = generateTableDDL(st);
      diffs.push({
        id: nextId(),
        objectType: 'TABLE',
        objectName: st.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${st.columns.length} colunas`,
        sourceDdl: ddl,
        targetDdl: '',
        syncSql: ddl,
      });
      continue;
    }

    const tblIdent = quoteSqlIdentifier(st.name);

    // 4a. Columns
    for (const sc of st.columns) {
      const tc = tt.columns.find((x) => x.name.toUpperCase() === sc.name.toUpperCase());
      const colIdent = quoteSqlIdentifier(sc.name);
      if (!tc) {
        const typeSpec = sc.domain || sc.dataType;
        const colSql = sc.computedBy
          ? `ALTER TABLE ${tblIdent} ADD ${colIdent} COMPUTED BY (${sc.computedBy});`
          : `ALTER TABLE ${tblIdent} ADD ${colIdent} ${typeSpec}${sc.defaultValue ? ` DEFAULT ${sc.defaultValue}` : ''}${sc.notNull && !sc.domain ? ' NOT NULL' : ''};`;
        diffs.push({
          id: nextId(),
          objectType: 'COLUMN',
          objectName: `${st.name}.${sc.name}`,
          status: 'ONLY_IN_SOURCE',
          sourceDetail: sc.computedBy ? `COMPUTED BY (${sc.computedBy})` : `${typeSpec}${sc.notNull ? ' NOT NULL' : ''}`,
          sourceDdl: colSql,
          targetDdl: '',
          syncSql: colSql,
        });
      } else {
        const typeDiff = tc.dataType.toUpperCase() !== sc.dataType.toUpperCase();
        const domainDiff = (tc.domain || '').toUpperCase() !== (sc.domain || '').toUpperCase();
        const nnDiff = tc.notNull !== sc.notNull;
        const defDiff = (tc.defaultValue || '').trim() !== (sc.defaultValue || '').trim();
        const compDiff =
          normalizeSqlForCompare(tc.computedBy || '', ignoreWs) !==
          normalizeSqlForCompare(sc.computedBy || '', ignoreWs);

        if (typeDiff || domainDiff || nnDiff || defDiff || compDiff) {
          const stmts: string[] = [];
          if (compDiff) {
            if (sc.computedBy) {
              stmts.push(`ALTER TABLE ${tblIdent} ALTER COLUMN ${colIdent} COMPUTED BY (${sc.computedBy});`);
            } else {
              stmts.push(`ALTER TABLE ${tblIdent} ALTER COLUMN ${colIdent} TYPE ${sc.domain || sc.dataType};`);
            }
          } else {
            if (typeDiff || domainDiff) {
              stmts.push(`ALTER TABLE ${tblIdent} ALTER COLUMN ${colIdent} TYPE ${sc.domain || sc.dataType};`);
            }
            if (defDiff) {
              stmts.push(
                sc.defaultValue
                  ? `ALTER TABLE ${tblIdent} ALTER COLUMN ${colIdent} SET DEFAULT ${sc.defaultValue};`
                  : `ALTER TABLE ${tblIdent} ALTER COLUMN ${colIdent} DROP DEFAULT;`
              );
            }
            if (nnDiff) {
              stmts.push(
                `ALTER TABLE ${tblIdent} ALTER COLUMN ${colIdent} ${sc.notNull ? 'SET NOT NULL' : 'DROP NOT NULL'};`
              );
            }
          }
          diffs.push({
            id: nextId(),
            objectType: 'COLUMN',
            objectName: `${st.name}.${sc.name}`,
            status: 'MODIFIED',
            sourceDetail: `${sc.domain || sc.dataType}${sc.notNull ? ' NOT NULL' : ''}${sc.defaultValue ? ` DEFAULT ${sc.defaultValue}` : ''}`,
            targetDetail: `${tc.domain || tc.dataType}${tc.notNull ? ' NOT NULL' : ''}${tc.defaultValue ? ` DEFAULT ${tc.defaultValue}` : ''}`,
            sourceDdl: `${colIdent} ${sc.domain || sc.dataType}${sc.notNull ? ' NOT NULL' : ''}${sc.defaultValue ? ` DEFAULT ${sc.defaultValue}` : ''}`,
            targetDdl: `${colIdent} ${tc.domain || tc.dataType}${tc.notNull ? ' NOT NULL' : ''}${tc.defaultValue ? ` DEFAULT ${tc.defaultValue}` : ''}`,
            syncSql: stmts.join('\n'),
          });
        }
      }
    }
    for (const tc of tt.columns) {
      if (!st.columns.some((x) => x.name.toUpperCase() === tc.name.toUpperCase())) {
        diffs.push({
          id: nextId(),
          objectType: 'COLUMN',
          objectName: `${st.name}.${tc.name}`,
          status: 'ONLY_IN_TARGET',
          targetDetail: tc.dataType,
          sourceDdl: '',
          targetDdl: `${quoteSqlIdentifier(tc.name)} ${tc.dataType}`,
          syncSql: `ALTER TABLE ${tblIdent} DROP ${quoteSqlIdentifier(tc.name)};`,
          destructive: true,
        });
      }
    }

    // 4b. Constraints (PK, FK, UNIQUE, CHECK)
    for (const scon of st.constraints) {
      const tcon = tt.constraints.find((x) => x.name.toUpperCase() === scon.name.toUpperCase());
      const srcSql = generateConstraintSql(st.name, scon);
      if (!tcon) {
        diffs.push({
          id: nextId(),
          objectType: 'CONSTRAINT',
          objectName: `${scon.name} (${st.name})`,
          status: 'ONLY_IN_SOURCE',
          sourceDetail: `${scon.type} (${scon.columns.join(', ') || scon.checkExpression || ''})`,
          sourceDdl: srcSql,
          targetDdl: '',
          syncSql: srcSql,
        });
      } else if (constraintSignature(scon, ignoreWs) !== constraintSignature(tcon, ignoreWs)) {
        const tgtSql = generateConstraintSql(st.name, tcon);
        diffs.push({
          id: nextId(),
          objectType: 'CONSTRAINT',
          objectName: `${scon.name} (${st.name})`,
          status: 'MODIFIED',
          sourceDetail: `${scon.type} (${scon.columns.join(', ') || scon.checkExpression || ''})`,
          targetDetail: `${tcon.type} (${tcon.columns.join(', ') || tcon.checkExpression || ''})`,
          sourceDdl: srcSql,
          targetDdl: tgtSql,
          syncSql: `ALTER TABLE ${tblIdent} DROP CONSTRAINT ${quoteSqlIdentifier(tcon.name)};\n${srcSql}`,
          destructive: true,
        });
      }
    }
    for (const tcon of tt.constraints) {
      if (!st.constraints.some((x) => x.name.toUpperCase() === tcon.name.toUpperCase())) {
        diffs.push({
          id: nextId(),
          objectType: 'CONSTRAINT',
          objectName: `${tcon.name} (${st.name})`,
          status: 'ONLY_IN_TARGET',
          targetDetail: `${tcon.type} (${tcon.columns.join(', ') || tcon.checkExpression || ''})`,
          sourceDdl: '',
          targetDdl: generateConstraintSql(st.name, tcon),
          syncSql: `ALTER TABLE ${tblIdent} DROP CONSTRAINT ${quoteSqlIdentifier(tcon.name)};`,
          destructive: true,
        });
      }
    }

    // 4c. Indices (skip implicit constraint indices)
    const stConstraintNames = new Set(st.constraints.map((c) => c.name.toUpperCase()));
    const ttConstraintNames = new Set(tt.constraints.map((c) => c.name.toUpperCase()));
    for (const si of st.indices) {
      if (stConstraintNames.has(si.name.toUpperCase())) continue;
      const ti = tt.indices.find((x) => x.name.toUpperCase() === si.name.toUpperCase());
      const srcSql = generateIndexSql(st.name, si);
      if (!ti) {
        diffs.push({
          id: nextId(),
          objectType: 'INDEX',
          objectName: `${si.name} (${st.name})`,
          status: 'ONLY_IN_SOURCE',
          sourceDetail: `${si.unique ? 'UNIQUE ' : ''}${si.expression ? `COMPUTED BY (${si.expression})` : `(${si.columns.join(', ')})`}`,
          sourceDdl: srcSql,
          targetDdl: '',
          syncSql: srcSql,
        });
      } else {
        const structChanged =
          ti.unique !== si.unique ||
          ti.descending !== si.descending ||
          ti.columns.map((c) => c.toUpperCase()).join(',') !== si.columns.map((c) => c.toUpperCase()).join(',') ||
          normalizeSqlForCompare(ti.expression || '', ignoreWs) !==
            normalizeSqlForCompare(si.expression || '', ignoreWs) ||
          normalizeSqlForCompare(ti.condition || '', ignoreWs) !==
            normalizeSqlForCompare(si.condition || '', ignoreWs);
        const activeChanged = ti.active !== si.active;

        if (structChanged || activeChanged) {
          const tgtSql = generateIndexSql(st.name, ti);
          // Firebird requires DROP + CREATE whenever index definition changes (only active state supports ALTER INDEX)
          const syncSql = structChanged
            ? `DROP INDEX ${quoteSqlIdentifier(ti.name)};\n${srcSql}`
            : `ALTER INDEX ${quoteSqlIdentifier(si.name)} ${si.active ? 'ACTIVE' : 'INACTIVE'};`;
          diffs.push({
            id: nextId(),
            objectType: 'INDEX',
            objectName: `${si.name} (${st.name})`,
            status: 'MODIFIED',
            sourceDetail: `${si.active ? 'ACTIVE' : 'INACTIVE'} ${si.unique ? 'UNIQUE ' : ''}(${si.columns.join(', ')})`,
            targetDetail: `${ti.active ? 'ACTIVE' : 'INACTIVE'} ${ti.unique ? 'UNIQUE ' : ''}(${ti.columns.join(', ')})`,
            sourceDdl: srcSql,
            targetDdl: tgtSql,
            syncSql,
            destructive: structChanged,
          });
        }
      }
    }
    for (const ti of tt.indices) {
      if (ttConstraintNames.has(ti.name.toUpperCase())) continue;
      if (!st.indices.some((x) => x.name.toUpperCase() === ti.name.toUpperCase())) {
        diffs.push({
          id: nextId(),
          objectType: 'INDEX',
          objectName: `${ti.name} (${st.name})`,
          status: 'ONLY_IN_TARGET',
          targetDetail: `(${ti.columns.join(', ')})`,
          sourceDdl: '',
          targetDdl: generateIndexSql(st.name, ti),
          syncSql: `DROP INDEX ${quoteSqlIdentifier(ti.name)};`,
          destructive: true,
        });
      }
    }
  }

  for (const tt of targetDb.tables) {
    if (!sourceDb.tables.some((x) => x.name.toUpperCase() === tt.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'TABLE',
        objectName: tt.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: `${tt.columns.length} colunas`,
        sourceDdl: '',
        targetDdl: generateTableDDL(tt),
        syncSql: `DROP TABLE ${quoteSqlIdentifier(tt.name)};`,
        destructive: true,
      });
    }
  }

  // 5. Views
  for (const sv of sourceDb.views) {
    const tv = targetDb.views.find((x) => x.name.toUpperCase() === sv.name.toUpperCase());
    const srcDdl = generateViewDDL(sv);
    if (!tv) {
      diffs.push({
        id: nextId(),
        objectType: 'VIEW',
        objectName: sv.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${sv.columns.length} colunas`,
        sourceDdl: srcDdl,
        targetDdl: '',
        syncSql: srcDdl,
      });
    } else if (normalizeSqlForCompare(tv.sql, ignoreWs) !== normalizeSqlForCompare(sv.sql, ignoreWs)) {
      diffs.push({
        id: nextId(),
        objectType: 'VIEW',
        objectName: sv.name,
        status: 'MODIFIED',
        sourceDetail: 'Definição SQL divergente',
        targetDetail: 'Definição SQL divergente',
        sourceDdl: srcDdl,
        targetDdl: generateViewDDL(tv),
        syncSql: srcDdl,
      });
    }
  }
  for (const tv of targetDb.views) {
    if (!sourceDb.views.some((x) => x.name.toUpperCase() === tv.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'VIEW',
        objectName: tv.name,
        status: 'ONLY_IN_TARGET',
        sourceDdl: '',
        targetDdl: generateViewDDL(tv),
        syncSql: `DROP VIEW ${quoteSqlIdentifier(tv.name)};`,
        destructive: true,
      });
    }
  }

  // 6. Functions (PSQL & UDF)
  for (const sf of sourceDb.functions) {
    const tf = targetDb.functions.find((x) => x.name.toUpperCase() === sf.name.toUpperCase());
    const srcDdl = generateFunctionDDL(sf);
    if (!tf) {
      diffs.push({
        id: nextId(),
        objectType: 'FUNCTION',
        objectName: sf.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${sf.kind} -> ${sf.returnType}`,
        sourceDdl: srcDdl,
        targetDdl: '',
        syncSql: srcDdl,
      });
    } else if (funcSignature(sf, ignoreWs) !== funcSignature(tf, ignoreWs)) {
      diffs.push({
        id: nextId(),
        objectType: 'FUNCTION',
        objectName: sf.name,
        status: 'MODIFIED',
        sourceDetail: `${sf.kind} -> ${sf.returnType}`,
        targetDetail: `${tf.kind} -> ${tf.returnType}`,
        sourceDdl: srcDdl,
        targetDdl: generateFunctionDDL(tf),
        syncSql: srcDdl,
      });
    }
  }
  for (const tf of targetDb.functions) {
    if (!sourceDb.functions.some((x) => x.name.toUpperCase() === tf.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'FUNCTION',
        objectName: tf.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: `${tf.kind} -> ${tf.returnType}`,
        sourceDdl: '',
        targetDdl: generateFunctionDDL(tf),
        syncSql:
          tf.kind === 'UDF'
            ? `DROP EXTERNAL FUNCTION ${quoteSqlIdentifier(tf.name)};`
            : `DROP FUNCTION ${quoteSqlIdentifier(tf.name)};`,
        destructive: true,
      });
    }
  }

  // 7. Packages
  for (const spkg of sourceDb.packages) {
    const tpkg = targetDb.packages.find((x) => x.name.toUpperCase() === spkg.name.toUpperCase());
    const srcDdl = generatePackageDDL(spkg);
    if (!tpkg) {
      diffs.push({
        id: nextId(),
        objectType: 'PACKAGE',
        objectName: spkg.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: 'Package Firebird',
        sourceDdl: srcDdl,
        targetDdl: '',
        syncSql: srcDdl,
      });
    } else if (pkgSignature(spkg, ignoreWs) !== pkgSignature(tpkg, ignoreWs)) {
      diffs.push({
        id: nextId(),
        objectType: 'PACKAGE',
        objectName: spkg.name,
        status: 'MODIFIED',
        sourceDetail: 'Header/Body divergente',
        targetDetail: 'Header/Body divergente',
        sourceDdl: srcDdl,
        targetDdl: generatePackageDDL(tpkg),
        syncSql: srcDdl,
      });
    }
  }
  for (const tpkg of targetDb.packages) {
    if (!sourceDb.packages.some((x) => x.name.toUpperCase() === tpkg.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'PACKAGE',
        objectName: tpkg.name,
        status: 'ONLY_IN_TARGET',
        sourceDdl: '',
        targetDdl: generatePackageDDL(tpkg),
        syncSql: `DROP PACKAGE ${quoteSqlIdentifier(tpkg.name)};`,
        destructive: true,
      });
    }
  }

  // 8. Procedures (compares BOTH params and body, and includes ONLY_IN_TARGET DROP!)
  for (const sp of sourceDb.procedures) {
    const tp = targetDb.procedures.find((x) => x.name.toUpperCase() === sp.name.toUpperCase());
    const srcDdl = generateProcedureDDL(sp);
    if (!tp) {
      diffs.push({
        id: nextId(),
        objectType: 'PROCEDURE',
        objectName: sp.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${sp.params.length} parâmetro(s)`,
        sourceDdl: srcDdl,
        targetDdl: '',
        syncSql: srcDdl,
      });
    } else {
      const spParams = JSON.stringify(
        sp.params.map((p) => `${p.direction}:${p.name.toUpperCase()}:${p.dataType.toUpperCase()}:${p.defaultValue || ''}`)
      );
      const tpParams = JSON.stringify(
        tp.params.map((p) => `${p.direction}:${p.name.toUpperCase()}:${p.dataType.toUpperCase()}:${p.defaultValue || ''}`)
      );
      if (
        spParams !== tpParams ||
        normalizeSqlForCompare(tp.body, ignoreWs) !== normalizeSqlForCompare(sp.body, ignoreWs)
      ) {
        diffs.push({
          id: nextId(),
          objectType: 'PROCEDURE',
          objectName: sp.name,
          status: 'MODIFIED',
          sourceDetail: spParams !== tpParams ? 'Assinatura/Corpo PSQL modificado' : 'Corpo PSQL modificado',
          targetDetail: `${tp.params.length} parâmetro(s)`,
          sourceDdl: srcDdl,
          targetDdl: generateProcedureDDL(tp),
          syncSql: srcDdl,
        });
      }
    }
  }
  for (const tp of targetDb.procedures) {
    if (!sourceDb.procedures.some((x) => x.name.toUpperCase() === tp.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'PROCEDURE',
        objectName: tp.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: `${tp.params.length} parâmetro(s)`,
        sourceDdl: '',
        targetDdl: generateProcedureDDL(tp),
        syncSql: `DROP PROCEDURE ${quoteSqlIdentifier(tp.name)};`,
        destructive: true,
      });
    }
  }

  // 9. Triggers (checks timing, events, position, active, tableName, and body)
  for (const strg of sourceDb.triggers) {
    const ttrg = targetDb.triggers.find((x) => x.name.toUpperCase() === strg.name.toUpperCase());
    const srcDdl = generateTriggerDDL(strg);
    if (!ttrg) {
      diffs.push({
        id: nextId(),
        objectType: 'TRIGGER',
        objectName: strg.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `${strg.timing} ${strg.events.join('/')} em ${strg.tableName || 'DATABASE'}`,
        sourceDdl: srcDdl,
        targetDdl: '',
        syncSql: srcDdl,
      });
    } else {
      const sameMeta =
        ttrg.active === strg.active &&
        ttrg.timing === strg.timing &&
        ttrg.position === strg.position &&
        (ttrg.tableName || '').toUpperCase() === (strg.tableName || '').toUpperCase() &&
        ttrg.events.join(',').toUpperCase() === strg.events.join(',').toUpperCase();
      const sameBody =
        normalizeSqlForCompare(ttrg.body, ignoreWs) === normalizeSqlForCompare(strg.body, ignoreWs);
      if (!sameMeta || !sameBody) {
        diffs.push({
          id: nextId(),
          objectType: 'TRIGGER',
          objectName: strg.name,
          status: 'MODIFIED',
          sourceDetail: `${strg.active ? 'ACTIVE' : 'INACTIVE'} ${strg.timing} ${strg.events.join('/')} POS ${strg.position}`,
          targetDetail: `${ttrg.active ? 'ACTIVE' : 'INACTIVE'} ${ttrg.timing} ${ttrg.events.join('/')} POS ${ttrg.position}`,
          sourceDdl: srcDdl,
          targetDdl: generateTriggerDDL(ttrg),
          syncSql: srcDdl,
        });
      }
    }
  }
  for (const ttrg of targetDb.triggers) {
    if (!sourceDb.triggers.some((x) => x.name.toUpperCase() === ttrg.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'TRIGGER',
        objectName: ttrg.name,
        status: 'ONLY_IN_TARGET',
        sourceDdl: '',
        targetDdl: generateTriggerDDL(ttrg),
        syncSql: `DROP TRIGGER ${quoteSqlIdentifier(ttrg.name)};`,
        destructive: true,
      });
    }
  }

  // 10. Roles (skip built-in RDB$ADMIN)
  for (const sr of sourceDb.roles) {
    if (sr.name.toUpperCase() === 'RDB$ADMIN') continue;
    if (!targetDb.roles.some((x) => x.name.toUpperCase() === sr.name.toUpperCase())) {
      const ddl = generateRoleDDL(sr);
      diffs.push({
        id: nextId(),
        objectType: 'ROLE',
        objectName: sr.name,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: `Owner: ${sr.owner}`,
        sourceDdl: ddl,
        targetDdl: '',
        syncSql: ddl,
      });
    }
  }
  for (const tr of targetDb.roles) {
    if (tr.name.toUpperCase() === 'RDB$ADMIN') continue;
    if (!sourceDb.roles.some((x) => x.name.toUpperCase() === tr.name.toUpperCase())) {
      diffs.push({
        id: nextId(),
        objectType: 'ROLE',
        objectName: tr.name,
        status: 'ONLY_IN_TARGET',
        targetDetail: `Owner: ${tr.owner}`,
        sourceDdl: '',
        targetDdl: generateRoleDDL(tr),
        syncSql: `DROP ROLE ${quoteSqlIdentifier(tr.name)};`,
        destructive: true,
      });
    }
  }

  // 11. Grants
  const targetGrantMap = new Map(targetDb.grants.map((g) => [grantKey(g), g]));
  const sourceGrantMap = new Map(sourceDb.grants.map((g) => [grantKey(g), g]));

  for (const [k, sg] of sourceGrantMap.entries()) {
    const tg = targetGrantMap.get(k);
    const srcSql = generateGrantSql(sg);
    if (!tg) {
      diffs.push({
        id: nextId(),
        objectType: 'GRANT',
        objectName: `${sg.objectName} -> ${sg.grantee}`,
        status: 'ONLY_IN_SOURCE',
        sourceDetail: sg.privileges.join(', '),
        sourceDdl: srcSql,
        targetDdl: '',
        syncSql: srcSql,
      });
    } else {
      const sPriv = [...sg.privileges].sort().join(',');
      const tPriv = [...tg.privileges].sort().join(',');
      if (sPriv !== tPriv || sg.withGrantOption !== tg.withGrantOption) {
        diffs.push({
          id: nextId(),
          objectType: 'GRANT',
          objectName: `${sg.objectName} -> ${sg.grantee}`,
          status: 'MODIFIED',
          sourceDetail: sg.privileges.join(', '),
          targetDetail: tg.privileges.join(', '),
          sourceDdl: srcSql,
          targetDdl: generateGrantSql(tg),
          syncSql: `${generateRevokeSql(tg)}\n${srcSql}`,
          destructive: true,
        });
      }
    }
  }
  for (const [k, tg] of targetGrantMap.entries()) {
    if (!sourceGrantMap.has(k)) {
      diffs.push({
        id: nextId(),
        objectType: 'GRANT',
        objectName: `${tg.objectName} -> ${tg.grantee}`,
        status: 'ONLY_IN_TARGET',
        targetDetail: tg.privileges.join(', '),
        sourceDdl: '',
        targetDdl: generateGrantSql(tg),
        syncSql: generateRevokeSql(tg),
        destructive: true,
      });
    }
  }

  return diffs;
}

/** Topological sort of tables so parent FK targets are created before child tables. */
function topoSortTables(tables: TableDef[]): TableDef[] {
  const byName = new Map(tables.map((t) => [t.name.toUpperCase(), t]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: TableDef[] = [];

  const visit = (t: TableDef) => {
    const key = t.name.toUpperCase();
    if (visited.has(key) || visiting.has(key)) return;
    visiting.add(key);
    for (const c of t.constraints) {
      if (c.type === 'FOREIGN KEY' && c.refTable) {
        const ref = byName.get(c.refTable.toUpperCase());
        if (ref && ref.name.toUpperCase() !== key) visit(ref);
      }
    }
    visiting.delete(key);
    visited.add(key);
    ordered.push(t);
  };

  for (const t of tables) visit(t);
  return ordered;
}

const CREATE_ORDER: Record<CompareDiffItem['objectType'], number> = {
  ROLE: 1,
  DOMAIN: 2,
  GENERATOR: 3,
  EXCEPTION: 4,
  TABLE: 5,
  COLUMN: 6,
  CONSTRAINT: 7,
  INDEX: 8,
  VIEW: 9,
  FUNCTION: 10,
  PACKAGE: 11,
  PROCEDURE: 12,
  TRIGGER: 13,
  GRANT: 14,
};

const DROP_ORDER: Record<CompareDiffItem['objectType'], number> = {
  GRANT: 1,
  TRIGGER: 2,
  VIEW: 3,
  PROCEDURE: 4,
  PACKAGE: 5,
  FUNCTION: 6,
  INDEX: 7,
  CONSTRAINT: 8,
  COLUMN: 9,
  TABLE: 10,
  EXCEPTION: 11,
  GENERATOR: 12,
  DOMAIN: 13,
  ROLE: 14,
};

export function buildSelectiveSyncScript(
  diffs: CompareDiffItem[],
  sourceAlias: string,
  targetAlias: string,
  selectedIds?: Set<string>
): string {
  const chosen = selectedIds ? diffs.filter((d) => selectedIds.has(d.id)) : diffs;
  if (chosen.length === 0) {
    return `/* Nenhuma alteração selecionada entre ${sourceAlias} e ${targetAlias}. */`;
  }

  const createsAndAlters = chosen
    .filter((d) => d.status !== 'ONLY_IN_TARGET')
    .sort((a, b) => CREATE_ORDER[a.objectType] - CREATE_ORDER[b.objectType]);
  const drops = chosen
    .filter((d) => d.status === 'ONLY_IN_TARGET')
    .sort((a, b) => DROP_ORDER[a.objectType] - DROP_ORDER[b.objectType]);

  const lines = [
    `/* Script de Sincronização de Metadados — IBForge Studio`,
    ` * Origem (Referência): ${sourceAlias}`,
    ` * Destino (A atualizar): ${targetAlias}`,
    ` * Alterações selecionadas: ${chosen.length} de ${diffs.length}`,
    ` */`,
    '',
  ];

  for (const d of createsAndAlters) {
    lines.push(`/* [${d.status}] ${d.objectType} ${d.objectName} */`);
    lines.push(d.syncSql);
    lines.push('');
  }
  for (const d of drops) {
    lines.push(`/* [DROP / ${d.status}] ${d.objectType} ${d.objectName} */`);
    lines.push(d.syncSql);
    lines.push('');
  }
  lines.push('COMMIT WORK;');
  return lines.join('\n');
}

export function buildSyncScript(diffs: CompareDiffItem[], sourceAlias: string, targetAlias: string): string {
  if (diffs.length === 0) {
    return `/* Nenhuma diferença estrutural encontrada entre ${sourceAlias} e ${targetAlias}. */`;
  }
  return buildSelectiveSyncScript(diffs, sourceAlias, targetAlias);
}

/** Compare in-memory table rows between two databases by primary key (collision-free keys, strict NULL vs '') */
export function compareTableData(
  sourceDb: FirebirdDatabase,
  targetDb: FirebirdDatabase,
  tableName: string
): DataDiffRow[] {
  const st = sourceDb.tables.find((t) => t.name.toUpperCase() === tableName.toUpperCase());
  const tt = targetDb.tables.find((t) => t.name.toUpperCase() === tableName.toUpperCase());
  if (!st || !tt) return [];

  const pkCols =
    st.constraints.find((c) => c.type === 'PRIMARY KEY')?.columns ||
    st.columns.filter((c) => c.primaryKey).map((c) => c.name);
  const keyCols = pkCols.length > 0 ? pkCols : [st.columns[0]?.name].filter(Boolean);
  const commonColDefs = st.columns.filter(
    (sc) => !sc.computedBy && tt.columns.some((tc) => tc.name.toUpperCase() === sc.name.toUpperCase() && !tc.computedBy)
  );
  const commonCols = commonColDefs.map((c) => c.name);
  const colTypeMap = new Map(commonColDefs.map((c) => [c.name, c.dataType]));

  const mapKey = (r: RowRecord) => JSON.stringify(keyCols.map((k) => r[k] ?? null));
  const displayKey = (r: RowRecord) =>
    keyCols.length === 1 ? String(r[keyCols[0]] ?? 'NULL') : keyCols.map((k) => `${k}=${r[k] ?? 'NULL'}`).join(', ');

  const sourceMap = new Map(st.rows.map((r) => [mapKey(r), r]));
  const targetMap = new Map(tt.rows.map((r) => [mapKey(r), r]));

  const tblIdent = quoteSqlIdentifier(tableName);
  const diffs: DataDiffRow[] = [];

  for (const [k, sRow] of sourceMap.entries()) {
    const tRow = targetMap.get(k);
    if (!tRow) {
      const vals = commonCols.map((c) => toFirebirdSqlLiteral(sRow[c] ?? null, colTypeMap.get(c)));
      diffs.push({
        pkKey: displayKey(sRow),
        status: 'INSERT',
        sourceRow: sRow,
        syncSql: `INSERT INTO ${tblIdent} (${commonCols.map(quoteSqlIdentifier).join(', ')}) VALUES (${vals.join(', ')});`,
      });
    } else {
      const changed = commonCols.filter((c) => {
        const sv = sRow[c] === undefined ? null : sRow[c];
        const tv = tRow[c] === undefined ? null : tRow[c];
        return sv !== tv;
      });
      if (changed.length > 0) {
        const sets = changed
          .map((c) => `${quoteSqlIdentifier(c)} = ${toFirebirdSqlLiteral(sRow[c] ?? null, colTypeMap.get(c))}`)
          .join(', ');
        const where = keyCols
          .map((kc) => `${quoteSqlIdentifier(kc)} = ${toFirebirdSqlLiteral(sRow[kc] ?? null, colTypeMap.get(kc))}`)
          .join(' AND ');
        diffs.push({
          pkKey: displayKey(sRow),
          status: 'UPDATE',
          sourceRow: sRow,
          targetRow: tRow,
          changedColumns: changed,
          syncSql: `UPDATE ${tblIdent} SET ${sets} WHERE ${where};`,
        });
      }
    }
  }

  for (const [k, tRow] of targetMap.entries()) {
    if (!sourceMap.has(k)) {
      const where = keyCols
        .map((kc) => `${quoteSqlIdentifier(kc)} = ${toFirebirdSqlLiteral(tRow[kc] ?? null, colTypeMap.get(kc))}`)
        .join(' AND ');
      diffs.push({
        pkKey: displayKey(tRow),
        status: 'DELETE',
        targetRow: tRow,
        syncSql: `DELETE FROM ${tblIdent} WHERE ${where};`,
      });
    }
  }

  return diffs;
}
