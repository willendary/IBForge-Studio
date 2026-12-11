import {
  DomainDef,
  ExceptionDef,
  FirebirdDatabase,
  FunctionDef,
  GeneratorDef,
  PackageDef,
  ProcedureDef,
  RoleDef,
  SqlValue,
  TableDef,
  TriggerDef,
  ViewDef,
} from './types';
import { toFirebirdSqlLiteral } from './gridEditEngine';

export function formatSqlLiteral(val: SqlValue): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function generateDomainDDL(domain: DomainDef): string {
  const parts = [`CREATE DOMAIN ${domain.name} AS ${domain.dataType}`];
  if (domain.charset) parts.push(`CHARACTER SET ${domain.charset}`);
  if (domain.defaultValue) parts.push(`DEFAULT ${domain.defaultValue}`);
  if (domain.notNull) parts.push('NOT NULL');
  if (domain.checkConstraint) parts.push(`CHECK (${domain.checkConstraint})`);
  if (domain.collation) parts.push(`COLLATE ${domain.collation}`);
  let sql = `${parts.join(' ')};`;
  if (domain.description) {
    sql += `\nCOMMENT ON DOMAIN ${domain.name} IS ${formatSqlLiteral(domain.description)};`;
  }
  return sql;
}

export function generateGeneratorDDL(gen: GeneratorDef): string {
  const lines = [
    `CREATE SEQUENCE ${gen.name};`,
    `ALTER SEQUENCE ${gen.name} RESTART WITH ${gen.value};`,
  ];
  if (gen.description) {
    lines.push(`COMMENT ON SEQUENCE ${gen.name} IS ${formatSqlLiteral(gen.description)};`);
  }
  return lines.join('\n');
}

export function generateExceptionDDL(exc: ExceptionDef): string {
  const lines = [`CREATE EXCEPTION ${exc.name} ${formatSqlLiteral(exc.message)};`];
  if (exc.description) {
    lines.push(`COMMENT ON EXCEPTION ${exc.name} IS ${formatSqlLiteral(exc.description)};`);
  }
  return lines.join('\n');
}

export function generateTableDDL(table: TableDef, db?: FirebirdDatabase): string {
  const colLines = table.columns.map((col) => {
    const typeSpec = col.domain ? col.domain : col.dataType;
    const pieces = [`  ${col.name.padEnd(20, ' ')} ${typeSpec}`];
    if (col.computedBy) {
      pieces.push(`COMPUTED BY (${col.computedBy})`);
    } else {
      if (col.defaultValue && !col.domain) pieces.push(`DEFAULT ${col.defaultValue}`);
      if (col.notNull && !col.domain) pieces.push('NOT NULL');
    }
    return pieces.join(' ');
  });

  const lines: string[] = [`CREATE TABLE ${table.name} (\n${colLines.join(',\n')}\n);`];

  for (const con of table.constraints) {
    if (con.type === 'PRIMARY KEY') {
      lines.push(`ALTER TABLE ${table.name} ADD CONSTRAINT ${con.name} PRIMARY KEY (${con.columns.join(', ')});`);
    } else if (con.type === 'UNIQUE') {
      lines.push(`ALTER TABLE ${table.name} ADD CONSTRAINT ${con.name} UNIQUE (${con.columns.join(', ')});`);
    } else if (con.type === 'FOREIGN KEY' && con.refTable && con.refColumns) {
      const upd = con.onUpdate && con.onUpdate !== 'NO ACTION' ? ` ON UPDATE ${con.onUpdate}` : '';
      const del = con.onDelete && con.onDelete !== 'NO ACTION' ? ` ON DELETE ${con.onDelete}` : '';
      lines.push(
        `ALTER TABLE ${table.name} ADD CONSTRAINT ${con.name} FOREIGN KEY (${con.columns.join(', ')}) REFERENCES ${con.refTable} (${con.refColumns.join(', ')})${upd}${del};`
      );
    } else if (con.type === 'CHECK' && con.checkExpression) {
      lines.push(`ALTER TABLE ${table.name} ADD CONSTRAINT ${con.name} CHECK (${con.checkExpression});`);
    }
  }

  for (const idx of table.indices) {
    // Skip implicit constraint indices
    if (table.constraints.some((c) => c.name === idx.name)) continue;
    const uniqueKw = idx.unique ? 'UNIQUE ' : '';
    const descKw = idx.descending ? 'DESCENDING ' : '';
    lines.push(`CREATE ${uniqueKw}${descKw}INDEX ${idx.name} ON ${table.name} (${idx.columns.join(', ')});`);
    if (!idx.active) {
      lines.push(`ALTER INDEX ${idx.name} INACTIVE;`);
    }
  }

  if (table.description) {
    lines.push(`COMMENT ON TABLE ${table.name} IS ${formatSqlLiteral(table.description)};`);
  }

  if (db) {
    const triggers = db.triggers.filter((t) => t.tableName === table.name);
    if (triggers.length > 0) {
      lines.push('', 'SET TERM ^ ;');
      for (const trg of triggers) {
        lines.push(generateTriggerDDL(trg, true));
      }
      lines.push('SET TERM ; ^');
    }
    const grants = db.grants.filter((g) => g.objectType === 'TABLE' && g.objectName === table.name);
    for (const g of grants) {
      const opt = g.withGrantOption ? ' WITH GRANT OPTION' : '';
      lines.push(`GRANT ${g.privileges.join(', ')} ON ${table.name} TO ${g.grantee}${opt};`);
    }
  }

  return lines.join('\n');
}

