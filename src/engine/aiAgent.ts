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
import {
  AiAttachedFile,
  AiScriptArtifact,
  AiScriptRegistryEntry,
  buildConversationScriptRegistry,
  computeCanonicalGroupKey,
  countLines,
  DEFAULT_INLINE_SCRIPT_BUDGET,
  deriveModifiedFilename,
  detectFirebirdScriptInfo,
  extractFallbackArtifactFromMarkdown,
  formatScriptForPrompt,
  inferScriptLanguage,
  normalizeLineEndings,
  readScriptSlice,
} from './aiScripts';

export type AiToolStepCategory = 'analysis' | 'database' | 'script' | 'decision' | 'safety';

export interface AiToolStep {
  id: string;
  toolName: string;
  label: string;
  status: 'running' | 'done' | 'blocked' | 'error';
  category?: AiToolStepCategory;
  detail?: string;
  durationMs?: number;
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
  truncatedByTokenLimit?: boolean;
  attachments?: AiAttachedFile[];
  artifacts?: AiScriptArtifact[];
  activityNotes?: string[];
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
const MAX_TOOL_ROUNDS = 10;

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
  const base = conversations.slice(0, MAX_CONVERSATIONS).map((c) => ({
    ...c,
    messages: c.messages.slice(-60),
  }));

  try {
    localStorage.setItem(AI_CONVERSATIONS_STORAGE_KEY, JSON.stringify(base));
    return;
  } catch {
    // Fallback on quota exceeded: progressively drop older conversations while keeping active ones intact
  }

