import { useEffect, useState } from 'react';
import { Award, FileText, Loader2, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import type { BenchmarkReportRecord, BenchmarkSitting, SectionCode } from '../../shared/contracts';
import type { ApplicantGenderFilter } from '../../shared/nswBenchmark';
import { BAND_ORDER, bandChipClass, useBenchmarkReport } from './useBenchmarkReport';
import { useI18n } from '../i18n';
import { api } from '../api';
import { SchoolCutoffChart } from './SchoolCutoffChart';

interface BenchmarkReportSummaryCardProps {
  reports: BenchmarkSitting[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onOpenBenchmarks?: (id?: string) => void;
  paperName?: (name: string) => string;
  onOpenSession: (sessionId: string) => void;
}

const OFFICIAL_SECTIONS: { code: SectionCode; minutes: number }[] = [
  { code: 'READ', minutes: 45 },
  { code: 'MATH', minutes: 40 },
  { code: 'THINK', minutes: 40 },
  { code: 'WRIT', minutes: 30 },
];

export function BenchmarkReportSummaryCard({
  reports, selectedId, onSelect, onOpenBenchmarks, onOpenSession, paperName = name => name,
}: BenchmarkReportSummaryCardProps) {
  const { t, sectionLabel, formatDate } = useI18n();
  const [localId, setLocalId] = useState<string | null>(null);
  const [marked, setMarked] = useState<Record<string, BenchmarkReportRecord>>({});
  const selected = reports.find(r => r.sessionId === (selectedId ?? localId)) ?? reports[0];
  const sitting = selected && (selected.writingStatus === 'graded' ? selected : marked[selected.sessionId] ?? selected);
  const previousReport = reports.slice(reports.indexOf(selected) + 1)
    .map(r => marked[r.sessionId] ?? r)
    .find((r): r is BenchmarkReportRecord => r.writingStatus === 'graded');
  const [genderFilter, setGenderFilter] = useState<ApplicantGenderFilter>('all');

  if (!sitting) {
    return (
      <section
        aria-label={t('bm.progressReportTitle')}
        className="rounded-[20px] bg-canvas border border-line p-5 sm:p-7 space-y-5 text-ink"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-sm font-sans-display font-semibold text-ink-soft">
                <Award className="w-4 h-4 shrink-0" />
                <span>{t('bm.progressReportBadge')}</span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-white border border-line text-sm font-medium text-ink-muted">
                {t('bm.progressEmptyBadge')}
              </span>
            </div>
            <h2 className="font-sans-display font-semibold text-[20px] tracking-[-0.015em] text-ink">
              {t('bm.progressReportTitle')}
            </h2>
            <p className="text-sm text-ink-soft max-w-2xl leading-relaxed">
              {t('bm.progressEmptyDesc')}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onOpenBenchmarks?.()}
            className="min-h-11 px-4 py-2.5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
          >
            {t('bm.progressEmptyCta')}
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {OFFICIAL_SECTIONS.map(({ code, minutes }) => (
            <div
              key={code}
              className="p-4 rounded-[12px] bg-white border border-line space-y-1.5"
            >
              <div className="text-sm font-sans-display font-semibold text-ink">
                {sectionLabel(code)}
              </div>
              <div className="text-sm text-ink-muted tabular-nums">
                {t('bm.sectionMinutesOnly', { min: minutes })}
              </div>
              <div className="pt-1 font-serif-display font-normal text-lg text-ink-muted">
                {t('bm.notSatYet')}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section aria-label={t('bm.progressReportTitle')} className="space-y-4 text-ink">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex-1 min-w-0 basis-56">
          {reports.length > 1 ? (
            <select aria-label={t('bm.savedReportsTitle')} value={sitting.sessionId}
              className="min-h-11 max-w-full rounded-[10px] border border-line-strong bg-white pl-3 pr-2 font-medium cursor-pointer"
              onChange={e => (onSelect ?? setLocalId)(e.target.value)}>
              {reports.map(r => {
                const item = r.writingStatus === 'graded' ? r : marked[r.sessionId] ?? r;
                return <option key={r.sessionId} value={r.sessionId}>
                  {paperName(r.batchLabel)} · {formatDate(r.completedAtIso, true)} · {item.writingStatus === 'graded' ? `${item.scaledScore120.toFixed(1)} / 120` : t('bm.writPendingShort')}
                </option>;
              })}
            </select>
          ) : (
            <>
              <h2 className="text-lg font-sans-display font-semibold">{paperName(sitting.batchLabel)}</h2>
              <p className="text-sm text-ink-soft">{t('bm.progressReportBadge')} · {formatDate(sitting.completedAtIso, true)}</p>
            </>
          )}
        </div>
        <button type="button" onClick={() => onOpenSession(sitting.sessionId)}
          className="min-h-11 px-4 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold inline-flex items-center gap-2 cursor-pointer transition-tactile">
          <FileText className="size-4" />{t('bm.openQuestionReview')}
        </button>
      </div>
      {sitting.writingStatus === 'graded' ? (
        <Report key={sitting.sessionId} activeReport={sitting} genderFilter={genderFilter} onFilter={setGenderFilter}
          previousReport={previousReport}
          onOpenBenchmarks={onOpenBenchmarks} />
      ) : sitting.writingSubmissionId ? (
        <PendingMark key={sitting.sessionId} id={sitting.writingSubmissionId} onMarked={report => setMarked(prev => ({ ...prev, [report.sessionId]: report }))} />
      ) : <p className="p-5 border border-line bg-white rounded-[14px]">{t('bm.missing')}</p>}
    </section>
  );
}

function PendingMark({ id, onMarked }: { id: string; onMarked: (report: BenchmarkReportRecord) => void }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const run = () => {
    setFailed(false);
    void api.markBenchmark(id).then(({ report }) => onMarked(report)).catch(() => setFailed(true));
  };
  useEffect(run, [id]);
  return (
    <div role="status" className="p-5 border border-line bg-white rounded-[14px] flex items-center gap-3 flex-wrap">
      {failed ? <>
        {t('bm.markFailed')}
        <button className="min-h-11 px-4 bg-ink text-white rounded-[10px] cursor-pointer" onClick={run}>{t('bm.retryMark')}</button>
      </> : <><Loader2 className="size-4 animate-spin" />{t('bm.marking')}</>}
    </div>
  );
}

function Report({ activeReport, previousReport, genderFilter, onFilter, onOpenBenchmarks }: {
  activeReport: BenchmarkReportRecord;
  previousReport?: BenchmarkReportRecord;
  genderFilter: ApplicantGenderFilter;
  onFilter: (value: ApplicantGenderFilter) => void;
  onOpenBenchmarks?: (id?: string) => void;
}) {
  const { t, isZh, sectionLabel } = useI18n();
  const { evaluated, verdict, bandLabel } = useBenchmarkReport(activeReport, genderFilter);
  const offers = evaluated.schools.filter(s => s.deltaFromFirstRound >= 0).length;
  const reserves = evaluated.schools.filter(s => s.deltaFromFirstRound < 0 && (s.status === 'borderline_offer' || s.status === 'reserve_range')).length;
  const scoreDelta = previousReport ? Number((activeReport.scaledScore120 - previousReport.scaledScore120).toFixed(1)) : null;

  return (
    <article className="rounded-[20px] bg-white border border-line p-4 sm:p-6 space-y-6">
      <div className="space-y-1.5">
        <h2 className="font-serif-display text-[23px] sm:text-[27px] leading-tight tracking-[-0.015em] text-pretty">{isZh ? verdict.headlineZh : verdict.headlineEn}</h2>
        <p className="text-[15px] text-ink-soft leading-relaxed">{isZh ? verdict.sublineZh : verdict.sublineEn}</p>
      </div>
      {/* Headline Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
        <div className="min-w-0 col-span-2 lg:col-span-1 p-3 sm:p-4 rounded-[14px] border border-stone bg-select space-y-1">
          <div className="text-sm font-sans-display font-semibold text-ink-soft">
            {t('bench.scaledScoreLabel')}
          </div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="font-serif-display font-normal text-[26px] sm:text-[32px] leading-none tracking-[-0.03em] text-ink tabular-nums">
              {evaluated.scaledScore120.toFixed(1)}
            </span>
            <span className="text-sm font-sans-display font-semibold text-ink-soft tabular-nums">
              / 120 (±{evaluated.uncertaintyHalfWidth120})
            </span>
            {scoreDelta !== null && (
              <span
                className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-sm font-sans-display font-semibold tabular-nums ${
                  scoreDelta >= 0 ? 'bg-white text-mastered-text' : 'bg-repair-bg text-repair-text'
                }`}
              >
                {scoreDelta >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                {scoreDelta >= 0 ? `+${scoreDelta.toFixed(1)}` : scoreDelta.toFixed(1)}
              </span>
            )}
          </div>
          <div className="text-sm text-ink-soft">{t('bench.singleScaleHint')}</div>
        </div>

        <div className="min-w-0 p-3 sm:p-4 rounded-[14px] border border-line bg-white space-y-1">
          <div className="text-sm font-sans-display font-semibold text-ink-soft">
            {t('bench.stateRankLabel')}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-serif-display font-normal text-[26px] sm:text-[32px] leading-none tracking-[-0.03em] text-ink tabular-nums">
              #{evaluated.estimatedStateRank.toLocaleString()}
            </span>
            <span className="text-sm text-ink-muted tabular-nums">
              / {evaluated.estimatedApplicantPool.toLocaleString()}
            </span>
          </div>
          <div className="text-sm text-ink-soft tabular-nums">
            {t('bench.percentileLine', { pct: evaluated.estimatedPercentile.toFixed(1) })}
          </div>
        </div>

        <div className="min-w-0 p-3 sm:p-4 rounded-[14px] border border-line bg-white space-y-1">
          <div className="text-sm font-sans-display font-semibold text-ink-soft">
            {t('bench.schoolsInRangeLabel')}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-serif-display font-normal text-[26px] sm:text-[32px] leading-none tracking-[-0.03em] text-ink tabular-nums">
              {offers + reserves}
            </span>
            <span className="text-sm text-ink-muted tabular-nums">
              / {evaluated.schools.length}
            </span>
          </div>
          <div className="text-sm text-ink-soft tabular-nums">
            {t('bench.offerBreakdown', {
              offer: offers,
              reserve: reserves,
            })}
          </div>
        </div>
      </div>

      <SchoolCutoffChart report={evaluated} onFilter={onFilter} />
      <h3 className="text-lg font-sans-display font-semibold mb-3">{t('bm.sectionReportTitle')}</h3>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {(['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[]).map((sec) => {
          const snap = activeReport.sections[sec];
          const activeBandIdx = BAND_ORDER.indexOf(snap.band);
          return (
            <div
              key={sec}
              className="p-4 rounded-[14px] bg-white border border-line space-y-3 tabular-nums"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-sans-display font-semibold text-sm text-ink">
                    {sectionLabel(sec)}
                  </div>
                  <div className="text-sm text-ink-soft mt-0.5">
                    {sec === 'WRIT'
                      ? snap.unanswered
                        ? t('bm.blank')
                        : t('bm.writGradedMeta', {
                            score: snap.correct,
                            total: snap.total,
                            pct: snap.accuracyPct.toFixed(0),
                          })
                      : t('bm.objSectionMeta', {
                          correct: snap.correct,
                          total: snap.total,
                          pct: snap.accuracyPct.toFixed(0),
                          unanswered: snap.unanswered,
                        })}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-sm font-sans-display font-semibold whitespace-nowrap ${bandChipClass(snap.band)}`}
                >
                  {bandLabel(snap.band)}
                </span>
              </div>

              <div className="space-y-1">
                <div className="grid grid-cols-4 gap-1.5">
                  {BAND_ORDER.map((b, i) => (
                    <div
                      key={b}
                      className={`h-2 rounded-full ${
                        i === activeBandIdx
                          ? 'bg-ink'
                          : i < activeBandIdx
                            ? 'bg-ink/25'
                            : 'bg-line'
                      }`}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1.5 text-xs sm:text-sm text-ink-muted text-center">
                  <span>{t('bench.bandLowest50')}</span>
                  <span>{t('bench.bandNext25')}</span>
                  <span>{t('bench.bandNext15')}</span>
                  <span className="font-semibold text-mastered-text">{t('bench.bandTop10')}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {onOpenBenchmarks ? (
        <button type="button" onClick={() => onOpenBenchmarks(activeReport.sessionId)} className="min-h-11 px-4 rounded-[10px] bg-ink text-white font-semibold cursor-pointer">{t('bm.openFullReport')}</button>
      ) : <Coaching report={activeReport} />}
      <p className="text-sm text-ink-soft leading-relaxed">{t('bench.disclaimer')}</p>
    </article>
  );
}

function Coaching({ report }: { report: BenchmarkReportRecord }) {
  const { t, isZh } = useI18n();
  const [activeReport, setReport] = useState(report);
  const [analyzeError, setError] = useState('');
  useEffect(() => {
    if (report.aiCoaching) {
      setReport(report);
      return;
    }
    let active = true;
    api.analyzeBenchmarkReport(report.sessionId)
      .then(res => { if (active) setReport(res.report); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [report.sessionId, report.aiCoaching]);
  return (
    <section className="p-5 rounded-[14px] bg-canvas border border-line space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-mastered-text shrink-0" />
          <h4 className="font-sans-display font-semibold text-sm text-ink">
            {t('bm.aiBriefTitle')}
          </h4>
          {activeReport.aiCoaching && (
            <span className="px-2 py-0.5 rounded-full bg-white border border-line text-[13px] font-medium text-ink-muted">
              {activeReport.aiCoaching.source === 'hybrid_gemini'
                ? t('bm.aiBadgeHybrid')
                : t('bm.aiBadgeFormula')}
            </span>
          )}
        </div>

      </div>
      {analyzeError && (
        <p role="alert" className="text-sm text-repair-text">
          {analyzeError}
        </p>
      )}

      {!analyzeError && !activeReport.aiCoaching ? (
        <div className="flex items-center gap-2 text-sm text-ink-soft py-2">
          <Loader2 className="w-4 h-4 animate-spin text-ink" />
          <span>{t('bm.analyzingBrief')}</span>
        </div>
      ) : activeReport.aiCoaching ? (
        <div className="space-y-4">
          <p className="text-base text-ink leading-relaxed">
            {isZh
              ? activeReport.aiCoaching.parentSummaryZh
              : activeReport.aiCoaching.parentSummaryEn}
          </p>

          {activeReport.aiCoaching.rankedPriorities.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {activeReport.aiCoaching.rankedPriorities.map((p, idx) => (
                <div
                  key={`${p.skillId}_${idx}`}
                  className="p-3 rounded-[10px] bg-white border border-line space-y-1"
                >
                  <div className="text-sm font-sans-display font-semibold text-mastered-text">
                    {t('bm.priorityNum', { num: idx + 1 })}
                  </div>
                  <div className="text-sm font-sans-display font-semibold text-ink">
                    {p.label}
                  </div>
                  <p className="text-sm text-ink-soft leading-snug">
                    {isZh ? p.reasonZh : p.reasonEn}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-sm font-sans-display font-semibold text-ink-soft">
              {t('bm.actionPlanTitle')}
            </div>
            <ul className="space-y-1.5 text-sm text-ink">
              {(isZh
                ? activeReport.aiCoaching.actionPlanZh
                : activeReport.aiCoaching.actionPlanEn
              ).map((step, i) => (
                <li key={i} className="flex items-start gap-2 leading-relaxed">
                  <span className="w-4 h-4 rounded-full bg-ink text-white text-[13px] font-sans-display font-semibold inline-flex items-center justify-center shrink-0 mt-0.5">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </section>

  );
}
