import { QueryResult } from './types';
import { AiChatMessagePayload, DesktopAiConfig } from './autoUpdater';
import { AiServiceClient } from './aiService';
import {
  ActiveWorkspaceContext,
  AI_AGENT_TOOLS,
  buildCompactSystemPrompt,
  runMetadataInspectionTool,
  serializeQueryResultForModel,
} from './aiDbContext';
import {
  AiAuditEntry,
  appendAiAuditEntry,
  classifySqlOperation,
  SqlSafetyClassification,
  verifyApprovedSqlExecution,
} from './aiSqlSafety';

export interface AiToolStep {
  id: string;
  toolName: string;
  label: string;
  status: 'running' | 'done' | 'blocked' | 'error';
  detail?: string;
}

export interface AiInlineQueryResult {
  id: string;
  sql: string;
  purpose?: string;
  databaseAlias: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  durationMs: number;
  plan?: string;
}

export type ProposalStatus = 'PENDING' | 'EXECUTING' | 'EXECUTED' | 'CANCELLED' | 'FAILED' | 'BLOCKED';

export type ProposalTxStatus = 'PENDING_COMMIT' | 'AUTO_COMMITTED' | 'COMMITTED' | 'ROLLED_BACK';

export interface PendingSqlProposal {
  id: string;
  sql: string;
  explanation: string;
  impactsText?: string;
  databaseId: string;
  databaseAlias: string;
  environment?: string;
  classification: SqlSafetyClassification;
  status: ProposalStatus;
  executionResult?: {
    ok: boolean;
    message?: string;
    error?: string;
    rowCount?: number;
    durationMs?: number;
    columns?: string[];
    rows?: Record<string, unknown>[];
    txStatus?: ProposalTxStatus;
    txId?: number;
  };
}

export interface AiUserOption {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface AiQuestionPrompt {
  id: string;
  question: string;
  context?: string;
  options: AiUserOption[];
  allowMultiple: boolean;
  allowOther: boolean;
  status: 'PENDING' | 'ANSWERED' | 'DISMISSED';
  selectedIds?: string[];
  otherText?: string;
  answeredText?: string;
}

export interface AiChatUiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  model?: string;
  error?: string;
  canceled?: boolean;
  steps?: AiToolStep[];
  queryResults?: AiInlineQueryResult[];
  proposals?: PendingSqlProposal[];
  questions?: AiQuestionPrompt[];
}

export interface AiConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  databaseAlias?: string;
  messages: AiChatUiMessage[];
}

export const AI_CONVERSATIONS_STORAGE_KEY = 'ibforge_ai_conversations_v1';
const MAX_CONVERSATIONS = 25;
const MAX_TOOL_ROUNDS = 6;

