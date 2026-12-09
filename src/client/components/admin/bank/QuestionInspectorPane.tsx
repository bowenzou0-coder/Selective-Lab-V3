import { memo, useEffect, useState, type ChangeEvent, type ReactNode, type Ref } from 'react';
import { Archive, BookOpen, Check, CheckCircle2, Copy, Eye, EyeOff, Flag, PauseCircle, Trash2, Upload } from 'lucide-react';
import {
  qcStatusToPoolStatus,
  type BankPoolStatus,
  type QuestionProgressMeta,
} from '../../../../shared/bankStatus';
import type { EvidenceCitationRef, QuestionItem, StimulusGroup } from '../../../../shared/contracts';
import { api } from '../../../api';
import { Skeleton } from '../../ui/Skeleton';
import { useI18n } from '../../../i18n';
import { FormattedText } from '../../FormattedText';
import { QuestionWorkspace } from '../../QuestionWorkspace';
import { TabList, TabPanel, useTabsBaseId } from '../../ui/Tabs';
import { completionBadgeClasses } from './BankQuestionList';

type InspectorTab = 'preview' | 'answers' | 'history';

interface QuestionInspectorPaneProps {
  question: QuestionItem;
  stimulus?: StimulusGroup;
  progress?: QuestionProgressMeta;
  includeHistorical: boolean;
  knownVersions?: QuestionItem[];
  statusBusy: boolean;
  onSetPoolStatus: (status: BankPoolStatus) => void;
  deleting: boolean;
  onDelete: () => void;
  uploading: boolean;
  onUploadVisual: (e: ChangeEvent<HTMLInputElement>) => void;
  /** Open learner reports on this question. */
  openFlags?: number;
  ref?: Ref<HTMLElement>;
}

function MetaRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,6.5rem)_1fr] gap-3 py-1.5 sm:grid-cols-[8.5rem_1fr]">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

