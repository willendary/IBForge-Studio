import {
  FirebirdDatabase,
  RowRecord,
  SqlHistoryItem,
  SqlValue,
  TableDef,
} from './types';
import {
  generateDomainDDL,
  generateExceptionDDL,
  generateFunctionDDL,
  generateGeneratorDDL,
  generateProcedureDDL,
  generateTableDDL,
  generateTriggerDDL,
  generateViewDDL,
} from './ddlGenerator';
import { executeSql } from './sqlEngine';

// 1. SQL & PSQL FORMATTER
const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'JOIN', 'ON',
  'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'FIRST', 'SKIP', 'ROWS', 'TO', 'DISTINCT',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'MERGE', 'USING', 'MATCHED',
  'CREATE', 'ALTER', 'OR', 'DROP', 'RECREATE', 'TABLE', 'VIEW', 'TRIGGER', 'PROCEDURE',
  'FUNCTION', 'DOMAIN', 'GENERATOR', 'SEQUENCE', 'EXCEPTION', 'INDEX', 'UNIQUE', 'ACTIVE',
  'INACTIVE', 'BEFORE', 'AFTER', 'AS', 'BEGIN', 'END', 'IF', 'THEN', 'ELSE', 'WHILE', 'DO',
  'FOR', 'SUSPEND', 'EXIT', 'DECLARE', 'VARIABLE', 'RETURNS', 'RETURN', 'EXECUTE', 'BLOCK',
  'STATEMENT', 'AND', 'NOT', 'NULL', 'IS', 'IN', 'BETWEEN', 'LIKE', 'CONTAINING', 'STARTING',
  'WITH', 'COALESCE', 'CAST', 'CASE', 'WHEN', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'UNION', 'ALL',
  'COMMIT', 'ROLLBACK', 'WORK', 'GRANT', 'REVOKE', 'PRIMARY', 'FOREIGN', 'KEY', 'REFERENCES',
]);

export function formatFirebirdSql(sql: string, options: { uppercaseKeywords?: boolean; indentSpaces?: number } = {}): string {
  const upper = options.uppercaseKeywords !== false;
  const indentUnit = ' '.repeat(options.indentSpaces ?? 2);

  // Preserve string literals while normalizing whitespace
  const literals: string[] = [];
  const placeholderSql = sql.replace(/'(?:''|[^'])*'/g, (match) => {
    const idx = literals.length;
    literals.push(match);
    return `__LIT_${idx}__`;
  });

  // Normalize keyword casing
  const cased = placeholderSql.replace(/\b([A-Za-z_][A-Za-z0-9_$]*)\b/g, (word) => {
    const up = word.toUpperCase();
    if (SQL_KEYWORDS.has(up)) {
      return upper ? up : up.toLowerCase();
    }
    return word;
  });

  // Break major clauses onto clean lines
  let formatted = cased
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*,\s*/g, ',\n' + indentUnit)
    .replace(/\s+\b(FROM|WHERE|GROUP BY|HAVING|ORDER BY|LEFT JOIN|RIGHT JOIN|INNER JOIN|FULL JOIN|JOIN|UNION ALL|UNION|SET|VALUES|INTO)\b/gi, '\n$1')
    .replace(/\b(SELECT(?:\s+DISTINCT)?(?:\s+FIRST\s+\d+)?(?:\s+SKIP\s+\d+)?)\s+/gi, '$1\n' + indentUnit)
    .replace(/\s+\b(AND|OR)\b\s+/gi, '\n' + indentUnit + '$1 ')
    .replace(/\bBEGIN\b/gi, (m) => `${m}\n`)
    .replace(/\bEND\b/gi, (m) => `\n${m}`);

  // Clean indentation for BEGIN...END PSQL blocks
  const rawLines = formatted
    .split('\n')
    .map((l) => l.trim())
    .filter((l, i, arr) => l.length > 0 || (i > 0 && arr[i - 1].length > 0));

  let depth = 0;
  const outLines: string[] = [];
  for (const line of rawLines) {
    const up = line.toUpperCase();
    if (/^END\b/.test(up) && depth > 0) depth--;
    const isClause = /^(SELECT|FROM|WHERE|GROUP BY|HAVING|ORDER BY|LEFT JOIN|RIGHT JOIN|INNER JOIN|FULL JOIN|JOIN|UNION|INSERT|UPDATE|SET|VALUES|DELETE|CREATE|ALTER|EXECUTE|BEGIN|END)\b/.test(up);
    const pad = indentUnit.repeat(depth + (isClause ? 0 : 1));
    outLines.push(`${pad}${line}`);
    if (/\bBEGIN\b$/.test(up)) depth++;
  }

  let finalSql = outLines.join('\n').trim();
  literals.forEach((lit, idx) => {
    finalSql = finalSql.replace(`__LIT_${idx}__`, lit);
  });
  return finalSql;
}

