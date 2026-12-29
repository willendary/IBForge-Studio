import type { DesktopFirebirdBridge } from './desktopFirebird';
import type { DesktopIbexpertBridge } from './ibexpertImport';

export const APP_VERSION = '1.21.0';
export const DEFAULT_GITHUB_REPO = 'willendary/IBForge-Studio';
export const UPDATER_CONFIG_KEY = 'ibforge_updater_config_v1';

export interface UpdaterConfig {
  githubRepo: string; // e.g. "usuario/ibforge-studio"
  autoCheckOnStart: boolean;
  lastCheckedAt?: string;
}

export interface ReleaseInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  htmlUrl: string;
  assetName?: string;
  assetDownloadUrl?: string;
  assetSizeBytes?: number;
  simulated?: boolean;
}

export interface UpdateDownloadProgress {
  status?: 'IDLE' | 'DOWNLOADING' | 'READY' | 'ERROR';
  version?: string;
  fileName?: string;
  filePath?: string;
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  error?: string;
}

export interface UpdateDownloadState {
  status: 'IDLE' | 'DOWNLOADING' | 'READY' | 'ERROR';
  version: string;
  fileName: string;
  filePath: string;
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  error: string;
}

export const EMPTY_UPDATE_DOWNLOAD_STATE: UpdateDownloadState = {
  status: 'IDLE',
  version: '',
  fileName: '',
  filePath: '',
  percent: 0,
  transferredBytes: 0,
  totalBytes: 0,
  error: '',
};

export interface DesktopUpdaterBridge {
  getVersion: () => Promise<string>;
  checkForUpdates: (githubRepo: string) => Promise<{ ok: boolean; release?: Record<string, unknown>; error?: string }>;
  getDownloadState?: (query?: {
    fileName?: string;
    version?: string;
    expectedSize?: number;
  }) => Promise<UpdateDownloadState>;
  downloadUpdate: (
    downloadUrl: string,
    fileName: string,
    version?: string,
    expectedSize?: number
  ) => Promise<{ ok: boolean; filePath?: string; alreadyDownloaded?: boolean; error?: string }>;
  installAndRestart: (filePath: string, mode: 'restart' | 'quit') => Promise<{ ok: boolean; error?: string }>;
  quitApp: () => Promise<void>;
  relaunchApp: () => Promise<void>;
  onDownloadProgress: (cb: (progress: UpdateDownloadProgress) => void) => () => void;
}

export interface DesktopCredentialsBridge {
  save: (dbId: string, username: string, password: string, role?: string) => Promise<{ ok: boolean; error?: string }>;
  get: (dbId: string) => Promise<{
    ok: boolean;
    hasPassword?: boolean;
    username?: string;
    password?: string;
    role?: string;
    discardedLegacy?: boolean;
    error?: string;
  }>;
  remove: (dbId: string) => Promise<{ ok: boolean; error?: string }>;
}

export interface DesktopDialogBridge {
  pickDatabaseFile: (defaultPath?: string) => Promise<{
    ok: boolean;
    canceled?: boolean;
    filePath?: string;
    error?: string;
  }>;
  revealInExplorer?: (targetPath: string) => Promise<{
    ok: boolean;
    error?: string;
  }>;
}

export interface DesktopTelemetryBridge {
  getState: () => Promise<{
    enabled: boolean;
    configured: boolean;
    installId: string;
    host: string;
  }>;
  setEnabled: (enabled: boolean) => Promise<{
    enabled: boolean;
    configured: boolean;
    installId: string;
    host: string;
  }>;
  resetId: () => Promise<{
    enabled: boolean;
    configured: boolean;
    installId: string;
    host: string;
  }>;
  capture: (
    event: string,
    properties?: Record<string, string | number | boolean>
  ) => Promise<{ sent: boolean; reason?: string; status?: number }>;
}

export interface DesktopFilesBridge {
  openSql: (defaultPath?: string) => Promise<{
    ok: boolean;
    canceled?: boolean;
    filePath?: string;
    fileName?: string;
    base64?: string;
    error?: string;
  }>;
  readSql: (filePath: string) => Promise<{
    ok: boolean;
    filePath?: string;
    fileName?: string;
    base64?: string;
    error?: string;
  }>;
  saveSql: (
    filePath: string,
    base64: string
  ) => Promise<{
    ok: boolean;
    canceled?: boolean;
    filePath?: string;
    fileName?: string;
    error?: string;
  }>;
  saveSqlAs: (
    defaultPath: string,
    base64: string
  ) => Promise<{
    ok: boolean;
    canceled?: boolean;
    filePath?: string;
    fileName?: string;
    error?: string;
  }>;
  exportGitBundle?: (
    files: { path: string; content: string }[],
    readmeContent?: string
  ) => Promise<{
    ok: boolean;
    canceled?: boolean;
    directory?: string;
    written?: number;
    error?: string;
  }>;
  getPendingExternalFiles?: () => Promise<
    { kind: 'SQL' | 'DATABASE'; filePath: string; fileName: string }[]
  >;
  onOpenExternalFile?: (
    cb: (payload: { kind: 'SQL' | 'DATABASE'; filePath: string; fileName: string }) => void
  ) => () => void;
}

export interface DesktopLogEntry {
  ts: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  scope: string;
  message: string;
  context?: Record<string, unknown>;
}