export function generateViewDDL(view: ViewDef): string {
  const cols = view.columns.length > 0 ? ` (\n  ${view.columns.join(',\n  ')}\n)` : '';
  const lines = [`CREATE OR ALTER VIEW ${view.name}${cols}\nAS\n${view.sql.trim()};`];
  if (view.description) {
    lines.push(`COMMENT ON VIEW ${view.name} IS ${formatSqlLiteral(view.description)};`);
  }
  return lines.join('\n');
}

function normalizeBodySource(body: string | undefined): string {
  return String(body || '')
    .trim()
    .replace(/^AS\b\s*/i, '');
}

export function generateProcedureDDL(proc: ProcedureDef, omitSetTerm = false): string {
  const inParams = proc.params.filter((p) => p.direction === 'IN');
  const outParams = proc.params.filter((p) => p.direction === 'OUT');

  let header = `CREATE OR ALTER PROCEDURE ${proc.name}`;
  if (inParams.length > 0) {
    header += ` (\n${inParams
      .map((p) => `  ${p.name} ${p.dataType}${p.defaultValue ? ` = ${p.defaultValue}` : ''}`)
      .join(',\n')}\n)`;
  }
  if (outParams.length > 0) {
    header += `\nRETURNS (\n${outParams.map((p) => `  ${p.name} ${p.dataType}`).join(',\n')}\n)`;
  }
  const core = `${header}\nAS\n${normalizeBodySource(proc.body)}^`;
  if (omitSetTerm) return core;
  return `SET TERM ^ ;\n\n${core}\n\nSET TERM ; ^`;
}

export function generateTriggerDDL(trg: TriggerDef, omitSetTerm = false): string {
  const state = trg.active ? 'ACTIVE' : 'INACTIVE';
  const target = trg.tableName ? ` FOR ${trg.tableName}` : '';
  const timingSpec =
    trg.timing === 'ON'
      ? `ON ${trg.events.join(' OR ')}`
      : `${trg.timing} ${trg.events.join(' OR ')}`;
  const core = `CREATE OR ALTER TRIGGER ${trg.name}${target}\n${state} ${timingSpec} POSITION ${trg.position}\nAS\n${normalizeBodySource(trg.body)}^`;
  if (omitSetTerm) return core;
  return `SET TERM ^ ;\n\n${core}\n\nSET TERM ; ^`;
}

