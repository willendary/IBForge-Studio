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
