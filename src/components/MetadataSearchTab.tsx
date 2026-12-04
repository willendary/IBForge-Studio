import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import { ObjectCategory } from './DatabaseExplorer';

interface MetadataSearchTabProps {
  db: FirebirdDatabase;
  onJumpToObject: (category: ObjectCategory, objectName: string) => void;
}

interface SearchHit {
  category: ObjectCategory;
  objectName: string;
  location: string;
  snippet: string;
}

export const MetadataSearchTab: React.FC<MetadataSearchTabProps> = ({ db, onJumpToObject }) => {
  const [query, setQuery] = useState('CLIENTE');

  const hits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: SearchHit[] = [];

    for (const d of db.domains) {
      if (d.name.toLowerCase().includes(q) || d.dataType.toLowerCase().includes(q) || (d.description || '').toLowerCase().includes(q)) {
        results.push({ category: 'DOMAIN', objectName: d.name, location: 'Domínio', snippet: `${d.dataType} ${d.checkConstraint || ''}` });
      }
    }
    for (const t of db.tables) {
      if (t.name.toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q)) {
        results.push({ category: 'TABLE', objectName: t.name, location: 'Tabela', snippet: t.description || `${t.columns.length} colunas` });
      }
      for (const c of t.columns) {
        if (c.name.toLowerCase().includes(q)) {
          results.push({ category: 'TABLE', objectName: t.name, location: `Coluna ${t.name}.${c.name}`, snippet: c.domain || c.dataType });
        }
      }
    }
    for (const v of db.views) {
      if (v.name.toLowerCase().includes(q) || v.sql.toLowerCase().includes(q)) {
        results.push({ category: 'VIEW', objectName: v.name, location: 'View SQL', snippet: v.sql.replace(/\s+/g, ' ').slice(0, 120) });
      }
    }
    for (const p of db.procedures) {
      if (p.name.toLowerCase().includes(q) || p.body.toLowerCase().includes(q)) {
        results.push({ category: 'PROCEDURE', objectName: p.name, location: 'Stored Procedure PSQL', snippet: p.body.replace(/\s+/g, ' ').slice(0, 120) });
      }
    }
    for (const tr of db.triggers) {
      if (tr.name.toLowerCase().includes(q) || tr.body.toLowerCase().includes(q) || (tr.tableName || '').toLowerCase().includes(q)) {
        results.push({ category: 'TRIGGER', objectName: tr.name, location: `Trigger (${tr.tableName || 'DATABASE'})`, snippet: tr.body.replace(/\s+/g, ' ').slice(0, 120) });
      }
    }
    for (const g of db.generators) {
      if (g.name.toLowerCase().includes(q)) {
        results.push({ category: 'GENERATOR', objectName: g.name, location: 'Generator', snippet: `Valor atual: ${g.value}` });
      }
    }
    for (const e of db.exceptions) {
      if (e.name.toLowerCase().includes(q) || e.message.toLowerCase().includes(q)) {
        results.push({ category: 'EXCEPTION', objectName: e.name, location: 'Exception', snippet: e.message });
      }
    }
    for (const f of db.functions) {
      if (f.name.toLowerCase().includes(q) || (f.body || '').toLowerCase().includes(q)) {
        results.push({ category: 'FUNCTION', objectName: f.name, location: `Função ${f.kind}`, snippet: f.description || f.returnType });
      }
    }

    return results;
  }, [db, query]);

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3 text-xs">
      <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
        <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
          Search in Metadata — Pesquisa Global em {db.alias}
        </h2>
        <p className="text-slate-500">
          Pesquisa instantânea em tabelas, colunas, views, códigos PSQL de procedures/triggers, domínios e exceptions.
        </p>
      </div>

      <div className="relative max-w-xl">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Digite um nome de tabela, coluna, variável ou texto PSQL..."
          aria-label="Pesquisar nos metadados do banco"
          className="w-full pl-9 pr-3 py-2 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono text-xs"
        />
      </div>

      <div className="text-slate-500 font-mono">
        {hits.length} ocorrência(s) encontrada(s)
      </div>

      <div className="flex-1 overflow-auto border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
        {hits.length === 0 ? (
          <div className="p-6 text-center text-slate-400">Nenhum objeto correspondente encontrado.</div>
        ) : (
          hits.map((h, idx) => (
            <button
              key={`${h.category}-${h.objectName}-${idx}`}
              type="button"
              onClick={() => onJumpToObject(h.category, h.objectName)}
              className="w-full px-3.5 py-2.5 text-left hover:bg-blue-50/60 dark:hover:bg-blue-950/40 flex items-start justify-between gap-4 transition-colors"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-blue-800 dark:text-blue-300">{h.objectName}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500">{h.location}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {h.snippet}
                </div>
              </div>
              <span className="text-blue-700 dark:text-blue-400 shrink-0 font-medium">Abrir</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
};
