import React, { useEffect, useState } from 'react';
import {
  X,
  RefreshCw,
  Download,
  RotateCw,
  Power,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ExternalLink,
  Settings2,
  Minimize2,
} from 'lucide-react';
import {
  APP_VERSION,
  ReleaseInfo,
  UpdateDownloadState,
  UpdaterConfig,
  formatBytes,
  isValidGithubRepo,
  parseGitHubRelease,
  saveUpdaterConfig,
} from '../engine/autoUpdater';
import { AccessibleDialog } from './AccessibleDialog';

interface UpdateModalProps {
  currentVersion: string;
  config: UpdaterConfig;
  release: ReleaseInfo | null;
  downloadState: UpdateDownloadState;
  onChangeConfig: (next: UpdaterConfig) => void;
  onReleaseDetected: (rel: ReleaseInfo | null) => void;
  onStartDownload: (rel: ReleaseInfo) => Promise<void>;
  onInstallUpdate: (mode: 'restart' | 'quit') => Promise<string | null>;
  onClose: () => void;
}

type LocalCheckStage = 'IDLE' | 'CHECKING' | 'UP_TO_DATE' | 'ERROR';

export const UpdateModal: React.FC<UpdateModalProps> = ({
  currentVersion,
  config,
  release,
  downloadState,
  onChangeConfig,
  onReleaseDetected,
  onStartDownload,
  onInstallUpdate,
  onClose,
}) => {
  const isElectron = Boolean(window.ibforgeDesktop?.updater);
  const [repoInput, setRepoInput] = useState(config.githubRepo);
  const [autoCheck, setAutoCheck] = useState(config.autoCheckOnStart);
  const [checkStage, setCheckStage] = useState<LocalCheckStage>('IDLE');
  const [errorMsg, setErrorMsg] = useState('');
  const [showRepoConfig, setShowRepoConfig] = useState(!config.githubRepo);

  // Sync error from persistent background download state if any
  useEffect(() => {
    if (downloadState.status === 'ERROR' && downloadState.error) {
      setErrorMsg(downloadState.error);
    }
  }, [downloadState.status, downloadState.error]);

  const releaseMatchesDownload =
    !release ||
    !downloadState.version ||
    downloadState.version === release.latestVersion;

  const activeStage = (() => {
    if (checkStage === 'CHECKING') return 'CHECKING';
    if (downloadState.status === 'READY' && releaseMatchesDownload) return 'READY_TO_RESTART';
    if (downloadState.status === 'DOWNLOADING' && releaseMatchesDownload) return 'DOWNLOADING';
    if (downloadState.status === 'ERROR' && releaseMatchesDownload) return 'ERROR';
    if (checkStage === 'ERROR') return 'ERROR';
    if (release?.hasUpdate) return 'AVAILABLE';
    if (checkStage === 'UP_TO_DATE') return 'UP_TO_DATE';
    return 'IDLE';
  })();

  const activeVersion = release?.latestVersion || downloadState.version || '';
  const activeAssetName =
    release?.assetName || downloadState.fileName || (activeVersion ? `v${activeVersion}` : '');

  const persistConfig = (nextRepo: string, nextAuto: boolean) => {
    const updated: UpdaterConfig = {
      githubRepo: nextRepo.trim(),
      autoCheckOnStart: nextAuto,
      lastCheckedAt: new Date().toLocaleTimeString('pt-BR'),
    };
    saveUpdaterConfig(updated);
    onChangeConfig(updated);
  };

  const handleCheckUpdates = async () => {
    setErrorMsg('');
    const cleanRepo = repoInput.trim();
    if (!isValidGithubRepo(cleanRepo)) {
      setCheckStage('ERROR');
      setErrorMsg('Informe o repositório do GitHub no formato usuario/repositorio (ex: meuusuario/ibforge-studio).');
      setShowRepoConfig(true);
      return;
    }

    persistConfig(cleanRepo, autoCheck);
    setCheckStage('CHECKING');

    try {
      let rawRelease: Record<string, unknown> | undefined;
      if (window.ibforgeDesktop?.updater) {
        const res = await window.ibforgeDesktop.updater.checkForUpdates(cleanRepo);
        if (!res.ok || !res.release) {
          throw new Error(res.error || 'Falha ao consultar GitHub Releases.');
        }
        rawRelease = res.release;
      } else {
        const res = await fetch(`/api/check-update?repo=${encodeURIComponent(cleanRepo)}`);
        const data = await res.json();
        if (!res.ok || !data.ok || !data.release) {
          throw new Error(data.error || 'Nenhuma release encontrada neste repositório.');
        }
        rawRelease = data.release;
      }

      if (!rawRelease) {
        throw new Error('Nenhuma release encontrada neste repositório.');
      }
      const parsed = parseGitHubRelease(rawRelease, currentVersion);
      onReleaseDetected(parsed);
      setCheckStage(parsed.hasUpdate ? 'IDLE' : 'UP_TO_DATE');
    } catch (err) {
      setCheckStage('ERROR');
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao verificar atualizações.');
    }
  };

  const handleDownloadAndPrepare = async () => {
    if (!release) return;
    setErrorMsg('');
    setCheckStage('IDLE');
    await onStartDownload(release);
  };

  const handleInstallClick = async (mode: 'restart' | 'quit') => {
    const err = await onInstallUpdate(mode);
    if (err) {
      setCheckStage('ERROR');
      setErrorMsg(err);
    }
  };

  return (
    <AccessibleDialog
      ariaLabel="Central de Atualização Automática"
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl overflow-hidden text-xs">
        {/* Header */}
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                Atualização Automática — IBForge Studio
              </h2>
              <div className="text-[11px] font-mono text-slate-500">
                Versão instalada: v{currentVersion || APP_VERSION} · {isElectron ? 'Desktop Electron (Windows)' : 'Modo Web / Preview'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar central de atualização"
            title={activeStage === 'DOWNLOADING' ? 'Ocultar janela (o download continua em segundo plano)' : 'Fechar'}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          {/* Status Card */}
          {activeStage === 'READY_TO_RESTART' && activeVersion ? (
            <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded space-y-2.5">
              <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200 text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Atualização v{activeVersion} já baixada e pronta para aplicar!
              </div>
              <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">
                O pacote <span className="font-mono font-semibold">{activeAssetName}</span> já foi baixado e verificado por SHA-256. A atualização será aplicada silenciosamente no local atual — sem assistente de instalação e preservando o ícone fixado na barra de tarefas.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleInstallClick('restart')}
                  className="px-3.5 py-2 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded flex items-center gap-1.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Reiniciar e Atualizar Agora
                </button>
                <button
                  type="button"
                  onClick={() => void handleInstallClick('quit')}
                  className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5"
                >
                  <Power className="w-3.5 h-3.5" />
                  Atualizar ao Fechar
                </button>
              </div>
            </div>
          ) : activeStage === 'DOWNLOADING' && activeVersion ? (
            <div className="p-3.5 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded space-y-2.5">
              <div className="flex items-center justify-between font-semibold text-blue-900 dark:text-blue-200">
                <span>Baixando {activeAssetName}...</span>
                <span className="font-mono tabular-nums">{downloadState.percent}%</span>
              </div>
              <div className="w-full h-2 bg-blue-200 dark:bg-blue-900 rounded overflow-hidden">
                <div
                  className="h-full bg-blue-700 dark:bg-blue-400 transition-all duration-150"
                  style={{ width: `${downloadState.percent}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono text-blue-700 dark:text-blue-300">
                <span>
                  {formatBytes(downloadState.transferredBytes)} / {formatBytes(downloadState.totalBytes)}
                </span>
                <span>Download atômico seguro</span>
              </div>
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-blue-200/70 dark:border-blue-800/70">
                <span className="text-[11px] text-blue-800 dark:text-blue-300">
                  O download continua em segundo plano se você fechar esta janela.
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 text-[11px] font-semibold text-blue-800 dark:text-blue-200 bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded flex items-center gap-1 shrink-0"
                >
                  <Minimize2 className="w-3 h-3" />
                  Continuar em 2º plano
                </button>
              </div>
            </div>
          ) : activeStage === 'AVAILABLE' && release ? (
            <div className="p-3.5 bg-blue-50 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-800 rounded space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-sm text-blue-950 dark:text-blue-100">
                  Nova versão disponível: v{release.latestVersion}
                </div>
                {release.assetSizeBytes ? (
                  <span className="font-mono text-[11px] text-blue-700 dark:text-blue-300">
                    {formatBytes(release.assetSizeBytes)}
                  </span>
                ) : null}
              </div>
              <pre className="p-2.5 bg-white dark:bg-slate-950 border border-blue-100 dark:border-slate-800 rounded font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-36 overflow-auto">
                {release.releaseNotes}
              </pre>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleDownloadAndPrepare()}
                  className="px-3.5 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar e Atualizar para v{release.latestVersion}
                </button>
                {release.assetDownloadUrl && !isElectron && (
                  <a
                    href={release.assetDownloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-2 font-medium text-blue-800 dark:text-blue-300 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 rounded flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Baixar .EXE
                  </a>
                )}
              </div>
            </div>
          ) : activeStage === 'UP_TO_DATE' ? (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Você já está usando a versão mais recente do IBForge Studio (v{currentVersion}).</span>
            </div>
          ) : activeStage === 'ERROR' ? (
            <div role="alert" className="p-3 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800 rounded space-y-2 text-red-800 dark:text-red-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg || 'Erro durante a atualização.'}</span>
              </div>
              {release?.hasUpdate && (
                <button
                  type="button"
                  onClick={() => void handleDownloadAndPrepare()}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Tentar baixar novamente
                </button>
              )}
            </div>
          ) : null}

          {/* GitHub Repository Config */}
          <div className="border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
            <button
              type="button"
              onClick={() => setShowRepoConfig((v) => !v)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-left font-medium text-slate-700 dark:text-slate-300"
            >
              <span className="flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5 text-slate-500" />
                Origem das Atualizações (GitHub Releases)
              </span>
              <span className="font-mono text-[11px] text-slate-500">
                {repoInput.trim() || 'Não configurado'}
              </span>
            </button>

            {showRepoConfig && (
              <div className="p-3 space-y-2.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
                <label className="block space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">
                    Repositório GitHub (<code className="font-mono">usuario/repositorio</code>):
                  </span>
                  <input
                    type="text"
                    value={repoInput}
                    onChange={(e) => setRepoInput(e.target.value)}
                    placeholder="ex: seu-usuario/ibforge-studio"
                    className="w-full px-2.5 py-1.5 font-mono text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                </label>
                <label className="flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCheck}
                    onChange={(e) => {
                      setAutoCheck(e.target.checked);
                      persistConfig(repoInput, e.target.checked);
                    }}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Verificar automaticamente ao abrir o IBForge Studio
                </label>
                <p className="text-[11px] text-slate-500">
                  O download ocorre em segundo plano e os instaladores antigos são limpos automaticamente após a atualização.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Origem: GitHub Releases · {config.githubRepo || 'não configurada'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCheckUpdates()}
              disabled={activeStage === 'CHECKING' || activeStage === 'DOWNLOADING'}
              className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${activeStage === 'CHECKING' ? 'animate-spin' : ''}`} />
              {activeStage === 'CHECKING' ? 'Verificando...' : 'Verificar Agora'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {activeStage === 'DOWNLOADING' ? 'Ocultar' : 'Fechar'}
            </button>
          </div>
        </div>
      </div>
    </AccessibleDialog>
  );
};