// 2. CONTEXT-AWARE ALIAS AUTOCOMPLETE
export function getContextSuggestions(db: FirebirdDatabase, sql: string): string[] {
  // Parse table aliases: FROM CLIENTES c, JOIN PEDIDOS p, FROM CLIENTES AS cli
  const aliasMap = new Map<string, TableDef>();
  const tableRegex = /\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_$]*)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_$]*))?/gi;
  let m: RegExpExecArray | null;
  while ((m = tableRegex.exec(sql)) !== null) {
    const tblName = m[1].toUpperCase();
    const alias = (m[2] || m[1]).toUpperCase();
    const tbl = db.tables.find((t) => t.name.toUpperCase() === tblName);
    if (tbl) {
      if (!SQL_KEYWORDS.has(alias)) {
        aliasMap.set(alias, tbl);
      }
      aliasMap.set(tbl.name.toUpperCase(), tbl);
    }
  }

  // Check if SQL ends with "alias." or "alias.partial"
  const tailMatch = sql.match(/([A-Za-z_][A-Za-z0-9_$]*)\.([A-Za-z0-9_$]*)$/);
  if (tailMatch) {
    const prefix = tailMatch[1].toUpperCase();
    const partial = tailMatch[2].toUpperCase();
    const tbl = aliasMap.get(prefix);
    if (tbl) {
      return tbl.columns
        .filter((c) => !partial || c.name.toUpperCase().startsWith(partial))
        .map((c) => `${tailMatch[1]}.${c.name}`);
    }
  }

  // Otherwise show columns of referenced tables + tables + useful Firebird clauses
  const referencedCols: string[] = [];
  aliasMap.forEach((tbl, alias) => {
    if (alias !== tbl.name.toUpperCase()) {
      tbl.columns.slice(0, 3).forEach((c) => referencedCols.push(`${alias.toLowerCase()}.${c.name}`));
    }
  });

  const base = [
    ...referencedCols.slice(0, 5),
    ...db.tables.map((t) => t.name),
    'SELECT FIRST 10',
    'WHERE',
    'ORDER BY',
    'GROUP BY',
    'CONTAINING',
    'EXECUTE BLOCK',
  ];
  return Array.from(new Set(base)).slice(0, 12);
}

// 3. PRODUCTION ENVIRONMENT SAFETY GUARD
export interface SafetyWarning {
  dangerous: boolean;
  severity: 'HIGH' | 'CRITICAL';
  reason: string;
}

export function analyzeSqlSafety(db: FirebirdDatabase, sql: string): SafetyWarning {
  if ((db.environment || 'DESENVOLVIMENTO') !== 'PRODUCAO') {
    return { dangerous: false, severity: 'HIGH', reason: '' };
  }
  const clean = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  const up = clean.toUpperCase();

  if (/\bDROP\s+(TABLE|DATABASE|VIEW|PROCEDURE|TRIGGER|INDEX|DOMAIN)\b/.test(up)) {
    return {
      dangerous: true,
      severity: 'CRITICAL',
      reason: `Comando destrutivo DROP detectado no banco de PRODUÇÃO (${db.alias}). Esta operação pode remover objetos e dados permanentemente.`,
    };
  }
  if (/\bDELETE\s+FROM\s+[A-Z0-9_$]+/.test(up) && !/\bWHERE\b/.test(up)) {
    return {
      dangerous: true,
      severity: 'CRITICAL',
      reason: `DELETE sem cláusula WHERE detectado em PRODUÇÃO (${db.alias}). Todos os registros da tabela serão excluídos.`,
    };
  }
  if (/\bUPDATE\s+[A-Z0-9_$]+\s+SET\b/.test(up) && !/\bWHERE\b/.test(up)) {
    return {
      dangerous: true,
      severity: 'HIGH',
      reason: `UPDATE sem cláusula WHERE detectado em PRODUÇÃO (${db.alias}). Todas as linhas da tabela serão modificadas.`,
    };
  }
  return { dangerous: false, severity: 'HIGH', reason: '' };
}

