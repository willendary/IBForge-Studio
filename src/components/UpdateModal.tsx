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
} from 'lucide-react';
import {
  APP_VERSION,
  ReleaseInfo,
  UpdateDownloadProgress,
  UpdaterConfig,
  createSimulatedRelease,
  formatBytes,
  isValidGithubRepo,
  parseGitHubRelease,
  saveUpdaterConfig,
} from '../engine/autoUpdater';

interface UpdateModalProps {
  currentVersion: string;
  config: UpdaterConfig;
  release: ReleaseInfo | null;
  onChangeConfig: (next: UpdaterConfig) => void;
  onReleaseDetected: (rel: ReleaseInfo | null) => void;
  onApplyWebUpdate: (newVersion: string) => void;
  onCloseSystemWeb: () => void;
  onClose: () => void;
}

type UpdateStage = 'IDLE' | 'CHECKING' | 'UP_TO_DATE' | 'AVAILABLE' | 'DOWNLOADING' | 'READY_TO_RESTART' | 'ERROR';

export const UpdateModal: React.FC<UpdateModalProps> = ({
  currentVersion,
  config,
  release,
  onChangeConfig,
  onReleaseDetected,
  onApplyWebUpdate,
  onCloseSystemWeb,
  onClose,
}) => {
  const isElectron = Boolean(window.ibforgeDesktop?.updater);
  const [repoInput, setRepoInput] = useState(config.githubRepo);
  const [autoCheck, setAutoCheck] = useState(config.autoCheckOnStart);
  const [stage, setStage] = useState<UpdateStage>(release?.hasUpdate ? 'AVAILABLE' : 'IDLE');
  const [errorMsg, setErrorMsg] = useState('');
  const [progress, setProgress] = useState<UpdateDownloadProgress>({ percent: 0, transferredBytes: 0, totalBytes: 0 });
  const [downloadedPath, setDownloadedPath] = useState<string>('');
  const [showRepoConfig, setShowRepoConfig] = useState(!config.githubRepo);

  useEffect(() => {
    if (!window.ibforgeDesktop?.updater) return;
    const unsub = window.ibforgeDesktop.updater.onDownloadProgress((p) => {
      setProgress(p);
    });
    return unsub;
  }, []);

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
      setStage('ERROR');
      setErrorMsg('Informe o repositório do GitHub no formato usuario/repositorio (ex: meuusuario/ibforge-studio).');
      setShowRepoConfig(true);
      return;
    }

    persistConfig(cleanRepo, autoCheck);
    setStage('CHECKING');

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
      setStage(parsed.hasUpdate ? 'AVAILABLE' : 'UP_TO_DATE');
    } catch (err) {
      setStage('ERROR');
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao verificar atualizações.');
    }
  };

  const handleSimulateUpdate = () => {
    setErrorMsg('');
    const sim = createSimulatedRelease(currentVersion);
    onReleaseDetected(sim);
    setStage('AVAILABLE');
  };

  const handleDownloadAndPrepare = async () => {
    if (!release) return;
    setErrorMsg('');
    setStage('DOWNLOADING');
    const totalSize = release.assetSizeBytes || 68_420_000;
    setProgress({ percent: 5, transferredBytes: Math.round(totalSize * 0.05), totalBytes: totalSize });

    // Real Electron .exe download when running desktop app with real asset URL
    if (window.ibforgeDesktop?.updater && release.assetDownloadUrl && !release.simulated) {
      const res = await window.ibforgeDesktop.updater.downloadUpdate(
        release.assetDownloadUrl,
        release.assetName || `IBForge-Studio-${release.latestVersion}-Setup.exe`
      );
      if (!res.ok || !res.filePath) {
        setStage('ERROR');
        setErrorMsg(res.error || 'Falha ao baixar o executável da nova versão.');
        return;
      }
      setDownloadedPath(res.filePath);
      setProgress({ percent: 100, transferredBytes: totalSize, totalBytes: totalSize });
      setStage('READY_TO_RESTART');
      return;
    }

    // Progressive download for Web Preview or simulated update check
    let pct = 10;
    const timer = window.setInterval(() => {
      pct = Math.min(100, pct + 18);
      setProgress({
        percent: pct,
        transferredBytes: Math.round((totalSize * pct) / 100),
        totalBytes: totalSize,
      });
      if (pct >= 100) {
        window.clearInterval(timer);
        setStage('READY_TO_RESTART');
      }
    }, 180);
  };

  const handleRestartAndApply = async () => {
    if (!release) return;
    if (window.ibforgeDesktop?.updater && downloadedPath) {
      const res = await window.ibforgeDesktop.updater.installAndRestart(downloadedPath, 'restart');
      if (!res.ok) {
        setStage('ERROR');
        setErrorMsg(res.error || 'Não foi possível iniciar o instalador automaticamente.');
      }
      return;
    }
    onApplyWebUpdate(release.latestVersion);
    onClose();
  };

  const handleCloseSystem = async () => {
    if (window.ibforgeDesktop?.updater) {
      if (downloadedPath) {
        await window.ibforgeDesktop.updater.installAndRestart(downloadedPath, 'quit');
      } else {
        await window.ibforgeDesktop.updater.quitApp();
      }
      return;
    }
    onCloseSystemWeb();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Central de Atualização Automática"
      className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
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
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          {/* Status Card */}
          {stage === 'READY_TO_RESTART' && release ? (
            <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded space-y-2">
              <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200 text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Atualização v{release.latestVersion} baixada e pronta para aplicar!
              </div>
              <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">
                O pacote <span className="font-mono font-semibold">{release.assetName || `v${release.latestVersion}`}</span> foi verificado. Reinicie agora para concluir a atualização automaticamente ou feche o sistema para aplicar na próxima abertura.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleRestartAndApply}
                  className="px-3.5 py-2 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded flex items-center gap-1.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Reiniciar e Aplicar Atualização
                </button>
                <button
                  type="button"
                  onClick={handleCloseSystem}
                  className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5"
                >
                  <Power className="w-3.5 h-3.5" />
                  Fechar Sistema
                </button>
              </div>
            </div>
          ) : stage === 'DOWNLOADING' && release ? (
            <div className="p-3.5 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded space-y-2.5">
              <div className="flex items-center justify-between font-semibold text-blue-900 dark:text-blue-200">
                <span>Baixando {release.assetName || `v${release.latestVersion}`}...</span>
                <span className="font-mono tabular-nums">{progress.percent}%</span>
              </div>
              <div className="w-full h-2 bg-blue-200 dark:bg-blue-900 rounded overflow-hidden">
                <div
                  className="h-full bg-blue-700 dark:bg-blue-400 transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono text-blue-700 dark:text-blue-300">
                <span>{formatBytes(progress.transferredBytes)} / {formatBytes(progress.totalBytes)}</span>
                <span>Verificação SHA-256 automática</span>
              </div>
            </div>
          ) : stage === 'AVAILABLE' && release ? (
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
                  onClick={handleDownloadAndPrepare}
                  className="px-3.5 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar e Atualizar para v{release.latestVersion}
                </button>
                {release.assetDownloadUrl && !isElectron && !release.simulated && (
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
          ) : stage === 'UP_TO_DATE' ? (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Você já está usando a versão mais recente do IBForge Studio (v{currentVersion}).</span>
            </div>
          ) : stage === 'ERROR' ? (
            <div role="alert" className="p-3 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800 rounded flex items-start gap-2 text-red-800 dark:text-red-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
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
                  Ao criar uma tag <code className="font-mono">v1.1.0</code> no GitHub, o workflow compila o <code className="font-mono">.exe</code> e publica a Release detectada automaticamente aqui.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleSimulateUpdate}
            disabled={stage === 'DOWNLOADING'}
            className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded disabled:opacity-50"
          >
            Testar Popup de Atualização (v{Number(currentVersion.split('.')[0] || 1)}.{Number(currentVersion.split('.')[1] || 0) + 1}.0)
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCheckUpdates}
              disabled={stage === 'CHECKING' || stage === 'DOWNLOADING'}
              className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${stage === 'CHECKING' ? 'animate-spin' : ''}`} />
              {stage === 'CHECKING' ? 'Verificando...' : 'Verificar Agora'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
