import React, { useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  KeyRound,
  Link2,
  LayoutGrid,
} from 'lucide-react';
import { DiagramPosition, FirebirdDatabase } from '../engine/types';
import { extractDatabaseMetadata } from '../engine/ddlGenerator';
import { downloadTextFile } from '../utils/exportUtils';

interface DatabaseDesignerTabProps {
  db: FirebirdDatabase;
  onUpdatePositions: (positions: Record<string, DiagramPosition>) => void;
  onOpenTable: (tableName: string) => void;
}

const CARD_WIDTH = 240;
const ROW_HEIGHT = 22;
const HEADER_HEIGHT = 34;

export const DatabaseDesignerTab: React.FC<DatabaseDesignerTabProps> = ({
  db,
  onUpdatePositions,
  onOpenTable,
}) => {
  const [zoom, setZoom] = useState(1);
  const [showTypes, setShowTypes] = useState(true);
  const [dragging, setDragging] = useState<{
    tableName: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const positions = useMemo(() => {
    const map: Record<string, DiagramPosition> = {};
    db.tables.forEach((t, idx) => {
      map[t.name] = db.diagramPositions[t.name] || {
        x: 56 + (idx % 3) * 320,
        y: 48 + Math.floor(idx / 3) * 310,
      };
    });
    return map;
  }, [db]);

  const relations = useMemo(() => {
    const links: {
      id: string;
      fromTable: string;
      fromCol: string;
      toTable: string;
      toCol: string;
      name: string;
    }[] = [];
    for (const t of db.tables) {
      for (const c of t.constraints) {
        if (c.type === 'FOREIGN KEY' && c.refTable) {
          links.push({
            id: `${t.name}-${c.name}`,
            fromTable: t.name,
            fromCol: c.columns[0],
            toTable: c.refTable,
            toCol: c.refColumns?.[0] || 'ID',
            name: c.name,
          });
        }
      }
    }
    return links;
  }, [db.tables]);

  const handleAutoLayout = () => {
    const next: Record<string, DiagramPosition> = {};
    db.tables.forEach((t, idx) => {
      next[t.name] = {
        x: 56 + (idx % 3) * 330,
        y: 48 + Math.floor(idx / 3) * 320,
      };
    });
    onUpdatePositions(next);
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
    const width = 1200;
    const height = 800;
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
        return `<rect x="${p.x}" y="${p.y}" width="${CARD_WIDTH}" height="${h}" rx="6" fill="#ffffff" stroke="#94a3b8" /><rect x="${p.x}" y="${p.y}" width="${CARD_WIDTH}" height="${HEADER_HEIGHT}" rx="6" fill="#1e3a8a" /><text x="${p.x + 12}" y="${p.y + 21}" font-family="sans-serif" font-weight="bold" font-size="12" fill="#ffffff">${t.name}</text>${colsSvg}`;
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
        <div className="flex items-center gap-2">
          <h2 className="font-display font-bold text-slate-900 dark:text-slate-100">
            Database Designer — Diagrama ER ({db.alias})
          </h2>
          <span className="text-slate-500">
            {db.tables.length} entidades · {relations.length} relacionamentos FK
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <label className="flex items-center gap-1.5 mr-2 cursor-pointer text-slate-600 dark:text-slate-400">
            <input type="checkbox" checked={showTypes} onChange={(e) => setShowTypes(e.target.checked)} />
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
          <span className="font-mono text-[11px] w-10 text-center">{Math.round(zoom * 100)}%</span>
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
            className="px-2.5 py-1.5 font-medium text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Gerar DDL
          </button>
        </div>
      </div>

      {/* Interactive ER Canvas */}
      <div
        data-testid="er-diagram-canvas"
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDragging(null)}
        onPointerLeave={() => setDragging(null)}
        className="flex-1 min-h-0 overflow-auto relative bg-slate-100/80 dark:bg-slate-950"
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(100,116,139,0.22) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        <div
          className="relative min-w-[1150px] min-h-[780px] origin-top-left"
          style={{ transform: `scale(${zoom})` }}
        >
          {/* SVG Relationship Connectors */}
          <svg
            ref={svgRef}
            className="absolute inset-0 w-full h-full pointer-events-none"
            width={1400}
            height={900}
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
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#1d4ed8" />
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
                labelX = (x1 + x2) / 2 + 10;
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

              return (
                <g key={rel.id}>
                  <path
                    d={path}
                    fill="none"
                    stroke="#1d4ed8"
                    strokeWidth={1.75}
                    strokeOpacity={0.8}
                    markerEnd="url(#fk-arrow)"
                  />
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor={isStackedVertically ? 'start' : 'middle'}
                    className="fill-slate-700 dark:fill-slate-300 font-mono text-[10px] font-medium"
                  >
                    {rel.name}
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
            return (
              <div
                key={t.name}
                style={{ left: pos.x, top: pos.y, width: CARD_WIDTH }}
                className="absolute bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md shadow-sm select-none overflow-hidden"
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
                  className="px-3 py-2 bg-slate-800 dark:bg-slate-800 text-white flex items-center justify-between cursor-grab active:cursor-grabbing"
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
    </div>
  );
};