function AnswerKeyTab({
  question,
  onShowEvidence,
}: {
  question: QuestionItem;
  onShowEvidence: (ref: EvidenceCitationRef) => void;
}) {
  const { t, skillName, sectionLabel, formatLabel, formatDate } = useI18n();
  const isWriting = question.formatType === 'WRIT_TYPED_TASK';
  return (
    <div className="space-y-6 text-[14px]">
      <ol className="space-y-3">
        {question.parts.map((part, idx) => (
          <li key={part.partId} className="space-y-2.5 rounded-[12px] border border-line bg-canvas p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-sans-display font-semibold text-ink">
                {question.parts.length > 1 ? t('ws.partLabel', { num: idx + 1 }) : t('ws.answerKeyLabel')}
              </span>
              <span className="rounded-[6px] bg-mastered-bg px-2 py-0.5 font-mono-code font-semibold text-mastered-text">
                {part.correctAnswerKey || t('bank.writingRubricBadge')}
              </span>
              <span className="text-ink-soft">{skillName(part.skillId)}</span>
              <span className="ml-auto flex gap-3 text-[13px] tabular-nums text-ink-muted">
                <span>{t('bank.partDifficulty', { value: part.difficultyCalibrated ?? part.difficultyInitial })}</span>
                <span>{t('bank.partTargetTime', { sec: part.targetTimeSec })}</span>
              </span>
            </div>
            {part.workedExplanation ? (
              <FormattedText text={part.workedExplanation} variant="explanation" className="break-words" />
            ) : (
              !isWriting && <p className="text-repair-text">{t('bank.noExplanation')}</p>
            )}
            {part.distractorRationales && Object.keys(part.distractorRationales).length > 0 && (
              <div className="space-y-1 border-t border-line pt-2">
                <div className="font-medium text-ink-soft">{t('bank.distractorsTitle')}</div>
                <ul className="space-y-1">
                  {Object.entries(part.distractorRationales).map(([key, note]) => (
                    <li key={key} className="whitespace-pre-line text-ink-soft">
                      <span className="mr-1.5 font-mono-code font-semibold text-ink">{key}</span>
                      {note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(part.trapTags?.length || part.evidenceRefs?.length) ? (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {part.trapTags?.map((tag) => (
                  <span key={tag} className="rounded-full border border-line px-2 py-0.5 text-[12px] text-ink-soft">
                    {tag}
                  </span>
                ))}
                {part.evidenceRefs?.map((ref) => (
                  <button
                    key={ref.refId}
                    type="button"
                    onClick={() => onShowEvidence(ref)}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[8px] border border-line-strong bg-white px-2.5 text-[12px] font-medium text-ink hover:bg-shell"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>{t('ws.evidenceBadge', { id: ref.refId })}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      <section>
        <h4 className="mb-1.5 font-sans-display text-[15px] font-semibold text-ink">{t('bank.metadataTitle')}</h4>
        <dl className="divide-y divide-shell">
          <MetaRow label={t('bank.metaFamily')}>
            <span className="font-mono-code">{question.questionFamilyId}</span>
          </MetaRow>
          <MetaRow label={t('bank.metaSection')}>
            {sectionLabel(question.section)}, {formatLabel(question.formatType)}
          </MetaRow>
          <MetaRow label={t('bank.metaPoolType')}>
            {question.poolType}, {question.qcStatus}
          </MetaRow>
          {question.stimulusId && (
            <MetaRow label={t('bank.metaStimulus')}>
              <span className="font-mono-code">{question.stimulusId}</span>
            </MetaRow>
          )}
          {question.batchLabel && <MetaRow label={t('bank.metaBatch')}>{question.batchLabel}</MetaRow>}
          <MetaRow label={t('bank.metaSource')}>
            {question.provenance?.sourceType}
            {question.provenance?.sourceReference ? `, ${question.provenance.sourceReference}` : ''}
          </MetaRow>
          <MetaRow label={t('bank.metaUpdated')}>
            {formatDate(question.updatedAtIso || question.createdAtIso, true)}
          </MetaRow>
          {question.evidenceRevision && (
            <MetaRow label={t('bank.metaEvidenceRevision')}>
              <span className="font-mono-code">{question.evidenceRevision}</span>
            </MetaRow>
          )}
        </dl>
      </section>
    </div>
  );
}

/** Right-hand inspector: student-accurate preview, full answer key, and history/actions. */
export const QuestionInspectorPane = memo(function QuestionInspectorPane({
  question,
  stimulus,
  progress,
  includeHistorical,
  knownVersions,
  statusBusy,
  onSetPoolStatus,
  deleting,
  onDelete,
  uploading,
  onUploadVisual,
  openFlags = 0,
  ref,
}: QuestionInspectorPaneProps) {
  const { t, poolStatusLabel, completionStatusLabel, formatDate } = useI18n();
  const [revealAnswer, setRevealAnswer] = useState(false);
  const [tryAnswers, setTryAnswers] = useState<Record<string, string | null>>({});
  const [copied, setCopied] = useState(false);
  const baseId = useTabsBaseId();
  const [tab, setTab] = useState<InspectorTab>('preview');
  const [history, setHistory] = useState<{ question: QuestionItem; versions: QuestionItem[] } | null>(null);
  const versions = knownVersions ?? (history?.question === question ? history.versions : undefined);
  const needsVersions = question.version > 1 || includeHistorical;
  useEffect(() => {
    if (tab !== 'history' || !needsVersions || versions) return;
    let active = true;
    api.getQuestionVersions(question.questionId).then(
      (res) => {
        if (active) setHistory({ question, versions: res.versions.map((v) => v.question) });
      },
      () => {
        if (active) setHistory({ question, versions: [] });
      }
    );
    return () => { active = false; };
  }, [tab, needsVersions, versions, question]);
  const [evidenceRef, setEvidenceRef] = useState<EvidenceCitationRef | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shownQid, setShownQid] = useState(question.questionId);
  if (shownQid !== question.questionId) {
    // New question: reset transient inspector state during render (no effect flash).
    setShownQid(question.questionId);
    setEvidenceRef(null);
    setConfirmDelete(false);
    setRevealAnswer(false);
    setTryAnswers({});
    setCopied(false);
  }
  const copyId = () => {
    void navigator.clipboard?.writeText(question.questionId).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      },
      () => undefined
    );
  };
  const pool = qcStatusToPoolStatus(question.qcStatus);
  const completion = progress?.completionStatus ?? 'unseen';

  return (
    <section
      ref={ref}
      aria-label={question.questionId}
      className="min-w-0 scroll-mt-4 space-y-5 rounded-[20px] border border-line bg-white p-5 sm:p-6"
    >
      <header className="space-y-2">
        <div className="flex min-w-0 items-start gap-2">
          <h3 className="min-w-0 flex-1 break-all pt-2.5 font-mono-code text-[13px] font-semibold leading-[18px] text-ink">
            {question.questionId}
            <span className="ml-2 font-sans-text text-[13px] font-medium text-ink-muted">v{question.version}</span>
          </h3>
          <button
            type="button"
            onClick={copyId}
            aria-label={copied ? t('bank.copiedId') : t('bank.copyId')}
            title={copied ? t('bank.copiedId') : t('bank.copyId')}
            className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-line-strong bg-white text-ink-soft transition-tactile hover:bg-canvas hover:text-ink"
          >
            {copied ? <Check className="h-4 w-4 text-mastered-text" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-ink-muted">
          <span className={`inline-flex h-7 items-center rounded-full px-2.5 font-medium ${completionBadgeClasses(completion)}`}>
            {completionStatusLabel(completion)}
          </span>
          {pool !== 'live' && <span className="font-medium text-ink">{poolStatusLabel(pool)}</span>}
          {question.poolType === 'benchmark_holdout' && <span className="font-medium text-ink">{t('bank.holdoutTag')}</span>}
          {openFlags > 0 && (
            <span className="inline-flex items-center gap-1 font-medium text-repair-text">
              <Flag className="h-3.5 w-3.5" aria-hidden />
              {openFlags === 1 ? t('bank.flagOne') : t('bank.flagMany', { count: openFlags })}
            </span>
          )}
          <span>
            {t('bank.attemptsMeta')} <span className="tabular-nums text-ink">{progress?.attemptsCount ?? 0}</span>
          </span>
          <span>
            {t('bank.lastSeenMeta')}{' '}
            <span className="text-ink">
              {progress?.lastAttemptAtIso ? formatDate(progress.lastAttemptAtIso) : t('bank.never')}
            </span>
          </span>
        </div>
      </header>

      <TabList
        baseId={baseId}
        variant="underline"
        wrap
        ariaLabel={t('bank.inspectorTabsAria')}
        value={tab}
        onValueChange={setTab}
        items={[
          { id: 'preview', label: t('bank.tabPreview') },
          { id: 'answers', label: t('bank.tabAnswerKey') },
          { id: 'history', label: t('bank.tabHistory') },
        ]}
      />

      <TabPanel baseId={baseId} id="preview" active={tab === 'preview'} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] text-ink-muted">{revealAnswer ? '' : t('bank.previewNote')}</p>
          <button
            type="button"
            aria-pressed={revealAnswer}
            onClick={() => setRevealAnswer((v) => !v)}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-tactile hover:bg-canvas"
          >
            {revealAnswer ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            <span>{revealAnswer ? t('bank.hideAnswer') : t('bank.showAnswer')}</span>
          </button>
        </div>
        <QuestionWorkspace
          mode="adminPreview"
          question={question}
          stimulus={stimulus}
          revealAnswer={revealAnswer}
          answersByPartId={tryAnswers}
          onSelectAnswer={(partId, key) => setTryAnswers((prev) => ({ ...prev, [partId]: key }))}
          activeEvidenceRef={evidenceRef}
          onSelectEvidenceRef={setEvidenceRef}
          showReviewBlock={false}
          embedded
        />
      </TabPanel>

      <TabPanel baseId={baseId} id="answers" active={tab === 'answers'}>
        <AnswerKeyTab
          question={question}
          onShowEvidence={(evidence) => {
            setEvidenceRef(evidence);
            setTab('preview');
          }}
        />
      </TabPanel>

      <TabPanel baseId={baseId} id="history" active={tab === 'history'} className="space-y-6 text-[14px]">
        <section className="space-y-2">
          <h4 className="font-sans-display font-semibold text-ink">{t('bank.poolStatusTitle')}</h4>
          <div
            role="group"
            aria-label={t('bank.poolStatusTitle')}
            aria-busy={statusBusy}
            className="inline-flex h-11 flex-wrap items-center gap-0.5 rounded-[10px] border border-line bg-shell p-0.5"
          >
            {(['live', 'paused', 'archived'] as BankPoolStatus[]).map((st) => {
              const active = pool === st;
              return (
                <button
                  key={st}
                  type="button"
                  aria-pressed={active}
                  disabled={statusBusy}
                  onClick={() => onSetPoolStatus(st)}
                  className={`inline-flex h-full cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 font-sans-display text-[13px] font-semibold transition-tactile disabled:opacity-60 ${
                    active
                      ? 'bg-white text-ink shadow-[0_0_0_1px_var(--border-hairline),0_1px_2px_rgba(31,30,29,0.06)]'
                      : 'text-ink-soft hover:text-ink'
                  }`}
                >
                  {st === 'live' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                  {st === 'paused' && <PauseCircle className="h-3.5 w-3.5 shrink-0" />}
                  {st === 'archived' && <Archive className="h-3.5 w-3.5 shrink-0" />}
                  <span>{poolStatusLabel(st)}</span>
                </button>
              );
            })}
          </div>
          {statusBusy && <p className="text-ink-muted">{t('bank.savingPoolStatus')}</p>}
        </section>

        <section className="space-y-2">
          <h4 className="font-sans-display font-semibold text-ink">{t('bank.diagramTitle')}</h4>
          <label className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-tactile hover:bg-canvas has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink">
            <Upload className="h-4 w-4 shrink-0" />
            <span>{uploading ? t('bank.uploading') : t('bank.attachDiagram')}</span>
            <input type="file" accept="image/*" className="sr-only" disabled={uploading} onChange={onUploadVisual} />
          </label>
        </section>

        <section className="space-y-2">
          <h4 className="font-sans-display font-semibold text-ink">{t('bank.versionHistoryTitle')}</h4>
          {needsVersions && !versions ? (
            <Skeleton className="h-8 w-full" />
          ) : !versions || versions.length <= 1 ? (
            <p className="text-ink-muted">{t('bank.singleVersion')}</p>
          ) : (
            <ol className="divide-y divide-shell rounded-[12px] border border-line">
              {versions.map((v) => (
                <li key={v.questionId} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]">
                  <span className="min-w-0 break-all font-mono-code text-ink">
                    <span className="mr-2 font-sans-text font-semibold">v{v.version}</span>
                    {v.questionId}
                  </span>
                  <span className="flex items-center gap-2 text-ink-muted">
                    <span>{formatDate(v.updatedAtIso || v.createdAtIso)}</span>
                    {v.questionId === question.questionId && (
                      <span className="rounded-full bg-ink px-2 py-0.5 text-[12px] font-medium text-white">
                        {t('bank.versionCurrent')}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="space-y-2.5 rounded-[12px] border border-line p-4">
          <h4 className="font-sans-display font-semibold text-repair-text">{t('bank.dangerZoneTitle')}</h4>
          <p className="leading-relaxed text-ink-soft">{t('bank.dangerZoneBody')}</p>
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={onDelete}
                className="h-11 cursor-pointer whitespace-nowrap rounded-[10px] bg-repair-text px-4 font-sans-display font-semibold text-white hover:bg-[#8F2A25] disabled:opacity-50"
              >
                {deleting ? t('bank.deleting') : t('bank.confirmDeleteSingle')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="h-11 cursor-pointer px-3 font-medium text-ink-soft hover:text-ink"
              >
                {t('home.modalCancel')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={deleting || statusBusy}
              onClick={() => setConfirmDelete(true)}
              className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-4 font-sans-display font-semibold text-repair-text transition-tactile hover:bg-repair-bg disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>{t('bank.deletePermanently')}</span>
            </button>
          )}
        </section>
      </TabPanel>
    </section>
  );
});
