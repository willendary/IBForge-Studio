import React, { useState } from 'react';
import {
  HardDrive,
  Upload,
  Download,
  BarChart2,
  Wrench,
  ShieldCheck,
  ArrowRightLeft,
  Activity,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { FirebirdDatabase, GrantDef, RowRecord, TraceEvent } from '../engine/types';
import {
  downloadTextFile,
  rowsToCsv,
  rowsToHtmlTable,
  rowsToSqlInserts,
  rowsToXml,
} from '../utils/exportUtils';

export type ServiceSubView = 'BACKUP' | 'STATS' | 'GFIX' | 'GRANTS' | 'PUMP' | 'TRACE';

interface ServicesTabProps {
  databases: FirebirdDatabase[];
  activeDb: FirebirdDatabase;
  initialView: ServiceSubView;
  traceEvents: TraceEvent[];
  onClearTrace: () => void;
  onUpdateDb: (dbId: string, updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onRestoreDatabase: (restoredDb: FirebirdDatabase) => void;
}

export const ServicesTab: React.FC<ServicesTabProps> = ({
  databases,
  activeDb,
  initialView,
  traceEvents,
  onClearTrace,
  onUpdateDb,
  onRestoreDatabase,
}) => {
  const [view, setView] = useState<ServiceSubView>(initialView);

  // Backup / Restore state
  const [bkMetadataOnly, setBkMetadataOnly] = useState(false);
  const [bkIgnoreChecksums, setBkIgnoreChecksums] = useState(false);
  const [bkNoGarbage, setBkNoGarbage] = useState(false);
  const [bkPageSize, setBkPageSize] = useState<4096 | 8192 | 16384 | 32768>(activeDb.pageSize);
  const [bkLog, setBkLog] = useState<string[]>([]);
  const [lastBackupBlob, setLastBackupBlob] = useState<{ filename: string; content: string } | null>(null);

  // gfix state
  const [gfixLog, setGfixLog] = useState<string[]>([]);

  // User creation state
  const [newUser, setNewUser] = useState('');
  const [newFirst, setNewFirst] = useState('');
  const [newLast, setNewLast] = useState('');
  const [newUserRole, setNewUserRole] = useState(activeDb.roles[1]?.name || 'ROLE_LEITURA');

  // Data Pump / Export / Import state
  const [pumpSourceId, setPumpSourceId] = useState(databases[0]?.id || activeDb.id);
  const [pumpTargetId, setPumpTargetId] = useState(databases[1]?.id || activeDb.id);
  const [pumpTable, setPumpTable] = useState(activeDb.tables[0]?.name || 'CLIENTES');
  const [pumpLog, setPumpLog] = useState<string[]>([]);
  const [csvImportTable, setCsvImportTable] = useState(activeDb.tables[0]?.name || 'CLIENTES');
  const [csvText, setCsvText] = useState('');

  // --- GBAK BACKUP ---
  const handleRunBackup = () => {
    const snapshot: FirebirdDatabase = JSON.parse(JSON.stringify(activeDb));
    snapshot.pageSize = bkPageSize;
    if (bkMetadataOnly) {
      snapshot.tables.forEach((t) => {
        t.rows = [];
      });
    }
    const serialized = JSON.stringify(
      {
        format: 'IBFORGE_FIREBIRD_FBK_V1',
        createdAt: new Date().toISOString(),
        options: { bkMetadataOnly, bkIgnoreChecksums, bkNoGarbage, bkPageSize },
        database: snapshot,
      },
      null,
      2
    );
    const filename = `${activeDb.alias.replace(/\.fdb$/i, '').toLowerCase()}_${new Date().toISOString().slice(0, 10)}.fbk`;
    const lines: string[] = [
      `gbak: iniciado backup de ${activeDb.filePath}`,
      `gbak: servidor ${activeDb.serverVersion} · ODS ${activeDb.odsVersion} · Page Size ${bkPageSize}`,
      `gbak: escrevendo ${activeDb.domains.length} domínios e ${activeDb.generators.length} generators`,
      ...activeDb.tables.map(
        (t) =>
          `gbak: tabela ${t.name} — ${bkMetadataOnly ? '0 (somente metadados)' : t.rows.length} registros gravados`
      ),
      `gbak: escrevendo ${activeDb.views.length} views, ${activeDb.procedures.length} procedures e ${activeDb.triggers.length} triggers`,
      `gbak: backup concluído com sucesso (${serialized.length.toLocaleString('pt-BR')} bytes) -> ${filename}`,
    ];
    setBkLog(lines);
    setLastBackupBlob({ filename, content: serialized });
    onUpdateDb(activeDb.id, (d) => d, `gbak backup concluído: ${filename}`);
  };

  const handleRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const restored: FirebirdDatabase = parsed.database || parsed;
        if (!restored.alias || !Array.isArray(restored.tables)) {
          throw new Error('Arquivo .fbk inválido.');
        }
        const clone: FirebirdDatabase = {
          ...restored,
          id: `db-restored-${Date.now()}`,
          alias: `${restored.alias.replace(/\.fdb$/i, '')}_RESTORE.FDB`,
          connected: true,
        };
        onRestoreDatabase(clone);
        setBkLog([
          `gbak: restaurando arquivo ${file.name}...`,
          `gbak: criando banco ${clone.alias} (Page Size ${clone.pageSize})`,
          `gbak: ${clone.tables.length} tabelas e índices reconstruídos.`,
          `gbak: restore concluído e conectado no Database Explorer.`,
        ]);
      } catch (err) {
        setBkLog([`gbak: ERRO ao restaurar — ${err instanceof Error ? err.message : 'arquivo inválido'}`]);
      }
    };
    reader.readAsText(file);
  };

  // --- GFIX VALIDATION & SWEEP ---
  const handleRunGfix = (op: 'VALIDATE' | 'SWEEP' | 'RECOMPUTE_IDX') => {
    if (op === 'VALIDATE') {
      setGfixLog([
        `gfix -v -full ${activeDb.alias}`,
        `Verificando páginas de cabeçalho (Page Size ${activeDb.pageSize}, ODS ${activeDb.odsVersion})... OK`,
        ...activeDb.tables.map((t) => `Validando estrutura e ponteiros da tabela ${t.name} (${t.rows.length} reg.)... 0 erros`),
        `Resumo gfix: 0 páginas corrompidas, 0 registros órfãos, integridade 100% íntegra.`,
      ]);
      onUpdateDb(activeDb.id, (d) => d, `gfix -validate em ${activeDb.alias}: 0 erros.`);
    } else if (op === 'SWEEP') {
      onUpdateDb(
        activeDb.id,
        (prev) => ({
          ...prev,
          oldestTransaction: prev.nextTransaction - 1,
          oldestActive: prev.nextTransaction,
        }),
        `gfix -sweep concluído em ${activeDb.alias}.`
      );
      setGfixLog([
        `gfix -sweep ${activeDb.alias}`,
        `Garbage collection executada em todas as versões antigas de registro.`,
        `OIT/OAT avançados para ${activeDb.nextTransaction - 1} / ${activeDb.nextTransaction}.`,
      ]);
    } else {
      onUpdateDb(
        activeDb.id,
        (prev) => {
          const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
          next.tables.forEach((t) => {
            t.indices.forEach((idx) => {
              const uniqueVals = new Set(t.rows.map((r) => idx.columns.map((c) => r[c]).join('|'))).size;
              idx.selectivity = Number((1 / Math.max(1, uniqueVals)).toFixed(6));
            });
          });
          return next;
        },
        `SET STATISTICS recalculada para todos os índices de ${activeDb.alias}.`
      );
      setGfixLog([
        `Recalculando seletividade (SET STATISTICS INDEX) em ${activeDb.alias}...`,
        ...activeDb.tables.flatMap((t) =>
          t.indices.map((idx) => `SET STATISTICS INDEX ${idx.name} (${t.name}) — OK`)
        ),
        `Seletividade de todos os índices atualizada.`,
      ]);
    }
  };

  // --- ADD USER ---
  const handleCreateUser = (e: React.FormEvent) => {
    e.preventDefault();
    const u = newUser.trim().toUpperCase();
    if (!u || activeDb.users.some((x) => x.username === u)) return;
    onUpdateDb(
      activeDb.id,
      (prev) => {
        const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
        next.users.push({
          username: u,
          firstName: newFirst.trim() || u,
          lastName: newLast.trim() || 'Usuário',
          admin: false,
          active: true,
          roles: [newUserRole],
        });
        return next;
      },
      `CREATE USER ${u};`
    );
    setNewUser('');
    setNewFirst('');
    setNewLast('');
  };

  const toggleGrant = (
    objectType: 'TABLE' | 'VIEW' | 'PROCEDURE',
    objectName: string,
    grantee: string,
    priv: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'EXECUTE'
  ) => {
    onUpdateDb(
      activeDb.id,
      (prev) => {
        const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
        let g = next.grants.find(
          (x) => x.objectType === objectType && x.objectName === objectName && x.grantee === grantee
        );
        if (!g) {
          g = {
            id: `g-${Date.now()}`,
            objectType,
            objectName,
            grantee,
            privileges: [priv],
            withGrantOption: false,
          } as GrantDef;
          next.grants.push(g);
        } else if (g.privileges.includes(priv)) {
          g.privileges = g.privileges.filter((p) => p !== priv);
        } else {
          g.privileges.push(priv);
        }
        return next;
      },
      `GRANT/REVOKE ${priv} ON ${objectName} TO ${grantee};`
    );
  };

  // --- DATA PUMP ---
  const handleRunPump = () => {
    const src = databases.find((d) => d.id === pumpSourceId);
    const dst = databases.find((d) => d.id === pumpTargetId);
    if (!src || !dst) return;
    const st = src.tables.find((t) => t.name === pumpTable);
    const dt = dst.tables.find((t) => t.name === pumpTable);
    if (!st || !dt) {
      setPumpLog([`Tabela ${pumpTable} não encontrada em ambos os bancos.`]);
      return;
    }
    const commonCols = st.columns.map((c) => c.name).filter((n) => dt.columns.some((dc) => dc.name === n));
    const pkCol = st.columns.find((c) => c.primaryKey)?.name || commonCols[0];
    let inserted = 0;
    let updated = 0;

    onUpdateDb(
      dst.id,
      (prev) => {
        const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
        const targetT = next.tables.find((t) => t.name === pumpTable)!;
        for (const sRow of st.rows) {
          const existing = targetT.rows.find((r) => r[pkCol] === sRow[pkCol]);
          if (existing) {
            commonCols.forEach((c) => {
              existing[c] = sRow[c];
            });
            updated++;
          } else {
            const copy: RowRecord = {};
            targetT.columns.forEach((c) => {
              copy[c.name] = commonCols.includes(c.name) ? sRow[c.name] : null;
            });
            targetT.rows.push(copy);
            inserted++;
          }
        }
        return next;
      },
      `Data Pump ${src.alias}.${pumpTable} -> ${dst.alias}.${pumpTable} (${inserted} inseridos, ${updated} atualizados).`
    );

    setPumpLog([
      `Data Pump: ${src.alias}.${pumpTable} -> ${dst.alias}.${pumpTable}`,
      `Colunas mapeadas automaticamente: ${commonCols.join(', ')}`,
      `Concluído: ${inserted} registro(s) inserido(s), ${updated} atualizado(s).`,
    ]);
  };

  const handleImportCsv = () => {
    const lines = csvText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return;
    const sep = lines[0].includes(';') ? ';' : ',';
    const headers = lines[0].split(sep).map((h) => h.trim().toUpperCase());
    const table = activeDb.tables.find((t) => t.name === csvImportTable);
    if (!table) return;

    const newRows: RowRecord[] = lines.slice(1).map((line) => {
      const vals = line.split(sep).map((v) => v.trim());
      const row: RowRecord = {};
      table.columns.forEach((c) => {
        const idx = headers.indexOf(c.name);
        if (idx >= 0 && vals[idx] !== undefined && vals[idx] !== '') {
          row[c.name] = c.dataType.includes('INT') || c.dataType.includes('NUMERIC') ? Number(vals[idx]) : vals[idx];
        } else {
          row[c.name] = null;
        }
      });
      return row;
    });

    onUpdateDb(
      activeDb.id,
      (prev) => {
        const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
        next.tables.find((t) => t.name === csvImportTable)!.rows.push(...newRows);
        return next;
      },
      `Importação CSV em ${csvImportTable}: ${newRows.length} registros adicionados.`
    );
    setPumpLog([`Importados ${newRows.length} registro(s) via CSV para ${csvImportTable}.`]);
    setCsvText('');
  };

  const serviceTabs: { id: ServiceSubView; label: string; icon: React.ReactNode }[] = [
    { id: 'BACKUP', label: 'Backup & Restore (gbak)', icon: <HardDrive className="w-3.5 h-3.5" /> },
    { id: 'STATS', label: 'Estatísticas (gstat)', icon: <BarChart2 className="w-3.5 h-3.5" /> },
    { id: 'GFIX', label: 'Validação & Sweep (gfix)', icon: <Wrench className="w-3.5 h-3.5" /> },
    { id: 'GRANTS', label: 'Usuários & Grants', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { id: 'PUMP', label: 'Import/Export & Data Pump', icon: <ArrowRightLeft className="w-3.5 h-3.5" /> },
    { id: 'TRACE', label: 'Monitor SQL & Trace (MON$)', icon: <Activity className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Service Navigation Strip */}
      <div role="tablist" className="px-4 flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 overflow-x-auto shrink-0">
        {serviceTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={view === t.id}
            onClick={() => setView(t.id)}
            className={`px-3 py-2.5 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              view === t.id
                ? 'border-blue-700 dark:border-blue-400 text-blue-800 dark:text-blue-300 bg-white dark:bg-slate-950'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span aria-hidden="true">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-auto p-5 bg-white dark:bg-slate-950 text-xs">
        {view === 'BACKUP' && (
          <div className="max-w-4xl space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Backup Panel */}
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                  Executar Backup Firebird (gbak -b)
                </h3>
                <p className="text-slate-500">
                  Banco ativo: <span className="font-mono text-slate-800 dark:text-slate-200">{activeDb.alias}</span>
                </p>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={bkMetadataOnly} onChange={(e) => setBkMetadataOnly(e.target.checked)} />
                    Somente Metadados (-m / Metadata Only)
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={bkIgnoreChecksums} onChange={(e) => setBkIgnoreChecksums(e.target.checked)} />
                    Ignorar Checksums (-ig)
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={bkNoGarbage} onChange={(e) => setBkNoGarbage(e.target.checked)} />
                    Desabilitar Garbage Collection (-g)
                  </label>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Page Size no Arquivo</label>
                  <select
                    value={bkPageSize}
                    onChange={(e) => setBkPageSize(Number(e.target.value) as 4096 | 8192 | 16384 | 32768)}
                    className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
                  >
                    <option value={4096}>4096 bytes</option>
                    <option value={8192}>8192 bytes</option>
                    <option value={16384}>16384 bytes</option>
                    <option value={32768}>32768 bytes</option>
                  </select>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleRunBackup}
                    className="px-3.5 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
                  >
                    <HardDrive className="w-3.5 h-3.5" /> Iniciar Backup
                  </button>
                  {lastBackupBlob && (
                    <button
                      type="button"
                      onClick={() => downloadTextFile(lastBackupBlob.filename, lastBackupBlob.content, 'application/json')}
                      className="px-3 py-2 font-medium border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 rounded flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> Baixar {lastBackupBlob.filename}
                    </button>
                  )}
                </div>
              </div>

              {/* Restore Panel */}
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                  Restaurar Banco (gbak -c / -r)
                </h3>
                <p className="text-slate-500">
                  Selecione um arquivo <span className="font-mono">.fbk</span> gerado pelo IBForge Studio para restaurá-lo como um novo banco conectado no Database Explorer.
                </p>
                <label className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer font-medium">
                  <Upload className="w-3.5 h-3.5" /> Selecionar Arquivo .FBK para Restore
                  <input type="file" accept=".fbk,.json" onChange={handleRestoreFile} className="sr-only" />
                </label>
              </div>
            </div>

            {bkLog.length > 0 && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-semibold">
                  Saída Verbosa (gbak -v)
                </div>
                <pre className="p-3 font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto space-y-0.5">
                  {bkLog.join('\n')}
                </pre>
              </div>
            )}
          </div>
        )}

        {view === 'STATS' && (
          <div className="max-w-5xl space-y-5">
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              Header Page &amp; Estatísticas Físicas (gstat -h -a) — {activeDb.alias}
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono">
              {[
                { label: 'ODS Version', val: activeDb.odsVersion },
                { label: 'Page Size', val: `${activeDb.pageSize} B` },
                { label: 'SQL Dialect', val: String(activeDb.dialect) },
                { label: 'Page Buffers', val: String(activeDb.pageBuffers) },
                { label: 'Oldest Transaction (OIT)', val: String(activeDb.oldestTransaction) },
                { label: 'Oldest Active (OAT)', val: String(activeDb.oldestActive) },
                { label: 'Next Transaction', val: String(activeDb.nextTransaction) },
                { label: 'Sweep Interval', val: String(activeDb.sweepInterval) },
              ].map((m) => (
                <div key={m.label} className="p-3 border border-slate-200 dark:border-slate-800 rounded-md">
                  <div className="font-sans text-[11px] text-slate-500">{m.label}</div>
                  <div className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{m.val}</div>
                </div>
              ))}
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Tabela</th>
                    <th className="px-3 py-2 font-semibold text-right">Registros</th>
                    <th className="px-3 py-2 font-semibold text-right">Colunas</th>
                    <th className="px-3 py-2 font-semibold text-right">Índices</th>
                    <th className="px-3 py-2 font-semibold text-right">Páginas de Dados Est.</th>
                    <th className="px-3 py-2 font-semibold text-right">Fill Distribution</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {activeDb.tables.map((t) => {
                    const estPages = Math.max(1, Math.ceil((t.rows.length * 140) / activeDb.pageSize));
                    return (
                      <tr key={t.name}>
                        <td className="px-3 py-2 font-semibold">{t.name}</td>
                        <td className="px-3 py-2 text-right">{t.rows.length}</td>
                        <td className="px-3 py-2 text-right">{t.columns.length}</td>
                        <td className="px-3 py-2 text-right">{t.indices.length}</td>
                        <td className="px-3 py-2 text-right">{estPages}</td>
                        <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">80–99%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {view === 'GFIX' && (
          <div className="max-w-4xl space-y-4">
            <h3 className="font-display font-bold text-sm">
              Validação, Reparo, Sweep &amp; Otimização de Índices (gfix)
            </h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleRunGfix('VALIDATE')}
                className="px-3.5 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
              >
                Validar Banco (gfix -v -full)
              </button>
              <button
                type="button"
                onClick={() => handleRunGfix('SWEEP')}
                className="px-3.5 py-2 font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Executar Sweep (gfix -sweep)
              </button>
              <button
                type="button"
                onClick={() => handleRunGfix('RECOMPUTE_IDX')}
                className="px-3.5 py-2 font-medium border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Recalcular Seletividade de Todos os Índices
              </button>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 font-mono min-h-[200px] bg-slate-50 dark:bg-slate-900 whitespace-pre-wrap">
              {gfixLog.length > 0
                ? gfixLog.join('\n')
                : 'Selecione uma operação de manutenção gfix acima para executar no banco ativo.'}
            </div>
          </div>
        )}

        {view === 'GRANTS' && (
          <div className="space-y-6">
            {/* Users Management */}
            <div className="space-y-3">
              <h3 className="font-display font-bold text-sm">Gerenciador de Usuários (User Manager)</h3>
              <form onSubmit={handleCreateUser} className="flex flex-wrap items-end gap-2 p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Username</label>
                  <input required value={newUser} onChange={(e) => setNewUser(e.target.value)} placeholder="EX: OPERADOR" className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Nome</label>
                  <input value={newFirst} onChange={(e) => setNewFirst(e.target.value)} placeholder="Primeiro nome" className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Sobrenome</label>
                  <input value={newLast} onChange={(e) => setNewLast(e.target.value)} placeholder="Sobrenome" className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Role Padrão</label>
                  <select value={newUserRole} onChange={(e) => setNewUserRole(e.target.value)} className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                    {activeDb.roles.map((r) => (
                      <option key={r.name} value={r.name}>{r.name}</option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1">
                  <Plus className="w-3.5 h-3.5" /> Criar Usuário
                </button>
              </form>

              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Usuário</th>
                      <th className="px-3 py-2 font-semibold">Nome Completo</th>
                      <th className="px-3 py-2 font-semibold">Roles</th>
                      <th className="px-3 py-2 font-semibold">Admin</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activeDb.users.map((u) => (
                      <tr key={u.username}>
                        <td className="px-3 py-2 font-mono font-semibold">{u.username}</td>
                        <td className="px-3 py-2">{u.firstName} {u.lastName}</td>
                        <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">{u.roles.join(', ')}</td>
                        <td className="px-3 py-2">{u.admin ? 'Sim' : 'Não'}</td>
                        <td className="px-3 py-2 text-emerald-700 dark:text-emerald-400">{u.active ? 'Ativo' : 'Inativo'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Grant Matrix */}
            <div className="space-y-2">
              <h3 className="font-display font-bold text-sm">Matriz Global de Permissões (Grant Manager — ROLE_VENDAS / ROLE_FINANCEIRO / ROLE_LEITURA)</h3>
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Objeto</th>
                      <th className="px-3 py-2 font-semibold">Role</th>
                      {(['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const).map((p) => (
                        <th key={p} className="px-3 py-2 font-mono text-center">{p}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activeDb.tables.flatMap((t) =>
                      ['ROLE_VENDAS', 'ROLE_FINANCEIRO', 'ROLE_LEITURA'].map((roleName) => {
                        const g = activeDb.grants.find(
                          (x) => x.objectType === 'TABLE' && x.objectName === t.name && x.grantee === roleName
                        );
                        return (
                          <tr key={`${t.name}-${roleName}`}>
                            <td className="px-3 py-1.5 font-mono font-semibold">{t.name}</td>
                            <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-400">{roleName}</td>
                            {(['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const).map((priv) => (
                              <td key={priv} className="px-3 py-1.5 text-center">
                                <input
                                  type="checkbox"
                                  aria-label={`${priv} em ${t.name} para ${roleName}`}
                                  checked={g?.privileges.includes(priv) ?? false}
                                  onChange={() => toggleGrant('TABLE', t.name, roleName, priv)}
                                />
                              </td>
                            ))}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {view === 'PUMP' && (
          <div className="max-w-5xl space-y-6">
            {/* Data Pump Between Databases */}
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
              <h3 className="font-display font-bold text-sm">Data Pump (Transferência Direta Entre Bancos)</h3>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Origem</label>
                  <select value={pumpSourceId} onChange={(e) => setPumpSourceId(e.target.value)} className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                    {databases.map((d) => <option key={d.id} value={d.id}>{d.alias}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Destino</label>
                  <select value={pumpTargetId} onChange={(e) => setPumpTargetId(e.target.value)} className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                    {databases.map((d) => <option key={d.id} value={d.id}>{d.alias}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Tabela</label>
                  <select value={pumpTable} onChange={(e) => setPumpTable(e.target.value)} className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                    {activeDb.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                  </select>
                </div>
                <button type="button" onClick={handleRunPump} className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded">
                  Executar Data Pump
                </button>
              </div>
              {pumpLog.length > 0 && (
                <pre className="p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-xs">
                  {pumpLog.join('\n')}
                </pre>
              )}
            </div>

            {/* Export & CSV Import */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <h3 className="font-display font-bold text-sm">Exportar Tabela ({pumpTable})</h3>
                <p className="text-slate-500">Exporte todos os registros nos formatos padrão do IBExpert:</p>
                <div className="flex flex-wrap gap-2">
                  {(['CSV', 'JSON', 'SQL', 'HTML', 'XML'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => {
                        const t = activeDb.tables.find((x) => x.name === pumpTable);
                        if (!t) return;
                        const cols = t.columns.map((c) => c.name);
                        if (fmt === 'CSV') downloadTextFile(`${t.name}.csv`, rowsToCsv(cols, t.rows), 'text/csv');
                        else if (fmt === 'JSON') downloadTextFile(`${t.name}.json`, JSON.stringify(t.rows, null, 2), 'application/json');
                        else if (fmt === 'SQL') {
                          const colTypes = Object.fromEntries(t.columns.map((c) => [c.name, c.dataType]));
                          downloadTextFile(`${t.name}.sql`, rowsToSqlInserts(t.name, cols, t.rows, colTypes));
                        }
                        else if (fmt === 'HTML') downloadTextFile(`${t.name}.html`, rowsToHtmlTable(t.name, cols, t.rows), 'text/html');
                        else downloadTextFile(`${t.name}.xml`, rowsToXml(t.name, cols, t.rows), 'application/xml');
                      }}
                      className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 font-mono"
                    >
                      Exportar {fmt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
                <h3 className="font-display font-bold text-sm">Importar CSV em Tabela</h3>
                <select value={csvImportTable} onChange={(e) => setCsvImportTable(e.target.value)} className="px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                  {activeDb.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                </select>
                <textarea
                  rows={4}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="ID;NOME;MARGEM_PADRAO;ATIVO&#10;5;Cloud & IA;40.00;S"
                  className="w-full p-2 font-mono text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={handleImportCsv}
                  disabled={!csvText.trim()}
                  className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded"
                >
                  Importar Linhas CSV
                </button>
              </div>
            </div>
          </div>
        )}

        {view === 'TRACE' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-sm">
                  SQL Monitor &amp; Trace Audit (MON$ATTACHMENTS + Eventos em Tempo Real)
                </h3>
                <p className="text-slate-500">
                  Registra todas as instruções SQL, DDL, commits, rollbacks e operações administrativas da sessão.
                </p>
              </div>
              <button
                type="button"
                onClick={onClearTrace}
                className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Limpar Trace
              </button>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto max-h-[420px]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Hora</th>
                    <th className="px-3 py-2 font-semibold">Banco</th>
                    <th className="px-3 py-2 font-semibold">Tx</th>
                    <th className="px-3 py-2 font-semibold">Evento</th>
                    <th className="px-3 py-2 font-semibold">Instrução / Detalhe</th>
                    <th className="px-3 py-2 font-semibold text-right">Tempo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {traceEvents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-slate-400 font-sans">
                        Execute consultas ou ações no IDE para visualizar o log de auditoria em tempo real.
                      </td>
                    </tr>
                  ) : (
                    traceEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="px-3 py-1.5 text-slate-500 whitespace-nowrap">{ev.timestamp}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{ev.databaseAlias}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">#{ev.txId}</td>
                        <td
                          className={`px-3 py-1.5 font-semibold whitespace-nowrap ${
                            ev.eventType === 'ERROR'
                              ? 'text-red-600'
                              : ev.eventType === 'TRANSACTION_COMMIT'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-blue-700 dark:text-blue-400'
                          }`}
                        >
                          {ev.eventType}
                        </td>
                        <td className="px-3 py-1.5 truncate max-w-[420px]">{ev.sql}</td>
                        <td className="px-3 py-1.5 text-right whitespace-nowrap">{ev.durationMs} ms</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