export function generateFunctionDDL(fn: FunctionDef): string {
  if (fn.kind === 'UDF') {
    const paramTypes = fn.params.map((p) => p.dataType).join(', ');
    return `DECLARE EXTERNAL FUNCTION ${fn.name}\n  ${paramTypes}\nRETURNS ${fn.returnType}\nENTRY_POINT '${fn.entryPoint || fn.name}' MODULE_NAME '${fn.moduleName || 'ib_udf'}';`;
  }
  const params = fn.params.map((p) => `  ${p.name} ${p.dataType}`).join(',\n');
  return `SET TERM ^ ;\n\nCREATE OR ALTER FUNCTION ${fn.name} (\n${params}\n)\nRETURNS ${fn.returnType}\nAS\n${normalizeBodySource(fn.body || 'BEGIN\n  RETURN NULL;\nEND')}^\n\nSET TERM ; ^`;
}

export function generatePackageDDL(pkg: PackageDef): string {
  return `SET TERM ^ ;\n\n${pkg.header.trim()}^\n\n${pkg.body.trim()}^\n\nSET TERM ; ^`;
}

export function generateRoleDDL(role: RoleDef): string {
  return `CREATE ROLE ${role.name};`;
}

export interface ExtractMetadataOptions {
  includeHeader: boolean;
  includeDomains: boolean;
  includeGenerators: boolean;
  includeExceptions: boolean;
  includeTables: boolean;
  includeViews: boolean;
  includeProcedures: boolean;
  includeTriggers: boolean;
  includeFunctions: boolean;
  includePackages: boolean;
  includeRoles: boolean;
  includeGrants: boolean;
  includeData: boolean;
  selectedTables?: string[];
}

export function extractDatabaseMetadata(
  db: FirebirdDatabase,
  options: ExtractMetadataOptions
): string {
  const sections: string[] = [];

  if (options.includeHeader) {
    sections.push(
      `/* =========================================================================`,
      ` * Extração Completa de Metadados — IBForge Studio`,
      ` * Banco: ${db.alias} (${db.filePath})`,
      ` * Servidor: ${db.serverVersion} | ODS ${db.odsVersion}`,
      ` * Dialect: ${db.dialect} | Charset: ${db.charset} | Page Size: ${db.pageSize}`,
      ` * ========================================================================= */`,
      `SET SQL DIALECT ${db.dialect};`,
      `SET NAMES ${db.charset};`,
      `CREATE DATABASE '${db.server}/${db.port}:${db.filePath}'`,
      `  USER '${db.username}' PASSWORD 'masterkey'`,
      `  PAGE_SIZE ${db.pageSize}`,
      `  DEFAULT CHARACTER SET ${db.charset};`,
      ''
    );
  }

  if (options.includeRoles && db.roles.length > 0) {
    sections.push('/* --- ROLES --- */');
    for (const r of db.roles) {
      if (r.name !== 'RDB$ADMIN') sections.push(generateRoleDDL(r));
    }
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeDomains && db.domains.length > 0) {
    sections.push('/* --- DOMÍNIOS --- */');
    for (const d of db.domains) sections.push(generateDomainDDL(d));
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeGenerators && db.generators.length > 0) {
    sections.push('/* --- GENERATORS / SEQUENCES --- */');
    for (const g of db.generators) sections.push(generateGeneratorDDL(g));
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeExceptions && db.exceptions.length > 0) {
    sections.push('/* --- EXCEPTIONS --- */');
    for (const e of db.exceptions) sections.push(generateExceptionDDL(e));
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeFunctions && db.functions.length > 0) {
    sections.push('/* --- FUNÇÕES & UDFs --- */');
    for (const f of db.functions) sections.push(generateFunctionDDL(f));
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeTables && db.tables.length > 0) {
    sections.push('/* --- TABELAS, CONSTRAINTS & ÍNDICES --- */');
    const tablesToExport = options.selectedTables
      ? db.tables.filter((t) => options.selectedTables!.includes(t.name))
      : db.tables;
    for (const t of tablesToExport) {
      sections.push(generateTableDDL(t));
      sections.push('');
    }
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeViews && db.views.length > 0) {
    sections.push('/* --- VIEWS --- */');
    for (const v of db.views) {
      sections.push(generateViewDDL(v), '');
    }
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeProcedures && db.procedures.length > 0) {
    sections.push('/* --- STORED PROCEDURES --- */', 'SET TERM ^ ;');
    for (const p of db.procedures) {
      sections.push(generateProcedureDDL(p, true), '');
    }
    sections.push('SET TERM ; ^', 'COMMIT WORK;', '');
  }

  if (options.includePackages && db.packages.length > 0) {
    sections.push('/* --- PACKAGES --- */');
    for (const pkg of db.packages) {
      sections.push(generatePackageDDL(pkg), '');
    }
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeTriggers && db.triggers.length > 0) {
    sections.push('/* --- TRIGGERS --- */', 'SET TERM ^ ;');
    for (const trg of db.triggers) {
      sections.push(generateTriggerDDL(trg, true), '');
    }
    sections.push('SET TERM ; ^', 'COMMIT WORK;', '');
  }

  if (options.includeData && db.tables.length > 0) {
    sections.push('/* --- DADOS (INSERT STATEMENTS) --- */');
    const tablesToExport = options.selectedTables
      ? db.tables.filter((t) => options.selectedTables!.includes(t.name))
      : db.tables;
    for (const t of tablesToExport) {
      if (t.rows.length === 0) continue;
      const colNames = t.columns.map((c) => c.name);
      for (const row of t.rows) {
        const vals = t.columns.map((c) => toFirebirdSqlLiteral(row[c.name] ?? null, c.dataType));
        sections.push(`INSERT INTO ${t.name} (${colNames.join(', ')}) VALUES (${vals.join(', ')});`);
      }
      sections.push('');
    }
    sections.push('COMMIT WORK;', '');
  }

  if (options.includeGrants && db.grants.length > 0) {
    sections.push('/* --- PERMISSÕES (GRANTS) --- */');
    for (const g of db.grants) {
      const opt = g.withGrantOption ? ' WITH GRANT OPTION' : '';
      const targetKw = g.objectType === 'PROCEDURE' ? 'PROCEDURE ' : '';
      sections.push(`GRANT ${g.privileges.join(', ')} ON ${targetKw}${g.objectName} TO ${g.grantee}${opt};`);
    }
    sections.push('COMMIT WORK;');
  }

  return sections.join('\n');
}