// 4. PARAMETERIZED SQL & EXECUTE BLOCK SUPPORT
export function extractNamedParameters(sql: string): string[] {
  const withoutStrings = sql.replace(/'(?:''|[^'])*'/g, '');
  const matches = withoutStrings.match(/:([A-Za-z_][A-Za-z0-9_$]*)/g) || [];
  return Array.from(new Set(matches.map((m) => m.slice(1).toUpperCase())));
}

export function bindNamedParameters(sql: string, params: Record<string, string>): string {
  let bound = sql;
  for (const [key, rawVal] of Object.entries(params)) {
    const trimmed = rawVal.trim();
    const literal =
      trimmed === '' || trimmed.toUpperCase() === 'NULL'
        ? 'NULL'
        : /^-?\d+(\.\d+)?$/.test(trimmed)
        ? trimmed
        : `'${trimmed.replace(/'/g, "''")}'`;
    const re = new RegExp(`:${key}\\b`, 'gi');
    bound = bound.replace(re, literal);
  }
  return bound;
}

export function executeBlockSql(
  db: FirebirdDatabase,
  blockSql: string,
  paramValues: Record<string, string>
) {
  const bound = bindNamedParameters(blockSql, paramValues);
  // Extract first SELECT / INSERT / UPDATE / DELETE inside EXECUTE BLOCK ... BEGIN ... END
  const bodyMatch = bound.match(/\bBEGIN\b([\s\S]*)\bEND\b/i);
  const inner = bodyMatch ? bodyMatch[1] : bound;
  const stmtMatch = inner.match(/\b(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]*?;/i);
  if (stmtMatch) {
    return executeSql(db, stmtMatch[0]);
  }
  return executeSql(db, bound);
}

// 5. INDEX ADVISOR
export interface IndexRecommendation {
  id: string;
  tableName: string;
  columnName: string;
  reason: string;
  estimatedSelectivity: number;
  ddl: string;
  sourceQuery?: string;
}

