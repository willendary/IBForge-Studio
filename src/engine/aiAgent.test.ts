import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelProposal,
  executeApprovedProposal,
  ExecuteDbSqlFn,
  runAiAgentTurn,
} from './aiAgent';
import { ActiveWorkspaceContext, runMetadataInspectionTool } from './aiDbContext';
import { AiServiceClient } from './aiService';
import { AiAuditEntry } from './aiSqlSafety';
import { validateAndBuildAttachment } from './aiScripts';
import { AiChatCompletionResponse, DesktopAiConfig } from './autoUpdater';
import { FirebirdDatabase, QueryResult } from './types';

function makeQueryResult(overrides: Partial<QueryResult> = {}): QueryResult {
  return {
    success: true,
    statementType: 'SELECT',
    columns: [],
    rows: [],
    rowsAffected: 0,
    message: 'OK',
    durationMs: 10,
    prepareMs: 1,
    perfStats: [],
    ...overrides,
  };
}

function createSampleDb(): FirebirdDatabase {
  return {
    id: 'db_prod_1',
    alias: 'FINANCEIRO_FB',
    server: '127.0.0.1',
    port: 3050,
    filePath: 'C:\\Bancos\\FINANCEIRO.FDB',
    username: 'SYSDBA',
    charset: 'WIN1252',
    dialect: 3,
    pageSize: 8192,
    odsVersion: '13.1',
    serverVersion: 'Firebird 4.0',
    connected: true,
    createdAt: '2026-01-01T00:00:00Z',
    sweepInterval: 20000,
    pageBuffers: 2048,
    oldestTransaction: 10,
    oldestActive: 11,
    nextTransaction: 12,
    environment: 'DESENVOLVIMENTO',
    tables: [
      {
        name: 'CLIENTES',
        columns: [
          { name: 'ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'NOME', dataType: 'VARCHAR(120)', notNull: true },
          { name: 'SALDO', dataType: 'NUMERIC(15,2)', notNull: false },
        ],
        constraints: [{ name: 'PK_CLIENTES', type: 'PRIMARY KEY', columns: ['ID'] }],
        indices: [
          {
            name: 'IDX_CLIENTES_NOME',
            tableName: 'CLIENTES',
            columns: ['NOME'],
            unique: false,
            descending: false,
            active: true,
            selectivity: 0.01,
          },
        ],
        rows: [],
      },
      {
        name: 'PEDIDOS',
        columns: [
          { name: 'ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'CLIENTE_ID', dataType: 'INTEGER', notNull: true },
          { name: 'TOTAL', dataType: 'NUMERIC(15,2)', notNull: true },
        ],
        constraints: [
          { name: 'PK_PEDIDOS', type: 'PRIMARY KEY', columns: ['ID'] },
          {
            name: 'FK_PEDIDOS_CLIENTE',
            type: 'FOREIGN KEY',
            columns: ['CLIENTE_ID'],
            refTable: 'CLIENTES',
            refColumns: ['ID'],
          },
        ],
        indices: [],
        rows: [],
      },
    ],
    views: [
      {
        name: 'VW_SALDOS',
        columns: ['ID', 'NOME', 'SALDO'],
        sql: 'SELECT ID, NOME, SALDO FROM CLIENTES',
      },
    ],
    procedures: [
      {
        name: 'SP_CALCULAR_SALDO',
        params: [
          { name: 'P_CLIENTE_ID', direction: 'IN', dataType: 'INTEGER' },
          { name: 'R_SALDO', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
        ],
        body: 'BEGIN\n  SELECT COALESCE(SUM(TOTAL), 0) FROM PEDIDOS WHERE CLIENTE_ID = :P_CLIENTE_ID INTO :R_SALDO;\n  SUSPEND;\nEND',
      },
    ],
    triggers: [],
    generators: [{ name: 'GEN_CLIENTES', value: 42, increment: 1 }],
    domains: [],
    exceptions: [],
    functions: [],
    packages: [],
    roles: [],
    users: [],
    grants: [],
    diagramPositions: {},
  };
}

function createBaseConfig(overrides: Partial<DesktopAiConfig> = {}): DesktopAiConfig {
  return {
    enabled: true,
    provider: 'opencode',
    endpoint: 'https://opencode.ai/zen/v1/chat/completions',
    model: 'deepseek-v4.1-flash',
    sendSchemaContext: true,
    hasApiKey: true,
    apiKeySource: 'stored',
    temperature: 0.2,
    maxTokens: 2048,
    timeoutMs: 30000,
    autoExecuteReadOnly: true,
    ...overrides,
  };
}

function createMockAiClient(
  responses: AiChatCompletionResponse[],
  capturedCalls: Array<Parameters<AiServiceClient['chat']>[0]> = []
): AiServiceClient {
  let idx = 0;
  return {
    async getConfig() {
      return { ok: true, config: createBaseConfig() };
    },
    async setConfig() {
      return { ok: true, config: createBaseConfig() };
    },
    async testConnection() {
      return { ok: true };
    },
    async listModels() {
      return { ok: true, models: [] };
    },
    async chat(payload) {
      capturedCalls.push(JSON.parse(JSON.stringify(payload)));
      const next = responses[idx++];
      if (!next) {
        return { ok: true, message: { role: 'assistant', content: 'Finalizado.' } };
      }
      return next;
    },
    async cancelRequest() {
      return { ok: true, canceled: true };
    },
  };
}

describe('AI Database Agent & 3-Tier Execution Safeguards', () => {
  it('injects active DB and active editor source code into the system prompt', async () => {
    const db = createSampleDb();
    const capturedCalls: Array<Parameters<AiServiceClient['chat']>[0]> = [];
    const aiClient = createMockAiClient(
      [{ ok: true, model: 'deepseek-v4.1-flash', message: { role: 'assistant', content: 'A procedure soma os pedidos.' } }],
      capturedCalls
    );
    const context: ActiveWorkspaceContext = {
      databases: [db],
      activeDb: db,
      activeEditor: {
        tabId: 'tab_proc',
        kind: 'OBJECT',
        title: 'SP_CALCULAR_SALDO',
        dbId: db.id,
        objectCategory: 'PROCEDURE',
        objectName: 'SP_CALCULAR_SALDO',
        code: 'CREATE OR ALTER PROCEDURE SP_CALCULAR_SALDO ...',
      },
    };

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Explique a procedure aberta.',
      context,
      aiClient,
      config: createBaseConfig(),
      executeSql: async () => {
        throw new Error('Should not execute SQL');
      },
    });

    assert.equal(msg.content, 'A procedure soma os pedidos.');
    assert.equal(capturedCalls.length, 1);
    const systemMsg = capturedCalls[0].messages[0];
    assert.equal(systemMsg.role, 'system');
    assert.match(String(systemMsg.content), /FINANCEIRO_FB/);
    assert.match(String(systemMsg.content), /SP_CALCULAR_SALDO/);
    assert.match(String(systemMsg.content), /CREATE OR ALTER PROCEDURE SP_CALCULAR_SALDO/);
  });

  it('automatically executes metadata inspection tools (list_objects, describe_table, analyze_relationships, get_object_source)', async () => {
    const db = createSampleDb();
    const capturedCalls: Array<Parameters<AiServiceClient['chat']>[0]> = [];
    const aiClient = createMockAiClient(
      [
        {
          ok: true,
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [
              { id: 'tc1', type: 'function', function: { name: 'list_objects', arguments: JSON.stringify({ category: 'TABLE' }) } },
              { id: 'tc2', type: 'function', function: { name: 'describe_table', arguments: JSON.stringify({ table_name: 'PEDIDOS' }) } },
              { id: 'tc3', type: 'function', function: { name: 'analyze_relationships', arguments: JSON.stringify({ table_name: 'PEDIDOS' }) } },
              { id: 'tc4', type: 'function', function: { name: 'get_object_source', arguments: JSON.stringify({ category: 'PROCEDURE', object_name: 'SP_CALCULAR_SALDO' }) } },
            ],
          },
        },
        {
          ok: true,
          message: {
            role: 'assistant',
            content: 'A tabela PEDIDOS referencia CLIENTES via FK_PEDIDOS_CLIENTE.',
          },
        },
      ],
      capturedCalls
    );

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Como PEDIDOS se relaciona com CLIENTES?',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig(),
      executeSql: async () => {
        throw new Error('Metadata tools should not hit executeSql');
      },
    });

    assert.equal(msg.steps?.length, 4);
    assert.ok(msg.steps?.every((s) => s.status === 'done'));
    assert.equal(capturedCalls.length, 2);
    const toolMsgs = capturedCalls[1].messages.filter((m) => m.role === 'tool');
    assert.equal(toolMsgs.length, 4);
    assert.match(String(toolMsgs[1].content), /FK_PEDIDOS_CLIENTE/);
    assert.match(String(toolMsgs[3].content), /SP_CALCULAR_SALDO/);
  });

  it('auto-executes Category 1 SELECT queries, returns inline queryResults, and records AUTO_EXECUTED audit entry', async () => {
    const db = createSampleDb();
    const executedSqls: string[] = [];
    const audits: AiAuditEntry[] = [];
    const executeSql: ExecuteDbSqlFn = async (_dbId, sql) => {
      executedSqls.push(sql);
      return makeQueryResult({
        columns: [
          { name: 'ID', dataType: 'INTEGER' },
          { name: 'NOME', dataType: 'VARCHAR(120)' },
        ],
        rows: [
          { ID: 1, NOME: 'ACME LTDA' },
          { ID: 2, NOME: 'BETA TECH' },
        ],
        durationMs: 14,
      });
    };

    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'tc_sel',
              type: 'function',
              function: {
                name: 'execute_select_query',
                arguments: JSON.stringify({
                  sql: 'SELECT FIRST 10 ID, NOME FROM CLIENTES ORDER BY ID',
                  purpose: 'Listar primeiros clientes',
                }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: { role: 'assistant', content: 'Encontrei 2 clientes cadastrados.' },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Liste os 10 primeiros clientes',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig({ autoExecuteReadOnly: true }),
      executeSql,
      onAuditRecorded: (entry) => audits.push(entry),
    });

    assert.equal(executedSqls.length, 1);
    assert.equal(msg.queryResults?.length, 1);
    assert.equal(msg.queryResults?.[0].rowCount, 2);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].category, 'CATEGORY_1_READ');
    assert.equal(audits[0].status, 'AUTO_EXECUTED');
  });

  it('blocks smuggled mutating/destructive SQL passed into execute_select_query and converts it into a PENDING confirmation proposal', async () => {
    const db = createSampleDb();
    let sqlExecutedCount = 0;
    const executeSql: ExecuteDbSqlFn = async () => {
      sqlExecutedCount++;
      return makeQueryResult({ statementType: 'DELETE', rowsAffected: 1 });
    };

    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'tc_smuggle',
              type: 'function',
              function: {
                name: 'execute_select_query',
                arguments: JSON.stringify({
                  sql: 'DELETE FROM CLIENTES',
                  purpose: 'Limpar clientes',
                }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: { role: 'assistant', content: 'Aguardando sua confirmação explícita.' },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Limpe os clientes',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig({ autoExecuteReadOnly: true }),
      executeSql,
    });

    assert.equal(sqlExecutedCount, 0, 'Smuggled DELETE must NEVER auto-execute');
    assert.equal(msg.proposals?.length, 1);
    assert.equal(msg.proposals?.[0].status, 'PENDING');
    assert.equal(msg.proposals?.[0].classification.category, 'CATEGORY_3_DESTRUCTIVE');
    assert.equal(msg.proposals?.[0].classification.targetObject, 'CLIENTES');
    assert.equal(msg.proposals?.[0].classification.requiresTypedObjectName, true);
  });

  it('handles Category 2 proposals: never executes automatically, runs on explicit approval, refreshes metadata on DDL, and records audit', async () => {
    const db = createSampleDb();
    let sqlExecutedCount = 0;
    let refreshedDbId: string | null = null;
    const audits: AiAuditEntry[] = [];

    const executeSql: ExecuteDbSqlFn = async () => {
      sqlExecutedCount++;
      return makeQueryResult({
        statementType: 'DDL',
        durationMs: 22,
        message: 'Procedure compilada com sucesso.',
      });
    };

    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'tc_prop',
              type: 'function',
              function: {
                name: 'propose_sql_operation',
                arguments: JSON.stringify({
                  sql: 'CREATE OR ALTER PROCEDURE SP_TESTE AS BEGIN EXIT; END',
                  explanation: 'Cria procedure de teste.',
                }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: { role: 'assistant', content: 'Proposta criada para revisão.' },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Crie a procedure SP_TESTE',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig(),
      executeSql,
    });

    assert.equal(sqlExecutedCount, 0);
    assert.equal(msg.proposals?.length, 1);
    const proposal = msg.proposals![0];
    assert.equal(proposal.classification.category, 'CATEGORY_2_MUTATE');
    assert.equal(proposal.status, 'PENDING');

    const executed = await executeApprovedProposal({
      proposal,
      executeSql,
      onRefreshMetadata: (id) => {
        refreshedDbId = id;
      },
      onAuditRecorded: (a) => audits.push(a),
    });

    assert.equal(sqlExecutedCount, 1);
    assert.equal(executed.status, 'EXECUTED');
    assert.equal(refreshedDbId, db.id);
    assert.equal(audits[0].status, 'APPROVED_EXECUTED');
  });

  it('enforces Category 3 typed object name and blocks tampered SQL fingerprints', async () => {
    const db = createSampleDb();
    let sqlExecutedCount = 0;
    const audits: AiAuditEntry[] = [];
    const executeSql: ExecuteDbSqlFn = async () => {
      sqlExecutedCount++;
      return makeQueryResult({ statementType: 'DDL', durationMs: 8 });
    };

    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'tc_drop',
              type: 'function',
              function: {
                name: 'propose_sql_operation',
                arguments: JSON.stringify({
                  sql: 'DROP TABLE CLIENTES',
                  explanation: 'Remove permanentemente a tabela CLIENTES.',
                }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: { role: 'assistant', content: 'Confirmação destrutiva necessária.' },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Drop table clientes',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig(),
      executeSql,
    });

    const proposal = msg.proposals![0];
    assert.equal(proposal.classification.category, 'CATEGORY_3_DESTRUCTIVE');
    assert.equal(proposal.classification.targetObject, 'CLIENTES');

    // 1. Missing or wrong typed confirmation -> BLOCKED
    const blockedWrongName = await executeApprovedProposal({
      proposal,
      typedConfirmation: 'PEDIDOS',
      executeSql,
      onAuditRecorded: (a) => audits.push(a),
    });
    assert.equal(blockedWrongName.status, 'BLOCKED');
    assert.equal(sqlExecutedCount, 0);

    // 2. Tampered SQL after approval -> BLOCKED
    const blockedTampered = await executeApprovedProposal({
      proposal: { ...proposal, sql: 'DROP TABLE PEDIDOS' },
      typedConfirmation: 'CLIENTES',
      executeSql,
      onAuditRecorded: (a) => audits.push(a),
    });
    assert.equal(blockedTampered.status, 'BLOCKED');
    assert.equal(sqlExecutedCount, 0);

    // 3. Cancellation records CANCELLED audit
    const cancelled = cancelProposal(proposal, (a) => audits.push(a));
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(audits[audits.length - 1].status, 'CANCELLED');

    // 4. Exact typed object name + untampered SQL -> EXECUTED
    const executed = await executeApprovedProposal({
      proposal,
      typedConfirmation: 'clientes',
      executeSql,
      onAuditRecorded: (a) => audits.push(a),
    });
    assert.equal(executed.status, 'EXECUTED');
    assert.equal(sqlExecutedCount, 1);
  });

  it('renders interactive ask_user_options card without duplicating options in text', async () => {
    const db = createSampleDb();
    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'tc_opt',
              type: 'function',
              function: {
                name: 'ask_user_options',
                arguments: JSON.stringify({
                  question: 'Como deseja proceder com a tabela CTRLDB?',
                  context: 'Ambiente: DESENVOLVIMENTO',
                  allow_multiple: false,
                  options: [
                    { id: 'backup', label: 'Consultar backup antes', recommended: true },
                    { id: 'direct', label: 'Alterar apenas o marcador' },
                  ],
                }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: { role: 'assistant', content: 'Aguardando sua escolha acima.' },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Reverta a versão no CTRLDB',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult({}),
    });

    assert.equal(msg.questions?.length, 1);
    assert.equal(msg.questions![0].status, 'PENDING');
    assert.equal(msg.questions![0].allowMultiple, false);
    assert.equal(msg.questions![0].options.length, 2);
    assert.equal(msg.questions![0].options[0].recommended, true);
    assert.equal(msg.questions![0].allowOther, true);
  });

  it('tracks PENDING_COMMIT vs AUTO_COMMITTED on executed proposals', async () => {
    const db = createSampleDb();
    const baseProposal = await (async () => {
      const aiClient = createMockAiClient([
        {
          ok: true,
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'tc_upd',
                type: 'function',
                function: {
                  name: 'propose_sql_operation',
                  arguments: JSON.stringify({
                    sql: "UPDATE CTRLDB SET VALOR = '1.0' WHERE SECAO = 'S' AND IDENTIFICADOR = 'V'",
                    explanation: 'Atualiza marcador de versão.',
                  }),
                },
              },
            ],
          },
        },
        { ok: true, message: { role: 'assistant', content: 'Revise e confirme.' } },
      ]);
      const msg = await runAiAgentTurn({
        history: [],
        userPrompt: 'Atualize CTRLDB',
        context: { databases: [db], activeDb: db },
        aiClient,
        config: createBaseConfig(),
        executeSql: async () => makeQueryResult({}),
      });
      return msg.proposals![0];
    })();

    const pendingRes = await executeApprovedProposal({
      proposal: baseProposal,
      commitAfter: false,
      executeSql: async () => ({
        ...makeQueryResult({ statementType: 'UPDATE', rowsAffected: 1, durationMs: 4 }),
        txPending: true,
        txId: 7,
        txCommitted: false,
      }),
    });
    assert.equal(pendingRes.status, 'EXECUTED');
    assert.equal(pendingRes.executionResult?.txStatus, 'PENDING_COMMIT');
    assert.equal(pendingRes.executionResult?.txId, 7);

    const committedRes = await executeApprovedProposal({
      proposal: baseProposal,
      commitAfter: true,
      executeSql: async (_dbId, _sql, opts) => {
        assert.equal(opts?.commitAfter, true);
        return {
          ...makeQueryResult({ statementType: 'UPDATE', rowsAffected: 1, durationMs: 5 }),
          txPending: false,
          txId: 7,
          txCommitted: true,
        };
      },
    });
    assert.equal(committedRes.status, 'EXECUTED');
    assert.equal(committedRes.executionResult?.txStatus, 'AUTO_COMMITTED');
  });

  it('compacts describe_table output by omitting falsy noise fields on wide tables', () => {
    const baseDb = createSampleDb();
    const wideTable = {
      name: 'ENCAMINHARECIBOS',
      columns: Array.from({ length: 90 }, (_, i) => ({
        name: i === 31 ? 'TOTALSELO' : `COL_${i}`,
        dataType: i === 31 ? 'NUMERIC(15,2)' : 'VARCHAR(50)',
        domain: i === 31 ? 'NUMERIC(15,2)' : undefined,
        notNull: i === 0 || i === 31,
        primaryKey: i === 0,
        defaultValue: undefined,
        computedBy: undefined,
      })),
      constraints: [
        { name: 'PK_ENC', type: 'PRIMARY KEY' as const, columns: ['COL_0'] },
      ],
      indices: [],
      rows: [],
    };
    const db = { ...baseDb, tables: [...baseDb.tables, wideTable] };
    const result = runMetadataInspectionTool('describe_table', { table_name: 'ENCAMINHARECIBOS' }, {
      databases: [db],
      activeDb: db,
    });
    assert.equal(result.handled, true);
    assert.equal(result.output?.ok, true);
    const cols = result.output?.columns as Array<Record<string, unknown>>;
    assert.equal(cols.length, 90);
    assert.equal(cols[31].name, 'TOTALSELO');
    assert.equal(cols[31].notNull, true);
    assert.equal('domain' in cols[31], false);
    assert.equal('notNull' in cols[1], false);
    assert.equal('primaryKey' in cols[1], false);
    assert.equal('defaultValue' in cols[1], false);
  });
});