function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function loadAiConversations(): AiConversation[] {
  try {
    const raw = localStorage.getItem(AI_CONVERSATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAiConversations(conversations: AiConversation[]): void {
  try {
    const trimmed = conversations.slice(0, MAX_CONVERSATIONS).map((c) => ({
      ...c,
      messages: c.messages.slice(-60),
    }));
    localStorage.setItem(AI_CONVERSATIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota issues
  }
}

export function createEmptyConversation(databaseAlias?: string): AiConversation {
  const now = new Date().toISOString();
  return {
    id: genId('conv'),
    title: 'Nova conversa',
    createdAt: now,
    updatedAt: now,
    databaseAlias,
    messages: [],
  };
}

export type ExecuteDbSqlFn = (
  dbId: string,
  sql: string,
  options?: { prepareOnly?: boolean; readOnly?: boolean; commitAfter?: boolean }
) => Promise<QueryResult & { txPending?: boolean; txId?: number; txCommitted?: boolean }>;

export interface RunAiAgentTurnParams {
  history: AiChatUiMessage[];
  userPrompt: string;
  context: ActiveWorkspaceContext;
  aiClient: AiServiceClient;
  config: DesktopAiConfig;
  executeSql: ExecuteDbSqlFn;
  onStepUpdate?: (steps: AiToolStep[]) => void;
  onAuditRecorded?: (entry: AiAuditEntry) => void;
  signal?: AbortSignal;
}

export async function runAiAgentTurn(params: RunAiAgentTurnParams): Promise<AiChatUiMessage> {
  const {
    history,
    userPrompt,
    context,
    aiClient,
    config,
    executeSql,
    onStepUpdate,
    onAuditRecorded,
    signal,
  } = params;

  const steps: AiToolStep[] = [];
  const queryResults: AiInlineQueryResult[] = [];
  const proposals: PendingSqlProposal[] = [];
  const questions: AiQuestionPrompt[] = [];

  const pushStep = (step: AiToolStep) => {
    steps.push(step);
    onStepUpdate?.([...steps]);
  };
  const updateStep = (id: string, patch: Partial<AiToolStep>) => {
    const idx = steps.findIndex((s) => s.id === id);
    if (idx >= 0) {
      steps[idx] = { ...steps[idx], ...patch };
      onStepUpdate?.([...steps]);
    }
  };

  const recordAudit = (entry: Omit<AiAuditEntry, 'id' | 'timestamp'>) => {
    const full: AiAuditEntry = {
      id: genId('audit'),
      timestamp: new Date().toISOString(),
      ...entry,
    };
    appendAiAuditEntry(full);
    onAuditRecorded?.(full);
  };

  const systemPrompt = buildCompactSystemPrompt(context);
  const wireMessages: AiChatMessagePayload[] = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-14).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: 'user', content: userPrompt },
  ];

  let finalContent = '';
  let lastModel = config.model;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (signal?.aborted) {
      return {
        id: genId('msg'),
        role: 'assistant',
        content: finalContent || 'Operação cancelada pelo usuário.',
        timestamp: new Date().toISOString(),
        canceled: true,
        steps,
        queryResults,
        proposals,
        questions,
      };
    }

    const requestId = genId('aireq');
    const res = await aiClient.chat({
      requestId,
      messages: wireMessages,
      tools: AI_AGENT_TOOLS,
      toolChoice: 'auto',
      model: config.model,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      timeoutMs: config.timeoutMs,
      signal,
    });

    if (!res.ok || !res.message) {
      return {
        id: genId('msg'),
        role: 'assistant',
        content: finalContent || '',
        timestamp: new Date().toISOString(),
        model: res.model || lastModel,
        canceled: Boolean(res.canceled),
        error: res.error || 'Falha ao obter resposta do provedor de IA.',
        steps,
        queryResults,
        proposals,
        questions,
      };
    }

    lastModel = res.model || lastModel;
    const toolCalls = res.message.tool_calls || [];

    if (toolCalls.length === 0) {
      finalContent = res.message.content || '';
      break;
    }

    // Add assistant message with tool_calls to conversation wire
    wireMessages.push({
      role: 'assistant',
      content: res.message.content || null,
      tool_calls: toolCalls,
    });

    // Process each tool call deterministically with independent SQL safety enforcement
    for (const tc of toolCalls) {
      if (signal?.aborted) break;
      const toolName = tc.function?.name || '';
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      // 1. Metadata inspection tools (safe read-only against loaded catalog)
      const metaAttempt = runMetadataInspectionTool(toolName, parsedArgs, context);
      if (metaAttempt.handled) {
        const stepId = genId('step');
        pushStep({
          id: stepId,
          toolName,
          label: metaAttempt.stepLabel,
          status: metaAttempt.output?.ok ? 'done' : 'error',
        });
        wireMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify(metaAttempt.output),
        });
        continue;
      }

      const activeDb = context.activeDb;

      // 2. Read-only SELECT execution tool (INDEPENDENTLY verified as CATEGORY_1_READ!)
      if (toolName === 'execute_select_query' || toolName === 'analyze_query_plan') {
        const sql = String(parsedArgs.sql || '').trim();
        const purpose = parsedArgs.purpose ? String(parsedArgs.purpose) : undefined;
        const isPlanOnly = toolName === 'analyze_query_plan';
        const stepId = genId('step');

        if (!activeDb || !activeDb.id) {
          pushStep({ id: stepId, toolName, label: 'Consulta bloqueada (sem banco ativo)', status: 'error' });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({ ok: false, error: 'Nenhum banco de dados selecionado.' }),
          });
          continue;
        }

        const classification = classifySqlOperation(sql, activeDb.alias);

        // SECURITY GATE: Never execute non-Category-1 SQL via execute_select_query!
        if (classification.category !== 'CATEGORY_1_READ') {
          const proposal: PendingSqlProposal = {
            id: genId('prop'),
            sql,
            explanation:
              purpose ||
              `Operação classificada como ${classification.operationType}. Confirmação manual obrigatória.`,
            impactsText: classification.impacts.join(' '),
            databaseId: activeDb.id,
            databaseAlias: activeDb.alias,
            environment: activeDb.environment,
            classification,
            status: 'PENDING',
          };
          proposals.push(proposal);
          pushStep({
            id: stepId,
            toolName,
            label: `Bloqueado para confirmação (${classification.operationType})`,
            status: 'blocked',
          });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({
              ok: false,
              requiresUserConfirmation: true,
              category: classification.category,
              message:
                'Este comando NÃO é somente leitura. Foi criado automaticamente um card de confirmação para o usuário revisar e aprovar antes de qualquer execução.',
            }),
          });
          continue;
        }

        // Respect user preference if autoExecuteReadOnly is turned OFF
        if (!isPlanOnly && config.autoExecuteReadOnly === false) {
          const proposal: PendingSqlProposal = {
            id: genId('prop'),
            sql,
            explanation: purpose || 'Consulta SELECT proposta (execução automática desativada nas configurações).',
            impactsText: 'Somente leitura — aguardando sua autorização.',
            databaseId: activeDb.id,
            databaseAlias: activeDb.alias,
            environment: activeDb.environment,
            classification: { ...classification, requiresConfirmation: true },
            status: 'PENDING',
          };
          proposals.push(proposal);
          pushStep({
            id: stepId,
            toolName,
            label: 'Consulta SELECT aguardando confirmação',
            status: 'blocked',
          });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({
              ok: false,
              requiresUserConfirmation: true,
              message:
                'A execução automática de SELECT está desativada nas configurações. Um card de aprovação foi exibido ao usuário.',
            }),
          });
          continue;
        }

        if (!activeDb.connected) {
          pushStep({
            id: stepId,
            toolName,
            label: `Banco "${activeDb.alias}" desconectado`,
            status: 'error',
          });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({
              ok: false,
              error: `O banco "${activeDb.alias}" não está conectado. Peça ao usuário para conectar no Database Explorer.`,
            }),
          });
          continue;
        }

        pushStep({
          id: stepId,
          toolName,
          label: isPlanOnly
            ? `Analisando plano de execução em ${activeDb.alias}`
            : purpose
              ? `Executando consulta: ${purpose}`
              : `Executando SELECT em ${activeDb.alias}`,
          status: 'running',
        });

        try {
          const qRes = await executeSql(activeDb.id, sql, {
            prepareOnly: isPlanOnly,
            readOnly: true,
          });
          updateStep(stepId, {
            status: qRes.success ? 'done' : 'error',
            detail: qRes.success
              ? isPlanOnly
                ? qRes.plan?.planText || 'Plano analisado'
                : `${qRes.rows.length} linha(s) · ${qRes.durationMs} ms`
              : qRes.error,
          });

          recordAudit({
            databaseId: activeDb.id,
            databaseAlias: activeDb.alias,
            environment: activeDb.environment,
            category: 'CATEGORY_1_READ',
            operationType: isPlanOnly ? 'EXPLAIN PLAN' : 'SELECT',
            targetObject: null,
            sql,
            sqlFingerprint: classification.sqlFingerprint,
            status: qRes.success ? 'AUTO_EXECUTED' : 'FAILED',
            rowCount: qRes.rows.length,
            durationMs: qRes.durationMs,
            error: qRes.success ? undefined : qRes.error,
          });

          if (qRes.success && !isPlanOnly && qRes.columns.length > 0) {
            queryResults.push({
              id: genId('qres'),
              sql,
              purpose,
              databaseAlias: activeDb.alias,
              columns: qRes.columns.map((c) => c.name),
              rows: qRes.rows as Record<string, unknown>[],
              rowCount: qRes.rows.length,
              durationMs: qRes.durationMs,
              plan: qRes.plan?.planText,
            });
          }

          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify(serializeQueryResultForModel(qRes)),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          updateStep(stepId, { status: 'error', detail: msg });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({ ok: false, error: msg }),
          });
        }
        continue;
      }

      // 3. Mutating / Destructive Proposal Tool (NEVER executes directly!)
      if (toolName === 'propose_sql_operation') {
        const sql = String(parsedArgs.sql || '').trim();
        const explanation = String(parsedArgs.explanation || 'Operação SQL proposta pelo assistente.').trim();
        const impactsText = parsedArgs.impacts ? String(parsedArgs.impacts).trim() : undefined;
        const dbId = activeDb?.id || '';
        const dbAlias = activeDb?.alias || 'Banco ativo';
        const classification = classifySqlOperation(sql, dbAlias);

        const proposal: PendingSqlProposal = {
          id: genId('prop'),
          sql,
          explanation,
          impactsText: impactsText || classification.impacts.join(' '),
          databaseId: dbId,
          databaseAlias: dbAlias,
          environment: activeDb?.environment,
          classification: {
            ...classification,
            requiresConfirmation: true,
          },
          status: 'PENDING',
        };
        proposals.push(proposal);

        pushStep({
          id: genId('step'),
          toolName,
          label: `Proposta preparada para confirmação (${classification.operationType})`,
          status: 'blocked',
        });

        wireMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify({
            ok: true,
            executed: false,
            awaitingUserApproval: true,
            category: classification.category,
            targetObject: classification.targetObject,
            requiresTypedObjectName: classification.requiresTypedObjectName,
            message:
              'Card de confirmação exibido ao usuário. NÃO afirme que o comando foi executado — informe que aguarda aprovação explícita no painel.',
          }),
        });
        continue;
      }

      // 4. Interactive decision / options prompt tool
      if (toolName === 'ask_user_options') {
        const questionText = String(parsedArgs.question || '').trim();
        const rawOptions = Array.isArray(parsedArgs.options) ? parsedArgs.options : [];
        const normalizedOptions: AiUserOption[] = rawOptions
          .map((opt, idx): AiUserOption | null => {
            if (typeof opt === 'string' && opt.trim()) {
              return { id: `opt_${idx + 1}`, label: opt.trim() };
            }
            if (opt && typeof opt === 'object') {
              const o = opt as Record<string, unknown>;
              const label = String(o.label || '').trim();
              if (!label) return null;
              return {
                id: String(o.id || `opt_${idx + 1}`).trim(),
                label,
                description: o.description ? String(o.description).trim() : undefined,
                recommended: Boolean(o.recommended),
              };
            }
            return null;
          })
          .filter((item): item is AiUserOption => item !== null)
          .slice(0, 8);

        if (questionText && normalizedOptions.length > 0) {
          const promptCard: AiQuestionPrompt = {
            id: genId('qopt'),
            question: questionText,
            context: parsedArgs.context ? String(parsedArgs.context).trim() : undefined,
            options: normalizedOptions,
            allowMultiple: Boolean(parsedArgs.allow_multiple),
            allowOther: parsedArgs.allow_other !== false,
            status: 'PENDING',
          };
          questions.push(promptCard);
          pushStep({
            id: genId('step'),
            toolName,
            label: `Aguardando decisão do usuário (${normalizedOptions.length} opções)`,
            status: 'blocked',
          });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({
              ok: true,
              displayedToUser: true,
              awaitingUserChoice: true,
              message:
                'As opções clicáveis já foram exibidas ao usuário no chat. NÃO repita a lista de opções em texto — apenas aguarde a escolha do usuário.',
            }),
          });
          continue;
        }
      }

      // Unknown tool fallback
      wireMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: toolName,
        content: JSON.stringify({ ok: false, error: `Ferramenta não suportada: ${toolName}` }),
      });
    }
  }

  if (!finalContent && proposals.length > 0) {
    finalContent =
      'Preparei a operação SQL abaixo para sua revisão. Revise o comando e os impactos e confirme caso deseje executar.';
  } else if (!finalContent && questions.length > 0) {
    finalContent = 'Escolha uma das opções abaixo para continuarmos.';
  }

  return {
    id: genId('msg'),
    role: 'assistant',
    content: finalContent || 'Concluído.',
    timestamp: new Date().toISOString(),
    model: lastModel,
    steps,
    queryResults,
    proposals,
    questions,
  };
}

