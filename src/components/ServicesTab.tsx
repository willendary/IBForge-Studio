import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  BarChart2,
  Check,
  Copy,
  Download,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { FirebirdDatabase, QueryResult, RowRecord, TraceEvent } from '../engine/types';
import { extractDatabaseMetadata } from '../engine/ddlGenerator';
import { quoteSqlIdentifier } from '../engine/comparer';
import { toFirebirdSqlLiteral } from '../engine/gridEditEngine';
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
  onUpdateDb?: (dbId: string, updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onRestoreDatabase?: (restoredDb: FirebirdDatabase) => void;
  onRunSql?: (dbId: string, sql: string) => Promise<QueryResult>;
  onRefreshMetadata?: (dbId: string) => Promise<void>;
}

export const ServicesTab: React.FC<ServicesTabProps> = ({
  databases,
  activeDb,
  initialView,
  traceEvents,
  onClearTrace,
  onRunSql,
  onRefreshMetadata,
}) => {
  const [view, setView] = useState<ServiceSubView>(initialView);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  // Backup / Restore CLI builder state
  const [bkMetadataOnly, setBkMetadataOnly] = useState(false);
  const [bkIgnoreChecksums, setBkIgnoreChecksums] = useState(false);
  const [bkNoGarbage, setBkNoGarbage] = useState(false);
  const [bkPageSize, setBkPageSize] = useState<4096 | 8192 | 16384 | 32768>(activeDb.pageSize);
  const [bkOutputPath, setBkOutputPath] = useState(
    `${activeDb.filePath.replace(/\.fdb$/i, '')}_${new Date().toISOString().slice(0, 10)}.fbk`
  );

  // Maintenance / SET STATISTICS log
  const [gfixLog, setGfixLog] = useState<string[]>([]);
  const [gfixBusy, setGfixBusy] = useState(false);

  // Real User / Grant SQL state
  const [newUser, setNewUser] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newFirst, setNewFirst] = useState('');
  const [newLast, setNewLast] = useState('');
  const [secLog, setSecLog] = useState<string | null>(null);
  const [secBusy, setSecBusy] = useState(false);
  const [selectedGrantee, setSelectedGrantee] = useState<string>('ALL');

  // Data Pump / Export / Import state
  const [pumpSourceId, setPumpSourceId] = useState(databases[0]?.id || activeDb.id);
  const [pumpTargetId, setPumpTargetId] = useState(databases[1]?.id || activeDb.id);
  const [pumpTable, setPumpTable] = useState(activeDb.tables[0]?.name || '');
  const [pumpLog, setPumpLog] = useState<string[]>([]);
  const [pumpBusy, setPumpBusy] = useState(false);
  const [csvImportTable, setCsvImportTable] = useState(activeDb.tables[0]?.name || '');
  const [csvText, setCsvText] = useState('');

  const copyCommand = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedCmd(id);
    setTimeout(() => setCopiedCmd(null), 2000);
  };

  // Real Firebird CLI commands (never fake JSON .fbk downloads! #54)
  const dbConnTarget = `${activeDb.server}/${activeDb.port}:${activeDb.filePath}`;
  const gbakBackupCmd = useMemo(() => {
    const flags = ['-b', '-v'];
    if (bkMetadataOnly) flags.push('-m');
    if (bkIgnoreChecksums) flags.push('-ig');
    if (bkNoGarbage) flags.push('-g');
    return `gbak ${flags.join(' ')} -user ${activeDb.username} -pas <SENHA> "${dbConnTarget}" "${bkOutputPath}"`;
  }, [activeDb.username, bkIgnoreChecksums, bkMetadataOnly, bkNoGarbage, bkOutputPath, dbConnTarget]);

  const gbakRestoreCmd = useMemo(
    () =>
      `gbak -c -v -p ${bkPageSize} -user ${activeDb.username} -pas <SENHA> "${bkOutputPath}" "${activeDb.server}/${activeDb.port}:${activeDb.filePath.replace(/\.fdb$/i, '_RESTORE.FDB')}"`,
    [activeDb.filePath, activeDb.port, activeDb.server, activeDb.username, bkOutputPath, bkPageSize]
  );

  const gfixValidateCmd = `gfix -v -full -user ${activeDb.username} -pas <SENHA> "${dbConnTarget}"`;
  const gfixSweepCmd = `gfix -sweep -user ${activeDb.username} -pas <SENHA> "${dbConnTarget}"`;
  const gstatCmd = `gstat -h -a -r -user ${activeDb.username} -pas <SENHA> "${activeDb.filePath}"`;

  // Real SQL maintenance: SET STATISTICS INDEX for all user indices
  const handleRecomputeStatsReal = async () => {
    if (!onRunSql || !activeDb.connected) {
      setGfixLog([
        'Banco desconectado — conecte-se ao Firebird real para executar SET STATISTICS INDEX.',
      ]);
      return;
    }
    setGfixBusy(true);
    const out: string[] = [`Recalculando seletividade real via SQL em ${activeDb.alias}...`];
    let ok = 0;
    let fail = 0;
    try {
      for (const t of activeDb.tables) {
        for (const idx of t.indices) {
          const sql = `SET STATISTICS INDEX ${quoteSqlIdentifier(idx.name)};`;
          const res = await onRunSql(activeDb.id, sql);
          if (res.success) {
            ok++;
            out.push(`OK: ${sql} (${res.durationMs} ms)`);
          } else {
            fail++;
            out.push(`ERRO: ${sql} -> ${res.error || res.message}`);
          }
        }
      }
      out.push(`Concluído: ${ok} índice(s) recalculado(s), ${fail} erro(s).`);
      setGfixLog(out);
      if (ok > 0 && onRefreshMetadata) await onRefreshMetadata(activeDb.id);
    } finally {
      setGfixBusy(false);
    }
  };

  // Real SQL: CREATE USER (Firebird 3.0+)
  const handleCreateUserReal = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = newUser.trim().toUpperCase();
    if (!u || !newPass.trim()) return;
    if (!onRunSql || !activeDb.connected) {
      setSecLog('Conecte-se ao banco Firebird real para criar usuários via SQL (CREATE USER).');
      return;
    }
    setSecBusy(true);
    setSecLog(null);
    try {
      const firstPart = newFirst.trim() ? ` FIRSTNAME '${newFirst.trim().replace(/'/g, "''")}'` : '';
      const lastPart = newLast.trim() ? ` LASTNAME '${newLast.trim().replace(/'/g, "''")}'` : '';
      const sql = `CREATE USER ${quoteSqlIdentifier(u)} PASSWORD '${newPass.replace(/'/g, "''")}'${firstPart}${lastPart};`;
      const res = await onRunSql(activeDb.id, sql);
      if (res.success) {
        setSecLog(`Usuário ${u} criado com sucesso no servidor Firebird.`);
        setNewUser('');
        setNewPass('');
        setNewFirst('');
        setNewLast('');
        if (onRefreshMetadata) await onRefreshMetadata(activeDb.id);
      } else {
        setSecLog(`Erro ao criar usuário ${u}: ${res.error || res.message}`);
      }
    } finally {
      setSecBusy(false);
    }
  };

  // Real SQL: GRANT / REVOKE using real roles from metadata (no hardcoded ROLE_VENDAS!)
  const realGrantees = useMemo(() => {
    const set = new Set<string>(['PUBLIC']);
    for (const r of activeDb.roles) {
      if (r.name && r.name.toUpperCase() !== 'RDB$ADMIN') set.add(r.name);
    }
    for (const u of activeDb.users) {
      if (u.username && u.username.toUpperCase() !== 'SYSDBA') set.add(u.username);
    }
    return Array.from(set);
  }, [activeDb.roles, activeDb.users]);

  const visibleGrantees =
    selectedGrantee === 'ALL' ? realGrantees.slice(0, 6) : [selectedGrantee];

  const handleToggleGrantReal = async (
    objectType: 'TABLE' | 'VIEW' | 'PROCEDURE',
    objectName: string,
    grantee: string,
    priv: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'EXECUTE',
    currentlyGranted: boolean
  ) => {
    if (!onRunSql || !activeDb.connected) {
      setSecLog('Conecte-se ao Firebird real para executar GRANT/REVOKE.');
      return;
    }
    setSecBusy(true);
    try {
      const targetKw = objectType === 'PROCEDURE' ? 'PROCEDURE ' : '';
      const sql = currentlyGranted
        ? `REVOKE ${priv} ON ${targetKw}${quoteSqlIdentifier(objectName)} FROM ${quoteSqlIdentifier(grantee)};`
        : `GRANT ${priv} ON ${targetKw}${quoteSqlIdentifier(objectName)} TO ${quoteSqlIdentifier(grantee)};`;
      const res = await onRunSql(activeDb.id, sql);
      if (res.success) {
        setSecLog(`Executado com sucesso: ${sql}`);
        if (onRefreshMetadata) await onRefreshMetadata(activeDb.id);
      } else {
        setSecLog(`Erro em ${sql}: ${res.error || res.message}`);
      }
    } finally {
      setSecBusy(false);
    }
  };

  // Real SQL Data Pump between two connected Firebird databases
  const handleRunPumpReal = async () => {
    const src = databases.find((d) => d.id === pumpSourceId);
    const dst = databases.find((d) => d.id === pumpTargetId);
    if (!src || !dst || !pumpTable || !onRunSql) return;
    if (!src.connected || !dst.connected) {
      setPumpLog(['Conecte ambos os bancos (Origem e Destino) no Firebird real para executar o Data Pump.']);
      return;
    }
    const st = src.tables.find((t) => t.name === pumpTable);
    const dt = dst.tables.find((t) => t.name === pumpTable);
    if (!st || !dt) {
      setPumpLog([`Tabela ${pumpTable} não encontrada em ambos os bancos.`]);
      return;
    }

    const commonCols = st.columns.filter(
      (sc) => !sc.computedBy && dt.columns.some((dc) => dc.name.toUpperCase() === sc.name.toUpperCase() && !dc.computedBy)
    );
    const pkCols =
      st.constraints.find((c) => c.type === 'PRIMARY KEY')?.columns ||
      st.columns.filter((c) => c.primaryKey).map((c) => c.name);
    const colNames = commonCols.map((c) => c.name);
    const tblIdent = quoteSqlIdentifier(pumpTable);

    setPumpBusy(true);
    const logs: string[] = [
      `Data Pump SQL real: ${src.alias}.${pumpTable} -> ${dst.alias}.${pumpTable}`,
      `Colunas mapeadas: ${colNames.join(', ')}`,
    ];
    let ok = 0;
    let fail = 0;
    try {
      const readRes = await onRunSql(
        src.id,
        `SELECT FIRST 1000 ${colNames.map(quoteSqlIdentifier).join(', ')} FROM ${tblIdent}`
      );
      if (!readRes.success) {
        setPumpLog([...logs, `ERRO ao ler origem: ${readRes.error || readRes.message}`]);
        return;
      }
      for (const row of readRes.rows) {
        const vals = commonCols.map((c) => toFirebirdSqlLiteral(row[c.name] ?? null, c.dataType));
        const matchPart = pkCols.length > 0 ? ` MATCHING (${pkCols.map(quoteSqlIdentifier).join(', ')})` : '';
        const stmt =
          pkCols.length > 0
            ? `UPDATE OR INSERT INTO ${tblIdent} (${colNames.map(quoteSqlIdentifier).join(', ')}) VALUES (${vals.join(', ')})${matchPart};`
            : `INSERT INTO ${tblIdent} (${colNames.map(quoteSqlIdentifier).join(', ')}) VALUES (${vals.join(', ')});`;
        const w = await onRunSql(dst.id, stmt);
        if (w.success) ok++;
        else {
          fail++;
          if (fail <= 5) logs.push(`ERRO: ${w.error || w.message}`);
        }
      }
      logs.push(`Concluído: ${ok} registro(s) gravado(s) no destino, ${fail} erro(s).`);
      setPumpLog(logs);
    } finally {
      setPumpBusy(false);
    }
  };

  // Real SQL Export (fetches live rows from Firebird when connected)
  const handleExportTableReal = async (fmt: 'CSV' | 'JSON' | 'SQL' | 'HTML' | 'XML') => {
    const t = activeDb.tables.find((x) => x.name === pumpTable);
    if (!t) return;
    const cols = t.columns.map((c) => c.name);
    let rows: RowRecord[] = t.rows;
    if (activeDb.connected && onRunSql) {
      setPumpBusy(true);
      try {
        const res = await onRunSql(
          activeDb.id,
          `SELECT FIRST 10000 ${cols.map(quoteSqlIdentifier).join(', ')} FROM ${quoteSqlIdentifier(t.name)}`
        );
        if (!res.success) {
          setPumpLog([`Erro ao consultar ${t.name} para exportação: ${res.error}`]);
          return;
        }
        rows = res.rows;
      } finally {
        setPumpBusy(false);
      }
    }
    if (fmt === 'CSV') downloadTextFile(`${t.name}.csv`, rowsToCsv(cols, rows), 'text/csv');
    else if (fmt === 'JSON') downloadTextFile(`${t.name}.json`, JSON.stringify(rows, null, 2), 'application/json');
    else if (fmt === 'SQL') {
      const colTypes = Object.fromEntries(t.columns.map((c) => [c.name, c.dataType]));
      downloadTextFile(`${t.name}.sql`, rowsToSqlInserts(t.name, cols, rows, colTypes));
    } else if (fmt === 'HTML') downloadTextFile(`${t.name}.html`, rowsToHtmlTable(t.name, cols, rows), 'text/html');
    else downloadTextFile(`${t.name}.xml`, rowsToXml(t.name, cols, rows), 'application/xml');
    setPumpLog([`Exportado ${t.name}.${fmt.toLowerCase()} (${rows.length} registro(s)).`]);
  };

  // Real SQL CSV Import
  const handleImportCsvReal = async () => {
    if (!onRunSql || !activeDb.connected) {
      setPumpLog(['Conecte-se ao banco Firebird real para importar linhas CSV via INSERT SQL.']);
      return;
    }
    const lines = csvText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return;
    const sep = lines[0].includes(';') ? ';' : ',';
    const headers = lines[0].split(sep).map((h) => h.trim().toUpperCase());
    const table = activeDb.tables.find((t) => t.name === csvImportTable);
    if (!table) return;

    const matchedCols = table.columns.filter((c) => headers.includes(c.name.toUpperCase()) && !c.computedBy);
    if (matchedCols.length === 0) {
      setPumpLog(['Nenhuma coluna do cabeçalho CSV corresponde às colunas da tabela selecionada.']);
      return;
    }

    setPumpBusy(true);
    let ok = 0;
    let fail = 0;
    const errs: string[] = [];
    try {
      for (const line of lines.slice(1)) {
        const vals = line.split(sep).map((v) => v.trim());
        const sqlVals = matchedCols.map((c) => {
          const idx = headers.indexOf(c.name.toUpperCase());
          const raw = idx >= 0 ? vals[idx] : '';
          if (!raw) return 'NULL';
          const num =
            /INT|NUMERIC|DECIMAL|DOUBLE|FLOAT/i.test(c.dataType) && !Number.isNaN(Number(raw.replace(',', '.')))
              ? Number(raw.replace(',', '.'))
              : raw;
          return toFirebirdSqlLiteral(num, c.dataType);
        });
        const stmt = `INSERT INTO ${quoteSqlIdentifier(table.name)} (${matchedCols.map((c) => quoteSqlIdentifier(c.name)).join(', ')}) VALUES (${sqlVals.join(', ')});`;
        const res = await onRunSql(activeDb.id, stmt);
        if (res.success) ok++;
        else {
          fail++;
          if (errs.length < 5) errs.push(res.error || res.message);
        }
      }
      setPumpLog([
        `Importação CSV em ${table.name}: ${ok} registro(s) inserido(s), ${fail} erro(s).`,
        ...errs.map((e) => `ERRO: ${e}`),
      ]);
      if (ok > 0) setCsvText('');
    } finally {
      setPumpBusy(false);
    }
  };

  const serviceTabs: { id: ServiceSubView; label: string; icon: React.ReactNode }[] = [
    { id: 'BACKUP', label: 'Backup & Restore (gbak)', icon: <HardDrive className="w-3.5 h-3.5" /> },
    { id: 'STATS', label: 'Estatísticas (MON$ / Header)', icon: <BarChart2 className="w-3.5 h-3.5" /> },
    { id: 'GFIX', label: 'Manutenção & Índices (gfix)', icon: <Wrench className="w-3.5 h-3.5" /> },
    { id: 'GRANTS', label: 'Usuários & Grants', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { id: 'PUMP', label: 'Import/Export & Data Pump', icon: <ArrowRightLeft className="w-3.5 h-3.5" /> },
    { id: 'TRACE', label: 'Monitor SQL & Trace', icon: <Activity className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="flex flex-col h-full min-h-0">
      <div
        role="tablist"
        className="px-4 flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 overflow-x-auto shrink-0"
      >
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

      <div className="flex-1 min-h-0 overflow-auto p-5 bg-white dark:bg-slate-950 text-xs">
        {view === 'BACKUP' && (
          <div className="max-w-4xl space-y-5">
            <div className="p-3 rounded border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
              <div>
                <strong>Backup Binário Real (.FBK):</strong> arquivos <code>.fbk</code> nativos do Firebird exigem o utilitário oficial <code>gbak</code> (Services API). Use o gerador de comando pronto abaixo ou exporte o script DDL completo de metadados.
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                  Assistente de Comando gbak -b (Backup)
                </h3>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={bkMetadataOnly} onChange={(e) => setBkMetadataOnly(e.target.checked)} />
                    Somente Metadados (-m)
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={bkIgnoreChecksums} onChange={(e) => setBkIgnoreChecksums(e.target.checked)} />
                    Ignorar Checksums (-ig)
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={bkNoGarbage} onChange={(e) => setBkNoGarbage(e.target.checked)} />
                    Sem Garbage Collection (-g)
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-slate-500">Destino .FBK</span>
                  <input
                    type="text"
                    value={bkOutputPath}
                    onChange={(e) => setBkOutputPath(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
                  />
                </label>
                <pre className="p-2.5 rounded bg-slate-950 text-emerald-300 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {gbakBackupCmd}
                </pre>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => copyCommand('gbak-b', gbakBackupCmd)}
                    className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
                  >
                    {copiedCmd === 'gbak-b' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedCmd === 'gbak-b' ? 'Copiado!' : 'Copiar Comando gbak'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ddl = extractDatabaseMetadata(activeDb, {
                        includeHeader: true,
                        includeDomains: true,
                        includeGenerators: true,
                        includeExceptions: true,
                        includeTables: true,
                        includeViews: true,
                        includeProcedures: true,
                        includeTriggers: true,
                        includeFunctions: true,
                        includePackages: true,
                        includeRoles: true,
                        includeGrants: true,
                        includeData: false,
                      });
                      downloadTextFile(`${activeDb.alias.replace(/\.fdb$/i, '')}_ddl.sql`, ddl);
                    }}
                    className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Exportar DDL (.sql)
                  </button>
                </div>
              </div>

              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                  Assistente de Comando gbak -c (Restore)
                </h3>
                <label className="block space-y-1">
                  <span className="text-slate-500">Page Size no Restore</span>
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
                </label>
                <pre className="p-2.5 rounded bg-slate-950 text-sky-300 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {gbakRestoreCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyCommand('gbak-c', gbakRestoreCmd)}
                  className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                >
                  {copiedCmd === 'gbak-c' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCmd === 'gbak-c' ? 'Copiado!' : 'Copiar Comando Restore'}
                </button>
              </div>
            </div>
          </div>
        )}

        {view === 'STATS' && (
          <div className="max-w-5xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                Header Page &amp; Contadores MON$DATABASE — {activeDb.alias}
              </h3>
              <button
                type="button"
                onClick={() => copyCommand('gstat', gstatCmd)}
                className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                {copiedCmd === 'gstat' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                Copiar comando gstat -h -a
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono">
              {[
                { label: 'ODS Version', val: activeDb.odsVersion },
                { label: 'Page Size', val: `${activeDb.pageSize} B` },
                { label: 'SQL Dialect', val: String(activeDb.dialect) },
                { label: 'Page Buffers', val: String(activeDb.pageBuffers) },
                { label: 'Oldest Transaction (OIT)', val: activeDb.oldestTransaction.toLocaleString('pt-BR') },
                { label: 'Oldest Active (OAT)', val: activeDb.oldestActive.toLocaleString('pt-BR') },
                { label: 'Oldest Snapshot (OST)', val: (activeDb.oldestSnapshot ?? activeDb.oldestActive).toLocaleString('pt-BR') },
                { label: 'Next Transaction', val: activeDb.nextTransaction.toLocaleString('pt-BR') },
                { label: 'Sweep Interval', val: activeDb.sweepInterval.toLocaleString('pt-BR') },
                { label: 'Forced Writes', val: activeDb.forcedWrites === false ? 'Async (OFF)' : 'Sync (ON)' },
                { label: 'Modo Acesso', val: activeDb.readOnly ? 'Read-Only' : 'Read/Write' },
                { label: 'Total Páginas', val: activeDb.pages ? activeDb.pages.toLocaleString('pt-BR') : '—' },
              ].map((m) => (
                <div key={m.label} className="p-3 border border-slate-200 dark:border-slate-800 rounded-md">
                  <div className="font-sans text-[11px] text-slate-500">{m.label}</div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{m.val}</div>
                </div>
              ))}
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Tabela</th>
                    <th className="px-3 py-2 font-semibold text-right">Colunas</th>
                    <th className="px-3 py-2 font-semibold text-right">Constraints</th>
                    <th className="px-3 py-2 font-semibold text-right">Índices</th>
                    <th className="px-3 py-2 font-semibold text-right">Melhor Seletividade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {activeDb.tables.map((t) => {
                    const bestSel =
                      t.indices.length > 0
                        ? Math.min(...t.indices.map((i) => i.selectivity || 1)).toFixed(6)
                        : '—';
                    return (
                      <tr key={t.name}>
                        <td className="px-3 py-2 font-semibold">{t.name}</td>
                        <td className="px-3 py-2 text-right">{t.columns.length}</td>
                        <td className="px-3 py-2 text-right">{t.constraints.length}</td>
                        <td className="px-3 py-2 text-right">{t.indices.length}</td>
                        <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-400">{bestSel}</td>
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
              Manutenção Real &amp; Recálculo de Seletividade (SET STATISTICS / gfix)
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 border border-slate-200 dark:border-slate-800 rounded space-y-2">
                <div className="font-semibold">Validação de Integridade (gfix -v -full)</div>
                <pre className="p-2 bg-slate-950 text-slate-100 rounded font-mono text-[11px] whitespace-pre-wrap">
                  {gfixValidateCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyCommand('gfix-v', gfixValidateCmd)}
                  className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  {copiedCmd === 'gfix-v' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  Copiar comando gfix -v
                </button>
              </div>
              <div className="p-3 border border-slate-200 dark:border-slate-800 rounded space-y-2">
                <div className="font-semibold">Coleta de Lixo Manual (gfix -sweep)</div>
                <pre className="p-2 bg-slate-950 text-slate-100 rounded font-mono text-[11px] whitespace-pre-wrap">
                  {gfixSweepCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => copyCommand('gfix-s', gfixSweepCmd)}
                  className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  {copiedCmd === 'gfix-s' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  Copiar comando gfix -sweep
                </button>
              </div>
            </div>

            <div className="p-3 border border-slate-200 dark:border-slate-800 rounded space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">Recálculo de Seletividade via SQL (SET STATISTICS INDEX)</div>
                  <div className="text-slate-500">Executa diretamente no servidor Firebird conectado para todos os índices do banco.</div>
                </div>
                <button
                  type="button"
                  disabled={gfixBusy || !activeDb.connected}
                  onClick={() => void handleRecomputeStatsReal()}
                  className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded flex items-center gap-1.5"
                >
                  {gfixBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  Executar SET STATISTICS Agora
                </button>
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded p-3 font-mono min-h-[140px] max-h-64 overflow-auto bg-slate-50 dark:bg-slate-900 whitespace-pre-wrap">
                {gfixLog.length > 0
                  ? gfixLog.join('\n')
                  : 'Clique em "Executar SET STATISTICS Agora" para recalcular a seletividade real de todos os índices.'}
              </div>
            </div>
          </div>
        )}

        {view === 'GRANTS' && (
          <div className="space-y-6">
            {secLog && (
              <div className="px-3 py-2 rounded border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200">
                {secLog}
              </div>
            )}

            <div className="space-y-3">
              <h3 className="font-display font-bold text-sm">Usuários Firebird (SEC$USERS / CREATE USER)</h3>
              <form
                onSubmit={(e) => void handleCreateUserReal(e)}
                className="flex flex-wrap items-end gap-2 p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
              >
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Username</label>
                  <input
                    required
                    value={newUser}
                    onChange={(e) => setNewUser(e.target.value)}
                    placeholder="EX: OPERADOR"
                    className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Senha</label>
                  <input
                    required
                    type="password"
                    value={newPass}
                    onChange={(e) => setNewPass(e.target.value)}
                    placeholder="Senha inicial"
                    className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Nome</label>
                  <input
                    value={newFirst}
                    onChange={(e) => setNewFirst(e.target.value)}
                    placeholder="Primeiro nome"
                    className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Sobrenome</label>
                  <input
                    value={newLast}
                    onChange={(e) => setNewLast(e.target.value)}
                    placeholder="Sobrenome"
                    className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                </div>
                <button
                  type="submit"
                  disabled={secBusy || !activeDb.connected}
                  className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Criar Usuário (SQL)
                </button>
              </form>

              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Usuário</th>
                      <th className="px-3 py-2 font-semibold">Nome Completo</th>
                      <th className="px-3 py-2 font-semibold">Admin</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activeDb.users.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-4 text-center text-slate-400">
                          Nenhum usuário retornado por SEC$USERS (verifique privilégios SYSDBA/RDB$ADMIN).
                        </td>
                      </tr>
                    ) : (
                      activeDb.users.map((u) => (
                        <tr key={u.username}>
                          <td className="px-3 py-2 font-mono font-semibold">{u.username}</td>
                          <td className="px-3 py-2">{u.firstName} {u.lastName}</td>
                          <td className="px-3 py-2">{u.admin ? 'Sim' : 'Não'}</td>
                          <td className="px-3 py-2 text-emerald-700 dark:text-emerald-400">
                            {u.active ? 'Ativo' : 'Inativo'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display font-bold text-sm">
                  Matriz Real de Permissões (RDB$USER_PRIVILEGES — Roles e Usuários do Banco)
                </h3>
                <select
                  aria-label="Filtrar grantee (Role/Usuário)"
                  value={selectedGrantee}
                  onChange={(e) => setSelectedGrantee(e.target.value)}
                  className="px-2.5 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                >
                  <option value="ALL">Todos ({realGrantees.length})</option>
                  {realGrantees.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto max-h-96">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Tabela</th>
                      <th className="px-3 py-2 font-semibold">Role / Usuário</th>
                      {(['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const).map((p) => (
                        <th key={p} className="px-3 py-2 font-mono text-center">{p}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activeDb.tables.slice(0, 40).flatMap((t) =>
                      visibleGrantees.map((grantee) => {
                        const g = activeDb.grants.find(
                          (x) =>
                            x.objectType === 'TABLE' &&
                            x.objectName.toUpperCase() === t.name.toUpperCase() &&
                            x.grantee.toUpperCase() === grantee.toUpperCase()
                        );
                        return (
                          <tr key={`${t.name}-${grantee}`}>
                            <td className="px-3 py-1.5 font-mono font-semibold">{t.name}</td>
                            <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-400">{grantee}</td>
                            {(['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const).map((priv) => {
                              const hasPriv = g?.privileges.includes(priv) ?? false;
                              return (
                                <td key={priv} className="px-3 py-1.5 text-center">
                                  <input
                                    type="checkbox"
                                    disabled={secBusy || !activeDb.connected}
                                    aria-label={`${priv} em ${t.name} para ${grantee}`}
                                    checked={hasPriv}
                                    onChange={() =>
                                      void handleToggleGrantReal('TABLE', t.name, grantee, priv, hasPriv)
                                    }
                                  />
                                </td>
                              );
                            })}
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
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
              <h3 className="font-display font-bold text-sm">Data Pump Real (Transferência SQL Entre Bancos Conectados)</h3>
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
                <button
                  type="button"
                  disabled={pumpBusy}
                  onClick={() => void handleRunPumpReal()}
                  className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded flex items-center gap-1.5"
                >
                  {pumpBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Executar Data Pump
                </button>
              </div>
              {pumpLog.length > 0 && (
                <pre className="p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-xs whitespace-pre-wrap">
                  {pumpLog.join('\n')}
                </pre>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <h3 className="font-display font-bold text-sm">Exportar Tabela ({pumpTable || '—'})</h3>
                <p className="text-slate-500">Consulta os registros reais no Firebird (até 10.000 linhas) e exporta:</p>
                <div className="flex flex-wrap gap-2">
                  {(['CSV', 'JSON', 'SQL', 'HTML', 'XML'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={pumpBusy || !pumpTable}
                      onClick={() => void handleExportTableReal(fmt)}
                      className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 font-mono"
                    >
                      Exportar {fmt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
                <h3 className="font-display font-bold text-sm">Importar CSV via SQL INSERT</h3>
                <select value={csvImportTable} onChange={(e) => setCsvImportTable(e.target.value)} className="px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950">
                  {activeDb.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                </select>
                <textarea
                  rows={4}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="ID;NOME;ATIVO&#10;10;Exemplo;S"
                  className="w-full p-2 font-mono text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => void handleImportCsvReal()}
                  disabled={!csvText.trim() || pumpBusy || !activeDb.connected}
                  className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded"
                >
                  Executar INSERTs no Firebird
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
                  SQL Monitor &amp; Trace Audit (Eventos da Sessão)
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
