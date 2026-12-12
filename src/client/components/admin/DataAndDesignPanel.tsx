import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Flag,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  api,
  type ProgressCountsResponse,
  type RuntimeDiagnosticsResponse,
} from '../../api';
import { buildBankQuestionHref } from './adminDeepLink';
import type { QuestionFlagRecord } from '../../../shared/contracts';
import { useI18n } from '../../i18n';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface DataAndDesignPanelProps {
  /** Opens a flagged question in the Question Bank inspector. */
  onOpenQuestion?: (questionId: string) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onDataMutated?: () => void;
  monitoredStudentId?: string | null;
  monitoredLearner?: import('../../api').AdminLearnerSummary | null;
}

export function DataAndDesignPanel({
  onOpenQuestion,
  onNotice,
  onError,
  onDataMutated,
  monitoredStudentId,
  monitoredLearner = null,
}: DataAndDesignPanelProps) {
  const { t } = useI18n();
  const [counts, setCounts] = useState<ProgressCountsResponse | null>(null);
  const [loadingCounts, setLoadingCounts] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);
  const [flashResetOpen, setFlashResetOpen] = useState(false);
  const [flashResetting, setFlashResetting] = useState(false);

  // Frontend Design Spec (frontend.md)
  const [specText, setSpecText] = useState('');
  // null = not requested yet; the ~10 KB spec is fetched only when an admin opens it.
  const [loadingSpec, setLoadingSpec] = useState<boolean | null>(null);
  const [specExpanded, setSpecExpanded] = useState(false);

  // Flags & Diagnostics
  const [flags, setFlags] = useState<QuestionFlagRecord[]>([]);
  const [diagnostics, setDiagnostics] = useState<RuntimeDiagnosticsResponse | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);

  const loadData = async (targetStudentId = monitoredStudentId) => {
    setLoadingCounts(true);
    try {
      const [c, f] = await Promise.all([
        targetStudentId === null
          ? Promise.resolve(null)
          : api.getProgressCounts(targetStudentId || undefined),
        api.getAdminFlags().catch(() => ({ flags: [] })),
      ]);
      setCounts(c);
      setFlags(f.flags || []);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load study data counts.');
    } finally {
      setLoadingCounts(false);
    }
  };

  const ensureSpec = async (): Promise<string> => {
    if (loadingSpec === false) return specText;
    setLoadingSpec(true);
    try {
      const res = await fetch('/docs/frontend-design.md');
      const txt = res.ok ? await res.text() : '';
      setSpecText(txt);
      return txt;
    } catch {
      setSpecText('');
      return '';
    } finally {
      setLoadingSpec(false);
    }
  };

  useEffect(() => {
    void loadData(monitoredStudentId);
  }, [monitoredStudentId]);

  const handleConfirmReset = async () => {
    if (monitoredStudentId === null) return;
    if (confirmText.trim().toUpperCase() !== 'RESET') return;
    setResetting(true);
    try {
      const res = await api.resetStudentProgress(monitoredStudentId || undefined);
      setConfirmOpen(false);
      setConfirmText('');
      onNotice(
        `Reset complete: cleared ${res.clearedSessions} sessions, ${res.clearedAttempts} attempts, ${res.clearedEvidence} mastery records, and ${res.clearedWriting} writing submissions. Preserved all ${res.preservedQuestionsCount} Question Bank items.`
      );
      await loadData();
      onDataMutated?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Progress reset failed.');
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmFlashReset = async () => {
    setFlashResetting(true);
    try {
      const res = await api.resetFlashcardProgress();
      setFlashResetOpen(false);
      onNotice(t('data.flashResetSuccess', { states: res.clearedStates, logs: res.clearedLogs }));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Flashcard reset failed.');
    } finally {
      setFlashResetting(false);
    }
  };

  const handleCopySpec = async () => {
    const text = specText || (await ensureSpec());
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      onNotice('Copied frontend.md design constitution to clipboard.');
    } catch {
      onError('Unable to copy frontend.md to clipboard.');
    }
  };

  const handleResolveFlag = async (flagId: string) => {
    try {
      await api.resolveFlag(flagId);
      setFlags((prev) =>
        prev.map((f) => (f.flagId === flagId ? { ...f, status: 'resolved' } : f))
      );
      onNotice('Marked flag as resolved.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to resolve flag.');
    }
  };

  const handleCheckDiagnostics = async () => {
    setLoadingDiag(true);
    try {
      const res = await api.getAdminDiagnostics();
      setDiagnostics(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Diagnostics check failed.');
    } finally {
      setLoadingDiag(false);
    }
  };

  const openFlags = flags.filter((f) => f.status === 'open');
  const learnerName = monitoredLearner
    ? monitoredLearner.displayName || monitoredLearner.email || monitoredLearner.uid
    : null;

  return (
    <div className="space-y-6">
      <p className="rounded-[12px] bg-canvas border border-line px-4 py-2.5 text-sm text-ink-soft">
        {t('admin.dataScopeHint')}
      </p>

      {/* 1. Data Controls — Reset Study Progress to Zero */}
      <section className="rounded-[20px] bg-white border border-line p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h2 className="font-sans-display font-semibold text-[18px] text-ink">
              {learnerName ? t('data.titleForLearner', { name: learnerName }) : t('data.title')}
            </h2>
            <p className="text-sm text-ink-soft max-w-2xl leading-relaxed">
              {t('data.desc')}
            </p>
          </div>
          {counts && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-select text-ink text-xs font-medium tabular-nums whitespace-nowrap">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>{t('data.bankPreserved', { count: counts.bankQuestionsCount })}</span>
            </span>
          )}
        </div>

        {monitoredStudentId === null ? (
          <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 text-sm text-ink-soft leading-relaxed">
            {t('data.catalogEmptyCallout')}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 min-w-0">
              <div className="text-[13px] text-ink-muted">{t('data.testSessions')}</div>
              <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
                {loadingCounts ? '—' : counts?.sessionsCount ?? 0}
              </div>
            </div>
            <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 min-w-0">
              <div className="text-[13px] text-ink-muted">{t('data.questionAttempts')}</div>
              <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
                {loadingCounts ? '—' : counts?.attemptsCount ?? 0}
              </div>
            </div>
            <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 min-w-0">
              <div className="text-[13px] text-ink-muted">{t('data.masteryRecords')}</div>
              <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
                {loadingCounts ? '—' : counts?.evidenceCount ?? 0}
              </div>
            </div>
            <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 min-w-0">
              <div className="text-[13px] text-ink-muted">{t('data.writingSubmissions')}</div>
              <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
                {loadingCounts ? '—' : counts?.writingCount ?? 0}
              </div>
            </div>
          </div>
        )}

        {!confirmOpen ? (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={monitoredStudentId === null}
                onClick={() => {
                  const qs = monitoredStudentId
                    ? `&studentId=${encodeURIComponent(monitoredStudentId)}`
                    : '';
                  api.downloadFile(
                    `/api/admin/export/progress?format=csv${qs}`,
                    'selective-lab-progress.csv'
                  );
                }}
                className="px-3.5 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:pointer-events-none transition-tactile"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('data.exportProgressCsv')}</span>
              </button>
              <button
                type="button"
                disabled={monitoredStudentId === null}
                onClick={() => {
                  const qs = monitoredStudentId
                    ? `&studentId=${encodeURIComponent(monitoredStudentId)}`
                    : '';
                  api.downloadFile(
                    `/api/admin/export/progress?format=json${qs}`,
                    'selective-lab-progress.json'
                  );
                }}
                className="px-3.5 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:pointer-events-none transition-tactile"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('data.exportProgressJson')}</span>
              </button>
              <button
                type="button"
                onClick={() => api.downloadFile('/api/admin/export/full', 'selective-lab-backup.json')}
                className="px-3.5 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer transition-tactile"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('data.exportBackup')}</span>
              </button>
            </div>

            <div className="space-y-1.5">
              {learnerName ? (
                <p className="text-sm text-ink-soft">
                  {t('data.scopedToLearner', { name: learnerName })}
                </p>
              ) : monitoredStudentId === null ? (
                <p className="text-[13px] text-ink-muted">
                  {t('data.selectLearnerToReset')}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={monitoredStudentId === null}
                  onClick={() => setConfirmOpen(true)}
                  className="px-4 py-2 rounded-[10px] border border-repair-text/35 bg-repair-bg hover:bg-repair-text hover:text-white text-repair-text text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 transition-tactile cursor-pointer disabled:opacity-45 disabled:pointer-events-none"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{learnerName ? t('data.resetForLearner', { name: learnerName }) : t('data.resetProgressBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFlashResetOpen(true)}
                  className="px-4 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-ink text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 transition-tactile cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t('data.resetFlashcardsBtn')}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-[14px] bg-repair-bg border border-repair-text/30 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-xs text-repair-text">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-sans-display font-semibold">
                  {t('data.resetConfirmTitle')}
                  {monitoredLearner
                    ? ` — ${
                        monitoredLearner.displayName ||
                        monitoredLearner.email ||
                        monitoredLearner.uid
                      }`
                    : ''}
                </div>
                <p className="leading-relaxed">
                  {t('data.resetConfirmPrefix')}{' '}
                  <strong className="font-mono-code">RESET</strong> {t('data.resetConfirmSuffix')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="text"
                aria-label={t('data.resetPlaceholder')}
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={t('data.resetPlaceholder')}
                className="px-3 py-2 rounded-[10px] border border-repair-text/40 bg-white text-xs font-mono-code text-ink w-44 focus:outline-none"
              />
              <button
                type="button"
                disabled={resetting || confirmText.trim().toUpperCase() !== 'RESET'}
                onClick={handleConfirmReset}
                className="px-4 py-2 rounded-[10px] bg-repair-text hover:bg-[#8F2A25] text-white text-xs font-sans-display font-semibold cursor-pointer disabled:opacity-40"
              >
                {resetting ? t('data.clearing') : t('data.confirmReset')}
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => {
                  setConfirmOpen(false);
                  setConfirmText('');
                }}
                className="px-3.5 py-2 rounded-[10px] border border-line-strong bg-white text-xs font-sans-display font-semibold text-ink-soft cursor-pointer"
              >
                {t('home.modalCancel')}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Frontend Design Spec (frontend.md) */}
      <section className="rounded-[20px] bg-white border border-line p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-ink shrink-0" />
              <h3 className="font-sans-display font-semibold text-[16px] text-ink">
                {t('data.designSpecTitle')}
              </h3>
            </div>
            <p className="text-sm text-ink-soft">
              {t('data.designSpecDesc')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingSpec === true}
              onClick={handleCopySpec}
              className="px-3 py-1.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{t('data.copySpec')}</span>
            </button>
            <a
              href="/docs/frontend-design.md"
              download="frontend.md"
              className="px-3 py-1.5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('data.downloadSpec')}</span>
            </a>
          </div>
        </div>

        <div className="rounded-[12px] bg-canvas border border-line p-4 space-y-2">
          {loadingSpec === null ? (
            <button
              type="button"
              onClick={() => {
                setSpecExpanded(true);
                void ensureSpec();
              }}
              className="text-xs font-sans-display font-semibold text-ink underline underline-offset-4 cursor-pointer"
            >
              {t('data.expandSpec')}
            </button>
          ) : loadingSpec ? (
            <div className="text-[13px] text-ink-muted">{t('data.loadingSpec')}</div>
          ) : !specText ? (
            <div className="text-[13px] text-ink-muted">{t('data.specUnavailable')}</div>
          ) : (
            <>
              <pre
                className={`font-mono-code text-[11px] text-ink-soft whitespace-pre-wrap leading-relaxed overflow-y-auto ${
                  specExpanded ? 'max-h-[540px]' : 'max-h-[180px]'
                }`}
              >
                {specText}
              </pre>
              <button
                type="button"
                onClick={() => setSpecExpanded((v) => !v)}
                className="text-xs font-sans-display font-semibold text-ink underline underline-offset-4 cursor-pointer"
              >
                {specExpanded ? t('data.showLess') : t('data.expandSpec')}
              </button>
            </>
          )}
        </div>
      </section>

      {/* 3. Open Student Issue Flags */}
      <section className="rounded-[20px] bg-white border border-line p-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-ink" />
            <h3 className="font-sans-display font-semibold text-[16px] text-ink">
              {t('data.flagsTitle', { count: openFlags.length })}
            </h3>
          </div>
        </div>

        {openFlags.length === 0 ? (
          <p className="text-[13px] text-ink-muted">{t('data.noFlags')}</p>
        ) : (
          <div className="divide-y divide-line border-t border-b border-line">
            {openFlags.map((flag) => (
              <div key={flag.flagId} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <a
                    href={buildBankQuestionHref(flag.questionId)}
                    aria-label={t('data.openInBankAria', { id: flag.questionId })}
                    onClick={(e) => {
                      if (!onOpenQuestion || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                      e.preventDefault();
                      onOpenQuestion(flag.questionId);
                    }}
                    className="font-mono-code font-semibold text-ink break-all underline decoration-line-strong underline-offset-2 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink rounded-[2px]"
                  >
                    {flag.questionId}
                  </a>
                  <div className="text-ink-soft break-words">
                    {flag.reason}
                    {flag.notes ? ` — ${flag.notes}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleResolveFlag(flag.flagId)}
                  className="px-3 py-1.5 rounded-[10px] border border-line bg-select text-ink font-sans-display font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t('data.resolve')}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Runtime Diagnostics */}
      <section className="rounded-[20px] bg-canvas border border-line p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-sans-display font-semibold text-sm text-ink">
              {t('data.diagTitle')}
            </h3>
            <p className="text-[13px] text-ink-muted">
              {t('data.diagDesc')}
            </p>
          </div>
          <button
            type="button"
            disabled={loadingDiag}
            onClick={handleCheckDiagnostics}
            className="px-3.5 py-1.5 rounded-[10px] border border-line-strong bg-white hover:bg-shell text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDiag ? 'animate-spin' : ''}`} />
            <span>{t('data.runProbe')}</span>
          </button>
        </div>

        {diagnostics && (
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
            <div className="min-w-0">
              <dt className="text-ink-muted">{t('data.diagBackend')}</dt>
              <dd className="font-mono-code text-ink mt-0.5 truncate">{diagnostics.runtimeBackend}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-muted">{t('data.diagGoogle')}</dt>
              <dd className="font-mono-code text-ink mt-0.5">{diagnostics.googleConfigured ? t('data.configured') : t('data.notConfigured')}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-muted">{t('data.diagDbProbe')}</dt>
              <dd className="font-mono-code text-ink mt-0.5">
                {diagnostics.databaseProbe.ok
                  ? `OK (${diagnostics.databaseProbe.latencyMs}ms)`
                  : diagnostics.databaseProbe.errorMessage || 'Error'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink-muted">{t('data.diagGemini')}</dt>
              <dd className="font-mono-code text-ink mt-0.5">
                {diagnostics.geminiConfigured ? t('data.configured') : t('data.notConfigured')}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <ConfirmDialog
        open={flashResetOpen}
        onClose={() => !flashResetting && setFlashResetOpen(false)}
        onConfirm={() => void handleConfirmFlashReset()}
        tone="danger"
        icon={<RotateCcw className="h-4 w-4" />}
        title={t('data.flashResetTitle')}
        description={t('data.flashResetBody')}
        confirmLabel={flashResetting ? t('data.clearing') : t('data.flashResetConfirm')}
        cancelLabel={t('home.modalCancel')}
        busy={flashResetting}
      />
    </div>
  );
}
