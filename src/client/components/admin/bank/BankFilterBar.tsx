import { memo, useMemo, useState, type ReactNode } from 'react';
import { Play, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import type { BatchDirectorySummary } from '../../../api';
import type { BankPoolStatus, QuestionCompletionStatus } from '../../../../shared/bankStatus';
import type { SectionCode } from '../../../../shared/contracts';
import { SKILLS_TAXONOMY } from '../../../../shared/skills';
import { useI18n } from '../../../i18n';
import { FORMAT_LABELS } from '../../QuestionWorkspace';
import { Popover } from '../../ui/Popover';
import { SECTION_TONE } from '../../../sectionTheme';
import { countPopoverFilters, type BankFilters } from './useBankQuery';

const SECTION_VALUES: ('' | SectionCode)[] = ['', 'READ', 'MATH', 'THINK', 'WRIT'];
const POOL_STATUS_VALUES: BankPoolStatus[] = ['live', 'paused', 'archived'];
const COMPLETION_VALUES: QuestionCompletionStatus[] = ['unseen', 'in_review', 'done', 'needs_repair'];
const BOOLEAN_FILTERS = ['flaggedOnly', 'missingVisual', 'missingExplanation', 'includeHistorical'] as const;

interface BankFilterBarProps {
  filters: BankFilters;
  onChange: <K extends keyof BankFilters>(key: K, value: BankFilters[K]) => void;
  onReset: () => void;
  onRefresh: () => void;
  onOpenSimulator: () => void;
  loading: boolean;
  batchSummaries: BatchDirectorySummary[];
  /** Live question counts per section ('' = all sections) shown beside each section button. */
  sectionCounts?: Partial<Record<'' | SectionCode, number>>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="truncate text-[12px] font-medium text-ink-muted">{label}</span>
      {children}
    </label>
  );
}

function Select({ value, onChange, children, ariaLabel }: { value: string; onChange: (v: string) => void; children: ReactNode; ariaLabel?: string }) {
  return (
    <select
      value={value}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      className="h-11 w-full min-w-0 cursor-pointer truncate rounded-[10px] border border-line-strong bg-white pl-3 text-[14px] font-medium text-ink transition-tactile hover:border-control-edge focus:border-ink focus:outline-none"
    >
      {children}
    </select>
  );
}

