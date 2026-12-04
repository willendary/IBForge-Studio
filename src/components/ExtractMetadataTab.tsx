import React, { useMemo, useState } from 'react';
import { Download, Copy, Check, Terminal } from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import { extractDatabaseMetadata, ExtractMetadataOptions } from '../engine/ddlGenerator';
import { SqlCodeEditor } from './SqlCodeEditor';
import { downloadTextFile } from '../utils/exportUtils';

interface ExtractMetadataTabProps {
  db: FirebirdDatabase;
  onSendToScriptExecutive: (script: string) => void;
}

export const ExtractMetadataTab: React.FC<ExtractMetadataTabProps> = ({
  db,
  onSendToScriptExecutive,
}) => {
  const [opts, setOpts] = useState<ExtractMetadataOptions>({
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
  const [copied, setCopied] = useState(false);

  const script = useMemo(() => extractDatabaseMetadata(db, opts), [db, opts]);

  const toggle = (key: keyof ExtractMetadataOptions) => {
    setOpts((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const checkboxes: { key: keyof ExtractMetadataOptions; label: string }[] = [
    { key: 'includeHeader', label: 'Cabeçalho CREATE DATABASE' },
    { key: 'includeDomains', label: `Domínios (${db.domains.length})` },
    { key: 'includeGenerators', label: `Generators (${db.generators.length})` },
    { key: 'includeExceptions', label: `Exceptions (${db.exceptions.length})` },
    { key: 'includeTables', label: `Tabelas & Índices (${db.tables.length})` },
    { key: 'includeViews', label: `Views (${db.views.length})` },
    { key: 'includeProcedures', label: `Stored Procedures (${db.procedures.length})` },
    { key: 'includeTriggers', label: `Triggers (${db.triggers.length})` },
    { key: 'includeFunctions', label: `Funções & UDFs (${db.functions.length})` },
    { key: 'includePackages', label: `Packages (${db.packages.length})` },
    { key: 'includeRoles', label: `Roles (${db.roles.length})` },
    { key: 'includeGrants', label: `Permissões GRANT (${db.grants.length})` },
    { key: 'includeData', label: 'Incluir Dados (INSERT INTO)' },
  ];

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            Extrair Metadados — Extract Metadata ({db.alias})
          </h2>
          <p className="text-xs text-slate-500">
            Gera o script DDL completo de reconstrução do banco Firebird na ordem correta de dependências.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(script);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
          <button
            type="button"
            onClick={() => onSendToScriptExecutive(script)}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Terminal className="w-3.5 h-3.5" /> Abrir no Script Executive
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(`${db.alias.replace(/\.fdb$/i, '').toLowerCase()}_metadata.sql`, script)
            }
            className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Salvar .SQL
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50 dark:bg-slate-900 space-y-2 text-xs overflow-auto">
          <div className="font-semibold text-slate-800 dark:text-slate-200 pb-1 border-b border-slate-200 dark:border-slate-800">
            Objetos a Extrair
          </div>
          {checkboxes.map((cb) => (
            <label key={cb.key} className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={Boolean(opts[cb.key])}
                onChange={() => toggle(cb.key)}
              />
              <span>{cb.label}</span>
            </label>
          ))}
        </div>

        <div className="lg:col-span-3 min-h-[300px]">
          <SqlCodeEditor value={script} readOnly ariaLabel="Script DDL extraído" />
        </div>
      </div>
    </div>
  );
};