describe('AI Agent Evolution — Mandatory Scenarios (A through H)', () => {
  it('Scenario A: analyzes an attached SQL script even without an active DB and returns a structured conclusion', async () => {
    const attRes = validateAndBuildAttachment({
      id: 'att_a1',
      name: 'C:\\secret\\local\\path\\CALCULA_IMPOSTO.sql',
      content: [
        'CREATE OR ALTER PROCEDURE CALCULA_IMPOSTO (P_VALOR NUMERIC(15,2))',
        'RETURNS (R_TOTAL NUMERIC(15,2))',
        'AS',
        'BEGIN',
        '  R_TOTAL = P_VALOR * 1.15;',
        '  SUSPEND;',
        'END',
      ].join('\n'),
    });
    assert.equal(attRes.ok, true);
    if (!attRes.ok) return;

    const capturedCalls: Array<Parameters<AiServiceClient['chat']>[0]> = [];
    const aiClient = createMockAiClient(
      [
        {
          ok: true,
          message: {
            role: 'assistant',
            content:
              '### O que foi analisado\nAnalisei o arquivo `CALCULA_IMPOSTO.sql`.\n\n### O que foi encontrado\nFalta `COALESCE(:P_VALOR, 0)` caso o parâmetro seja NULL.\n\n### Resultado\nRecomendo tratar NULL antes da multiplicação.',
          },
        },
      ],
      capturedCalls
    );

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Analise o script anexado e aponte riscos.',
      attachments: [attRes.file],
      context: { databases: [], activeDb: null },
      aiClient,
      config: createBaseConfig(),
      executeSql: async () => {
        throw new Error('Should not execute SQL for pure script analysis');
      },
    });

    assert.equal(msg.error, undefined);
    assert.match(msg.content, /CALCULA_IMPOSTO\.sql/);
    assert.match(msg.content, /COALESCE/);
    const userWire = String(capturedCalls[0].messages[capturedCalls[0].messages.length - 1].content);
    assert.match(userWire, /CALCULA_IMPOSTO\.sql/);
    assert.ok(!userWire.includes('C:\\secret\\local\\path'), 'Local filesystem path must never leak');
  });

  it('Scenario B: modifies an attached procedure and delivers the complete modified script artifact preserving original for Diff', async () => {
    const originalSql = [
      'CREATE OR ALTER PROCEDURE OBTERTOTAISRECIBO (P_ID INTEGER)',
      'RETURNS (R_TOTAL NUMERIC(15,2))',
      'AS',
      'BEGIN',
      '  SELECT SUM(VALOR) FROM ENCAMINHALANCAMENTOS WHERE NUMEROENCAMINHARECIBO = :P_ID INTO :R_TOTAL;',
      '  SUSPEND;',
      'END',
    ].join('\n');

    const modifiedSql = [
      'CREATE OR ALTER PROCEDURE OBTERTOTAISRECIBO (P_ID INTEGER)',
      'RETURNS (R_TOTAL NUMERIC(15,2))',
      'AS',
      'BEGIN',
      '  SELECT COALESCE(SUM(VALOR), 0) FROM ENCAMINHALANCAMENTOS WHERE NUMEROENCAMINHARECIBO = :P_ID INTO :R_TOTAL;',
      '  SUSPEND;',
      'END',
    ].join('\n');

    const attRes = validateAndBuildAttachment({
      id: 'att_recibo_v1',
      name: 'OBTERTOTAISRECIBO.sql',
      content: originalSql,
    });
    assert.equal(attRes.ok, true);
    if (!attRes.ok) return;

    const activityNotesLive: string[][] = [];
    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: 'Vou aplicar o tratamento de NULL na soma da procedure OBTERTOTAISRECIBO e devolver o script completo.',
          tool_calls: [
            {
              id: 'tc_deliver',
              type: 'function',
              function: {
                name: 'deliver_script_artifact',
                arguments: JSON.stringify({
                  filename: 'OBTERTOTAISRECIBO_modificada.sql',
                  language: 'psql',
                  kind: 'modified',
                  based_on_script_id: 'att_recibo_v1',
                  summary: 'Adicionado COALESCE na soma de VALOR.',
                  changes_summary: 'Substituído SUM(VALOR) por COALESCE(SUM(VALOR), 0) mantendo assinatura e SUSPEND.',
                  content: modifiedSql,
                }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: {
          role: 'assistant',
          content:
            '### Alterações realizadas\nAtualizei `OBTERTOTAISRECIBO` para garantir retorno `0` em vez de `NULL` quando não houver lançamentos. O script completo está disponível abaixo para copiar, salvar, abrir no editor ou comparar no Diff.',
        },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Modifique a procedure para não retornar NULL quando não houver lançamentos.',
      attachments: [attRes.file],
      context: { databases: [], activeDb: null },
      aiClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
      onActivityNote: (notes) => activityNotesLive.push(notes),
    });

    assert.equal(activityNotesLive.length, 1);
    assert.equal(msg.activityNotes?.length, 1);
    assert.equal(msg.artifacts?.length, 1);
    const art = msg.artifacts![0];
    assert.equal(art.filename, 'OBTERTOTAISRECIBO_modificada.sql');
    assert.equal(art.kind, 'modified');
    assert.equal(art.version, 2);
    assert.equal(art.content, modifiedSql);
    assert.equal(art.originalContent, originalSql);
    assert.equal(art.basedOnName, 'OBTERTOTAISRECIBO.sql');
    assert.match(msg.content, /COALESCE|NULL|lançamentos/i);
  });

  it('Scenario C: handles large scripts (> 7,500 chars) without silent truncation via read_workspace_script pagination', async () => {
    const bigLines = [
      'CREATE OR ALTER PROCEDURE SP_GIGANTE',
      'AS',
      'BEGIN',
      ...Array.from(
        { length: 450 },
        (_, i) => `  /* ETAPA_${i + 1} */ IF (1 = 1) THEN EXIT; -- padding_extra_linha_${String(i + 1).padStart(4, '0')}`
      ),
      '  /* MARCADOR_FINAL_CRITICO */',
      'END',
    ];
    const bigSql = bigLines.join('\n');
    assert.ok(bigSql.length > 25000, 'Test script should exceed 25k chars');

    const attRes = validateAndBuildAttachment({
      id: 'att_big_1',
      name: 'SP_GIGANTE.sql',
      content: bigSql,
    });
    assert.equal(attRes.ok, true);
    if (!attRes.ok) return;

    const capturedCalls: Array<Parameters<AiServiceClient['chat']>[0]> = [];
    const aiClient = createMockAiClient(
      [
        {
          ok: true,
          message: {
            role: 'assistant',
            content: 'O script é extenso; vou ler o trecho intermediário antes de concluir.',
            tool_calls: [
              {
                id: 'tc_read_mid',
                type: 'function',
                function: {
                  name: 'read_workspace_script',
                  arguments: JSON.stringify({
                    script_id: 'att_big_1',
                    start_line: 200,
                    end_line: 240,
                  }),
                },
              },
            ],
          },
        },
        {
          ok: true,
          message: {
            role: 'assistant',
            content: 'Inspecionei o trecho intermediário (ETAPA_200 a ETAPA_237) e o marcador final do script grande.',
          },
        },
      ],
      capturedCalls
    );

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Analise toda a procedure anexada, inclusive o meio dela.',
      attachments: [attRes.file],
      context: { databases: [], activeDb: null },
      aiClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
    });

    // Prompt explicitly alerts about omitted range & tool command instead of silent slice
    const firstUserWire = String(capturedCalls[0].messages[capturedCalls[0].messages.length - 1].content);
    assert.match(firstUserWire, /SCRIPT GRANDE/);
    assert.match(firstUserWire, /read_workspace_script/);

    // Tool returned the exact requested middle lines
    const toolMsg = capturedCalls[1].messages.find((m) => m.role === 'tool');
    assert.ok(toolMsg);
    const toolPayload = JSON.parse(String(toolMsg.content));
    assert.equal(toolPayload.ok, true);
    assert.equal(toolPayload.startLine, 200);
    assert.equal(toolPayload.endLine, 240);
    assert.match(toolPayload.content, /ETAPA_200/);
    assert.match(msg.content, /ETAPA_200/);
  });

  it('Scenario D: performs multi-step database procedure investigation (source + dependencies + table) with human-readable steps', async () => {
    const db = createSampleDb();
    const liveStepsSnapshots: number[] = [];

    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: 'Vou ler o código da procedure SP_CALCULAR_SALDO, mapear suas dependências e verificar a tabela PEDIDOS.',
          tool_calls: [
            {
              id: 'tc_src',
              type: 'function',
              function: {
                name: 'get_object_source',
                arguments: JSON.stringify({ category: 'PROCEDURE', object_name: 'SP_CALCULAR_SALDO' }),
              },
            },
            {
              id: 'tc_dep',
              type: 'function',
              function: {
                name: 'find_object_dependencies',
                arguments: JSON.stringify({ object_name: 'SP_CALCULAR_SALDO' }),
              },
            },
            {
              id: 'tc_tbl',
              type: 'function',
              function: {
                name: 'describe_table',
                arguments: JSON.stringify({ table_name: 'PEDIDOS' }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: {
          role: 'assistant',
          content:
            '### O que foi analisado\nCódigo-fonte da procedure `SP_CALCULAR_SALDO`, dependências e estrutura de `PEDIDOS`.\n\n### Resultado\nA procedure consulta `PEDIDOS` por `CLIENTE_ID`, mas não há índice explícito em `CLIENTE_ID` além da FK.',
        },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Analise a procedure SP_CALCULAR_SALDO e verifique problemas.',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
      onStepUpdate: (steps) => liveStepsSnapshots.push(steps.length),
    });

    assert.equal(msg.activityNotes?.length, 1);
    assert.equal(msg.steps?.length, 3);
    assert.ok(liveStepsSnapshots.length >= 3);
    assert.match(msg.steps![0].label, /Lendo código da procedure SP_CALCULAR_SALDO/i);
    assert.match(msg.steps![1].label, /Verificando dependências de SP_CALCULAR_SALDO/i);
    assert.match(msg.steps![2].label, /Analisando estrutura da tabela PEDIDOS/i);
    assert.match(msg.content, /SP_CALCULAR_SALDO/);
  });

  it('Scenario E: proposes UPDATE mutation with impacts, blocks execution until approval, and audits approval', async () => {
    const db = createSampleDb();
    let executedCount = 0;
    const audits: AiAuditEntry[] = [];

    const executeSql: ExecuteDbSqlFn = async () => {
      executedCount++;
      return makeQueryResult({ statementType: 'UPDATE', rowsAffected: 1, message: '1 registro atualizado.' });
    };

    const aiClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: 'Vou preparar o comando UPDATE com segurança para sua revisão antes de executar.',
          tool_calls: [
            {
              id: 'tc_upd',
              type: 'function',
              function: {
                name: 'propose_sql_operation',
                arguments: JSON.stringify({
                  sql: 'UPDATE CLIENTES SET SALDO = 0 WHERE ID = 10',
                  explanation: 'Zera o saldo apenas do cliente ID = 10.',
                  impacts: 'Altera 1 registro na tabela CLIENTES.',
                }),
              },
            },
          ],
        },
      },
      {
        ok: true,
        message: {
          role: 'assistant',
          content: 'Preparei a atualização abaixo. Nenhum dado foi modificado ainda — revise e aprove para executar.',
        },
      },
    ]);

    const msg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Zere o saldo do cliente 10',
      context: { databases: [db], activeDb: db },
      aiClient,
      config: createBaseConfig(),
      executeSql,
    });

    assert.equal(executedCount, 0, 'UPDATE must NEVER execute prior to explicit user approval');
    assert.equal(msg.proposals?.length, 1);
    assert.equal(msg.proposals![0].status, 'PENDING');
    assert.equal(msg.proposals![0].classification.category, 'CATEGORY_2_MUTATE');
    assert.match(msg.proposals![0].impactsText || '', /1 registro/);

    const approved = await executeApprovedProposal({
      proposal: msg.proposals![0],
      executeSql,
      onAuditRecorded: (a) => audits.push(a),
    });
    assert.equal(executedCount, 1);
    assert.equal(approved.status, 'EXECUTED');
    assert.equal(audits[0].status, 'APPROVED_EXECUTED');
  });

  it('Scenario F: handles provider errors and empty responses honestly without ever returning fake "Concluído."', async () => {
    const db = createSampleDb();

    // F1: Provider HTTP/API failure
    const failingClient = createMockAiClient([
      { ok: false, error: 'HTTP 503 — Provedor temporariamente indisponível.' },
    ]);
    const errMsg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Liste as tabelas',
      context: { databases: [db], activeDb: db },
      aiClient: failingClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
    });
    assert.ok(errMsg.error);
    assert.match(errMsg.error!, /503/);
    assert.notEqual(errMsg.content, 'Concluído.');

    // F2: Empty response after tools + empty finalization -> explicit error, NEVER "Concluído."
    const emptyAfterToolsClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'tc1', type: 'function', function: { name: 'list_objects', arguments: '{"category":"TABLE"}' } },
          ],
        },
      },
      { ok: true, message: { role: 'assistant', content: '' } },
      { ok: true, message: { role: 'assistant', content: '' } },
    ]);
    const emptyMsg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Analise as tabelas',
      context: { databases: [db], activeDb: db },
      aiClient: emptyAfterToolsClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
    });
    assert.ok(emptyMsg.error, 'Empty response must surface an explicit error');
    assert.equal(emptyMsg.content, '');
    assert.notEqual(emptyMsg.content, 'Concluído.');

    // F3: Empty response after tools recovered by controlled finalization call
    const recoveredClient = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'tc1', type: 'function', function: { name: 'list_objects', arguments: '{"category":"TABLE"}' } },
          ],
        },
      },
      { ok: true, message: { role: 'assistant', content: '' } },
      { ok: true, message: { role: 'assistant', content: 'Encontrei 2 tabelas: CLIENTES e PEDIDOS.' } },
    ]);
    const recoveredMsg = await runAiAgentTurn({
      history: [],
      userPrompt: 'Quais tabelas existem?',
      context: { databases: [db], activeDb: db },
      aiClient: recoveredClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
    });
    assert.equal(recoveredMsg.error, undefined);
    assert.match(recoveredMsg.content, /CLIENTES e PEDIDOS/);
  });

  it('Scenario G: preserves conversation continuity so a 2nd script edit builds on v2 modified, NOT v1 original', async () => {
    const v1Sql = 'CREATE OR ALTER PROCEDURE SP_CONTA\nAS\nBEGIN\n  /* V1 */\nEND';
    const v2Sql = 'CREATE OR ALTER PROCEDURE SP_CONTA\nAS\nBEGIN\n  /* V2: COALESCE */\nEND';
    const v3Sql = 'CREATE OR ALTER PROCEDURE SP_CONTA\nAS\nBEGIN\n  /* V2: COALESCE */\n  /* V3: EXCEPTION */\nEND';

    const attRes = validateAndBuildAttachment({
      id: 'att_conta_v1',
      name: 'SP_CONTA.sql',
      content: v1Sql,
    });
    assert.equal(attRes.ok, true);
    if (!attRes.ok) return;

    // Turn 1 produces v2
    const turn1Client = createMockAiClient([
      {
        ok: true,
        message: {
          role: 'assistant',
          content: 'Aplicando primeiro ajuste na SP_CONTA.',
          tool_calls: [
            {
              id: 'tc_v2',
              type: 'function',
              function: {
                name: 'deliver_script_artifact',
                arguments: JSON.stringify({
                  kind: 'modified',
                  based_on_script_id: 'att_conta_v1',
                  content: v2Sql,
                  changes_summary: 'Adicionado COALESCE.',
                }),
              },
            },
          ],
        },
      },
      { ok: true, message: { role: 'assistant', content: 'Versão v2 entregue.' } },
    ]);

    const turn1Assistant = await runAiAgentTurn({
      history: [],
      userPrompt: 'Adicione COALESCE na SP_CONTA.',
      attachments: [attRes.file],
      context: { databases: [], activeDb: null },
      aiClient: turn1Client,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
    });
    assert.equal(turn1Assistant.artifacts?.[0].version, 2);

    // Turn 2 asks for a second modification WITHOUT re-attaching the file
    const historyAfterTurn1 = [
      {
        id: 'u1',
        role: 'user' as const,
        content: 'Adicione COALESCE na SP_CONTA.',
        attachments: [attRes.file],
        timestamp: new Date().toISOString(),
      },
      turn1Assistant,
    ];

    const capturedTurn2: Array<Parameters<AiServiceClient['chat']>[0]> = [];
    const turn2Client = createMockAiClient(
      [
        {
          ok: true,
          message: {
            role: 'assistant',
            content: 'Vou partir da versão modificada (v2) e adicionar o bloco de exceção.',
            tool_calls: [
              {
                id: 'tc_v3',
                type: 'function',
                function: {
                  name: 'deliver_script_artifact',
                  arguments: JSON.stringify({
                    kind: 'modified',
                    // Even if model refers to original filename, registry resolves to LATEST (v2)!
                    based_on_script_id: 'SP_CONTA.sql',
                    content: v3Sql,
                    changes_summary: 'Adicionado tratamento de exceção mantendo COALESCE da v2.',
                  }),
                },
              },
            ],
          },
        },
        { ok: true, message: { role: 'assistant', content: 'Versão v3 gerada sobre a v2.' } },
      ],
      capturedTurn2
    );

    const turn2Assistant = await runAiAgentTurn({
      history: historyAfterTurn1,
      userPrompt: 'Agora adicione tratamento de exceção nela.',
      context: { databases: [], activeDb: null },
      aiClient: turn2Client,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
    });

    assert.equal(turn2Assistant.artifacts?.length, 1);
    const artV3 = turn2Assistant.artifacts![0];
    assert.equal(artV3.version, 3);
    assert.equal(artV3.filename, 'SP_CONTA_v3.sql');
    assert.equal(artV3.basedOnVersion, 2, 'Second edit MUST build on v2, never revert to v1');
    assert.equal(artV3.originalContent, v2Sql, 'Diff base MUST be v2 content');
    assert.match(String(capturedTurn2[0].messages[0].content), /VERSÃO MAIS RECENTE/);
  });

  it('Scenario H: cleanly interrupts operation on AbortController cancellation without claiming completion', async () => {
    const db = createSampleDb();
    const controller = new AbortController();

    const slowClient: AiServiceClient = {
      async getConfig() {
        return { ok: true, config: createBaseConfig() };
      },
      async setConfig() {
        return { ok: true, config: createBaseConfig() };
      },
      async testConnection() {
        return { ok: true };
      },
      async listModels() {
        return { ok: true, models: [] };
      },
      async cancelRequest() {
        return { ok: true, canceled: true };
      },
      async chat(payload) {
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            resolve({ ok: true, message: { role: 'assistant', content: 'Resposta tardia' } });
          }, 5000);
          payload.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve({ ok: false, canceled: true, error: 'Cancelado' });
          });
        });
      },
    };

    const turnPromise = runAiAgentTurn({
      history: [],
      userPrompt: 'Faça uma análise pesada',
      context: { databases: [db], activeDb: db },
      aiClient: slowClient,
      config: createBaseConfig(),
      executeSql: async () => makeQueryResult(),
      signal: controller.signal,
    });

    setTimeout(() => controller.abort(), 25);
    const msg = await turnPromise;

    assert.equal(msg.canceled, true);
    assert.match(msg.content, /cancelada/i);
    assert.ok(!/Concluído\./i.test(msg.content), 'Canceled turn must never claim completion');
  });
});