  for (let keepCount = Math.min(base.length, 10); keepCount >= 1; keepCount--) {
    try {
      const subset = base.slice(0, keepCount).map((conv, idx) =>
        idx === 0
          ? conv
          : {
              ...conv,
              messages: conv.messages.slice(-25).map((m) => ({
                ...m,
                artifacts: m.artifacts?.map((a) => ({
                  ...a,
                  originalContent: undefined,
                })),
              })),
            }
      );
      localStorage.setItem(AI_CONVERSATIONS_STORAGE_KEY, JSON.stringify(subset));
      return;
    } catch {
      // continue shrinking
    }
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
  attachments?: AiAttachedFile[];
  context: ActiveWorkspaceContext;
  aiClient: AiServiceClient;
  config: DesktopAiConfig;
  executeSql: ExecuteDbSqlFn;
  onStepUpdate?: (steps: AiToolStep[]) => void;
  onActivityNote?: (notes: string[]) => void;
  onArtifactReady?: (artifacts: AiScriptArtifact[]) => void;
  onPhaseChange?: (phase: string) => void;
  onAuditRecorded?: (entry: AiAuditEntry) => void;
  signal?: AbortSignal;
}

/**
 * Formats a historical UI message for LLM context continuity so previous attachments,
 * generated artifact versions, executed queries, and proposal statuses are never forgotten.
 */
function formatHistoryMessageForWire(msg: AiChatUiMessage): string {
  const parts: string[] = [];
  if (msg.content && msg.content.trim()) {
    parts.push(msg.content.trim());
  }

  if (msg.attachments && msg.attachments.length > 0) {
    const attSummary = msg.attachments
      .map(
        (a) =>
          `- [ARQUIVO ANEXADO] id="${a.id}" · arquivo="${a.name}" (${a.lineCount} linhas, ${a.charCount} chars${
            a.detectedKind ? `, ${a.detectedKind}` : ''
          })`
      )
      .join('\n');
    parts.push(`Arquivos anexados nesta mensagem:\n${attSummary}`);
  }

  if (msg.artifacts && msg.artifacts.length > 0) {
    const artSummary = msg.artifacts
      .map(
        (art) =>
          `- [ARTEFATO ENTREGUE] id="${art.id}" · arquivo="${art.filename}" · v${art.version} (${art.kind}, ${art.lineCount} linhas${
            art.basedOnName ? `, baseado em ${art.basedOnName}` : ''
          })${art.changesSummary ? ` · Alterações: ${art.changesSummary}` : ''}`
      )
      .join('\n');
    parts.push(`Artefatos de script entregues nesta resposta:\n${artSummary}`);
  }

  if (msg.queryResults && msg.queryResults.length > 0) {
    const qrSummary = msg.queryResults
      .map(
        (qr) =>
          `- Consulta executada em ${qr.databaseAlias}: ${qr.rowCount} linha(s) (${qr.columns.slice(0, 8).join(', ')})`
      )
      .join('\n');
    parts.push(`Consultas executadas:\n${qrSummary}`);
  }

  if (msg.proposals && msg.proposals.length > 0) {
    const propSummary = msg.proposals
      .map(
        (p) =>
          `- Proposta ${p.classification.operationType} em ${p.databaseAlias}: status=${p.status}`
      )
      .join('\n');
    parts.push(`Operações propostas:\n${propSummary}`);
  }

  return parts.join('\n\n') || (msg.error ? `[Erro anterior: ${msg.error}]` : '');
}

function buildCurrentUserWireContent(
  userPrompt: string,
  attachments: AiAttachedFile[],
  registryEntries: AiScriptRegistryEntry[]
): string {
  const basePrompt = userPrompt.trim();
  if (attachments.length === 0) {
    return basePrompt;
  }

  // Distribute inline budget smartly across attached files in the current turn
  const totalBudget = Math.max(DEFAULT_INLINE_SCRIPT_BUDGET, 22000);
  const perFileBudget = Math.max(6000, Math.floor(totalBudget / attachments.length));

  const attachmentBlocks = attachments.map((att) => {
    const entry = registryEntries.find((e) => e.scriptId === att.id);
    if (entry) {
      return formatScriptForPrompt(entry, perFileBudget);
    }
    return formatScriptForPrompt(
      {
        scriptId: att.id,
        groupKey: computeCanonicalGroupKey(att.name, att.content),
        name: att.name,
        source: 'attachment',
        version: 1,
        isLatest: true,
        language: att.language,
        detectedKind: att.detectedKind,
        detectedObjectName: att.detectedObjectName,
        lineCount: att.lineCount,
        charCount: att.charCount,
        content: att.content,
      },
      perFileBudget
    );
  });

  const promptLine = basePrompt || 'Analise os arquivos anexados abaixo.';
  return `${promptLine}\n\n---\nARQUIVOS ANEXADOS PELO USUÁRIO NESTA MENSAGEM:\n\n${attachmentBlocks.join('\n\n')}`;
}

function buildCancellationMessage(steps: AiToolStep[], artifacts: AiScriptArtifact[]): string {
  const doneSteps = steps.filter((s) => s.status === 'done').length;
  const lines = ['**Operação cancelada pelo usuário.**'];
  if (doneSteps > 0) {
    lines.push(
      `A execução foi interrompida após ${doneSteps} etapa(s) concluída(s). A solicitação não foi finalizada.`
    );
  } else {
    lines.push('Nenhuma alteração foi aplicada e a análise foi interrompida antes da conclusão.');
  }
  if (artifacts.length > 0) {
    lines.push(
      `Atenção: ${artifacts.length} artefato(s) intermediário(s) já haviam sido preparados antes do cancelamento — revise com cuidado antes de usar.`
    );
  }
  return lines.join('\n\n');
}

function buildStructuredArtifactFallbackSummary(artifacts: AiScriptArtifact[]): string {
  const items = artifacts.map((art) => {
    const baseNote = art.basedOnName ? ` a partir de \`${art.basedOnName}\`` : '';
    const changes = art.changesSummary || art.summary || 'Script completo preparado para revisão e uso.';
    return `- **${art.filename}** (v${art.version} · ${art.lineCount} linhas${baseNote}): ${changes}`;
  });
  return [
    '### Resultado da geração de script',
    '',
    'Preparei o script completo abaixo como artefato pronto para copiar, salvar em novo arquivo, abrir no Editor SQL ou comparar as diferenças:',
    ...items,
  ].join('\n');
}

export async function runAiAgentTurn(params: RunAiAgentTurnParams): Promise<AiChatUiMessage> {
  const {
    history,
    userPrompt,
    attachments = [],
    context,
    aiClient,
    config,
    executeSql,
    onStepUpdate,
    onActivityNote,
    onArtifactReady,
    onPhaseChange,
    onAuditRecorded,
    signal,
  } = params;

  const steps: AiToolStep[] = [];
  const queryResults: AiInlineQueryResult[] = [];
  const proposals: PendingSqlProposal[] = [];
  const questions: AiQuestionPrompt[] = [];
  const artifacts: AiScriptArtifact[] = [];
  const activityNotes: string[] = [];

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
  const pushActivityNote = (note: string) => {
    const clean = note.trim();
    if (!clean) return;
    if (activityNotes[activityNotes.length - 1] !== clean) {
      activityNotes.push(clean);
      onActivityNote?.([...activityNotes]);
    }
  };

  const finalizeCanceledState = (model?: string): AiChatUiMessage => {
    for (let i = 0; i < steps.length; i++) {
      if (steps[i].status === 'running') {
        steps[i] = { ...steps[i], status: 'error', detail: 'Cancelado pelo usuário' };
      }
    }
    onStepUpdate?.([...steps]);
    return {
      id: genId('msg'),
      role: 'assistant',
      content: buildCancellationMessage(steps, artifacts),
      timestamp: new Date().toISOString(),
      model: model || config.model,
      canceled: true,
      steps,
      activityNotes: activityNotes.length > 0 ? activityNotes : undefined,
      artifacts: artifacts.length > 0 ? artifacts : undefined,
      queryResults,
      proposals,
      questions,
    };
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

  // Build deterministic version-aware registry of all scripts in conversation + current attachments + active editor
  const scriptRegistry = buildConversationScriptRegistry(history, attachments, context.activeEditor);
  const liveEntries: AiScriptRegistryEntry[] = [...scriptRegistry.entries];

  const findLiveScript = (idOrName: string): AiScriptRegistryEntry | undefined => {
    const q = String(idOrName || '').trim();
    if (!q) return undefined;
    const upper = q.toUpperCase();
    // Exact ID first
    const byId = liveEntries.find((e) => e.scriptId.toUpperCase() === upper);
    if (byId) return byId;

    // Canonical group key -> return latest entry in liveEntries
    const groupKey = computeCanonicalGroupKey(q);
    for (let i = liveEntries.length - 1; i >= 0; i--) {
      if (liveEntries[i].groupKey === groupKey) return liveEntries[i];
    }

    // Exact filename/object name -> latest
    for (let i = liveEntries.length - 1; i >= 0; i--) {
      const e = liveEntries[i];
      if (
        e.name.toUpperCase() === upper ||
        (e.detectedObjectName && e.detectedObjectName.toUpperCase() === upper)
      ) {
        return e;
      }
    }

    // Substring match -> latest
    for (let i = liveEntries.length - 1; i >= 0; i--) {
      const e = liveEntries[i];
      if (
        e.name.toUpperCase().includes(upper) ||
        (e.detectedObjectName && e.detectedObjectName.toUpperCase().includes(upper))
      ) {
        return e;
      }
    }
    return undefined;
  };

  const getLatestLiveScript = (): AiScriptRegistryEntry | undefined => {
    for (let i = liveEntries.length - 1; i >= 0; i--) {
      if (liveEntries[i].source === 'artifact' || liveEntries[i].source === 'attachment') {
        return liveEntries[i];
      }
    }
    return liveEntries.find((e) => e.source === 'active_editor');
  };

  const getNextLiveVersion = (groupKey: string): number => {
    let maxVer = 0;
    for (const e of liveEntries) {
      if (e.groupKey === groupKey && e.version > maxVer) {
        maxVer = e.version;
      }
    }
    return maxVer + 1;
  };

  const systemPrompt = buildCompactSystemPrompt(context, scriptRegistry);

  const historyWire: AiChatMessagePayload[] = history
    .slice(-16)
    .map((m) => ({
      role: m.role,
      content: formatHistoryMessageForWire(m),
    }))
    .filter((m) => Boolean(m.content));

  const currentUserWire = buildCurrentUserWireContent(userPrompt, attachments, liveEntries);

  const wireMessages: AiChatMessagePayload[] = [
    { role: 'system', content: systemPrompt },
    ...historyWire,
    { role: 'user', content: currentUserWire },
  ];

  let finalContent = '';
  let lastModel = config.model;
  let lastFinishReason: string | undefined;
  let executedAnyTools = false;
  let exhaustedRounds = false;

  onPhaseChange?.(
    attachments.length > 0
      ? `Analisando solicitação e ${attachments.length} arquivo(s) anexado(s)...`
      : 'Analisando solicitação e contexto do ambiente...'
  );

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (signal?.aborted) {
      return finalizeCanceledState(lastModel);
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

    if (signal?.aborted || res.canceled) {
      return finalizeCanceledState(res.model || lastModel);
    }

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
        activityNotes: activityNotes.length > 0 ? activityNotes : undefined,
        artifacts: artifacts.length > 0 ? artifacts : undefined,
        queryResults,
        proposals,
        questions,
      };
    }

    lastModel = res.model || lastModel;
    lastFinishReason = res.finishReason;
    const toolCalls = res.message.tool_calls || [];

    if (toolCalls.length === 0) {
      finalContent = (res.message.content || '').trim();
      break;
    }

    executedAnyTools = true;

    // Surface assistant's upfront explanation before executing tools!
    if (res.message.content && res.message.content.trim()) {
      pushActivityNote(res.message.content.trim());
    }

    // Add assistant message with tool_calls to conversation wire
    wireMessages.push({
      role: 'assistant',
      content: res.message.content || null,
      tool_calls: toolCalls,
      ...(res.message.reasoning_content ? { reasoning_content: res.message.reasoning_content } : {}),
    });

    // Process each tool call deterministically with independent SQL safety enforcement
    for (const tc of toolCalls) {
      if (signal?.aborted) {
        return finalizeCanceledState(lastModel);
      }

      const toolName = tc.function?.name || '';
      let parsedArgs: Record<string, unknown> = {};
      let parseError: string | null = null;
      try {
        parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        if (!parsedArgs || typeof parsedArgs !== 'object' || Array.isArray(parsedArgs)) {
          parsedArgs = {};
        }
      } catch (err) {
        parseError = err instanceof Error ? err.message : 'JSON inválido';
      }

      if (parseError) {
        pushStep({
          id: genId('step'),
          toolName,
          category: 'analysis',
          label: `Corrigindo parâmetros inválidos da etapa (${toolName})`,
          status: 'error',
          detail: parseError,
        });
        wireMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify({
            ok: false,
            error: `Argumentos JSON inválidos para ${toolName}: ${parseError}. Envie um JSON válido e tente novamente.`,
          }),
        });
        continue;
      }