export function getTableDependencies(db: FirebirdDatabase, tableName: string) {
  const upper = tableName.toUpperCase();
  const table = db.tables.find((t) => t.name.toUpperCase() === upper);

  const dependsOn: { type: string; name: string; relation: string }[] = [];
  const dependedBy: { type: string; name: string; relation: string }[] = [];

  if (table) {
    for (const col of table.columns) {
      if (col.domain) {
        if (!dependsOn.some((d) => d.type === 'DOMAIN' && d.name === col.domain)) {
          dependsOn.push({ type: 'DOMAIN', name: col.domain, relation: `Coluna ${col.name}` });
        }
      }
    }
    for (const con of table.constraints) {
      if (con.type === 'FOREIGN KEY' && con.refTable) {
        dependsOn.push({
          type: 'TABLE',
          name: con.refTable,
          relation: `FK ${con.name} (${con.columns.join(', ')})`,
        });
      }
    }
  }

  for (const t of db.tables) {
    if (t.name.toUpperCase() === upper) continue;
    for (const con of t.constraints) {
      if (con.type === 'FOREIGN KEY' && con.refTable?.toUpperCase() === upper) {
        dependedBy.push({ type: 'TABLE', name: t.name, relation: `FK ${con.name}` });
      }
    }
  }

  const regex = new RegExp(`\\b${upper}\\b`, 'i');
  for (const v of db.views) {
    if (regex.test(v.sql)) dependedBy.push({ type: 'VIEW', name: v.name, relation: 'Consulta SELECT' });
  }
  for (const p of db.procedures) {
    if (regex.test(p.body)) dependedBy.push({ type: 'PROCEDURE', name: p.name, relation: 'Código PSQL' });
  }
  for (const trg of db.triggers) {
    if (trg.tableName?.toUpperCase() === upper || regex.test(trg.body)) {
      dependedBy.push({
        type: 'TRIGGER',
        name: trg.name,
        relation: trg.tableName?.toUpperCase() === upper ? `${trg.timing} ${trg.events.join('/')}` : 'Referência PSQL',
      });
    }
  }

  return { dependsOn, dependedBy };
}