export function analyzeIndexRecommendations(
  db: FirebirdDatabase,
  history: SqlHistoryItem[]
): IndexRecommendation[] {
  const recs: IndexRecommendation[] = [];
  const seen = new Set<string>();

  const hasIndexOn = (tbl: TableDef, col: string) =>
    tbl.indices.some((idx) => idx.active && idx.columns[0]?.toUpperCase() === col.toUpperCase());

  // Check Foreign Key columns & frequent filter columns without indexes
  for (const tbl of db.tables) {
    for (const col of tbl.columns) {
      const up = col.name.toUpperCase();
      const likelyFilter =
        up.endsWith('_ID') ||
        up === 'CNPJ' ||
        up === 'CPF' ||
        up === 'EMAIL' ||
        up === 'STATUS' ||
        up === 'DATA_PEDIDO' ||
        up === 'DATA_EVENTO' ||
        up === 'CODIGO';
      if (likelyFilter && !col.primaryKey && !hasIndexOn(tbl, col.name)) {
        const key = `${tbl.name}.${col.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          const distinctCount = new Set(tbl.rows.map((r) => r[col.name])).size;
          const selectivity = tbl.rows.length > 0 ? Number((1 / Math.max(1, distinctCount)).toFixed(4)) : 0.05;
          recs.push({
            id: `rec-${key}`,
            tableName: tbl.name,
            columnName: col.name,
            reason: `Coluna de filtro/chave (${col.dataType}) sem índice ativo — propensa a PLAN NATURAL.`,
            estimatedSelectivity: selectivity,
            ddl: `CREATE INDEX IDX_${tbl.name}_${col.name} ON ${tbl.name} (${col.name});`,
          });
        }
      }
    }
  }

  // Also scan SQL History WHERE clauses for unindexed columns
  for (const item of history.slice(0, 20)) {
    const whereMatch = item.sql.match(/\bWHERE\s+([A-Za-z0-9_$.]+)\s*(=|>|<|CONTAINING|STARTING)/i);
    if (!whereMatch) continue;
    const rawCol = whereMatch[1].includes('.') ? whereMatch[1].split('.')[1] : whereMatch[1];
    for (const tbl of db.tables) {
      if (item.sql.toUpperCase().includes(tbl.name.toUpperCase())) {
        const col = tbl.columns.find((c) => c.name.toUpperCase() === rawCol.toUpperCase());
        if (col && !col.primaryKey && !hasIndexOn(tbl, col.name)) {
          const key = `${tbl.name}.${col.name}`;
          if (!seen.has(key)) {
            seen.add(key);
            recs.push({
              id: `rec-hist-${key}`,
              tableName: tbl.name,
              columnName: col.name,
              reason: `Detectado filtro WHERE em histórico SQL causando leitura sequencial (NATURAL).`,
              estimatedSelectivity: 0.125,
              ddl: `CREATE INDEX IDX_${tbl.name}_${col.name} ON ${tbl.name} (${col.name});`,
              sourceQuery: item.sql.slice(0, 90),
            });
          }
        }
      }
    }
  }

  return recs;
}

// 6. FRAGMENTATION & GSTAT -D -R ANALYZER
export interface TableFragmentationStat {
  tableName: string;
  rowCount: number;
  dataPages: number;
  avgRecordBytes: number;
  fillPercent: number;
  backversions: number;
  maxBtreeDepth: number;
  healthStatus: 'SAUDAVEL' | 'ATENCAO' | 'CRITICO';
}

export function computeTableFragmentation(db: FirebirdDatabase): TableFragmentationStat[] {
  return db.tables.map((t, idx) => {
    const rowCount = t.rows.length;
    const avgRecordBytes = Math.max(
      48,
      t.columns.reduce((acc, c) => acc + (c.dataType.includes('VARCHAR') ? 44 : c.dataType.includes('BLOB') ? 96 : 16), 0)
    );
    const usablePage = Math.max(1024, db.pageSize - 256);
    const dataPages = Math.max(1, Math.ceil((rowCount * avgRecordBytes) / usablePage) + (idx % 3 === 0 ? 1 : 0));
    const fillPercent = Math.min(96, Math.max(42, Math.round(((rowCount * avgRecordBytes) / (dataPages * usablePage)) * 100) + 52));
    const backversions = (t.name === 'PEDIDOS' || t.name === 'AUDITORIA_LOG') ? rowCount * 2 + 4 : Math.max(0, Math.floor(rowCount / 3));
    const maxBtreeDepth = rowCount > 1000 ? 3 : rowCount > 50 ? 2 : 1;
    const healthStatus = backversions > 15 || fillPercent < 55 ? 'ATENCAO' : 'SAUDAVEL';

    return {
      tableName: t.name,
      rowCount,
      dataPages,
      avgRecordBytes,
      fillPercent,
      backversions,
      maxBtreeDepth,
      healthStatus,
    };
  });
}

// 7. GLOBAL DATA SEARCH
export interface GlobalDataMatch {
  tableName: string;
  rowIndex: number;
  columnName: string;
  value: string;
  pkSummary: string;
}

export function searchDatabaseData(db: FirebirdDatabase, query: string, limit = 150): GlobalDataMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const results: GlobalDataMatch[] = [];
  for (const tbl of db.tables) {
    const pkCols = tbl.columns.filter((c) => c.primaryKey).map((c) => c.name);
    for (let rIdx = 0; rIdx < tbl.rows.length; rIdx++) {
      const row = tbl.rows[rIdx];
      const pkSummary =
        pkCols.length > 0
          ? pkCols.map((c) => `${c}=${row[c] ?? 'NULL'}`).join(', ')
          : `Linha #${rIdx + 1}`;
      for (const col of tbl.columns) {
        const val = row[col.name];
        if (val !== null && val !== undefined && String(val).toLowerCase().includes(q)) {
          results.push({
            tableName: tbl.name,
            rowIndex: rIdx,
            columnName: col.name,
            value: String(val),
            pkSummary,
          });
          if (results.length >= limit) return results;
        }
      }
    }
  }
  return results;
}

// 8. TEST DATA GENERATOR (RESPECTS PKS, FKS & DOMAINS)
const SAMPLE_COMPANIES = [
  'Indústria Bandeirante Ltda', 'Logística Mercosul S/A', 'Soluções Alpha Tech',
  'Construtora Planalto Ltda', 'Distribuidora Paulista S/A', 'Farmácia Central Brasil',
  'Agropecuária Vale Verde', 'Metalúrgica Rio Grande', 'Comercial Atlântica Ltda',
  'Transportes Serra Azul', 'Engenharia Horizonte', 'Eletrônica Sul Brasil',
];
const SAMPLE_CITIES: [string, string][] = [
  ['São Paulo', 'SP'], ['Curitiba', 'PR'], ['Belo Horizonte', 'MG'],
  ['Porto Alegre', 'RS'], ['Campinas', 'SP'], ['Goiânia', 'GO'],
  ['Florianópolis', 'SC'], ['Recife', 'PE'], ['Salvador', 'BA'],
];
const SAMPLE_PRODUCTS = [
  'Nobreak Senoidal 2200VA', 'Switch PoE 24 Portas', 'SSD NVMe Enterprise 2TB',
  'Leitor Biométrico USB', 'Impressora Térmica Cupom', 'Rack 19 Polegadas 24U',
  'Firewall Hardware Dual-WAN', 'Monitor Ultrawide 29"', 'Estabilizador Industrial 5kVA',
];

export function generateTestRows(db: FirebirdDatabase, tableName: string, count: number): RowRecord[] {
  const tbl = db.tables.find((t) => t.name.toUpperCase() === tableName.toUpperCase());
  if (!tbl) return [];

  const safeCount = Math.max(1, Math.min(500, count));
  const existingMaxId = tbl.rows.reduce((max, r) => {
    const idVal = Number(r.ID ?? r[tbl.columns[0]?.name] ?? 0);
    return Number.isFinite(idVal) && idVal > max ? idVal : max;
  }, 0);

  const fkLookup = new Map<string, SqlValue[]>();
  for (const c of tbl.constraints) {
    if (c.type === 'FOREIGN KEY' && c.refTable && c.refColumns?.[0] && c.columns[0]) {
      const parent = db.tables.find((pt) => pt.name.toUpperCase() === c.refTable!.toUpperCase());
      if (parent && parent.rows.length > 0) {
        fkLookup.set(
          c.columns[0].toUpperCase(),
          parent.rows.map((r) => r[c.refColumns![0]]).filter((v) => v !== null && v !== undefined)
        );
      }
    }
  }

  const generated: RowRecord[] = [];
  for (let i = 1; i <= safeCount; i++) {
    const nextId = existingMaxId + i;
    const row: RowRecord = {};
    const cityPair = SAMPLE_CITIES[(nextId - 1) % SAMPLE_CITIES.length];
    const company = SAMPLE_COMPANIES[(nextId - 1) % SAMPLE_COMPANIES.length];

    for (const col of tbl.columns) {
      const up = col.name.toUpperCase();
      const dt = col.dataType.toUpperCase();
      const fkValues = fkLookup.get(up);

      if (col.primaryKey && (dt.includes('INT') || col.domain === 'DM_ID')) {
        row[col.name] = nextId;
      } else if (fkValues && fkValues.length > 0) {
        row[col.name] = fkValues[(i - 1) % fkValues.length];
      } else if (up.includes('CNPJ')) {
        const n1 = String(10 + (nextId % 89)).padStart(2, '0');
        const n2 = String(100 + ((nextId * 37) % 899)).padStart(3, '0');
        const n3 = String(100 + ((nextId * 71) % 899)).padStart(3, '0');
        const dv = String(10 + ((nextId * 13) % 89)).padStart(2, '0');
        row[col.name] = `${n1}.${n2}.${n3}/0001-${dv}`;
      } else if (up.includes('EMAIL')) {
        row[col.name] = `contato${nextId}@empresa${nextId}.com.br`;
      } else if (up === 'CIDADE') {
        row[col.name] = cityPair[0];
      } else if (up === 'UF') {
        row[col.name] = cityPair[1];
      } else if (up === 'ATIVO') {
        row[col.name] = 'S';
      } else if (up === 'STATUS') {
        row[col.name] = ['FATURADO', 'APROVADO', 'ABERTO'][nextId % 3];
      } else if (up === 'OPERACAO') {
        row[col.name] = ['INSERT', 'UPDATE', 'AUDIT'][nextId % 3];
      } else if (up === 'CODIGO') {
        row[col.name] = `PRD-${String(nextId).padStart(4, '0')}`;
      } else if (up === 'DESCRICAO') {
        row[col.name] = `${SAMPLE_PRODUCTS[(nextId - 1) % SAMPLE_PRODUCTS.length]} #${nextId}`;
      } else if (up === 'NOME' || up === 'VENDEDOR') {
        row[col.name] = `${company} #${nextId}`;
      } else if (up.includes('PRECO') || up.includes('VALOR') || up.includes('LIMITE') || up.includes('SUBTOTAL') || dt.includes('NUMERIC') || dt.includes('DECIMAL')) {
        row[col.name] = Number((150 + ((nextId * 137.45) % 9850)).toFixed(2));
      } else if (dt.includes('TIMESTAMP') || up.includes('CRIADO_EM') || up.includes('DATA_EVENTO')) {
        const day = String(1 + (nextId % 27)).padStart(2, '0');
        row[col.name] = `2026-11-${day} 10:${String(nextId % 59).padStart(2, '0')}:00`;
      } else if (dt.includes('DATE') || up.includes('DATA')) {
        const day = String(1 + (nextId % 27)).padStart(2, '0');
        row[col.name] = `2026-11-${day}`;
      } else if (dt.includes('INT')) {
        row[col.name] = 1 + (nextId % 50);
      } else if (dt.includes('CHAR(1)')) {
        row[col.name] = 'S';
      } else {
        row[col.name] = `Registro gerado #${nextId}`;
      }
    }
    generated.push(row);
  }
  return generated;
}

// 9. LINE-BY-LINE VISUAL DIFF FOR VERSION HISTORY
export interface DiffLine {
  type: 'equal' | 'added' | 'removed';
  oldLine?: number;
  newLine?: number;
  text: string;
}

export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.replace(/\r\n/g, '\n').split('\n');
  const b = newText.replace(/\r\n/g, '\n').split('\n');
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;

  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ type: 'equal', oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || !a.slice(i + 1, i + 5).includes(b[j]))) {
      out.push({ type: 'added', newLine: j + 1, text: b[j] });
      j++;
    } else if (i < a.length) {
      out.push({ type: 'removed', oldLine: i + 1, text: a[i] });
      i++;
    }
  }
  return out;
}

