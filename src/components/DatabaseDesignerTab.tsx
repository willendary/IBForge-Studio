import React, { useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  KeyRound,
  Link2,
  LayoutGrid,
  Search,
  X,
  Table2,
  Code2,
  Play,
  ArrowRight,
  ArrowLeft,
} from 'lucide-react';
import { DiagramPosition, FirebirdDatabase } from '../engine/types';
import { extractDatabaseMetadata } from '../engine/ddlGenerator';
import {
  computeHierarchicalErdLayout,
  extractErdRelations,
  getConnectedTableNeighborhood,
} from '../engine/erdLayout';
import { quoteSqlIdentifier } from '../engine/databaseProfile';
import { downloadTextFile } from '../utils/exportUtils';

interface DatabaseDesignerTabProps {
  db: FirebirdDatabase;
  onUpdatePositions: (positions: Record<string, DiagramPosition>) => void;
  onOpenTable: (tableName: string) => void;
  onOpenCrudGenerator?: (tableName: string) => void;
  onRunQuickSql?: (sql: string) => void;
}

const CARD_WIDTH = 248;
const ROW_HEIGHT = 22;
const HEADER_HEIGHT = 34;

export const DatabaseDesignerTab: React.FC<DatabaseDesignerTabProps> = ({
  db,
  onUpdatePositions,
  onOpenTable,
  onOpenCrudGenerator,
  onRunQuickSql,
}) => {
  const [zoom, setZoom] = useState(1);
  const [showTypes, setShowTypes] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [hoveredTable, setHoveredTable] = useState<string | null>(null);
  const [dragging, setDragging] = useState<{
    tableName: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const relations = useMemo(() => extractErdRelations(db), [db]);

  const positions = useMemo(() => {
    const auto = computeHierarchicalErdLayout(db, relations);
    const map: Record<string, DiagramPosition> = {};
    db.tables.forEach((t, idx) => {
      map[t.name] = db.diagramPositions[t.name] ||
        auto[t.name] || {
          x: 56 + (idx % 3) * 320,
          y: 48 + Math.floor(idx / 3) * 310,
        };
    });
    return map;
  }, [db, relations]);

  const focusTable = selectedTable || hoveredTable;
  const neighborhood = useMemo(
    () => getConnectedTableNeighborhood(focusTable, relations),
    [focusTable, relations]
  );

  const searchLower = searchQuery.trim().toLowerCase();
  const matchingTables = useMemo(() => {
    if (!searchLower) return null;
    return new Set(
      db.tables
        .filter(
          (t) =>
            t.name.toLowerCase().includes(searchLower) ||
            t.columns.some((c) => c.name.toLowerCase().includes(searchLower))
        )
        .map((t) => t.name)
    );
  }, [db.tables, searchLower]);

  const selectedTableObj = useMemo(
    () => (selectedTable ? db.tables.find((t) => t.name === selectedTable) || null : null),
    [db.tables, selectedTable]
  );

  const selectedNeighborhood = useMemo(
    () => getConnectedTableNeighborhood(selectedTable, relations),
    [selectedTable, relations]
  );

  const handleAutoLayout = () => {
    onUpdatePositions(computeHierarchicalErdLayout(db, relations));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const dx = (e.clientX - dragging.startX) / zoom;
    const dy = (e.clientY - dragging.startY) / zoom;
    const next = {
      ...positions,
      [dragging.tableName]: {
        x: Math.max(16, Math.round(dragging.origX + dx)),
        y: Math.max(16, Math.round(dragging.origY + dy)),
      },
    };
    onUpdatePositions(next);
  };

  const handleExportSvg = () => {
    const width = 1400;
    const height = 900;
    const rects = db.tables
      .map((t) => {
        const p = positions[t.name];
        const h = HEADER_HEIGHT + t.columns.length * ROW_HEIGHT + 8;
        const colsSvg = t.columns
          .map(
            (c, i) =>
              `<text x="${p.x + 12}" y="${p.y + HEADER_HEIGHT + 16 + i * ROW_HEIGHT}" font-family="monospace" font-size="11" fill="#1e293b">${c.primaryKey ? 'PK ' : ''}${c.name} : ${c.dataType}</text>`
          )
          .join('');
        return `<rect x="${p.x}" y="${p.y}" width="${CARD_WIDTH}" height="${h}" rx="6" fill="#ffffff" stroke="#94a3b8" /><rect x="${p.x}" y="${p.y}" width="${CARD_WIDTH}" height="${HEADER_HEIGHT}" rx="6" fill="#1e293b" /><text x="${p.x + 12}" y="${p.y + 21}" font-family="sans-serif" font-weight="bold" font-size="12" fill="#ffffff">${t.name}</text>${colsSvg}`;
      })
      .join('\n');

    const linesSvg = relations
      .map((rel) => {
        const a = positions[rel.fromTable];
        const b = positions[rel.toTable];
        if (!a || !b) return '';
        const x1 = a.x + CARD_WIDTH / 2;
        const y1 = a.y + 24;
        const x2 = b.x + CARD_WIDTH / 2;
        const y2 = b.y + 24;
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#1d4ed8" stroke-width="1.8" />`;
      })
      .join('\n');

    const svgDoc = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#f8fafc" />${linesSvg}${rects}</svg>`;
    downloadTextFile(`${db.alias.toLowerCase()}_diagrama_er.svg`, svgDoc, 'image/svg+xml');
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Designer Toolbar */}
      <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 flex-wrap">
          <div>
            <h2 className="font-display font-bold text-slate-900 dark:text-slate-100">
              Database Designer — Diagrama ER ({db.alias})
            </h2>
            <span className="text-[11px] text-slate-500">
              {db.tables.length} entidades · {relations.length} relacionamentos FK · Passe o mouse ou clique em uma tabela para destacar fluxos
            </span>
          </div>

          {/* Search box */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar tabela ou coluna..."
              aria-label="Filtrar tabelas no Diagrama ER"
              className="pl-7 pr-6 py-1 w-48 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca do Diagrama ER"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <label className="flex items-center gap-1.5 mr-2 cursor-pointer text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={showTypes}
              onChange={(e) => setShowTypes(e.target.checked)}
            />
            Exibir tipos
          </label>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
            aria-label="Aumentar zoom"
            className="p-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[11px] w-10 text-center tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
            aria-label="Diminuir zoom"
            className="p-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Resetar zoom"
            className="p-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleAutoLayout}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <LayoutGrid className="w-3.5 h-3.5" /> Auto-Organizar
          </button>
          <button
            type="button"
            onClick={handleExportSvg}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Exportar SVG
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                `${db.alias.toLowerCase()}_modelo_ddl.sql`,
                extractDatabaseMetadata(db, {
                  includeHeader: true,
                  includeDomains: true,
                  includeGenerators: true,
                  includeExceptions: false,
                  includeTables: true,
                  includeViews: false,
                  includeProcedures: false,
                  includeTriggers: false,
                  includeFunctions: false,
                  includePackages: false,
                  includeRoles: false,
                  includeGrants: false,
                  includeData: false,
                })
              )
            }
            className="px-2.5 py-1.5 font-medium rounded ibf-accent-btn flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Gerar DDL
          </button>
        </div>
      </div>

      {/* Main Split: Canvas + Selected Table Inspector */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Interactive ER Canvas */}
        <div
          data-testid="er-diagram-canvas"
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDragging(null)}
          onPointerLeave={() => setDragging(null)}
          onClick={() => setSelectedTable(null)}
          className="flex-1 min-h-0 overflow-auto relative bg-slate-100/80 dark:bg-slate-950"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(100,116,139,0.22) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          <div
            className="relative min-w-[1250px] min-h-[820px] origin-top-left"
            style={{ transform: `scale(${zoom})` }}
          >
            {/* SVG Relationship Connectors */}
            <svg
              ref={svgRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
              width={1500}
              height={960}
            >
              <defs>
                <marker
                  id="fk-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                </marker>
                <marker
                  id="fk-arrow-active"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--ibf-accent-light, #3b82f6)" />
                </marker>
              </defs>
              {relations.map((rel) => {
                const fromPos = positions[rel.fromTable];
                const toPos = positions[rel.toTable];
                const fromTableObj = db.tables.find((t) => t.name === rel.fromTable);
                const toTableObj = db.tables.find((t) => t.name === rel.toTable);
                if (!fromPos || !toPos || !fromTableObj || !toTableObj) return null;

                const fromH = HEADER_HEIGHT + fromTableObj.columns.length * ROW_HEIGHT + 8;
                const toH = HEADER_HEIGHT + toTableObj.columns.length * ROW_HEIGHT + 8;
                const fromRight = fromPos.x + CARD_WIDTH;
                const toRight = toPos.x + CARD_WIDTH;
                const isStackedVertically = Math.abs(fromPos.x - toPos.x) < CARD_WIDTH;

                let x1: number;
                let y1: number;
                let x2: number;
                let y2: number;
                let path: string;
                let labelX: number;
                let labelY: number;

                if (isStackedVertically) {
                  const fromAbove = fromPos.y < toPos.y;
                  x1 = fromPos.x + CARD_WIDTH / 2;
                  y1 = fromAbove ? fromPos.y + fromH : fromPos.y;
                  x2 = toPos.x + CARD_WIDTH / 2;
                  y2 = fromAbove ? toPos.y : toPos.y + toH;
                  const midY = (y1 + y2) / 2;
                  path = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
                  labelX = (x1 + x2) / 2 + 12;
                  labelY = midY + 4;
                } else {
                  const fromOnRight = fromPos.x > toRight;
                  x1 = fromOnRight ? fromPos.x : fromRight;
                  x2 = fromOnRight ? toRight : toPos.x;
                  y1 = fromPos.y + 44;
                  y2 = toPos.y + 44;
                  const midX = (x1 + x2) / 2;
                  path = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
                  labelX = midX;
                  labelY = (y1 + y2) / 2 - 8;
                }

                const isHighlighted = focusTable
                  ? neighborhood.connectedRelationIds.has(rel.id)
                  : false;
                const isDimmed = Boolean(focusTable && !isHighlighted);

                return (
                  <g
                    key={rel.id}
                    data-erd-rel={rel.id}
                    data-highlighted={isHighlighted ? 'true' : 'false'}
                    style={{
                      opacity: isDimmed ? 0.2 : 1,
                      transition: 'opacity 180ms ease',
                    }}
                  >
                    {/* Base subtle curve */}
                    <path
                      d={path}
                      fill="none"
                      stroke={isHighlighted ? 'var(--ibf-accent, #1d4ed8)' : '#64748b'}
                      strokeWidth={isHighlighted ? 2.4 : 1.5}
                      strokeOpacity={isHighlighted ? 0.35 : 0.65}
                      markerEnd={isHighlighted ? 'url(#fk-arrow-active)' : 'url(#fk-arrow)'}
                    />
                    {/* Animated luminous flow overlay when table is focused/hovered */}
                    {isHighlighted && (
                      <path
                        d={path}
                        fill="none"
                        stroke="var(--ibf-accent-light, #3b82f6)"
                        strokeWidth={2.4}
                        className="ibf-erd-flow"
                        markerEnd="url(#fk-arrow-active)"
                      />
                    )}
                    <text
                      x={labelX}
                      y={labelY}
                      textAnchor={isStackedVertically ? 'start' : 'middle'}
                      className={`font-mono text-[10px] font-medium ${
                        isHighlighted
                          ? 'fill-blue-700 dark:fill-blue-300 font-semibold'
                          : 'fill-slate-600 dark:fill-slate-400'
                      }`}
                    >
                      {rel.name} ({rel.cardinality})
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Draggable Table Entity Cards */}
            {db.tables.map((t) => {
              const pos = positions[t.name];
              const fkCols = new Set(
                t.constraints.filter((c) => c.type === 'FOREIGN KEY').flatMap((c) => c.columns)
              );
              const isSelected = selectedTable === t.name;
              const isNeighbor = focusTable ? neighborhood.connectedTables.has(t.name) : true;
              const matchesSearch = matchingTables ? matchingTables.has(t.name) : true;
              const dimmed = (Boolean(focusTable) && !isNeighbor) || !matchesSearch;

              return (
                <div
                  key={t.name}
                  data-testid={`erd-table-${t.name}`}
                  style={{
                    left: pos.x,
                    top: pos.y,
                    width: CARD_WIDTH,
                    opacity: dimmed ? 0.34 : 1,
                    transition: 'opacity 180ms ease, box-shadow 180ms ease, border-color 180ms ease',
                  }}
                  onMouseEnter={() => setHoveredTable(t.name)}
                  onMouseLeave={() => setHoveredTable((cur) => (cur === t.name ? null : cur))}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedTable((cur) => (cur === t.name ? null : t.name));
                  }}
                  className={`absolute bg-white dark:bg-slate-900 rounded-md select-none overflow-hidden border ${
                    isSelected
                      ? 'border-blue-600 dark:border-blue-400 shadow-lg ring-2 ring-blue-500/25 z-20'
                      : focusTable && isNeighbor
                        ? 'border-blue-400/80 dark:border-blue-500/70 shadow-md z-10'
                        : 'border-slate-300 dark:border-slate-700 shadow-sm'
                  }`}
                >
                  <div
                    onPointerDown={(e) => {
                      setDragging({
                        tableName: t.name,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: pos.x,
                        origY: pos.y,
                      });
                    }}
                    className={`px-3 py-2 text-white flex items-center justify-between cursor-grab active:cursor-grabbing ${
                      isSelected ? 'bg-blue-800 dark:bg-blue-700' : 'bg-slate-800 dark:bg-slate-800'
                    }`}
                  >
                    <span className="font-mono text-xs font-semibold truncate">{t.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenTable(t.name);
                      }}
                      className="text-[10px] text-blue-200 hover:text-white underline shrink-0"
                    >
                      Abrir
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {t.columns.map((c) => (
                      <div
                        key={c.name}
                        className="px-2.5 py-1 flex items-center justify-between gap-2 text-[11px] font-mono"
                      >
                        <span className="flex items-center gap-1 min-w-0">
                          {c.primaryKey ? (
                            <KeyRound className="w-3 h-3 text-amber-600 shrink-0" aria-hidden="true" />
                          ) : fkCols.has(c.name) ? (
                            <Link2 className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />
                          ) : (
                            <span className="w-3 shrink-0" />
                          )}
                          <span
                            className={`truncate ${
                              c.primaryKey
                                ? 'font-semibold text-slate-900 dark:text-slate-100'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {c.name}
                          </span>
                        </span>
                        {showTypes && (
                          <span className="text-[10px] text-slate-400 shrink-0 truncate max-w-[95px]">
                            {c.domain || c.dataType}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Table Inspector Side Panel */}
        {selectedTableObj && (
          <aside
            data-testid="erd-table-inspector"
            aria-label={`Detalhes da tabela ${selectedTableObj.name}`}
            className="w-72 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 overflow-y-auto space-y-4 text-xs ibf-modal-enter"
          >
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                  {selectedTableObj.name}
                </div>
                <div className="text-[11px] text-slate-500">
                  {selectedTableObj.columns.length} colunas · {selectedTableObj.constraints.length} constraints
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTable(null)}
                aria-label="Fechar inspetor de tabela"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Navigation Actions */}
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => onOpenTable(selectedTableObj.name)}
                className="w-full px-3 py-1.5 rounded font-semibold ibf-accent-btn flex items-center justify-center gap-1.5"
              >
                <Table2 className="w-3.5 h-3.5" /> Abrir Editor da Tabela
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                {onRunQuickSql && (
                  <button
                    type="button"
                    onClick={() =>
                      onRunQuickSql(
                        `SELECT FIRST 100 * FROM ${quoteSqlIdentifier(selectedTableObj.name)};`
                      )
                    }
                    className="px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1 font-medium"
                  >
                    <Play className="w-3 h-3" /> SELECT 100
                  </button>
                )}
                {onOpenCrudGenerator && (
                  <button
                    type="button"
                    onClick={() => onOpenCrudGenerator(selectedTableObj.name)}
                    className="px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1 font-medium"
                  >
                    <Code2 className="w-3 h-3" /> Gerar CRUD
                  </button>
                )}
              </div>
            </div>

            {/* Outgoing Foreign Keys */}
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <ArrowRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                Referencia ({selectedNeighborhood.outgoing.length})
              </div>
              {selectedNeighborhood.outgoing.length === 0 ? (
                <div className="text-[11px] text-slate-400">Nenhuma chave estrangeira de saída.</div>
              ) : (
                <div className="space-y-1">
                  {selectedNeighborhood.outgoing.map((rel) => (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => setSelectedTable(rel.toTable)}
                      className="w-full text-left p-2 rounded border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 bg-slate-50 dark:bg-slate-950 transition-colors"
                    >
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {rel.toTable}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {rel.fromColumns.join(', ')} → {rel.toColumns.join(', ')} ({rel.cardinality})
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Incoming Foreign Keys */}
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <ArrowLeft className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Referenciada por ({selectedNeighborhood.incoming.length})
              </div>
              {selectedNeighborhood.incoming.length === 0 ? (
                <div className="text-[11px] text-slate-400">Nenhuma tabela filha aponta para esta tabela.</div>
              ) : (
                <div className="space-y-1">
                  {selectedNeighborhood.incoming.map((rel) => (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => setSelectedTable(rel.fromTable)}
                      className="w-full text-left p-2 rounded border border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-600 bg-slate-50 dark:bg-slate-950 transition-colors"
                    >
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {rel.fromTable}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {rel.fromColumns.join(', ')} → {rel.toColumns.join(', ')} ({rel.cardinality})
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