export interface DesktopLogsBridge {
  getRecent: (limit?: number) => Promise<{ ok: boolean; entries?: DesktopLogEntry[]; logsDir?: string; error?: string }>;
  openDirectory: () => Promise<{ ok: boolean; error?: string }>;
  exportDiagnostics: (
    extraContext?: Record<string, unknown>
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
}

export interface DesktopAiConfig {
  enabled: boolean;
  provider: 'ollama' | 'openai-compatible' | 'opencode';
  endpoint: string;
  model: string;
  sendSchemaContext: boolean;
  hasApiKey: boolean;
  apiKeySource?: 'stored' | 'env' | 'none';
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  autoExecuteReadOnly?: boolean;
}

export interface AiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface AiChatMessagePayload {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: AiToolCall[];
  tool_call_id?: string;
  name?: string;
  reasoning_content?: string;
}

export interface AiToolSchema {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AiChatCompletionResponse {
  ok: boolean;
  canceled?: boolean;
  model?: string;
  finishReason?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  message?: {
    role: 'assistant';
    content: string;
    tool_calls?: AiToolCall[];
    reasoning_content?: string;
  };
  error?: string;
}

export interface AiTestConnectionResponse {
  ok: boolean;
  provider?: string;
  endpoint?: string;
  latencyMs?: number;
  modelCount?: number;
  models?: DesktopAiModel[];
  message?: string;
  error?: string;
}

export interface DesktopAiBridge {
  getConfig: () => Promise<{ ok: boolean; config?: DesktopAiConfig; error?: string }>;
  setConfig: (
    update: Partial<Omit<DesktopAiConfig, 'hasApiKey' | 'apiKeySource'>> & { apiKey?: string; clearApiKey?: boolean }
  ) => Promise<{ ok: boolean; config?: DesktopAiConfig; error?: string }>;
  analyze: (payload: {
    task: 'explain_sql' | 'diagnose_error' | 'optimize_plan';
    sql?: string;
    errorText?: string;
    planText?: string;
    firebirdVersion?: string;
    schemaSummary?: string;
  }) => Promise<{ ok: boolean; answer?: string; model?: string; error?: string }>;
  chat?: (payload: {
    requestId?: string;
    messages: AiChatMessagePayload[];
    tools?: AiToolSchema[];
    toolChoice?: 'auto' | 'none';
    model?: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
  }) => Promise<AiChatCompletionResponse>;
  cancelRequest?: (requestId: string) => Promise<{ ok: boolean; canceled?: boolean }>;
  testConnection?: (draft?: {
    provider?: DesktopAiConfig['provider'];
    endpoint?: string;
    apiKey?: string;
  }) => Promise<AiTestConnectionResponse>;
  listModels?: (draft?: {
    provider?: DesktopAiConfig['provider'];
    endpoint?: string;
    apiKey?: string;
  }) => Promise<{ ok: boolean; models?: DesktopAiModel[]; error?: string }>;
}

export interface DesktopAiModel {
  id: string;
  name?: string;
  free?: boolean;
}

declare global {
  interface Window {
    ibforgeDesktop?: {
      platform: string;
      versions: { electron: string; node: string };
      updater?: DesktopUpdaterBridge;
      firebird?: DesktopFirebirdBridge;
      credentials?: DesktopCredentialsBridge;
      dialog?: DesktopDialogBridge;
      files?: DesktopFilesBridge;
      telemetry?: DesktopTelemetryBridge;
      logs?: DesktopLogsBridge;
      ai?: DesktopAiBridge;
      ibexpert?: DesktopIbexpertBridge;
    };
  }
}

export function normalizeVersion(v: string): string {
  return v.trim().replace(/^v/i, '').split('-')[0];
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = normalizeVersion(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = normalizeVersion(b).split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function isValidGithubRepo(repo: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim());
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function parseGitHubRelease(
  payload: Record<string, unknown>,
  currentVersion = APP_VERSION
): ReleaseInfo {
  const tagName = String(payload.tag_name || payload.name || currentVersion);
  const latestVersion = normalizeVersion(tagName);
  const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
  const rawAssets = Array.isArray(payload.assets) ? (payload.assets as Record<string, unknown>[]) : [];

  // Prefer Windows Setup.exe, fallback to Portable.exe, fallback to any .exe
  const exeAssets = rawAssets.filter((a) => String(a.name || '').toLowerCase().endsWith('.exe'));
  const preferred =
    exeAssets.find((a) => String(a.name || '').toLowerCase().includes('setup')) ||
    exeAssets.find((a) => String(a.name || '').toLowerCase().includes('portable')) ||
    exeAssets[0] ||
    rawAssets[0];

  return {
    currentVersion: normalizeVersion(currentVersion),
    latestVersion,
    hasUpdate,
    releaseName: String(payload.name || `IBForge Studio v${latestVersion}`),
    releaseNotes: String(
      payload.body ||
        'Correções de estabilidade, melhorias no motor Firebird SQL/PSQL e otimizações de desempenho.'
    ),
    publishedAt: String(payload.published_at || new Date().toISOString()),
    htmlUrl: String(payload.html_url || ''),
    assetName: preferred ? String(preferred.name || '') : undefined,
    assetDownloadUrl: preferred ? String(preferred.browser_download_url || '') : undefined,
    assetSizeBytes: preferred ? Number(preferred.size || 0) : undefined,
  };
}

export function loadUpdaterConfig(): UpdaterConfig {
  try {
    const raw = localStorage.getItem(UPDATER_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        githubRepo: typeof parsed.githubRepo === 'string' && parsed.githubRepo.trim() ? parsed.githubRepo : DEFAULT_GITHUB_REPO,
        autoCheckOnStart: parsed.autoCheckOnStart !== false,
        lastCheckedAt: typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : undefined,
      };
    }
  } catch {
    // ignore
  }
  return { githubRepo: DEFAULT_GITHUB_REPO, autoCheckOnStart: true };
}

export function saveUpdaterConfig(cfg: UpdaterConfig): void {
  try {
    localStorage.setItem(UPDATER_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}