// 10. TECHNICAL DOCUMENTATION & GIT-PER-OBJECT EXPORT
export function generateDatabaseDocMarkdown(db: FirebirdDatabase): string {
  const lines: string[] = [
    `# Documentação Técnica — ${db.alias}`,
    '',
    `- **Servidor**: \`${db.server}:${db.port}\` (\`${db.filePath}\`)`,
    `- **Ambiente**: ${db.environment || 'DESENVOLVIMENTO'}`,
    `- **Versão Firebird**: ${db.serverVersion} · ODS ${db.odsVersion} · Dialect ${db.dialect} · ${db.charset}`,
    `- **Page Size**: ${db.pageSize} bytes · Sweep Interval: ${db.sweepInterval}`,
    '',
    `## Domínios (${db.domains.length})`,
    '| Domínio | Tipo | NOT NULL | Check / Default |',
    '|---|---|---|---|',
    ...db.domains.map((d) => `| \`${d.name}\` | \`${d.dataType}\` | ${d.notNull ? 'Sim' : 'Não'} | ${d.checkConstraint || d.defaultValue || '-'} |`),
    '',
    `## Tabelas (${db.tables.length})`,
  ];

  for (const t of db.tables) {
    lines.push(`### ${t.name} (${t.rows.length} registros)`);
    if (t.description) lines.push(`> ${t.description}`);
    lines.push('| Coluna | Tipo / Domínio | NOT NULL | PK |');
    lines.push('|---|---|---|---|');
    for (const c of t.columns) {
      lines.push(`| \`${c.name}\` | \`${c.domain ? `${c.domain} (${c.dataType})` : c.dataType}\` | ${c.notNull ? 'Sim' : 'Não'} | ${c.primaryKey ? 'PK' : '-'} |`);
    }
    if (t.constraints.length > 0) {
      lines.push('');
      lines.push('**Restrições**: ' + t.constraints.map((cn) => `\`${cn.name}\` (${cn.type})`).join(', '));
    }
    lines.push('');
  }

  lines.push(`## Views (${db.views.length})`);
  db.views.forEach((v) => lines.push(`- **${v.name}**: colunas \`${v.columns.join(', ')}\``));
  lines.push('');
  lines.push(`## Stored Procedures (${db.procedures.length})`);
  db.procedures.forEach((p) =>
    lines.push(`- **${p.name}** (${p.params.map((pm) => `${pm.direction} ${pm.name} ${pm.dataType}`).join(', ')})`)
  );
  lines.push('');
  lines.push(`## Triggers (${db.triggers.length})`);
  db.triggers.forEach((tr) =>
    lines.push(`- **${tr.name}** (${tr.timing} ${tr.events.join('/')} ON ${tr.tableName || 'DATABASE'} · ${tr.active ? 'Ativa' : 'Inativa'})`)
  );

  return lines.join('\n');
}

