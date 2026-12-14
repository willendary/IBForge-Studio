export interface SqlSnippet {
  id: string;
  trigger: string;
  title: string;
  category: 'Consultas' | 'DML' | 'PSQL' | 'Monitoramento' | 'Personalizados';
  description: string;
  body: string;
  builtIn?: boolean;
}

export const CUSTOM_SNIPPETS_STORAGE_KEY = 'ibforge_custom_snippets_v1';

export const BUILTIN_SNIPPETS: SqlSnippet[] = [
  {
    id: 'builtin-sel',
    trigger: 'sel',
    title: 'SELECT Paginado (FIRST / SKIP)',
    category: 'Consultas',
    description: 'Consulta rápida com paginação Firebird e ordenação',
    builtIn: true,
    body: `SELECT FIRST {{limite}} SKIP {{offset}}
  t.*
FROM {{tabela}} t
ORDER BY t.{{coluna_ordem}} DESC;`,
  },
  {
    id: 'builtin-join',
    trigger: 'join',
    title: 'JOIN com Agregação (GROUP BY)',
    category: 'Consultas',
    description: 'Junção entre duas tabelas com totalização',
    builtIn: true,
    body: `SELECT
  a.{{chave}},
  COUNT(b.ID) AS QTD,
  COALESCE(SUM(b.{{coluna_valor}}), 0) AS TOTAL
FROM {{tabela_pai}} a
LEFT JOIN {{tabela_filha}} b ON b.{{fk_coluna}} = a.{{chave}}
GROUP BY a.{{chave}}
ORDER BY TOTAL DESC;`,
  },
  {
    id: 'builtin-cte',
    trigger: 'cte',
    title: 'CTE (WITH ... AS)',
    category: 'Consultas',
    description: 'Expressão de tabela comum para consultas analíticas',
    builtIn: true,
    body: `WITH BASE AS (
  SELECT *
  FROM {{tabela}}
  WHERE {{condicao}}
)
SELECT FIRST 100 *
FROM BASE;`,
  },
  {
    id: 'builtin-upd-safe',
    trigger: 'upd',
    title: 'UPDATE Seguro com WHERE',
    category: 'DML',
    description: 'Atualização protegida com filtro explícito',
    builtIn: true,
    body: `UPDATE {{tabela}}
SET {{coluna}} = {{novo_valor}}
WHERE {{chave}} = {{valor_chave}};`,
  },
  {
    id: 'builtin-exec-block',
    trigger: 'blk',
    title: 'EXECUTE BLOCK Anônimo',
    category: 'PSQL',
    description: 'Bloco PSQL anônimo com retorno de colunas',
    builtIn: true,
    body: `EXECUTE BLOCK (
  P_FILTRO VARCHAR(60) = '{{valor}}'
)
RETURNS (
  ID INTEGER,
  DESCRICAO VARCHAR(120)
)
AS
BEGIN
  FOR
    SELECT FIRST 50 {{col_id}}, {{col_desc}}
    FROM {{tabela}}
    INTO :ID, :DESCRICAO
  DO
    SUSPEND;
END`,
  },
  {
    id: 'builtin-trg-bi',
    trigger: 'trgbi',
    title: 'Trigger BEFORE INSERT (Generator)',
    category: 'PSQL',
    description: 'Preenche ID automaticamente via GEN_ID',
    builtIn: true,
    body: `SET TERM ^ ;
CREATE OR ALTER TRIGGER TRG_{{tabela}}_BI
FOR {{tabela}}
ACTIVE BEFORE INSERT POSITION 0
AS
BEGIN
  IF (NEW.ID IS NULL) THEN
    NEW.ID = GEN_ID(GEN_{{tabela}}_ID, 1);
END^
SET TERM ; ^`,
  },
  {
    id: 'builtin-mon-tx',
    trigger: 'montx',
    title: 'Transações Ativas (MON$TRANSACTIONS)',
    category: 'Monitoramento',
    description: 'Lista transações abertas com usuário e IP de origem',
    builtIn: true,
    body: `SELECT
  t.MON$TRANSACTION_ID,
  t.MON$STATE,
  t.MON$TIMESTAMP,
  a.MON$USER,
  a.MON$REMOTE_ADDRESS,
  a.MON$REMOTE_PROCESS
FROM MON$TRANSACTIONS t
LEFT JOIN MON$ATTACHMENTS a ON a.MON$ATTACHMENT_ID = t.MON$ATTACHMENT_ID
ORDER BY t.MON$TRANSACTION_ID;`,
  },
  {
    id: 'builtin-rdb-cols',
    trigger: 'rdbcol',
    title: 'Buscar Coluna em Todas as Tabelas',
    category: 'Monitoramento',
    description: 'Localiza tabelas que possuem determinado nome de coluna via RDB$',
    builtIn: true,
    body: `SELECT
  TRIM(rf.RDB$RELATION_NAME) AS TABELA,
  TRIM(rf.RDB$FIELD_NAME) AS COLUNA
FROM RDB$RELATION_FIELDS rf
WHERE UPPER(rf.RDB$FIELD_NAME) CONTAINING UPPER('{{trecho_coluna}}')
ORDER BY 1, 2;`,
  },
];

