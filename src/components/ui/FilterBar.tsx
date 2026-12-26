import React, { useState } from 'react';
import { Download, Loader2, RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import {
  downloadAuthorizedCsv,
  type AuthorizedExportParams,
  type WorkspaceExportEntity,
} from '../../utils/authorizedExport';
import { useToast } from '../Toast';

export interface ExportCsvButtonProps {
  entity: WorkspaceExportEntity;
  params?: AuthorizedExportParams;
  label?: string;
  className?: string;
  testId?: string;
}

export function ExportCsvButton({
  entity,
  params,
  label = 'Exporter CSV',
  className = '',
  testId,
}: ExportCsvButtonProps) {
  const { notify } = useToast();
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await downloadAuthorizedCsv(entity, params);
      notify(`Export généré (${res.rowCount} ligne${res.rowCount > 1 ? 's' : ''}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export CSV impossible.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleExport()}
      disabled={exporting}
      data-testid={testId || `export-csv-${entity}`}
      className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-medium text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] hover:border-[var(--rm-border-input)] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${className}`}
    >
      {exporting ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--rm-accent)] shrink-0" />
      ) : (
        <Download className="w-3.5 h-3.5 text-[var(--rm-accent)] shrink-0" />
      )}
      <span>{exporting ? 'Export…' : label}</span>
    </button>
  );
}

export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder = 'Rechercher…',
  advancedContent,
  onReset,
  hasActiveFilters = false,
  exportEntity,
  exportParams,
  extraActions,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  advancedContent?: React.ReactNode;
  onReset?: () => void;
  hasActiveFilters?: boolean;
  exportEntity?: WorkspaceExportEntity;
  exportParams?: AuthorizedExportParams;
  extraActions?: React.ReactNode;
}) {
  const [advancedOpen, setAdvancedOpen] = useState(false);

  return (
    <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[200px] flex items-center">
          <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-canvas)] text-xs text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] outline-none focus:border-[var(--rm-accent)]"
          />
        </label>

        {advancedContent && (
          <button
            type="button"
            onClick={() => setAdvancedOpen((prev) => !prev)}
            aria-expanded={advancedOpen}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              advancedOpen
                ? 'border-[var(--rm-accent-border)] bg-[var(--rm-accent-soft)] text-[var(--rm-accent)]'
                : 'border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Filtres</span>
          </button>
        )}

        {hasActiveFilters && onReset && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-medium text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span>Réinitialiser</span>
          </button>
        )}

        {extraActions}

        {exportEntity && (
          <ExportCsvButton entity={exportEntity} params={exportParams} />
        )}
      </div>

      {advancedContent && advancedOpen && (
        <div className="pt-3 border-t border-[var(--rm-border-subtle)]">
          {advancedContent}
        </div>
      )}
    </div>
  );
}