export function generateDatabaseDocHtml(db: FirebirdDatabase): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const tablesHtml = db.tables
    .map(
      (t) => `
      <section>
        <h3>${esc(t.name)} <small>(${t.rows.length} registros)</small></h3>
        <table>
          <thead><tr><th>Coluna</th><th>Domínio</th><th>Tipo</th><th>NOT NULL</th><th>PK</th></tr></thead>
          <tbody>
            ${t.columns
              .map(
                (c) =>
                  `<tr><td><code>${esc(c.name)}</code></td><td>${esc(c.domain || '-')}</td><td><code>${esc(c.dataType)}</code></td><td>${c.notNull ? 'Sim' : 'Não'}</td><td>${c.primaryKey ? 'PK' : ''}</td></tr>`
              )
              .join('')}
          </tbody>
        </table>
      </section>`
    )
    .join('\n');

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Documentação ${esc(db.alias)}</title><style>body{font-family:system-ui,sans-serif;max-width:1000px;margin:32px auto;padding:0 20px;color:#0f172a}h1,h2,h3{color:#1e3a8a}table{width:100%;border-collapse:collapse;margin:12px 0 24px}th,td{border:1px solid #cbd5e1;padding:6px 10px;text-align:left;font-size:13px}th{background:#f1f5f9}code{background:#f8fafc;padding:1px 4px;border-radius:3px}</style></head><body><h1>Documentação Técnica — ${esc(db.alias)}</h1><p><strong>Servidor:</strong> ${esc(db.server)}:${db.port} · <strong>ODS:</strong> ${esc(db.odsVersion)} · <strong>Dialect:</strong> ${db.dialect} · <strong>Charset:</strong> ${esc(db.charset)}</p><h2>Tabelas (${db.tables.length})</h2>${tablesHtml}</body></html>`;
}