export function extractSnippetPlaceholders(body: string): string[] {
  const matches = body.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g);
  const unique: string[] = [];
  for (const m of matches) {
    const key = m[1];
    if (key && !unique.includes(key)) {
      unique.push(key);
    }
  }
  return unique;
}

export function renderSnippetBody(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const replacement = values[key];
    return replacement !== undefined && replacement.trim() !== '' ? replacement : `{{${key}}}`;
  });
}

export function loadCustomSnippets(storage?: Pick<Storage, 'getItem'>): SqlSnippet[] {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return [];
    const raw = store.getItem(CUSTOM_SNIPPETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SqlSnippet =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as SqlSnippet).id === 'string' &&
              typeof (item as SqlSnippet).title === 'string' &&
              typeof (item as SqlSnippet).body === 'string'
          )
      )
      .map((item) => ({
        ...item,
        trigger: String(item.trigger || '').trim().toLowerCase(),
        category: item.category || 'Personalizados',
        description: String(item.description || ''),
        builtIn: false,
      }));
  } catch {
    return [];
  }
}

export function saveCustomSnippets(
  snippets: SqlSnippet[],
  storage?: Pick<Storage, 'setItem'>
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    const customOnly = snippets.filter((s) => !s.builtIn);
    store.setItem(CUSTOM_SNIPPETS_STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // ignore storage quota errors
  }
}

export function createCustomSnippet(input: {
  trigger: string;
  title: string;
  description?: string;
  body: string;
  category?: SqlSnippet['category'];
}): SqlSnippet {
  return {
    id: `snip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    trigger: input.trigger.trim().toLowerCase().replace(/\s+/g, '_'),
    title: input.title.trim(),
    category: input.category || 'Personalizados',
    description: (input.description || '').trim(),
    body: input.body,
    builtIn: false,
  };
}

export function filterSnippets(
  snippets: SqlSnippet[],
  query: string,
  category: 'ALL' | SqlSnippet['category'] = 'ALL'
): SqlSnippet[] {
  const q = query.trim().toLowerCase();
  return snippets.filter((s) => {
    if (category !== 'ALL' && s.category !== category) return false;
    if (!q) return true;
    return (
      s.trigger.toLowerCase().includes(q) ||
      s.title.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.body.toLowerCase().includes(q)
    );
  });
}

export function exportSnippetsJson(customSnippets: SqlSnippet[]): string {
  const payload = {
    schema: 'ibforge-snippets-v1',
    exportedAt: new Date().toISOString(),
    snippets: customSnippets
      .filter((s) => !s.builtIn)
      .map(({ id, trigger, title, category, description, body }) => ({
        id,
        trigger,
        title,
        category,
        description,
        body,
      })),
  };
  return JSON.stringify(payload, null, 2);
}

const VALID_CATEGORIES = new Set<SqlSnippet['category']>([
  'Consultas',
  'DML',
  'PSQL',
  'Monitoramento',
  'Personalizados',
]);

export function importSnippetsJson(
  rawJson: string,
  existing: SqlSnippet[]
): { snippets: SqlSnippet[]; added: number; updated: number; error?: string } {
  try {
    const parsed = JSON.parse(rawJson);
    const list: unknown[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.snippets)
        ? parsed.snippets
        : [];
    if (list.length === 0) {
      return { snippets: existing, added: 0, updated: 0, error: 'Nenhum snippet válido encontrado no JSON.' };
    }

    const next = [...existing];
    let added = 0;
    let updated = 0;

    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      const body = typeof obj.body === 'string' ? obj.body : '';
      if (!title || !body.trim()) continue;
      const trigger = String(obj.trigger || title.slice(0, 10))
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '_');
      const category: SqlSnippet['category'] =
        typeof obj.category === 'string' && VALID_CATEGORIES.has(obj.category as SqlSnippet['category'])
          ? (obj.category as SqlSnippet['category'])
          : 'Personalizados';
      const description = typeof obj.description === 'string' ? obj.description.trim() : '';

      const existingIdx = next.findIndex(
        (s) => s.trigger.toLowerCase() === trigger || s.title.toLowerCase() === title.toLowerCase()
      );
      if (existingIdx >= 0) {
        next[existingIdx] = {
          ...next[existingIdx],
          trigger,
          title,
          category,
          description,
          body,
          builtIn: false,
        };
        updated++;
      } else {
        next.unshift(
          createCustomSnippet({
            trigger,
            title,
            category,
            description,
            body,
          })
        );
        added++;
      }
    }

    return { snippets: next, added, updated };
  } catch (err) {
    return {
      snippets: existing,
      added: 0,
      updated: 0,
      error: `JSON inválido: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