export const BankFilterBar = memo(function BankFilterBar({
  filters,
  onChange,
  onReset,
  onRefresh,
  onOpenSimulator,
  loading,
  batchSummaries,
  sectionCounts,
}: BankFilterBarProps) {
  const { t, sectionShortLabel, poolStatusLabel, completionStatusLabel, skillName, formatLabel } = useI18n();
  const [batchSearch, setBatchSearch] = useState('');
  const popoverCount = countPopoverFilters(filters);
  const anyActive = popoverCount > 0 || Boolean(filters.search) || Boolean(filters.section);

  const batchOptions = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    const list = q
      ? batchSummaries.filter((b) => b.batchLabel.toLowerCase().includes(q) || b.batchId.toLowerCase().includes(q))
      : batchSummaries;
    return list.slice(0, 60);
  }, [batchSummaries, batchSearch]);

  const skills = useMemo(
    () => (filters.section ? SKILLS_TAXONOMY.filter((s) => s.section === filters.section) : SKILLS_TAXONOMY),
    [filters.section]
  );

  const booleanLabels: Record<(typeof BOOLEAN_FILTERS)[number], string> = {
    flaggedOnly: t('bank.flaggedOnly'),
    missingVisual: t('bank.missingVisual'),
    missingExplanation: t('bank.missingExplanation'),
    includeHistorical: t('bank.includeHistorical'),
  };

  const chips: { key: keyof BankFilters; label: string }[] = [];
  if (filters.poolStatus) chips.push({ key: 'poolStatus', label: poolStatusLabel(filters.poolStatus) });
  if (filters.completionStatus) chips.push({ key: 'completionStatus', label: completionStatusLabel(filters.completionStatus) });
  if (filters.batchId) {
    const batch = batchSummaries.find((b) => b.batchId === filters.batchId);
    chips.push({ key: 'batchId', label: batch?.batchLabel || filters.batchId });
  }
  if (filters.skillId) chips.push({ key: 'skillId', label: skillName(filters.skillId) });
  if (filters.formatType) chips.push({ key: 'formatType', label: formatLabel(filters.formatType) });
  if (filters.poolType) {
    chips.push({ key: 'poolType', label: filters.poolType === 'benchmark_holdout' ? t('bank.holdoutPool') : t('bank.practicePool') });
  }
  for (const key of BOOLEAN_FILTERS) if (filters[key]) chips.push({ key, label: booleanLabels[key] });

  const clearChip = (key: keyof BankFilters) => {
    if (typeof filters[key] === 'boolean') onChange(key, false as never);
    else onChange(key, '' as never);
  };

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-[1_1_240px]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            aria-label={t('bank.searchPlaceholder')}
            value={filters.search}
            onChange={(e) => onChange('search', e.target.value)}
            placeholder={t('bank.searchPlaceholder')}
            className="h-11 w-full rounded-[10px] border border-line-strong bg-white pl-10 pr-3 text-[15px] text-ink transition-colors placeholder:text-ink-muted focus:border-ink focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label={t('bank.sectionFilterAria')}
          className="flex flex-wrap items-center gap-1"
        >
          {SECTION_VALUES.map((sec) => {
            const active = filters.section === sec;
            const count = sectionCounts?.[sec];
            return (
              <button
                key={sec || 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => onChange('section', sec)}
                className={`inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[10px] border px-3 text-[14px] font-medium transition-tactile ${
                  active
                    ? 'border-ink bg-white text-ink shadow-[inset_0_0_0_1px_var(--text-primary)]'
                    : 'border-transparent text-ink-soft hover:bg-white hover:text-ink'
                }`}
              >
                {sec && <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${SECTION_TONE[sec].fill}`} />}
                <span>{sec ? sectionShortLabel(sec) : t('bank.allSections')}</span>
                {typeof count === 'number' && <span className="tabular-nums text-ink-muted">{count}</span>}
              </button>
            );
          })}
        </div>

        <Popover
          align="end"
          label={t('bank.filtersTitle')}
          panelClassName="w-[min(30rem,calc(100vw-2rem))]"
          trigger={(props, open) => (
            <button
              type="button"
              {...props}
              className={`inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border px-3.5 font-sans-display text-[14px] font-semibold transition-tactile ${
                open || popoverCount > 0
                  ? 'border-ink bg-white text-ink'
                  : 'border-line-strong bg-white text-ink hover:bg-canvas'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0" />
              <span>{t('bank.filtersBtn')}</span>
              {popoverCount > 0 && (
                <span className="min-w-5 rounded-full bg-ink px-1.5 text-center text-[12px] leading-5 text-white tabular-nums">
                  {popoverCount}
                </span>
              )}
            </button>
          )}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('bank.poolLabel')}>
              <Select value={filters.poolStatus} onChange={(v) => onChange('poolStatus', v as BankFilters['poolStatus'])}>
                <option value="">{t('bank.allStatuses')}</option>
                {POOL_STATUS_VALUES.map((v) => (
                  <option key={v} value={v}>{poolStatusLabel(v)}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('bank.progressLabel')}>
              <Select
                value={filters.completionStatus}
                onChange={(v) => onChange('completionStatus', v as BankFilters['completionStatus'])}
              >
                <option value="">{t('bank.allProgress')}</option>
                {COMPLETION_VALUES.map((v) => (
                  <option key={v} value={v}>{completionStatusLabel(v)}</option>
                ))}
              </Select>
            </Field>
            <div className="space-y-1 sm:col-span-2">
              <span className="block truncate text-[12px] font-medium text-ink-muted">
                {t('bank.batchLabel', { count: batchSummaries.length })}
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {batchSummaries.length > 12 && (
                  <input
                    type="search"
                    value={batchSearch}
                    onChange={(e) => setBatchSearch(e.target.value)}
                    placeholder={t('batch.searchPlaceholder')}
                    aria-label={t('batch.searchPlaceholder')}
                    className="h-11 w-full rounded-[10px] border border-line-strong bg-white px-3 text-[14px] text-ink focus:border-ink focus:outline-none"
                  />
                )}
                <Select
                  value={filters.batchId}
                  onChange={(v) => onChange('batchId', v)}
                  ariaLabel={t('bank.batchLabel', { count: batchSummaries.length })}
                >
                  <option value="">{t('bank.allBatches')}</option>
                  {batchOptions.map((b) => (
                    <option key={b.batchId} value={b.batchId}>
                      {t('bank.batchOption', { label: b.batchLabel, unseen: b.unseen, total: b.total })}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <Field label={t('bank.skillLabel')}>
              <Select value={filters.skillId} onChange={(v) => onChange('skillId', v)}>
                <option value="">{t('bank.allSkills')}</option>
                {skills.map((s) => (
                  <option key={s.skillId} value={s.skillId}>{skillName(s.skillId)}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('bank.formatLabel')}>
              <Select value={filters.formatType} onChange={(v) => onChange('formatType', v)}>
                <option value="">{t('bank.allFormats')}</option>
                {Object.keys(FORMAT_LABELS).map((k) => (
                  <option key={k} value={k}>{formatLabel(k)}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('bank.isolationLabel')}>
              <Select value={filters.poolType} onChange={(v) => onChange('poolType', v)}>
                <option value="">{t('bank.allPools')}</option>
                <option value="practice">{t('bank.practicePool')}</option>
                <option value="benchmark_holdout">{t('bank.holdoutPool')}</option>
              </Select>
            </Field>
            <Field label={t('bank.sortLabel')}>
              <Select value={filters.sort} onChange={(v) => onChange('sort', v as BankFilters['sort'])}>
                <option value="id_asc">{t('bank.sortIdAsc')}</option>
                <option value="updated_desc">{t('bank.sortUpdatedDesc')}</option>
                <option value="version_desc">{t('bank.sortVersionDesc')}</option>
              </Select>
            </Field>
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-[12px] font-medium text-ink-muted">{t('bank.flagsFilterGroup')}</legend>
              <div className="grid grid-cols-1 gap-x-3 text-[14px] text-ink-soft sm:grid-cols-2">
                {BOOLEAN_FILTERS.map((key) => (
                  <label key={key} className="inline-flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={filters[key]}
                      onChange={(e) => onChange(key, e.target.checked)}
                      className="h-4 w-4 accent-ink"
                    />
                    <span>{booleanLabels[key]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </Popover>

        <button
          type="button"
          onClick={onRefresh}
          aria-label={t('bank.refresh')}
          title={t('bank.refresh')}
          className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-[10px] border border-line-strong bg-white text-ink-soft transition-tactile hover:bg-canvas hover:text-ink"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
        </button>

        <button
          type="button"
          onClick={onOpenSimulator}
          className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-[background-color,transform,translate,scale] duration-150 hover:bg-canvas active:scale-[0.97]"
        >
          <Play className="h-3.5 w-3.5 shrink-0" />
          <span>{t('bank.simulate')}</span>
        </button>
      </div>

      {anyActive && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label={t('bank.activeFiltersLabel')}>
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => clearChip(chip.key)}
              aria-label={t('bank.removeFilterAria', { label: chip.label })}
              className="group inline-flex min-h-11 min-w-11 max-w-[16rem] cursor-pointer items-center rounded-full text-[13px] font-medium text-ink"
            >
              <span className="inline-flex h-8 min-w-0 items-center gap-1 rounded-full border border-line-strong bg-white pl-3 pr-2 transition-tactile group-hover:bg-canvas">
                <span className="truncate">{chip.label}</span>
                <X className="h-3.5 w-3.5 shrink-0" />
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={onReset}
            className="min-h-11 min-w-11 cursor-pointer px-2 text-[13px] font-medium text-ink-soft underline-offset-4 hover:text-ink hover:underline"
          >
            {t('bank.clearAll')}
          </button>
        </div>
      )}
    </section>
  );
});