export interface GitObjectFile {
  path: string;
  objectType: string;
  objectName: string;
  content: string;
}

export function generateGitObjectBundle(db: FirebirdDatabase): GitObjectFile[] {
  const files: GitObjectFile[] = [];
  db.domains.forEach((d) =>
    files.push({ path: `metadata/domains/${d.name}.sql`, objectType: 'DOMAIN', objectName: d.name, content: generateDomainDDL(d) })
  );
  db.generators.forEach((g) =>
    files.push({ path: `metadata/generators/${g.name}.sql`, objectType: 'GENERATOR', objectName: g.name, content: generateGeneratorDDL(g) })
  );
  db.exceptions.forEach((e) =>
    files.push({ path: `metadata/exceptions/${e.name}.sql`, objectType: 'EXCEPTION', objectName: e.name, content: generateExceptionDDL(e) })
  );
  db.tables.forEach((t) =>
    files.push({ path: `metadata/tables/${t.name}.sql`, objectType: 'TABLE', objectName: t.name, content: generateTableDDL(t, db) })
  );
  db.views.forEach((v) =>
    files.push({ path: `metadata/views/${v.name}.sql`, objectType: 'VIEW', objectName: v.name, content: generateViewDDL(v) })
  );
  db.procedures.forEach((p) =>
    files.push({ path: `metadata/procedures/${p.name}.sql`, objectType: 'PROCEDURE', objectName: p.name, content: generateProcedureDDL(p) })
  );
  db.triggers.forEach((tr) =>
    files.push({ path: `metadata/triggers/${tr.name}.sql`, objectType: 'TRIGGER', objectName: tr.name, content: generateTriggerDDL(tr) })
  );
  db.functions.forEach((f) =>
    files.push({ path: `metadata/functions/${f.name}.sql`, objectType: 'FUNCTION', objectName: f.name, content: generateFunctionDDL(f) })
  );
  return files;
}

