import { useMemo } from 'react';
import type { BenchmarkReportRecord, SectionCode } from '../../shared/contracts';
import { buildParentVerdict, evaluateNswBenchmark, type ApplicantGenderFilter, type NswPerformanceBand } from '../../shared/nswBenchmark';
import { useI18n } from '../i18n';

export const BAND_ORDER: NswPerformanceBand[] = ['lowest_50', 'next_25', 'next_15', 'top_10'];

export function bandChipClass(band: NswPerformanceBand): string {
  if (band === 'top_10') return 'bg-mastered-bg text-mastered-text border-mastered/30';
  if (band === 'next_15') return 'bg-select text-ink border-ink/25';
  if (band === 'next_25') return 'bg-shell text-ink-soft border-line-strong';
  return 'bg-shell text-ink border-line-strong';
}

export function useBenchmarkReport(reports: BenchmarkReportRecord[], selectedId: string | null, genderFilter: ApplicantGenderFilter) {
  const { t } = useI18n();
  const index = Math.max(0, reports.findIndex((r) => r.sessionId === selectedId));
  const activeReport = reports[index] ?? null;
  const previousReport = reports[index + 1] ?? null;
  const evaluated = useMemo(() => {
    if (!activeReport) return null;
    const result = (code: SectionCode) => {
      const { correct, total } = activeReport.sections[code];
      return { score: correct, maxScore: Math.max(1, total) };
    };
    return evaluateNswBenchmark({
      read: result('READ'), math: result('MATH'), think: result('THINK'), writ: result('WRIT'),
      difficulty: activeReport.difficulty,
      weighting: 'official_2025_equal',
      genderFilter,
    });
  }, [activeReport, genderFilter]);

  const verdict = useMemo(() => (evaluated ? buildParentVerdict(evaluated) : null), [evaluated]);

  const bandLabel = (band: NswPerformanceBand): string => {
    if (band === 'top_10') return t('bench.bandTop10');
    if (band === 'next_15') return t('bench.bandNext15');
    if (band === 'next_25') return t('bench.bandNext25');
    return t('bench.bandLowest50');
  };

  return { activeReport, previousReport, evaluated, verdict, bandLabel };
}