export interface ExecuteApprovedProposalParams {
  proposal: PendingSqlProposal;
  typedConfirmation?: string;
  commitAfter?: boolean;
  executeSql: ExecuteDbSqlFn;
  onRefreshMetadata?: (dbId: string) => void;
  onAuditRecorded?: (entry: AiAuditEntry) => void;
}

export async function executeApprovedProposal(
  params: ExecuteApprovedProposalParams
): Promise<PendingSqlProposal> {
  const { proposal, typedConfirmation, commitAfter, executeSql, onRefreshMetadata, onAuditRecorded } = params;

  const recordAudit = (status: AiAuditEntry['status'], extra?: Partial<AiAuditEntry>) => {
    const entry: AiAuditEntry = {
      id: genId('audit'),
      timestamp: new Date().toISOString(),
      databaseId: proposal.databaseId,
      databaseAlias: proposal.databaseAlias,
      environment: proposal.environment,
      category: proposal.classification.category,
      operationType: proposal.classification.operationType,
      targetObject: proposal.classification.targetObject,
      sql: proposal.sql,
      sqlFingerprint: proposal.classification.sqlFingerprint,
      status,
      ...extra,
    };
    appendAiAuditEntry(entry);
    onAuditRecorded?.(entry);
  };

  // Independent re-verification of exact SQL hash & Category 3 typed object name
  const verification = verifyApprovedSqlExecution({
    sqlToExecute: proposal.sql,
    approvedFingerprint: proposal.classification.sqlFingerprint,
    classification: proposal.classification,
    typedConfirmation,
  });

  if (!verification.ok) {
    recordAudit('BLOCKED', { error: verification.error });
    return {
      ...proposal,
      status: 'BLOCKED',
      executionResult: {
        ok: false,
        error: verification.error || 'Execução bloqueada pela validação de segurança.',
      },
    };
  }

  if (!proposal.databaseId) {
    const err = 'Nenhum banco de dados ativo vinculado a esta operação.';
    recordAudit('FAILED', { error: err });
    return {
      ...proposal,
      status: 'FAILED',
      executionResult: { ok: false, error: err },
    };
  }

  try {
    const result = await executeSql(proposal.databaseId, proposal.sql, {
      readOnly: false,
      commitAfter: Boolean(commitAfter),
    });
    if (!result.success) {
      recordAudit('FAILED', { durationMs: result.durationMs, error: result.error });
      return {
        ...proposal,
        status: 'FAILED',
        executionResult: {
          ok: false,
          error: result.error || 'Falha ao executar SQL no Firebird.',
          durationMs: result.durationMs,
        },
      };
    }

    const txStatus: ProposalTxStatus | undefined = result.txPending
      ? 'PENDING_COMMIT'
      : result.txCommitted || commitAfter
        ? 'AUTO_COMMITTED'
        : undefined;

    recordAudit('APPROVED_EXECUTED', {
      rowCount: result.rows.length || result.rowsAffected,
      durationMs: result.durationMs,
      summary:
        result.message ||
        (txStatus === 'PENDING_COMMIT'
          ? 'Executado na transação ativa (aguardando COMMIT).'
          : 'Executado com sucesso.'),
    });

    // Automatically refresh DB metadata after DDL changes so Explorer & AI stay synchronized
    if (/\b(?:CREATE|ALTER|RECREATE|DROP|GRANT|REVOKE|COMMENT)\b/i.test(proposal.classification.operationType)) {
      onRefreshMetadata?.(proposal.databaseId);
    }

    return {
      ...proposal,
      status: 'EXECUTED',
      executionResult: {
        ok: true,
        message: result.message || 'Comando executado com sucesso no Firebird.',
        rowCount: result.rows.length || result.rowsAffected || 0,
        durationMs: result.durationMs,
        columns: result.columns.map((c) => c.name),
        rows: result.rows as Record<string, unknown>[],
        txStatus,
        txId: result.txId,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordAudit('FAILED', { error: msg });
    return {
      ...proposal,
      status: 'FAILED',
      executionResult: { ok: false, error: msg },
    };
  }
}

export function cancelProposal(
  proposal: PendingSqlProposal,
  onAuditRecorded?: (entry: AiAuditEntry) => void
): PendingSqlProposal {
  const entry: AiAuditEntry = {
    id: genId('audit'),
    timestamp: new Date().toISOString(),
    databaseId: proposal.databaseId,
    databaseAlias: proposal.databaseAlias,
    environment: proposal.environment,
    category: proposal.classification.category,
    operationType: proposal.classification.operationType,
    targetObject: proposal.classification.targetObject,
    sql: proposal.sql,
    sqlFingerprint: proposal.classification.sqlFingerprint,
    status: 'CANCELLED',
    summary: 'Operação cancelada pelo usuário.',
  };
  appendAiAuditEntry(entry);
  onAuditRecorded?.(entry);
  return {
    ...proposal,
    status: 'CANCELLED',
  };
}