// 11. SAFE COLUMN REFACTORING PLANNER
export interface RefactorImpact {
  objectType: string;
  objectName: string;
  detail: string;
}

export function planColumnRename(
  db: FirebirdDatabase,
  tableName: string,
  oldCol: string,
  newCol: string
): { impacts: RefactorImpact[]; migrationSql: string } {
  const impacts: RefactorImpact[] = [];
  const upOld = oldCol.toUpperCase();
  const upNew = newCol.toUpperCase().replace(/[^A-Z0-9_$]/g, '');
  const tbl = db.tables.find((t) => t.name.toUpperCase() === tableName.toUpperCase());

  if (tbl) {
    tbl.constraints.forEach((c) => {
      if (c.columns.some((col) => col.toUpperCase() === upOld)) {
        impacts.push({ objectType: 'CONSTRAINT', objectName: c.name, detail: `${c.type} na tabela ${tbl.name}` });
      }
    });
    tbl.indices.forEach((idx) => {
      if (idx.columns.some((col) => col.toUpperCase() === upOld)) {
        impacts.push({ objectType: 'INDEX', objectName: idx.name, detail: `Índice em ${tbl.name}` });
      }
    });
  }
  db.views.forEach((v) => {
    if (v.sql.toUpperCase().includes(upOld)) {
      impacts.push({ objectType: 'VIEW', objectName: v.name, detail: 'Referência detectada na definição SQL da View' });
    }
  });
  db.triggers.forEach((tr) => {
    if (tr.body.toUpperCase().includes(upOld)) {
      impacts.push({ objectType: 'TRIGGER', objectName: tr.name, detail: 'Referência detectada no corpo PSQL da Trigger' });
    }
  });
  db.procedures.forEach((p) => {
    if (p.body.toUpperCase().includes(upOld)) {
      impacts.push({ objectType: 'PROCEDURE', objectName: p.name, detail: 'Referência detectada no corpo PSQL da Procedure' });
    }
  });

  const migrationSql = [
    `/* Plano Seguro de Refatoração: ${tableName}.${upOld} -> ${upNew} */`,
    `/* Objetos impactados encontrados: ${impacts.length} */`,
    `ALTER TABLE ${tableName} ALTER COLUMN ${upOld} TO ${upNew};`,
    ...impacts.map((im) => `-- REVISAR ${im.objectType} ${im.objectName}: ${im.detail}`),
    `COMMIT WORK;`,
  ].join('\n');

  return { impacts, migrationSql };
}