      // 0. Workspace Script & Artifact Tools (work even without an active DB!)
      if (toolName === 'list_workspace_scripts') {
        const stepId = genId('step');
        onPhaseChange?.('Listando scripts e versões disponíveis na conversa...');
        const items = liveEntries.map((e) => ({
          scriptId: e.scriptId,
          name: e.name,
          source: e.source,
          version: e.version,
          isLatest: e.isLatest,
          language: e.language,
          detectedKind: e.detectedKind,
          detectedObjectName: e.detectedObjectName,
          lineCount: e.lineCount,
          charCount: e.charCount,
          basedOnScriptId: e.basedOnScriptId,
        }));
        pushStep({
          id: stepId,
          toolName,
          category: 'script',
          label: `Consultando scripts disponíveis na conversa`,
          detail: `${items.length} item(ns)`,
          status: 'done',
        });
        wireMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify({ ok: true, count: items.length, scripts: items }),
        });
        continue;
      }

      if (toolName === 'read_workspace_script') {
        const scriptIdArg = String(parsedArgs.script_id || parsedArgs.name || '').trim();
        const startLine = parsedArgs.start_line ? Number(parsedArgs.start_line) : undefined;
        const endLine = parsedArgs.end_line ? Number(parsedArgs.end_line) : undefined;
        const stepId = genId('step');
        const entry = findLiveScript(scriptIdArg);

        if (!entry) {
          pushStep({
            id: stepId,
            toolName,
            category: 'script',
            label: `Script "${scriptIdArg}" não encontrado`,
            status: 'error',
          });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({
              ok: false,
              error: `Script "${scriptIdArg}" não encontrado. Use list_workspace_scripts para ver os IDs disponíveis.`,
            }),
          });
          continue;
        }

        const slice = readScriptSlice(entry.content, { startLine, endLine });
        const rangeText = `linhas ${slice.startLine}–${slice.endLine} de ${slice.totalLines}`;
        onPhaseChange?.(`Lendo ${entry.name} (${rangeText})...`);
        pushStep({
          id: stepId,
          toolName,
          category: 'script',
          label: `Lendo script ${entry.name} (v${entry.version})`,
          detail: rangeText,
          status: 'done',
        });
        wireMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify({
            ok: true,
            scriptId: entry.scriptId,
            name: entry.name,
            source: entry.source,
            version: entry.version,
            isLatest: entry.isLatest,
            language: entry.language,
            startLine: slice.startLine,
            endLine: slice.endLine,
            totalLines: slice.totalLines,
            totalChars: slice.totalChars,
            truncated: slice.truncated,
            hasMoreBefore: slice.hasMoreBefore,
            hasMoreAfter: slice.hasMoreAfter,
            nextStartLine: slice.nextStartLine,
            content: slice.content,
          }),
        });
        continue;
      }

      if (toolName === 'deliver_script_artifact') {
        const rawContent = normalizeLineEndings(String(parsedArgs.content || '')).trim();
        const kind: 'modified' | 'created' =
          String(parsedArgs.kind || '').toLowerCase() === 'created' ? 'created' : 'modified';
        const requestedFilename = parsedArgs.filename ? String(parsedArgs.filename).trim() : undefined;
        const basedOnArg = parsedArgs.based_on_script_id
          ? String(parsedArgs.based_on_script_id).trim()
          : undefined;
        const summary = parsedArgs.summary ? String(parsedArgs.summary).trim() : undefined;
        const changesSummary = parsedArgs.changes_summary
          ? String(parsedArgs.changes_summary).trim()
          : undefined;
        const stepId = genId('step');

        if (!rawContent) {
          pushStep({
            id: stepId,
            toolName,
            category: 'script',
            label: 'Artefato de script rejeitado (conteúdo vazio)',
            status: 'error',
          });
          wireMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify({
              ok: false,
              error: 'O campo "content" de deliver_script_artifact não pode estar vazio. Envie o script completo.',
            }),
          });
          continue;
        }

        // Resolve base version deterministically: explicit reference -> else latest script when kind === 'modified'
        const basedOn = basedOnArg
          ? findLiveScript(basedOnArg)
          : kind === 'modified'
            ? getLatestLiveScript()
            : undefined;

        const effectiveKind: 'modified' | 'created' = basedOn ? 'modified' : kind;
        const groupKey = basedOn
          ? basedOn.groupKey
          : computeCanonicalGroupKey(requestedFilename || 'script.sql', rawContent);
        const nextVersion = getNextLiveVersion(groupKey);
        const filename = deriveModifiedFilename(
          basedOn?.name,
          nextVersion,
          effectiveKind,
          rawContent,
          requestedFilename
        );
        const language = parsedArgs.language
          ? String(parsedArgs.language).toLowerCase()
          : inferScriptLanguage(filename, rawContent);

        const artifact: AiScriptArtifact = {
          id: genId('art'),
          filename,
          language,
          kind: effectiveKind,
          version: nextVersion,
          groupKey,
          content: rawContent,
          lineCount: countLines(rawContent),
          charCount: rawContent.length,
          summary:
            summary ||
            (effectiveKind === 'modified' && basedOn
              ? `Versão modificada baseada em ${basedOn.name} (v${basedOn.version})`
              : 'Script gerado pelo assistente'),
          changesSummary,
          basedOnScriptId: basedOn?.scriptId,
          basedOnName: basedOn?.name,
          basedOnVersion: basedOn?.version,
          originalContent: basedOn?.content,
          createdAt: new Date().toISOString(),
        };

        artifacts.push(artifact);
        onArtifactReady?.([...artifacts]);

        // Update live registry so subsequent steps in this turn know this is now latest
        for (const existing of liveEntries) {
          if (existing.groupKey === groupKey) existing.isLatest = false;
        }
        const info = detectFirebirdScriptInfo(rawContent);
        liveEntries.push({
          scriptId: artifact.id,
          groupKey,
          name: artifact.filename,
          source: 'artifact',
          version: artifact.version,
          isLatest: true,
          language: artifact.language,
          detectedKind: info.detectedKind,
          detectedObjectName: info.detectedObjectName,
          lineCount: artifact.lineCount,
          charCount: artifact.charCount,
          content: artifact.content,
          basedOnScriptId: artifact.basedOnScriptId,
          summary: artifact.summary,
        });

        onPhaseChange?.(`Preparando script ${artifact.filename}...`);
        pushStep({
          id: stepId,
          toolName,
          category: 'script',
          label:
            effectiveKind === 'modified'
              ? `Gerando script modificado: ${artifact.filename}`
              : `Gerando novo script: ${artifact.filename}`,
          detail: `v${artifact.version} · ${artifact.lineCount} linhas`,
          status: 'done',
        });

        wireMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: JSON.stringify({
            ok: true,
            delivered: true,
            artifactId: artifact.id,
            filename: artifact.filename,
            version: artifact.version,
            lineCount: artifact.lineCount,
            basedOnName: artifact.basedOnName,
            hasDiffComparison: Boolean(artifact.originalContent),
            message:
              'Artefato de script completo entregue ao usuário no chat (com Copiar, Salvar, Abrir no Editor e Diff). Agora escreva sua conclusão explicando claramente o que foi analisado, o que foi alterado e eventuais alertas — NÃO repita todo o código inteiro no texto da mensagem.',
          }),
        });
        continue;
      }

      // 1. Metadata inspection tools (safe read-only against loaded catalog)
      const metaAttempt = runMetadataInspectionTool(toolName, parsedArgs, context);
      if (metaAttempt.handled) {
        const stepId = genId('step');
        onPhaseChange?.(`${metaAttempt.stepLabel}...`);
        const metaDetail =
          metaAttempt.output?.ok === false
            ? String(metaAttempt.output.error || 'Falha na consulta de metadados')
            : toolName === 'list_objects' && typeof metaAttempt.output?.total === 'number'
              ? `${metaAttempt.output.total} encontrado(s)`
              : toolName === 'describe_table' && Array.isArray(metaAttempt.output?.columns)
                ? `${metaAttempt.output.columns.length} coluna(s)`
                : toolName === 'get_object_source' && typeof metaAttempt.output?.totalLines === 'number'
                  ? `${metaAttempt.output.totalLines} linhas`
                  : undefined;

        pushStep({
          id: stepId,
          toolName,
          category: 'database',
          label: metaAttempt.stepLabel,
          detail: metaDetail,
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
          pushStep({
            id: stepId,
            toolName,
            category: 'safety',
            label: 'Consulta bloqueada (nenhum banco ativo selecionado)',
            status: 'error',
          });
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
            category: 'safety',
            label: `Bloqueado para confirmação obrigatória (${classification.operationType})`,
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
            category: 'safety',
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
            category: 'database',
            label: `Banco "${activeDb.alias}" está desconectado`,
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

        const stepLabel = isPlanOnly
          ? `Analisando plano de execução em ${activeDb.alias}`
          : purpose
            ? `Consultando dados: ${purpose}`
            : `Executando consulta SELECT em ${activeDb.alias}`;
        onPhaseChange?.(`${stepLabel}...`);
        pushStep({
          id: stepId,
          toolName,
          category: 'database',
          label: stepLabel,
          status: 'running',
        });

        try {
          const qRes = await executeSql(activeDb.id, sql, {
            prepareOnly: isPlanOnly,
            readOnly: true,
          });
          updateStep(stepId, {
            status: qRes.success ? 'done' : 'error',
            durationMs: qRes.durationMs,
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
          category: 'safety',
          label: `Operação preparada para sua confirmação (${classification.operationType})`,
          detail: classification.targetObject ? `Alvo: ${classification.targetObject}` : undefined,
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
              'Card de confirmação exibido ao usuário. NÃO afirme que o comando foi executado — explique o que será alterado, os impactos e informe que aguarda aprovação explícita no painel.',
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
            category: 'decision',
            label: `Aguardando sua decisão (${normalizedOptions.length} opções)`,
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
                'As opções clicáveis já foram exibidas ao usuário no chat. NÃO repita a lista de opções em texto — apenas contextualize brevemente e aguarde a escolha do usuário.',
            }),
          });
          continue;
        }
      }

      // Unknown tool fallback
      pushStep({
        id: genId('step'),
        toolName,
        category: 'analysis',
        label: `Ferramenta não suportada ignorada (${toolName})`,
        status: 'error',
      });
      wireMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: toolName,
        content: JSON.stringify({ ok: false, error: `Ferramenta não suportada: ${toolName}` }),
      });
    }

    if (round === MAX_TOOL_ROUNDS - 1) {
      exhaustedRounds = true;
    }
  }

  if (signal?.aborted) {
    return finalizeCanceledState(lastModel);
  }

  // Controlled Finalization Turn: if tools executed (or max rounds hit) and no final text was written,
  // ask the model (WITHOUT tools) to synthesize a clear, structured conclusion instead of ever showing "Concluído."
  if (!finalContent && executedAnyTools && proposals.length === 0 && questions.length === 0) {
    onPhaseChange?.('Sintetizando conclusão final...');
    const synthMessages: AiChatMessagePayload[] = [
      ...wireMessages,
      {
        role: 'user',
        content: exhaustedRounds
          ? 'Você atingiu o limite de etapas de investigação. Sintetize agora em Português do Brasil uma conclusão clara com o que foi analisado, os resultados encontrados e o que eventualmente ficou pendente.'
          : 'Conclua agora com uma explicação clara e estruturada em Português do Brasil sobre o que foi analisado, o que foi realizado e o resultado final. Não deixe a resposta vazia.',
      },
    ];
    const synthRes = await aiClient.chat({
      requestId: genId('aireq_final'),
      messages: synthMessages,
      model: config.model,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      timeoutMs: config.timeoutMs,
      signal,
    });
    if (signal?.aborted || synthRes.canceled) {
      return finalizeCanceledState(synthRes.model || lastModel);
    }
    if (synthRes.ok && synthRes.message?.content?.trim()) {
      finalContent = synthRes.message.content.trim();
      lastModel = synthRes.model || lastModel;
      lastFinishReason = synthRes.finishReason;
    }
  }

  // Fallback artifact promotion: if user requested a script modification/creation and model
  // wrote a full SQL block in markdown instead of invoking deliver_script_artifact, promote it!
  if (artifacts.length === 0 && finalContent) {
    const promoted = extractFallbackArtifactFromMarkdown(finalContent, userPrompt, scriptRegistry);
    if (promoted) {
      artifacts.push(promoted);
      onArtifactReady?.([...artifacts]);
    }
  }

  // Explicit warning if model response was cut off by max token limit
  const truncatedByTokenLimit = lastFinishReason === 'length';
  if (truncatedByTokenLimit && finalContent) {
    finalContent = `${finalContent}\n\n> **Aviso:** A resposta atingiu o limite de tokens do modelo e pode ter sido cortada. Verifique se o script/texto está completo ou solicite continuação.`;
  }

  // Construct meaningful contextual fallback ONLY when real cards/artifacts were produced
  if (!finalContent && proposals.length > 0) {
    finalContent =
      'Preparei a operação SQL abaixo para sua revisão. Confira o comando e os impactos informados antes de aprovar a execução.';
  } else if (!finalContent && questions.length > 0) {
    finalContent = 'Selecione uma das opções abaixo para definirmos o próximo passo.';
  } else if (!finalContent && artifacts.length > 0) {
    finalContent = buildStructuredArtifactFallbackSummary(artifacts);
  }

  // NEVER return a fake "Concluído." if nothing substantive was returned!
  if (!finalContent) {
    return {
      id: genId('msg'),
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      model: lastModel,
      error:
        'O modelo retornou uma resposta vazia sem concluir a solicitação. Tente novamente ou verifique o modelo configurado em Configurações da IA.',
      steps,
      activityNotes: activityNotes.length > 0 ? activityNotes : undefined,
      artifacts: artifacts.length > 0 ? artifacts : undefined,
      queryResults,
      proposals,
      questions,
    };
  }

  return {
    id: genId('msg'),
    role: 'assistant',
    content: finalContent,
    timestamp: new Date().toISOString(),
    model: lastModel,
    truncatedByTokenLimit: truncatedByTokenLimit || undefined,
    steps,
    activityNotes: activityNotes.length > 0 ? activityNotes : undefined,
    artifacts: artifacts.length > 0 ? artifacts : undefined,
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
