import React, { useEffect, useState } from 'react';
import {
  X,
  Save,
  Laptop,
  Terminal,
  FolderOpen,
  FolderPlus,
  Eye,
  EyeOff,
  ShieldCheck,
  RefreshCw,
  Loader2,
  PlugZap,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Copy,
  Check,
  FileCode2,
  Settings,
  Database,
  KeyRound,
  Palette,
  Sparkles,
} from 'lucide-react';
import { DatabaseFolder, DbEnvironment, FirebirdDatabase } from '../engine/types';
import {
  formatFolderBreadcrumb,
  getObjectCategoryLabel,
  isPlaceholderDatabase,
} from '../engine/databaseProfile';
import { StartupPrefs } from '../engine/startupPrefs';
import {
  ACCENT_THEMES,
  VisualEffectsLevel,
  VisualPrefs,
} from '../engine/visualPrefs';
import {
  desktopTestConnection,
  getSavedDatabasePassword,
  pickDatabaseFile,
} from '../engine/desktopFirebird';
import {
  getTelemetryState,
  resetTelemetryInstallId,
  setTelemetryEnabled,
  TelemetryState,
} from '../engine/telemetry';
import { ObjectCategory } from './DatabaseExplorer';
import { toHexDump } from '../utils/exportUtils';
import { AccessibleDialog } from './AccessibleDialog';

// --- 1. REGISTER / CREATE DATABASE MODAL ---
export interface FirebirdCredentialsInput {
  username: string;
  password: string;
  role?: string;
  createIfMissing?: boolean;
  savePassword?: boolean;
}

interface RegisterDbModalProps {
  onClose: () => void;
  onCreate: (db: FirebirdDatabase, credentials: FirebirdCredentialsInput) => void;
  initialDb?: FirebirdDatabase;
  folders?: DatabaseFolder[];
  defaultFolderId?: string;
  onCreateFolder?: (name: string) => DatabaseFolder;
}

