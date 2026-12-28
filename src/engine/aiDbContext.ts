import { FirebirdDatabase, QueryResult } from './types';
import { AiToolSchema } from './autoUpdater';
import {
  generateDomainDDL,
  generateFunctionDDL,
  generateProcedureDDL,
  generateTriggerDDL,
  generateViewDDL,
} from './ddlGenerator';

export interface ActiveEditorContext {
  tabId: string;
  kind: string;
  title: string;
  dbId?: string;
  objectCategory?: string;
  objectName?: string;
  tableName?: string;
  code?: string;
}

export interface ActiveWorkspaceContext {
  databases: FirebirdDatabase[];
  activeDb: FirebirdDatabase | null;
  activeEditor?: ActiveEditorContext | null;
}

export const AI_AGENT_TOOLS: AiToolSchema[] = [
  {
    type: 'function',
    function: {
      name: 'list_databases',
      description:
        'Lista os bancos de dados Firebird cadastrados no IBForge Studio, informando alias, ambiente, status de conexão, dialect e contagem de objetos.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_objects',
      description:
        'Lista objetos do banco de dados Firebird ativo (tabelas, views, procedures, triggers, generators, domínios, exceptions, funções, packages ou roles).',
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: [
              'TABLE',
              'VIEW',
              'PROCEDURE',
              'TRIGGER',
              'GENERATOR',
              'DOMAIN',
              'EXCEPTION',
              'FUNCTION',
              'PACKAGE',
              'ROLE',
            ],
            description: 'Categoria de objeto Firebird a listar.',
          },
          search: {
            type: 'string',
            description: 'Filtro opcional (substring case-insensitive) no nome do objeto.',
          },
          limit: {
            type: 'number',
            description: 'Limite máximo de itens retornados (padrão 60, máximo 150).',
          },
        },
        required: ['category'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'describe_table',
      description:
        'Obtém a estrutura detalhada de uma tabela Firebird: colunas, tipos, NOT NULL, defaults, chave primária, chaves estrangeiras, constraints, índices e triggers vinculadas.',
      parameters: {
        type: 'object',
        properties: {
          table_name: {
            type: 'string',
            description: 'Nome exato ou aproximado da tabela.',
          },
        },
        required: ['table_name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_object_source',
      description:
        'Obtém o código-fonte completo (DDL / PSQL) de uma PROCEDURE, TRIGGER, VIEW, FUNCTION ou DOMAIN do banco ativo.',
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['PROCEDURE', 'TRIGGER', 'VIEW', 'FUNCTION', 'DOMAIN'],
            description: 'Tipo do objeto.',
          },
          object_name: {
            type: 'string',
            description: 'Nome do objeto.',
          },
        },
        required: ['category', 'object_name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_relationships',
      description:
        'Analisa relacionamentos de chave estrangeira (FK) e dependências de uma tabela específica ou do banco inteiro.',
      parameters: {
        type: 'object',
        properties: {
          table_name: {
            type: 'string',
            description: 'Nome opcional da tabela foco. Se omitido, retorna mapa geral de FKs.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_select_query',
      description:
        'Executa uma consulta SQL SOMENTE LEITURA (SELECT ou WITH ... SELECT) diretamente no banco Firebird conectado e retorna colunas e linhas reais. NUNCA use esta ferramenta para INSERT, UPDATE, DELETE, CREATE, ALTER ou DROP.',
      parameters: {
        type: 'object',
        properties: {
          sql: {
            type: 'string',
            description: 'Comando SELECT válido para Firebird (use FIRST N ou ROWS N para evitar retornar milhares de linhas).',
          },
          purpose: {
            type: 'string',
            description: 'Breve explicação do objetivo da consulta.',
          },
        },
        required: ['sql'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_query_plan',
      description:
        'Analisa o plano de execução (PLAN) e performance de uma consulta SELECT no banco Firebird ativo sem alterar dados.',
      parameters: {
        type: 'object',
        properties: {
          sql: {
            type: 'string',
            description: 'Consulta SELECT a analisar.',
          },
        },
        required: ['sql'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_sql_operation',
      description:
        'Propõe qualquer comando SQL que altere dados ou estrutura (INSERT, UPDATE, DELETE, CREATE, ALTER, RECREATE, DROP, EXECUTE PROCEDURE, scripts). Esta ferramenta NÃO executa o comando — ela gera um card de confirmação explícita para o usuário aprovar ou cancelar.',
      parameters: {
        type: 'object',
        properties: {
          sql: {
            type: 'string',
            description: 'Comando SQL/PSQL exato a ser revisado e confirmado pelo usuário.',
          },
          explanation: {
            type: 'string',
            description: 'Explicação clara em Português do que o comando faz.',
          },
          impacts: {
            type: 'string',
            description: 'Possíveis impactos em dados, índices, triggers ou produção.',
          },
        },
        required: ['sql', 'explanation'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_user_options',
      description:
        'Apresenta opções clicáveis para o usuário responder uma pergunta ou tomar uma decisão dentro do chat (escolha única ou múltipla, mais campo opcional "Outro..."). Use SEMPRE que precisar de confirmação de escolha, escopo, abordagem ou próximo passo em vez de apenas listar opções em texto.',
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: 'Pergunta curta e objetiva em Português.',
          },
          context: {
            type: 'string',
            description: 'Contexto opcional curto para ajudar o usuário a decidir.',
          },
          options: {
            type: 'array',
            description: 'Lista de 2 a 6 opções clicáveis.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Identificador curto único.' },
                label: { type: 'string', description: 'Rótulo curto exibido no botão.' },
                description: { type: 'string', description: 'Descrição breve opcional.' },
                recommended: { type: 'boolean', description: 'True se for a opção recomendada.' },
              },
              required: ['label'],
            },
          },
          allow_multiple: {
            type: 'boolean',
            description: 'True se o usuário puder marcar mais de uma opção.',
          },
          allow_other: {
            type: 'boolean',
            description: 'True (padrão) para mostrar campo de resposta livre "Outro...".',
          },
        },
        required: ['question', 'options'],
      },
    },
  },
];

export function buildCompactSystemPrompt(ctx: ActiveWorkspaceContext): string {
  const activeDb = ctx.activeDb;
  const dbListSummary = ctx.databases
    .filter((d) => d.id && d.alias && d.alias !== 'Nenhum banco conectado')
    .slice(0, 20)
    .map(
      (d) =>
        `- ${d.alias} [${d.environment || 'DEV'}] (${d.connected ? 'CONECTADO' : 'desconectado'}, Dialect ${d.dialect}, ${d.tables.length} tabelas, ${d.procedures.length} procedures, ${d.triggers.length} triggers, ${d.views.length} views)`
    )
    .join('\n');

  const activeDbBlock = activeDb
    ? [
        `Banco ativo: ${activeDb.alias}`,
        `Status: ${activeDb.connected ? 'CONECTADO' : 'DESCONECTADO'}`,
        `Ambiente: ${activeDb.environment || 'DESENVOLVIMENTO'}`,
        `Servidor/Caminho: ${activeDb.server || 'localhost'}:${activeDb.port || 3050}/${activeDb.filePath || activeDb.alias}`,
        `Firebird: Dialect ${activeDb.dialect} · Charset ${activeDb.charset} · ODS ${activeDb.odsVersion || 'N/D'}`,
        `Resumo de objetos: ${activeDb.tables.length} tabelas, ${activeDb.views.length} views, ${activeDb.procedures.length} procedures, ${activeDb.triggers.length} triggers, ${activeDb.generators.length} generators, ${activeDb.domains.length} domínios.`,
      ].join('\n')
    : 'Nenhum banco de dados selecionado no momento.';

  let editorBlock = 'Nenhuma aba de código ativa.';
  if (ctx.activeEditor) {
    const snippet = ctx.activeEditor.code
      ? ctx.activeEditor.code.slice(0, 7500) + (ctx.activeEditor.code.length > 7500 ? '\n-- [código truncado]' : '')
      : '';
    editorBlock = [
      `Aba ativa: ${ctx.activeEditor.title} (tipo: ${ctx.activeEditor.kind}${
        ctx.activeEditor.objectCategory ? ` / ${ctx.activeEditor.objectCategory}` : ''
      })`,
      snippet ? `Código atualmente aberto no editor:\n\`\`\`sql\n${snippet}\n\`\`\`` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    'Você é o Assistente DBA Sênior integrado ao IBForge Studio (IDE profissional para Firebird SQL 2.5 a 5.0).',
    'Responda sempre em Português do Brasil, de forma clara, técnica, direta e profissional.',
    '',
    'REGRAS OBRIGATÓRIAS DE SEGURANÇA E CONFIABILIDADE:',
    '1. Você possui ferramentas reais conectadas ao banco de dados do aplicativo. Use-as sob demanda para inspecionar tabelas, colunas, FKs, procedures, triggers, views e executar consultas SELECT.',
    '2. NUNCA invente nomes de tabelas, colunas ou resultados. Se precisar confirmar a estrutura, chame `list_objects`, `describe_table` ou `get_object_source` antes de responder.',
    '3. Para consultar dados reais, use `execute_select_query` (somente SELECT/WITH SELECT; sempre prefira `SELECT FIRST 50 ...` em tabelas grandes).',
    '4. Para QUALQUER comando que altere dados ou estrutura (INSERT, UPDATE, DELETE, CREATE, ALTER, RECREATE, DROP, EXECUTE PROCEDURE, scripts), SEMPRE use `propose_sql_operation`. Ele abrirá um card de confirmação explícita para o usuário aprovar.',
    '5. NUNCA afirme que uma operação foi executada com sucesso antes de receber o retorno real de sucesso da ferramenta.',
    '6. Em bancos de PRODUCAO, redobre o cuidado e alerte explicitamente sobre riscos de lock, performance e impacto em dados.',
    '7. Sempre que precisar que o usuário responda uma pergunta ou escolha entre caminhos/opções, chame `ask_user_options` para renderizar botões clicáveis no chat em vez de listar opções apenas em texto.',
    '',
    'CONTEXTO ATUAL DO AMBIENTE:',
    activeDbBlock,
    '',
    dbListSummary ? `Bancos cadastrados:\n${dbListSummary}` : '',
    '',
    editorBlock,
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}

function findByNameCaseInsensitive<T extends { name: string }>(items: T[], query: string): T | undefined {
  const target = query.trim().toUpperCase();
  return (
    items.find((i) => i.name.toUpperCase() === target) ||
    items.find((i) => i.name.toUpperCase().includes(target))
  );
}

/**
 * Executes pure metadata-inspection tools locally against the active FirebirdDatabase catalog
 * (no extra round-trips needed when metadata is already loaded in IBForge Studio).
 */
export function runMetadataInspectionTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ActiveWorkspaceContext
): { handled: boolean; stepLabel: string; output?: Record<string, unknown> } {
  const db = ctx.activeDb;

  if (toolName === 'list_databases') {
    const items = ctx.databases
      .filter((d) => d.id && d.alias && d.alias !== 'Nenhum banco conectado')
      .map((d) => ({
        id: d.id,
        alias: d.alias,
        active: activeDbMatches(db, d.id),
        connected: d.connected,
        environment: d.environment || 'DESENVOLVIMENTO',
        server: d.server,
        port: d.port,
        filePath: d.filePath,
        dialect: d.dialect,
        charset: d.charset,
        counts: {
          tables: d.tables.length,
          views: d.views.length,
          procedures: d.procedures.length,
          triggers: d.triggers.length,
          generators: d.generators.length,
          domains: d.domains.length,
        },
      }));
    return {
      handled: true,
      stepLabel: 'Listando bancos de dados cadastrados',
      output: { ok: true, count: items.length, databases: items },
    };
  }

  if (!db || !db.id) {
    return {
      handled: true,
      stepLabel: `Inspecionando ${toolName}`,
      output: { ok: false, error: 'Nenhum banco de dados está selecionado no IBForge Studio.' },
    };
  }

  if (toolName === 'list_objects') {
    const category = String(args.category || 'TABLE').toUpperCase();
    const search = String(args.search || '').trim().toUpperCase();
    const limit = Math.max(1, Math.min(150, Number(args.limit) || 60));

    let names: Array<{ name: string; extra?: string }> = [];
    switch (category) {
      case 'TABLE':
        names = db.tables.map((t) => ({ name: t.name, extra: `${t.columns.length} cols` }));
        break;
      case 'VIEW':
        names = db.views.map((v) => ({ name: v.name }));
        break;
      case 'PROCEDURE':
        names = db.procedures.map((p) => ({ name: p.name, extra: `${p.params.length} params` }));
        break;
      case 'TRIGGER':
        names = db.triggers.map((t) => ({
          name: t.name,
          extra: `${t.tableName || 'DB'} ${t.timing} ${t.events.join('/')} (${t.active ? 'ACTIVE' : 'INACTIVE'})`,
        }));
        break;
      case 'GENERATOR':
        names = db.generators.map((g) => ({ name: g.name, extra: `val=${g.value}` }));
        break;
      case 'DOMAIN':
        names = db.domains.map((d) => ({ name: d.name, extra: d.dataType }));
        break;
      case 'EXCEPTION':
        names = db.exceptions.map((e) => ({ name: e.name, extra: e.message }));
        break;
      case 'FUNCTION':
        names = db.functions.map((f) => ({ name: f.name, extra: f.returnType }));
        break;
      case 'PACKAGE':
        names = db.packages.map((p) => ({ name: p.name }));
        break;
      case 'ROLE':
        names = db.roles.map((r) => ({ name: r.name }));
        break;
      default:
        return {
          handled: true,
          stepLabel: `Listando ${category}`,
          output: { ok: false, error: `Categoria desconhecida: ${category}` },
        };
    }

    const filtered = search ? names.filter((n) => n.name.toUpperCase().includes(search)) : names;
    return {
      handled: true,
      stepLabel: `Listando ${category} em ${db.alias}${search ? ` (filtro: ${search})` : ''}`,
      output: {
        ok: true,
        database: db.alias,
        connected: db.connected,
        category,
        total: filtered.length,
        truncated: filtered.length > limit,
        items: filtered.slice(0, limit),
      },
    };
  }

  if (toolName === 'describe_table') {
    const tableName = String(args.table_name || '').trim();
    const table = findByNameCaseInsensitive(db.tables, tableName);
    if (!table) {
      return {
        handled: true,
        stepLabel: `Buscando tabela ${tableName}`,
        output: {
          ok: false,
          error: `Tabela "${tableName}" não encontrada em ${db.alias}. Use list_objects(TABLE) para ver os nomes exatos.`,
        },
      };
    }
    const tableTriggers = db.triggers
      .filter((tr) => (tr.tableName || '').toUpperCase() === table.name.toUpperCase())
      .map((tr) => ({
        name: tr.name,
        timing: tr.timing,
        events: tr.events,
        active: tr.active,
        position: tr.position,
      }));
    const compactColumns = table.columns.map((c) => {
      const col: Record<string, unknown> = {
        name: c.name,
        dataType: c.dataType,
      };
      if (c.domain && c.domain !== c.dataType) col.domain = c.domain;
      if (c.notNull) col.notNull = true;
      if (c.primaryKey) col.primaryKey = true;
      if (c.defaultValue !== undefined && c.defaultValue !== null && String(c.defaultValue).trim() !== '') {
        col.defaultValue = c.defaultValue;
      }
      if (c.computedBy !== undefined && c.computedBy !== null && String(c.computedBy).trim() !== '') {
        col.computedBy = c.computedBy;
      }
      return col;
    });
    const prioritizedConstraints = [...table.constraints].sort((a, b) => {
      const rank = (t?: string) => (t === 'PRIMARY KEY' ? 0 : t === 'FOREIGN KEY' ? 1 : t === 'UNIQUE' ? 2 : 3);
      return rank(a.type) - rank(b.type);
    });
    const maxConstraints = 80;
    const maxIndices = 60;
    const compactConstraints = prioritizedConstraints.slice(0, maxConstraints).map((con) => {
      const entry: Record<string, unknown> = {
        name: con.name,
        type: con.type,
        columns: con.columns,
      };
      if (con.refTable) entry.refTable = con.refTable;
      if (con.refColumns && con.refColumns.length > 0) entry.refColumns = con.refColumns;
      if (con.onDelete) entry.onDelete = con.onDelete;
      if (con.onUpdate) entry.onUpdate = con.onUpdate;
      return entry;
    });
    const compactIndices = table.indices.slice(0, maxIndices).map((idx) => {
      const entry: Record<string, unknown> = {
        name: idx.name,
        columns: idx.columns,
      };
      if (idx.unique) entry.unique = true;
      if (idx.active === false) entry.active = false;
      return entry;
    });
    const output: Record<string, unknown> = {
      ok: true,
      database: db.alias,
      table: table.name,
      columns: compactColumns,
      constraints: compactConstraints,
      indices: compactIndices,
      triggers: tableTriggers,
    };
    if (table.description) output.description = table.description;
    if (table.constraints.length > maxConstraints) {
      output.truncatedConstraints = table.constraints.length - maxConstraints;
    }
    if (table.indices.length > maxIndices) {
      output.truncatedIndices = table.indices.length - maxIndices;
    }
    return {
      handled: true,
      stepLabel: `Analisando estrutura da tabela ${table.name}`,
      output,
    };
  }

  if (toolName === 'get_object_source') {
    const category = String(args.category || '').toUpperCase();
    const objectName = String(args.object_name || '').trim();
    let source = '';
    let resolvedName = objectName;

    if (category === 'PROCEDURE') {
      const obj = findByNameCaseInsensitive(db.procedures, objectName);
      if (obj) {
        resolvedName = obj.name;
        source = generateProcedureDDL(obj, true).replace(/\^\s*$/, '').trim();
      }
    } else if (category === 'TRIGGER') {
      const obj = findByNameCaseInsensitive(db.triggers, objectName);
      if (obj) {
        resolvedName = obj.name;
        source = generateTriggerDDL(obj, true).replace(/\^\s*$/, '').trim();
      }
    } else if (category === 'VIEW') {
      const obj = findByNameCaseInsensitive(db.views, objectName);
      if (obj) {
        resolvedName = obj.name;
        source = generateViewDDL(obj).trim();
      }
    } else if (category === 'FUNCTION') {
      const obj = findByNameCaseInsensitive(db.functions, objectName);
      if (obj) {
        resolvedName = obj.name;
        source = generateFunctionDDL(obj).trim();
      }
    } else if (category === 'DOMAIN') {
      const obj = findByNameCaseInsensitive(db.domains, objectName);
      if (obj) {
        resolvedName = obj.name;
        source = generateDomainDDL(obj).trim();
      }
    }

    if (!source) {
      return {
        handled: true,
        stepLabel: `Carregando código de ${objectName}`,
        output: {
          ok: false,
          error: `Objeto ${category} "${objectName}" não encontrado em ${db.alias}.`,
        },
      };
    }

    return {
      handled: true,
      stepLabel: `Lendo código de ${category} ${resolvedName}`,
      output: {
        ok: true,
        database: db.alias,
        category,
        name: resolvedName,
        source: source.slice(0, 14000),
        truncated: source.length > 14000,
      },
    };
  }

  if (toolName === 'analyze_relationships') {
    const focus = String(args.table_name || '').trim().toUpperCase();
    const relations: Array<{
      fromTable: string;
      constraint: string;
      columns: string[];
      toTable: string;
      refColumns: string[];
      onDelete?: string;
      onUpdate?: string;
    }> = [];

    for (const tbl of db.tables) {
      for (const con of tbl.constraints) {
        if (con.type === 'FOREIGN KEY' && con.refTable) {
          if (
            !focus ||
            tbl.name.toUpperCase() === focus ||
            con.refTable.toUpperCase() === focus
          ) {
            relations.push({
              fromTable: tbl.name,
              constraint: con.name,
              columns: con.columns,
              toTable: con.refTable,
              refColumns: con.refColumns || [],
              onDelete: con.onDelete,
              onUpdate: con.onUpdate,
            });
          }
        }
      }
    }

    return {
      handled: true,
      stepLabel: focus
        ? `Mapeando relacionamentos de ${focus}`
        : `Mapeando relacionamentos em ${db.alias}`,
      output: {
        ok: true,
        database: db.alias,
        focus: focus || 'ALL',
        totalRelationships: relations.length,
        relationships: relations.slice(0, 120),
      },
    };
  }

  return { handled: false, stepLabel: '' };
}

function activeDbMatches(activeDb: FirebirdDatabase | null, id: string): boolean {
  return Boolean(activeDb && activeDb.id === id);
}

/**
 * Formats a QueryResult compactly for sending back to the LLM (avoiding token blowup).
 */
export function serializeQueryResultForModel(result: QueryResult, maxRows = 40): Record<string, unknown> {
  if (!result.success) {
    return {
      ok: false,
      error: result.error || 'Erro desconhecido ao executar SQL no Firebird.',
      durationMs: result.durationMs,
    };
  }
  const cols = result.columns.map((c) => c.name);
  const sampleRows = result.rows.slice(0, maxRows);
  return {
    ok: true,
    columns: cols,
    totalReturnedRows: result.rows.length,
    rowsShownToModel: sampleRows.length,
    truncated: result.rows.length > maxRows,
    durationMs: result.durationMs,
    plan: result.plan,
    rows: sampleRows,
  };
}
