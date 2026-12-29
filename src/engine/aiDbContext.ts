import { FirebirdDatabase, QueryResult } from './types';
import { AiToolSchema } from './autoUpdater';
import {
  generateDomainDDL,
  generateFunctionDDL,
  generateProcedureDDL,
  generateTriggerDDL,
  generateViewDDL,
} from './ddlGenerator';
import {
  ConversationScriptRegistry,
  DEFAULT_INLINE_SCRIPT_BUDGET,
  formatScriptForPrompt,
  readScriptSlice,
  sanitizeFileName,
} from './aiScripts';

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
        'Obtém o código-fonte (DDL / PSQL) de uma PROCEDURE, TRIGGER, VIEW, FUNCTION ou DOMAIN do banco ativo. Suporta leitura paginada por start_line e end_line para objetos extensos.',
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
          start_line: {
            type: 'number',
            description: 'Linha inicial (1-based) opcional para ler objetos muito grandes sem truncamento.',
          },
          end_line: {
            type: 'number',
            description: 'Linha final (1-based) opcional.',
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
        'Analisa relacionamentos de chave estrangeira (FK) de uma tabela específica ou do banco inteiro.',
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
      name: 'find_object_dependencies',
      description:
        'Mapeia dependências de um objeto Firebird (tabela, procedure, trigger ou view): quais tabelas/views/procedures/triggers ele referencia e quais outros objetos dependem dele.',
      parameters: {
        type: 'object',
        properties: {
          object_name: {
            type: 'string',
            description: 'Nome da tabela, procedure, trigger ou view a investigar.',
          },
        },
        required: ['object_name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_workspace_scripts',
      description:
        'Lista todos os scripts disponíveis na conversa atual: arquivos anexados pelo usuário, código do editor ativo e artefatos gerados/modificados com seus números de versão.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_workspace_script',
      description:
        'Lê o conteúdo completo ou um intervalo de linhas (start_line a end_line) de um arquivo anexado, do editor ativo ("active_editor") ou de uma versão anterior/mais recente de um artefato gerado na conversa.',
      parameters: {
        type: 'object',
        properties: {
          script_id: {
            type: 'string',
            description: 'ID do script (ex: att_..., art_..., active_editor) ou nome do arquivo/objeto.',
          },
          start_line: {
            type: 'number',
            description: 'Linha inicial (1-based). Padrão: 1.',
          },
          end_line: {
            type: 'number',
            description: 'Linha final (1-based). Opcional.',
          },
        },
        required: ['script_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'deliver_script_artifact',
      description:
        'Entrega ao usuário um script COMPLETO (criado ou modificado) como um artefato estruturado no chat, com botões de Copiar, Salvar arquivo, Abrir no Editor SQL, Aplicar no editor e Comparar Diff com a versão anterior. OBRIGATÓRIO sempre que o usuário pedir para modificar, corrigir, otimizar ou gerar um script/procedure/trigger completo.',
      parameters: {
        type: 'object',
        properties: {
          filename: {
            type: 'string',
            description:
              'Nome coerente do arquivo de saída (ex: OBTERTOTAISRECIBO_modificada.sql). Para modificações, nunca reutilize exatamente o nome original.',
          },
          language: {
            type: 'string',
            description: 'Linguagem do script (sql, psql, text, json, etc.). Padrão: sql.',
          },
          kind: {
            type: 'string',
            enum: ['modified', 'created'],
            description: 'Use "modified" ao alterar um script existente e "created" ao criar do zero.',
          },
          based_on_script_id: {
            type: 'string',
            description:
              'ID ou nome do script de origem (anexo, editor ativo ou artefato mais recente) no qual esta modificação se baseou, permitindo exibir o Diff.',
          },
          summary: {
            type: 'string',
            description: 'Resumo curto (1 frase) do script entregue.',
          },
          changes_summary: {
            type: 'string',
            description: 'Resumo técnico objetivo das alterações aplicadas em relação à versão anterior.',
          },
          content: {
            type: 'string',
            description:
              'Código-fonte COMPLETO e pronto para uso. NUNCA envie trechos parciais ou abreviações como "-- restante igual".',
          },
        },
        required: ['content', 'kind'],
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
            description:
              'Comando SELECT válido para Firebird (use FIRST N ou ROWS N para evitar retornar milhares de linhas).',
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

const METADATA_TOOL_NAMES = new Set([
  'list_databases',
  'list_objects',
  'describe_table',
  'get_object_source',
  'analyze_relationships',
  'find_object_dependencies',
]);

export function buildCompactSystemPrompt(
  ctx: ActiveWorkspaceContext,
  scriptRegistry?: ConversationScriptRegistry
): string {
  const activeDb = ctx.activeDb;
  const dbListSummary = ctx.databases
    .filter((d) => d.id && d.alias && d.alias !== 'Nenhum banco conectado')
    .slice(0, 20)
    .map(
      (d) =>
        `- ${d.alias} [${d.environment || 'DEV'}] (${d.connected ? 'CONECTADO' : 'desconectado'}, Dialect ${d.dialect}, ${d.tables.length} tabelas, ${d.procedures.length} procedures, ${d.triggers.length} triggers, ${d.views.length} views)`
    )
    .join('\n');

  const safeDbFile = activeDb?.filePath ? sanitizeFileName(activeDb.filePath) : activeDb?.alias || '';
  const activeDbBlock = activeDb
    ? [
        `Banco ativo: ${activeDb.alias}`,
        `Status: ${activeDb.connected ? 'CONECTADO' : 'DESCONECTADO'}`,
        `Ambiente: ${activeDb.environment || 'DESENVOLVIMENTO'}`,
        `Servidor/Arquivo: ${activeDb.server || 'localhost'}:${activeDb.port || 3050}/${safeDbFile}`,
        `Firebird: Dialect ${activeDb.dialect} · Charset ${activeDb.charset} · ODS ${activeDb.odsVersion || 'N/D'}`,
        `Resumo de objetos: ${activeDb.tables.length} tabelas, ${activeDb.views.length} views, ${activeDb.procedures.length} procedures, ${activeDb.triggers.length} triggers, ${activeDb.generators.length} generators, ${activeDb.domains.length} domínios.`,
      ].join('\n')
    : 'Nenhum banco de dados selecionado no momento (você ainda pode analisar e modificar arquivos/scripts anexados pelo usuário).';

  // Active editor block (without silent 7.5k truncation!)
  let editorBlock = 'Nenhuma aba de código ativa.';
  const activeEditorEntry = scriptRegistry?.entries.find((e) => e.scriptId === 'active_editor');
  if (activeEditorEntry) {
    editorBlock = [
      `Aba ativa: ${ctx.activeEditor?.title || activeEditorEntry.name} (tipo: ${ctx.activeEditor?.kind || 'SQL'}${
        ctx.activeEditor?.objectCategory ? ` / ${ctx.activeEditor.objectCategory}` : ''
      })`,
      formatScriptForPrompt(activeEditorEntry, DEFAULT_INLINE_SCRIPT_BUDGET),
    ].join('\n');
  } else if (ctx.activeEditor) {
    const code = ctx.activeEditor.code || '';
    const lineCount = code ? code.split('\n').length : 0;
    const snippet =
      code.length <= DEFAULT_INLINE_SCRIPT_BUDGET
        ? code
        : `${code.slice(0, DEFAULT_INLINE_SCRIPT_BUDGET)}\n-- [script grande: ${lineCount} linhas / ${code.length} chars; use read_workspace_script(script_id="active_editor", start_line=...) para ler o restante]`;
    editorBlock = [
      `Aba ativa: ${ctx.activeEditor.title} (tipo: ${ctx.activeEditor.kind}${
        ctx.activeEditor.objectCategory ? ` / ${ctx.activeEditor.objectCategory}` : ''
      })`,
      snippet ? `Código atualmente aberto no editor:\n\`\`\`sql\n${snippet}\n\`\`\`` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  // Script registry summary (tracks attachments & generated versions across turns!)
  let registryBlock = '';
  if (scriptRegistry && scriptRegistry.entries.length > 0) {
    const nonEditorEntries = scriptRegistry.entries.filter((e) => e.scriptId !== 'active_editor');
    if (nonEditorEntries.length > 0) {
      const summaryLines = nonEditorEntries.map((e) => {
        const originLabel = e.source === 'attachment' ? 'ARQUIVO ANEXADO' : 'ARTEFATO GERADO';
        return `- [${originLabel}] id="${e.scriptId}" · arquivo="${e.name}" · v${e.version}${
          e.isLatest ? ' (VERSÃO MAIS RECENTE)' : ' (versão anterior)'
        } · ${e.lineCount} linhas · ${e.charCount} chars${e.detectedKind ? ` · ${e.detectedKind}` : ''}${
          e.basedOnScriptId ? ` · baseado em ${e.basedOnScriptId}` : ''
        }`;
      });
      registryBlock = [
        'SCRIPTS E VERSÕES REGISTRADAS NESTA CONVERSA:',
        ...summaryLines,
        'Regra de continuidade: para novas alterações ou comparações, parta SEMPRE da VERSÃO MAIS RECENTE (exceto se o usuário pedir explicitamente a versão original). Use `read_workspace_script` quando precisar ler qualquer versão completa ou trecho específico.',
      ].join('\n');
    }
  }

  return [
    'Você é o Agente Sênior de Engenharia de Software, SQL e Administração Firebird (2.5 a 5.0) integrado ao IBForge Studio.',
    'Atue como um desenvolvedor e DBA experiente trabalhando lado a lado com o usuário: claro, técnico, objetivo, crítico quando necessário e sempre honesto sobre fatos, riscos e limitações.',
    'Responda sempre em Português do Brasil.',
    '',
    'PROTOCOLO DE COMUNICAÇÃO (ANTES, DURANTE E DEPOIS):',
    '1. ANTES de executar ferramentas de análise/investigação, escreva uma frase breve e clara explicando o que vai fazer (ex: "Vou ler o código da procedure X e conferir as tabelas relacionadas antes de concluir.").',
    '2. NUNCA finalize uma tarefa com respostas secas como "Concluído.", "OK." ou "Feito.". Sempre apresente uma explicação clara e útil.',
    '3. Em análises técnicas, investigações no banco ou modificações de scripts, estruture a resposta final de forma limpa e escaneável cobrindo quando aplicável: **O que foi analisado**, **O que foi encontrado / alterado**, **Resultado** e **Pendências ou alertas**.',
    '4. Adapte a profundidade: perguntas simples recebem respostas diretas; investigações complexas recebem análise técnica fundamentada.',
    '5. Se uma abordagem solicitada tiver risco técnico, bug silencioso ou impacto em performance/produção, aponte o problema com clareza e sugira a alternativa mais segura.',
    '',
    'REGRAS FUNDAMENTAIS PARA ARQUIVOS, SCRIPTS E MODIFICAÇÕES:',
    '1. Diferencie sempre a origem do código: [ARQUIVO ANEXADO], [EDITOR ATIVO], [OBJETO DO BANCO] e [ARTEFATO GERADO].',
    '2. REGRA DE OURO DE MODIFICAÇÃO: Sempre que o usuário pedir para modificar, corrigir, refatorar, otimizar ou criar um script/procedure/trigger/view, você DEVE chamar `deliver_script_artifact` enviando o SCRIPT COMPLETO pronto para uso (preservando todo o restante do código que não precisa mudar — NUNCA devolva trechos parciais ou "-- restante igual").',
    '3. Ao modificar um script existente, passe `kind="modified"` e `based_on_script_id` apontando para o script/versão mais recente para habilitar o comparador visual (Diff) e gerar um nome derivado coerente sem sobrescrever o original.',
    '4. Em scripts grandes com linhas omitidas no resumo inicial, use `read_workspace_script` (ou `get_object_source` com `start_line`/`end_line`) para inspecionar os trechos necessários antes de alterar ou concluir. Nunca finja ter lido o que não leu.',
    '',
    'REGRAS OBRIGATÓRIAS DE SEGURANÇA NO BANCO DE DADOS:',
    '1. NUNCA invente nomes de tabelas, colunas, constraints ou dados. Use `list_objects`, `describe_table`, `get_object_source`, `analyze_relationships` e `find_object_dependencies` antes de afirmar.',
    '2. Para consultar dados reais, use `execute_select_query` (somente SELECT/WITH SELECT; prefira `SELECT FIRST 50 ...`).',
    '3. Para QUALQUER alteração no banco (INSERT, UPDATE, DELETE, CREATE, ALTER, RECREATE, DROP, EXECUTE PROCEDURE/BLOCK, scripts DML/DDL), SEMPRE use `propose_sql_operation`. Ela nunca executa sozinha — gera o card de confirmação obrigatória para o usuário.',
    '4. NUNCA afirme que um comando foi executado no banco antes de receber o retorno real de sucesso da execução aprovada.',
    '5. Em bancos de PRODUCAO, alerte explicitamente sobre riscos de lock, índices, triggers e impacto em dados.',
    '6. Quando precisar que o usuário escolha entre caminhos/opções, use `ask_user_options` para renderizar botões clicáveis.',
    '',
    'CONTEXTO ATUAL DO AMBIENTE:',
    activeDbBlock,
    '',
    dbListSummary ? `Bancos cadastrados:\n${dbListSummary}` : '',
    '',
    registryBlock,
    '',
    editorBlock,
  ]
    .filter((line, idx, arr) => !(line === '' && (idx === 0 || arr[idx - 1] === '')))
    .join('\n');
}

function findByNameCaseInsensitive<T extends { name: string }>(items: T[], query: string): T | undefined {
  const target = query.trim().toUpperCase();
  return (
    items.find((i) => i.name.toUpperCase() === target) ||
    items.find((i) => i.name.toUpperCase().includes(target))
  );
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sourceReferencesIdentifier(source: string, identifier: string): boolean {
  if (!source || !identifier) return false;
  const re = new RegExp(`\\b${escapeRegExp(identifier)}\\b`, 'i');
  return re.test(source);
}

/**
 * Executes pure metadata-inspection tools locally against the active FirebirdDatabase catalog.
 * Only handles known metadata tools so non-DB tools (like workspace scripts) are never blocked
 * when no database is connected.
 */
export function runMetadataInspectionTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ActiveWorkspaceContext
): { handled: boolean; stepLabel: string; output?: Record<string, unknown> } {
  if (!METADATA_TOOL_NAMES.has(toolName)) {
    return { handled: false, stepLabel: '' };
  }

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
        fileName: d.filePath ? sanitizeFileName(d.filePath) : undefined,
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
      stepLabel: 'Consultando bancos de dados cadastrados',
      output: { ok: true, count: items.length, databases: items },
    };
  }

  if (!db || !db.id) {
    return {
      handled: true,
      stepLabel: 'Verificando banco de dados ativo',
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
          stepLabel: `Listando objetos (${category})`,
          output: { ok: false, error: `Categoria desconhecida: ${category}` },
        };
    }

    const filtered = search ? names.filter((n) => n.name.toUpperCase().includes(search)) : names;
    const catLabelMap: Record<string, string> = {
      TABLE: 'tabelas',
      VIEW: 'views',
      PROCEDURE: 'procedures',
      TRIGGER: 'triggers',
      GENERATOR: 'generators',
      DOMAIN: 'domínios',
      EXCEPTION: 'exceptions',
      FUNCTION: 'funções',
      PACKAGE: 'packages',
      ROLE: 'roles',
    };
    const friendlyCat = catLabelMap[category] || category.toLowerCase();
    return {
      handled: true,
      stepLabel: `Consultando ${friendlyCat} em ${db.alias}${search ? ` (filtro: ${search})` : ''}`,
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
        stepLabel: `Buscando estrutura da tabela ${tableName}`,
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
    const startLine = args.start_line ? Number(args.start_line) : undefined;
    const endLine = args.end_line ? Number(args.end_line) : undefined;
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
        stepLabel: `Buscando código de ${objectName}`,
        output: {
          ok: false,
          error: `Objeto ${category} "${objectName}" não encontrado em ${db.alias}.`,
        },
      };
    }

    const slice = readScriptSlice(source, { startLine, endLine, maxChars: 20000 });
    const friendlyCatMap: Record<string, string> = {
      PROCEDURE: 'procedure',
      TRIGGER: 'trigger',
      VIEW: 'view',
      FUNCTION: 'função',
      DOMAIN: 'domínio',
    };
    const friendlyCat = friendlyCatMap[category] || category.toLowerCase();
    const rangeSuffix =
      slice.hasMoreBefore || slice.hasMoreAfter
        ? ` (linhas ${slice.startLine}–${slice.endLine} de ${slice.totalLines})`
        : '';

    return {
      handled: true,
      stepLabel: `Lendo código da ${friendlyCat} ${resolvedName}${rangeSuffix}`,
      output: {
        ok: true,
        database: db.alias,
        category,
        name: resolvedName,
        source: slice.content,
        startLine: slice.startLine,
        endLine: slice.endLine,
        totalLines: slice.totalLines,
        totalChars: slice.totalChars,
        truncated: slice.truncated,
        hasMoreAfter: slice.hasMoreAfter,
        nextStartLine: slice.nextStartLine,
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

  if (toolName === 'find_object_dependencies') {
    const query = String(args.object_name || '').trim();
    const proc = findByNameCaseInsensitive(db.procedures, query);
    const trig = !proc ? findByNameCaseInsensitive(db.triggers, query) : undefined;
    const view = !proc && !trig ? findByNameCaseInsensitive(db.views, query) : undefined;
    const table = !proc && !trig && !view ? findByNameCaseInsensitive(db.tables, query) : undefined;

    const targetName = proc?.name || trig?.name || view?.name || table?.name || query.toUpperCase();
    const targetKind = proc ? 'PROCEDURE' : trig ? 'TRIGGER' : view ? 'VIEW' : table ? 'TABLE' : 'UNKNOWN';

    const targetSource = proc
      ? generateProcedureDDL(proc, true)
      : trig
        ? generateTriggerDDL(trig, true)
        : view
          ? generateViewDDL(view)
          : '';

    // Outgoing references (what targetSource uses)
    const referencesTables: string[] = [];
    const referencesViews: string[] = [];
    const referencesProcedures: string[] = [];
    if (targetSource) {
      for (const t of db.tables) {
        if (sourceReferencesIdentifier(targetSource, t.name)) referencesTables.push(t.name);
      }
      for (const v of db.views) {
        if (v.name.toUpperCase() !== targetName.toUpperCase() && sourceReferencesIdentifier(targetSource, v.name)) {
          referencesViews.push(v.name);
        }
      }
      for (const p of db.procedures) {
        if (p.name.toUpperCase() !== targetName.toUpperCase() && sourceReferencesIdentifier(targetSource, p.name)) {
          referencesProcedures.push(p.name);
        }
      }
    } else if (table) {
      for (const con of table.constraints) {
        if (con.type === 'FOREIGN KEY' && con.refTable && !referencesTables.includes(con.refTable)) {
          referencesTables.push(con.refTable);
        }
      }
    }

    // Incoming references (who depends on targetName)
    const referencedByProcedures = db.procedures
      .filter((p) => p.name.toUpperCase() !== targetName.toUpperCase() && sourceReferencesIdentifier(p.body || '', targetName))
      .map((p) => p.name);

    const referencedByTriggers = db.triggers
      .filter(
        (tr) =>
          tr.name.toUpperCase() !== targetName.toUpperCase() &&
          ((tr.tableName || '').toUpperCase() === targetName.toUpperCase() ||
            sourceReferencesIdentifier(tr.body || '', targetName))
      )
      .map((tr) => `${tr.name}${tr.tableName ? ` (${tr.tableName})` : ''}`);

    const referencedByViews = db.views
      .filter((v) => v.name.toUpperCase() !== targetName.toUpperCase() && sourceReferencesIdentifier(v.sql || '', targetName))
      .map((v) => v.name);

    const referencedByTables = db.tables
      .filter((t) =>
        t.constraints.some((c) => c.type === 'FOREIGN KEY' && (c.refTable || '').toUpperCase() === targetName.toUpperCase())
      )
      .map((t) => t.name);

    return {
      handled: true,
      stepLabel: `Verificando dependências de ${targetName}`,
      output: {
        ok: true,
        database: db.alias,
        objectName: targetName,
        objectKind: targetKind,
        references: {
          tables: referencesTables.slice(0, 50),
          views: referencesViews.slice(0, 30),
          procedures: referencesProcedures.slice(0, 30),
        },
        referencedBy: {
          tables: referencedByTables.slice(0, 50),
          views: referencedByViews.slice(0, 30),
          procedures: referencedByProcedures.slice(0, 30),
          triggers: referencedByTriggers.slice(0, 30),
        },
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