export const RegisterDbModal: React.FC<RegisterDbModalProps> = ({
  onClose,
  onCreate,
  initialDb,
  folders = [],
  defaultFolderId,
  onCreateFolder,
}) => {
  const [alias, setAlias] = useState(initialDb?.alias || 'NOVO_SISTEMA.FDB');
  const initialValidFolderId =
    initialDb?.folderId && folders.some((f) => f.id === initialDb.folderId)
      ? initialDb.folderId
      : '';
  const [folderId, setFolderId] = useState<string>(initialValidFolderId || defaultFolderId || '');
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [environment, setEnvironment] = useState<DbEnvironment>(initialDb?.environment || 'DESENVOLVIMENTO');
  const [server, setServer] = useState(initialDb?.server || 'localhost');
  const [port, setPort] = useState(initialDb?.port || 3050);
  const [filePath, setFilePath] = useState(initialDb?.filePath || 'C:\\Firebird\\Dados\\NOVO_SISTEMA.FDB');
  const [charset, setCharset] = useState<'UTF8' | 'WIN1252' | 'ISO8859_1' | 'NONE'>(initialDb?.charset || 'UTF8');
  const [dialect, setDialect] = useState<1 | 3>(initialDb?.dialect || 3);
  const [pageSize, setPageSize] = useState<4096 | 8192 | 16384 | 32768>(initialDb?.pageSize || 4096);
  const [username, setUsername] = useState(initialDb?.username || 'SYSDBA');
  const [password, setPassword] = useState(initialDb ? '' : 'masterkey');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState(initialDb?.role || '');
  const [createIfMissing, setCreateIfMissing] = useState(false);
  const [savePassword, setSavePassword] = useState(true);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      let pwdToUse = password;
      let userToUse = username.trim().toUpperCase() || 'SYSDBA';
      let roleToUse = role.trim() || undefined;
      if (!pwdToUse && initialDb) {
        const saved = await getSavedDatabasePassword(initialDb.id);
        if (saved.credentials?.password) {
          pwdToUse = saved.credentials.password;
          userToUse = saved.credentials.username || userToUse;
          roleToUse = saved.credentials.role ?? roleToUse;
        }
      }
      if (!pwdToUse) {
        setTestResult({
          ok: false,
          text: 'Informe a senha para testar a conexão.',
        });
        return;
      }
      const probeProfile: FirebirdDatabase = {
        ...(initialDb || ({} as FirebirdDatabase)),
        id: initialDb?.id || 'db-probe',
        alias: alias.trim().toUpperCase() || 'TESTE',
        environment,
        server: server.trim() || 'localhost',
        port,
        filePath: filePath.trim(),
        charset,
        dialect,
        pageSize,
        username: userToUse,
        role: roleToUse,
        odsVersion: '',
        serverVersion: '',
        connected: false,
        createdAt: '',
        sweepInterval: 20000,
        pageBuffers: 2048,
        oldestTransaction: 1,
        oldestActive: 1,
        nextTransaction: 2,
        domains: [],
        tables: [],
        views: [],
        procedures: [],
        triggers: [],
        generators: [],
        exceptions: [],
        functions: [],
        packages: [],
        roles: [],
        users: [],
        grants: [],
        diagramPositions: {},
      };
      const res = await desktopTestConnection(probeProfile, {
        username: userToUse,
        password: pwdToUse,
        role: roleToUse,
      });
      if (res.ok) {
        const ver = res.info?.serverVersion || 'Firebird conectado';
        const ods = res.info?.odsVersion ? ` · ODS ${res.info.odsVersion}` : '';
        setTestResult({ ok: true, text: `Conexão OK! ${ver}${ods}` });
      } else {
        setTestResult({ ok: false, text: res.error || 'Falha ao conectar no banco informado.' });
      }
    } finally {
      setTestingConn(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAlias = alias.trim().toUpperCase();
    if (!cleanAlias) return;
    let resolvedFolderId = folderId;
    if (addingFolder && onCreateFolder && newFolderDraft.trim()) {
      const created = onCreateFolder(newFolderDraft.trim());
      resolvedFolderId = created.id;
    }
    const newDb: FirebirdDatabase = {
      ...(initialDb || {} as FirebirdDatabase),
      id: initialDb?.id || `db-${Date.now()}`,
      alias: cleanAlias,
      folderId: resolvedFolderId || undefined,
      environment,
      server: server.trim() || 'localhost',
      port,
      filePath: filePath.trim() || `C:\\Firebird\\Dados\\${cleanAlias}`,
      charset,
      dialect,
      pageSize,
      odsVersion: initialDb?.odsVersion || '',
      serverVersion: initialDb?.serverVersion || '',
      username: username.trim().toUpperCase() || 'SYSDBA',
      role: role.trim() || undefined,
      connected: false,
      createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      sweepInterval: 20000,
      pageBuffers: 2048,
      oldestTransaction: 1,
      oldestActive: 1,
      nextTransaction: 2,
      domains: initialDb?.domains || [],
      tables: initialDb?.tables || [],
      views: initialDb?.views || [],
      procedures: initialDb?.procedures || [],
      triggers: initialDb?.triggers || [],
      generators: initialDb?.generators || [],
      exceptions: initialDb?.exceptions || [],
      functions: initialDb?.functions || [],
      packages: initialDb?.packages || [],
      roles: initialDb?.roles || [],
      users: initialDb?.users || [],
      grants: initialDb?.grants || [],
      diagramPositions: initialDb?.diagramPositions || {},
    };
    onCreate(newDb, {
      username: newDb.username,
      password,
      role: role.trim() || undefined,
      createIfMissing,
      savePassword,
    });
    onClose();
  };

  return (
    <AccessibleDialog ariaLabel="Registrar ou criar banco Firebird" onClose={onClose}>
      <form onSubmit={handleSubmit} className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display font-bold text-sm">{initialDb ? 'Editar conexão Firebird' : 'Registrar conexão Firebird'}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar modal" className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Alias do Banco</label>
            <input required value={alias} onChange={(e) => setAlias(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-slate-600 dark:text-slate-400">Pasta (Database Folder)</label>
              {onCreateFolder && !addingFolder && (
                <button
                  type="button"
                  onClick={() => setAddingFolder(true)}
                  className="text-[11px] text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-0.5"
                >
                  <FolderPlus className="w-3 h-3" />
                  Nova pasta
                </button>
              )}
            </div>
            {addingFolder && onCreateFolder ? (
              <div className="flex items-center gap-1">
                <input
                  autoFocus
                  value={newFolderDraft}
                  onChange={(e) => setNewFolderDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const trimmed = newFolderDraft.trim();
                      if (trimmed) {
                        const created = onCreateFolder(trimmed);
                        setFolderId(created.id);
                      }
                      setNewFolderDraft('');
                      setAddingFolder(false);
                    } else if (e.key === 'Escape') {
                      setAddingFolder(false);
                      setNewFolderDraft('');
                    }
                  }}
                  placeholder="Ex.: Clientes"
                  className="flex-1 min-w-0 px-2 py-1.5 border border-blue-500 rounded bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = newFolderDraft.trim();
                    if (trimmed) {
                      const created = onCreateFolder(trimmed);
                      setFolderId(created.id);
                    }
                    setNewFolderDraft('');
                    setAddingFolder(false);
                  }}
                  className="px-2 py-1.5 rounded bg-blue-700 text-white font-semibold"
                >
                  OK
                </button>
              </div>
            ) : (
              <select
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              >
                <option value="">Raiz (sem pasta)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {formatFolderBreadcrumb(f.id, folders) || f.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Ambiente</label>
            <select
              value={environment}
              onChange={(e) => setEnvironment(e.target.value as DbEnvironment)}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            >
              <option value="DESENVOLVIMENTO">Desenvolvimento</option>
              <option value="HOMOLOGACAO">Homologação</option>
              <option value="PRODUCAO">Produção</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Servidor</label>
            <input value={server} onChange={(e) => setServer(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Porta TCP</label>
            <input type="number" value={port} onChange={(e) => setPort(Number(e.target.value))} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div className="col-span-2">
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Caminho do Banco (.FDB / .GDB)</label>
            <div className="flex items-center gap-1.5">
              <input
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                className="flex-1 px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
              {typeof window !== 'undefined' && window.ibforgeDesktop?.dialog && (
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await pickDatabaseFile(filePath);
                    if (picked) {
                      setFilePath(picked);
                      if (!initialDb && (!alias.trim() || alias === 'NOVO_SISTEMA.FDB')) {
                        const base = picked.split(/[\\/]/).pop();
                        if (base) setAlias(base.toUpperCase());
                      }
                    }
                  }}
                  title="Selecionar arquivo no computador"
                  className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Procurar...
                </button>
              )}
            </div>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Charset</label>
            <select value={charset} onChange={(e) => setCharset(e.target.value as 'UTF8' | 'WIN1252' | 'ISO8859_1' | 'NONE')} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
              <option value="UTF8">UTF8</option>
              <option value="WIN1252">WIN1252</option>
              <option value="ISO8859_1">ISO8859_1</option>
              <option value="NONE">NONE</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Page Size</label>
            <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value) as 4096 | 8192 | 16384 | 32768)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
              <option value={4096}>4096</option>
              <option value={8192}>8192</option>
              <option value={16384}>16384</option>
              <option value={32768}>32768</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">SQL Dialect</label>
            <select value={dialect} onChange={(e) => setDialect(Number(e.target.value) as 1 | 3)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
              <option value={3}>Dialect 3</option>
              <option value={1}>Dialect 1</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Usuário</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Senha</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required={!initialDb}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={initialDb ? 'Manter senha atual (opcional)' : 'masterkey'}
                autoComplete="current-password"
                className="w-full px-2.5 py-1.5 pr-8 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                title={showPassword ? 'Ocultar senha' : 'Exibir senha'}
                aria-label={showPassword ? 'Ocultar senha' : 'Exibir senha'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <div className="col-span-2">
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Role (opcional)</label>
            <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="ex: RDB$ADMIN" className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <label className="col-span-2 flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={savePassword}
              onChange={(e) => setSavePassword(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Salvar senha com segurança neste computador (criptografia do Windows)
          </label>
          <label className="col-span-2 flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={createIfMissing}
              onChange={(e) => setCreateIfMissing(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Criar o banco se o arquivo ainda não existir
          </label>
          {testResult && (
            <div
              role="status"
              className={`col-span-2 p-2.5 rounded border flex items-start gap-2 text-[11px] ${
                testResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/35 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              )}
              <span className="break-words">{testResult.text}</span>
            </div>
          )}
        </div>
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            {typeof window !== 'undefined' && window.ibforgeDesktop?.firebird?.testConnection && (
              <button
                type="button"
                disabled={testingConn}
                onClick={() => void handleTestConnection()}
                className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium flex items-center gap-1.5 disabled:opacity-60"
              >
                {testingConn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                {testingConn ? 'Testando...' : 'Testar conexão'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded">
              Cancelar
            </button>
            <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded">
              {initialDb ? 'Salvar alterações' : 'Registrar conexão'}
            </button>
          </div>
        </div>
      </form>
    </AccessibleDialog>
  );
};

// --- 1.1 CONNECT TO EXISTING DATABASE MODAL ---
interface ConnectDbModalProps {
  db: FirebirdDatabase;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onConnect: (credentials: FirebirdCredentialsInput) => void;
}

export const ConnectDbModal: React.FC<ConnectDbModalProps> = ({
  db,
  busy,
  error,
  onClose,
  onConnect,
}) => {
  const [username, setUsername] = useState(db.username || 'SYSDBA');
  const [password, setPassword] = useState('masterkey');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState(db.role || '');
  const [createIfMissing, setCreateIfMissing] = useState(false);
  const [savePassword, setSavePassword] = useState(true);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onConnect({
      username: username.trim().toUpperCase() || 'SYSDBA',
      password,
      role: role.trim() || undefined,
      createIfMissing,
      savePassword,
    });
  };

  return (
    <AccessibleDialog
      ariaLabel={`Conectar ${db.alias}`}
      onClose={onClose}
      disableEscape={Boolean(busy)}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden text-xs"
      >
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display font-bold text-sm">Conectar ao Firebird</h2>
            <p className="font-mono text-[11px] text-slate-500 mt-0.5">
              {db.alias} · {db.server}:{db.port} · {db.filePath}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar modal" className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Usuário</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Senha</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                placeholder="masterkey"
                autoComplete="current-password"
                className="w-full px-2.5 py-1.5 pr-8 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                title={showPassword ? 'Ocultar senha' : 'Exibir senha'}
                aria-label={showPassword ? 'Ocultar senha' : 'Exibir senha'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Role (opcional)</label>
            <input
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="ex: RDB$ADMIN"
              className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
          </div>
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={savePassword}
              onChange={(e) => setSavePassword(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Salvar senha com segurança neste computador (não pedir novamente)
          </label>
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={createIfMissing}
              onChange={(e) => setCreateIfMissing(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Criar o banco se o arquivo ainda não existir
          </label>
          {error && (
            <div role="alert" className="p-2.5 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800 rounded text-red-800 dark:text-red-200">
              {error}
            </div>
          )}
        </div>
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded">
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded disabled:opacity-70 flex items-center gap-1.5"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {busy ? 'Conectando...' : 'Conectar'}
          </button>
        </div>
      </form>
    </AccessibleDialog>
  );
};

// --- 2. CREATE OBJECT MODAL ---
interface CreateObjectModalProps {
  category: ObjectCategory;
  db: FirebirdDatabase;
  onClose: () => void;
  onSubmit: (name: string, extra?: string) => void;
}

export const CreateObjectModal: React.FC<CreateObjectModalProps> = ({
  category,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [extra, setExtra] = useState(
    category === 'DOMAIN'
      ? 'VARCHAR(100)'
      : category === 'EXCEPTION'
        ? 'Regra de negócio violada.'
        : ''
  );

  const labels: Record<string, string> = {
    TABLE: 'Nova Tabela',
    DOMAIN: 'Novo Domínio',
    VIEW: 'Nova View',
    PROCEDURE: 'Nova Stored Procedure',
    TRIGGER: 'Nova Trigger',
    GENERATOR: 'Novo Generator / Sequence',
    EXCEPTION: 'Nova Exception',
    FUNCTION: 'Nova Função PSQL',
    PACKAGE: 'Novo Package',
    ROLE: 'Nova Role',
  };

  return (
    <AccessibleDialog ariaLabel={labels[category] || 'Novo objeto'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const clean = name.trim().toUpperCase().replace(/\s+/g, '_');
          if (!clean) return;
          onSubmit(clean, extra.trim());
          onClose();
        }}
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden text-xs"
      >
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display font-bold text-sm">{labels[category] || 'Criar Objeto'}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar modal" className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Nome do Objeto</label>
            <input
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`EX: ${category === 'TABLE' ? 'FORNECEDORES' : category === 'GENERATOR' ? 'GEN_NOVO_ID' : 'OBJ_NOVO'}`}
              className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
          </div>
          {(category === 'DOMAIN' || category === 'EXCEPTION') && (
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">
                {category === 'DOMAIN' ? 'Tipo SQL do Domínio' : 'Mensagem da Exceção'}
              </label>
              <input
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
          )}
        </div>
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded">
            Cancelar
          </button>
          <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded">
            Criar e Abrir Editor
          </button>
        </div>
      </form>
    </AccessibleDialog>
  );
};

// --- 3. BLOB VIEWER / EDITOR MODAL ---
interface BlobViewerModalProps {
  title: string;
  initialValue: string;
  onSave?: (nextValue: string) => void;
  onClose: () => void;
}

export const BlobViewerModal: React.FC<BlobViewerModalProps> = ({
  title,
  initialValue,
  onSave,
  onClose,
}) => {
  const [mode, setMode] = useState<'TEXT' | 'HEX' | 'STRUCTURED' | 'PREVIEW'>('TEXT');
  const [text, setText] = useState(initialValue);

  const formattedStructured = (() => {
    const trimmed = text.trim();
    if (!trimmed) return '(vazio)';
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      // Basic XML pretty indent
      if (trimmed.startsWith('<')) {
        return trimmed.replace(/></g, '>\n<');
      }
      return text;
    }
  })();

  const isDataImage = /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(text.trim());

  return (
    <AccessibleDialog ariaLabel={`Visualizador BLOB ${title}`} onClose={onClose}>
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden text-xs flex flex-col max-h-[82vh]">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-sm font-mono">{title}</h2>
            <div className="text-[11px] text-slate-500">
              {new TextEncoder().encode(text).length} bytes · Visualizador Multimídia BLOB
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded">
              {(
                [
                  { id: 'TEXT', label: 'Texto' },
                  { id: 'STRUCTURED', label: 'JSON/XML' },
                  { id: 'HEX', label: 'Hex Dump' },
                  { id: 'PREVIEW', label: 'Mídia' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`px-2 py-1 rounded ${mode === m.id ? 'bg-white dark:bg-slate-950 font-semibold' : ''}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button type="button" onClick={onClose} aria-label="Fechar visualizador BLOB" className="p-1 text-slate-400 hover:text-slate-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="p-4 flex-1 overflow-auto">
          {mode === 'TEXT' ? (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              readOnly={!onSave}
              rows={12}
              className="w-full p-3 font-mono text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          ) : mode === 'STRUCTURED' ? (
            <pre className="p-3 font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto whitespace-pre-wrap">
              {formattedStructured}
            </pre>
          ) : mode === 'PREVIEW' ? (
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center min-h-[200px] gap-2">
              {isDataImage ? (
                <img src={text.trim()} alt={title} className="max-h-64 rounded border border-slate-200" />
              ) : (
                <div className="text-center text-slate-500 space-y-1">
                  <div className="font-medium text-slate-700 dark:text-slate-300">Conteúdo textual / binário sem cabeçalho Data URL de imagem</div>
                  <div className="text-[11px]">Cole uma imagem em Base64 (<code className="font-mono">data:image/png;base64,...</code>) no modo Texto para visualizar aqui.</div>
                </div>
              )}
            </div>
          ) : (
            <pre className="p-3 font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
              {toHexDump(text)}
            </pre>
          )}
        </div>
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded">
            Fechar
          </button>
          {onSave && (
            <button
              type="button"
              onClick={() => {
                onSave(text);
                onClose();
              }}
              className="px-4 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
            >
              <Save className="w-3.5 h-3.5" /> Salvar BLOB
            </button>
          )}
        </div>
      </div>
    </AccessibleDialog>
  );
};

// --- 4. DESKTOP PACKAGING (ELECTRON) MODAL ---
export const DesktopInfoModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  return (
    <AccessibleDialog ariaLabel="Projeto Desktop Electron" onClose={onClose}>
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Laptop className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="font-display font-bold text-sm">Projeto Desktop Nativo (Electron + Express + Firebird Engine)</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar modal desktop" className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3 leading-relaxed text-slate-700 dark:text-slate-300">
          <p>
            Este projeto inclui a camada desktop nativa em <strong>Electron</strong> (<code className="font-mono">electron/main.cjs</code>) com servidor interno sem dependências externas, configuração <code className="font-mono">electron-builder.json</code> e workflow automático do <strong>GitHub Actions</strong> (<code className="font-mono">.github/workflows/build-windows-exe.yml</code>) para gerar o executável <strong>.exe</strong> do Windows na nuvem.
          </p>
          <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded space-y-1.5">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Baixar o .EXE direto no GitHub (sem compilar no seu PC):
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Envie as atualizações para o seu repositório no GitHub, abra a aba <strong>Actions</strong> &rarr; clique em <strong>Build Windows EXE</strong> &rarr; aguarde concluir e baixe o pacote <strong>IBForge-Studio-Windows-EXE</strong> em <strong>Artifacts</strong> (contém o instalador e a versão portátil <code className="font-mono">.exe</code>).
            </p>
          </div>
          <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded font-mono text-[11px] space-y-1">
            <div className="flex items-center gap-1.5 text-slate-500 mb-1">
              <Terminal className="w-3.5 h-3.5" /> Ou gere o .EXE localmente no Windows:
            </div>
            <div>npm install</div>
            <div>npm install -D electron electron-builder</div>
            <div>npm run build:exe</div>
          </div>
        </div>
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button type="button" onClick={onClose} className="px-4 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded">
            Entendido
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
};

// --- 5. PRIVACY & ANONYMOUS TELEMETRY MODAL (PostHog) ---
export const PrivacyTelemetryModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [state, setState] = useState<TelemetryState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void getTelemetryState().then((s) => {
      if (active) setState(s);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleToggle = async (next: boolean) => {
    setBusy(true);
    try {
      const updated = await setTelemetryEnabled(next);
      setState(updated);
    } finally {
      setBusy(false);
    }
  };

  const handleResetId = async () => {
    setBusy(true);
    try {
      const updated = await resetTelemetryInstallId();
      setState(updated);
    } finally {
      setBusy(false);
    }
  };

  const isDesktop = typeof window !== 'undefined' && Boolean(window.ibforgeDesktop?.telemetry);

  return (
    <AccessibleDialog ariaLabel="Privacidade e Telemetria Anônima" onClose={onClose}>
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="font-display font-bold text-sm">Privacidade &amp; Telemetria Anônima</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de privacidade"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>
            O IBForge Studio pode enviar métricas técnicas <strong>100% anônimas</strong> via{' '}
            <strong>PostHog</strong> para ajudar a entender versões ativas e quais ferramentas priorizar nas próximas atualizações.
          </p>

          <label
            className={`flex items-start gap-3 p-3 rounded-md border transition-colors ${
              state?.enabled
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
            } ${!isDesktop ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
          >
            <input
              type="checkbox"
              disabled={!isDesktop || busy || !state}
              checked={Boolean(state?.enabled)}
              onChange={(e) => void handleToggle(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-blue-700"
            />
            <div className="flex-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2">
                <span>Enviar estatísticas anônimas de uso</span>
                {state && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      !isDesktop
                        ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        : !state.enabled
                        ? 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        : state.configured
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                    }`}
                  >
                    {!isDesktop
                      ? 'Somente Desktop'
                      : !state.enabled
                      ? 'Desativada'
                      : state.configured
                      ? 'Ativa'
                      : 'Sem chave PostHog no build'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Você pode desativar a qualquer momento. Quando desativada, nenhuma requisição é enviada.
              </p>
            </div>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-2.5 rounded border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20">
              <div className="font-semibold text-emerald-800 dark:text-emerald-300 mb-1">
                O que é enviado
              </div>
              <ul className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400 list-disc pl-4">
                <li>ID aleatório anônimo da instalação (UUID)</li>
                <li>Versão do IBForge Studio e do Windows</li>
                <li>Telas/recursos abertos (ex.: SQL, Debug, Grid)</li>
                <li>Versão principal do Firebird (ex.: 5.0, 3.0)</li>
              </ul>
            </div>
            <div className="p-2.5 rounded border border-red-200/80 dark:border-red-900/60 bg-red-50/40 dark:bg-red-950/20">
              <div className="font-semibold text-red-800 dark:text-red-300 mb-1">
                O que NUNCA é enviado
              </div>
              <ul className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400 list-disc pl-4">
                <li>Usuário do Windows, nome do PC ou IP</li>
                <li>Nomes, caminhos ou senhas de bancos</li>
                <li>Consultas SQL, procedures ou dados</li>
                <li>Nomes de tabelas, colunas ou erros</li>
              </ul>
            </div>
          </div>

          {state && isDesktop && (
            <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  ID anônimo desta instalação
                </div>
                <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                  {state.installId}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResetId()}
                className="px-2 py-1 text-[11px] border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Gerar novo ID
              </button>
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
          >
            Fechar
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
};

// --- 6. CONFIRM DROP DATABASE OBJECT MODAL ---
export interface DropDependencyItem {
  name: string;
  type: string;
}

interface ConfirmDropObjectModalProps {
  db: FirebirdDatabase;
  category: ObjectCategory;
  objectName: string;
  ddl: string;
  dependencies: DropDependencyItem[];
  loadingDependencies: boolean;
  busy: boolean;
  error: string | null;
  onOpenInSql: (sql: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmDropObjectModal: React.FC<ConfirmDropObjectModalProps> = ({
  db,
  category,
  objectName,
  ddl,
  dependencies,
  loadingDependencies,
  busy,
  error,
  onOpenInSql,
  onConfirm,
  onClose,
}) => {
  const [confirmName, setConfirmName] = useState('');
  const [copied, setCopied] = useState(false);

  const label = getObjectCategoryLabel(category);
  const isProd = db.environment === 'PRODUCAO';
  const nameMatches =
    !isProd || confirmName.trim().toUpperCase() === objectName.trim().toUpperCase();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(ddl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <AccessibleDialog
      ariaLabel={`Excluir ${label} ${objectName}`}
      onClose={onClose}
      disableEscape={busy}
      overlayClassName="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-red-50/80 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm text-red-900 dark:text-red-200 truncate">
                Excluir {label}: <span className="font-mono">{objectName}</span>
              </h2>
              <p className="font-mono text-[11px] text-red-700/80 dark:text-red-300/80 truncate">
                {db.alias} · Ambiente: {db.environment || 'DESENVOLVIMENTO'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Fechar confirmação de exclusão"
            className="p-1 text-red-400 hover:text-red-700 dark:hover:text-red-200 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-slate-700 dark:text-slate-300">
          <p className="leading-relaxed">
            Esta ação executará o comando DDL abaixo com <strong>COMMIT imediato</strong> no Firebird e removerá definitivamente{' '}
            <strong className="font-mono">{objectName}</strong>
            {category === 'TABLE' ? ' (incluindo todos os registros armazenados na tabela)' : ''}.
          </p>

          {/* Exact DDL preview */}
          <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden">
            <div className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-500">Comando DDL que será executado</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 text-[10px]"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copiado' : 'Copiar'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenInSql(ddl);
                    onClose();
                  }}
                  className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 text-[10px]"
                >
                  <FileCode2 className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                  Abrir no Editor
                </button>
              </div>
            </div>
            <pre className="p-2.5 font-mono text-[12px] text-red-700 dark:text-red-300 overflow-x-auto m-0">
              {ddl}
            </pre>
          </div>

          {/* Dependencies check */}
          <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              {loadingDependencies ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  Verificando dependências em RDB$DEPENDENCIES...
                </>
              ) : dependencies.length === 0 ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Nenhuma dependência registrada em RDB$DEPENDENCIES.
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  Atenção: {dependencies.length} objeto(s) dependem de {objectName}
                </>
              )}
            </div>
            {!loadingDependencies && dependencies.length > 0 && (
              <>
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  O Firebird provavelmente impedirá a exclusão enquanto estes objetos referenciarem este item:
                </p>
                <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1 pt-0.5">
                  {dependencies.map((dep, idx) => (
                    <span
                      key={`${dep.type}:${dep.name}:${idx}`}
                      className="px-1.5 py-0.5 rounded bg-amber-100/90 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 font-mono text-[10px]"
                    >
                      {dep.type}: {dep.name}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Extra guard for PRODUCTION databases */}
          {isProd && (
            <div className="p-2.5 rounded border border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 space-y-1.5">
              <div className="text-[11px] font-semibold text-red-800 dark:text-red-200 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Banco marcado como PRODUÇÃO — confirme digitando o nome exato:
              </div>
              <input
                type="text"
                autoFocus
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={objectName}
                className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-red-300 dark:border-red-700 rounded focus:outline-none focus:ring-1 focus:ring-red-500"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-2.5 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 font-mono text-[11px] whitespace-pre-wrap break-words"
            >
              {error}
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy || !nameMatches}
            onClick={onConfirm}
            className="px-4 py-1.5 font-semibold text-white bg-red-600 hover:bg-red-700 rounded disabled:opacity-50 flex items-center gap-1.5"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {busy ? 'Excluindo...' : `Excluir ${label}`}
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
};

// --- 7. SYSTEM PREFERENCES & STARTUP MODAL ---
interface SystemPreferencesModalProps {
  prefs: StartupPrefs;
  databases: FirebirdDatabase[];
  onChangePrefs: (next: StartupPrefs) => void;
  visualPrefs?: VisualPrefs;
  onChangeVisualPrefs?: (next: VisualPrefs) => void;
  onClose: () => void;
}

export const SystemPreferencesModal: React.FC<SystemPreferencesModalProps> = ({
  prefs,
  databases,
  onChangePrefs,
  visualPrefs,
  onChangeVisualPrefs,
  onClose,
}) => {
  const registeredDatabases = databases.filter((db) => !isPlaceholderDatabase(db));
  const lastDb = prefs.lastConnectedDbId
    ? registeredDatabases.find((db) => db.id === prefs.lastConnectedDbId) || null
    : null;

  const envBadge = (env?: DbEnvironment) => {
    if (env === 'PRODUCAO') {
      return {
        label: 'PROD',
        cls: 'bg-red-100 text-red-700 dark:bg-red-950/80 dark:text-red-300 border-red-200 dark:border-red-800',
      };
    }
    if (env === 'HOMOLOGACAO') {
      return {
        label: 'HOM',
        cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      };
    }
    return {
      label: 'DEV',
      cls: 'bg-blue-100 text-blue-700 dark:bg-blue-950/80 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    };
  };

  return (
    <AccessibleDialog ariaLabel="Preferências, Temas e Inicialização" onClose={onClose}>
      <div className="w-full max-w-xl ibf-glass-panel ibf-modal-enter border border-slate-200/90 dark:border-slate-700/90 rounded-lg shadow-2xl overflow-hidden text-xs flex flex-col max-h-[86vh]">
        <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              Preferências, Temas e Inicialização
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar preferências do sistema"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-slate-700 dark:text-slate-300 leading-relaxed overflow-y-auto flex-1">
          {visualPrefs && onChangeVisualPrefs && (
            <div className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Palette className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Aparência, Tema de Destaque &amp; Efeitos Visuais</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  Modo Zen: Ctrl+Shift+Z
                </span>
              </div>

              {/* Accent Pack Picker */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Pacote de cor de destaque (Accent Pack)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {ACCENT_THEMES.map((pack) => {
                    const active = visualPrefs.accentTheme === pack.id;
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        data-testid={`accent-pack-${pack.id}`}
                        aria-pressed={active}
                        onClick={() =>
                          onChangeVisualPrefs({ ...visualPrefs, accentTheme: pack.id })
                        }
                        className={`p-2 rounded-md border text-left transition-all ${
                          active
                            ? 'border-[var(--ibf-accent)] bg-white dark:bg-slate-900 shadow-xs ring-1 ring-[var(--ibf-accent-glow)]'
                            : 'border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10"
                            style={{ backgroundColor: pack.swatchHex }}
                          />
                          <span className="font-semibold text-[11px] text-slate-900 dark:text-slate-100 truncate">
                            {pack.name}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {pack.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Effects Intensity */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>Intensidade de animações e efeitos</span>
                </div>
                <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                  {(
                    [
                      { id: 'FULL', label: 'Completo' },
                      { id: 'SUBTLE', label: 'Sutil' },
                      { id: 'OFF', label: 'Desligado' },
                    ] as { id: VisualEffectsLevel; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`fx-level-${opt.id.toLowerCase()}`}
                      aria-pressed={visualPrefs.effectsLevel === opt.id}
                      onClick={() =>
                        onChangeVisualPrefs({ ...visualPrefs, effectsLevel: opt.id })
                      }
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                        visualPrefs.effectsLevel === opt.id
                          ? 'ibf-accent-btn text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Individual visual toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <label className="flex items-center gap-2 p-2 rounded border border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/50 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="toggle-env-glow"
                    checked={visualPrefs.showEnvironmentGlow}
                    onChange={(e) =>
                      onChangeVisualPrefs({
                        ...visualPrefs,
                        showEnvironmentGlow: e.target.checked,
                      })
                    }
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span className="text-[11px] text-slate-700 dark:text-slate-300">
                    Brilho vivo de ambiente no topo
                  </span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded border border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/50 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="toggle-celebration-sparks"
                    checked={visualPrefs.showCelebrations}
                    onChange={(e) =>
                      onChangeVisualPrefs({
                        ...visualPrefs,
                        showCelebrations: e.target.checked,
                      })
                    }
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span className="text-[11px] text-slate-700 dark:text-slate-300">
                    Micro-celebração em conclusões
                  </span>
                </label>
              </div>
            </div>
          )}
          <label
            className={`flex items-start gap-3 p-3.5 rounded-md border transition-colors cursor-pointer ${
              prefs.autoConnectLastDb
                ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <input
              type="checkbox"
              data-testid="toggle-auto-connect-last-db"
              checked={prefs.autoConnectLastDb}
              onChange={(e) =>
                onChangePrefs({
                  ...prefs,
                  autoConnectLastDb: e.target.checked,
                })
              }
              className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2">
                <span>Conectar automaticamente no último banco conectado ao abrir o sistema</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    prefs.autoConnectLastDb
                      ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {prefs.autoConnectLastDb ? 'Ativado' : 'Desativado'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Ao iniciar o IBForge Studio, a conexão com o último banco utilizado será aberta automaticamente.
              </p>
            </div>
          </label>

          <div className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                <Database className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Último banco conectado</span>
              </div>
              {lastDb && (
                <button
                  type="button"
                  onClick={() => onChangePrefs({ ...prefs, lastConnectedDbId: null })}
                  className="text-[11px] text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 underline-offset-2 hover:underline"
                >
                  Limpar
                </button>
              )}
            </div>

            {lastDb ? (
              <div
                data-testid="last-connected-db-card"
                className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {lastDb.alias}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded shrink-0 ${
                        envBadge(lastDb.environment).cls
                      }`}
                    >
                      {envBadge(lastDb.environment).label}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {lastDb.server}:{lastDb.port} · {lastDb.filePath}
                  </div>
                </div>
                {lastDb.connected && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 shrink-0">
                    Conectado
                  </span>
                )}
              </div>
            ) : (
              <div
                data-testid="last-connected-db-empty"
                className="p-2.5 rounded border border-dashed border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400"
              >
                Nenhum banco conectado ainda. Assim que você se conectar a um banco, ele será memorizado automaticamente.
              </div>
            )}

            {registeredDatabases.length > 0 && (
              <div className="pt-1">
                <label
                  htmlFor="startup-db-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Ou selecione um banco registrado para usar na próxima abertura:
                </label>
                <select
                  id="startup-db-select"
                  value={lastDb?.id || ''}
                  onChange={(e) =>
                    onChangePrefs({
                      ...prefs,
                      lastConnectedDbId: e.target.value || null,
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-600"
                >
                  <option value="">(Memorizar automaticamente o último banco conectado)</option>
                  {registeredDatabases.map((db) => (
                    <option key={db.id} value={db.id}>
                      {db.alias} — {db.server}:{db.port} ({db.filePath})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <label className="flex items-start gap-3 p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer hover:border-slate-300 dark:hover:border-slate-700 transition-colors">
            <input
              type="checkbox"
              data-testid="toggle-health-check"
              checked={prefs.enableHealthCheck}
              onChange={(e) =>
                onChangePrefs({
                  ...prefs,
                  enableHealthCheck: e.target.checked,
                })
              }
              className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Monitorar saúde das conexões ativas (detecção de queda)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Verifica periodicamente se o servidor Firebird continua acessível e oferece reconexão segura sem reexecutar DML silenciosamente.
              </p>
            </div>
          </label>

          <div className="flex items-start gap-2.5 p-2.5 rounded border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-[11px] text-slate-600 dark:text-slate-400">
            <KeyRound className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
            <span>
              Se a senha do banco estiver salva no cofre seguro do Windows, a conexão será aberta silenciosamente. Caso contrário, a tela de senha será exibida automaticamente ao abrir o aplicativo.
            </span>
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-950/80 border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 font-semibold text-white ibf-accent-btn rounded transition-colors"
          >
            Concluir
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
};

