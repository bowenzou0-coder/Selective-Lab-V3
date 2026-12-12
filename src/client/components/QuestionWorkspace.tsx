import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Check, CheckCircle2, Maximize2, X, XCircle } from 'lucide-react';
import { useI18n } from '../i18n';
import type {
  EvidenceCitationRef,
  MarkingResult,
  QuestionItem,
  StimulusGroup,
  StudentQuestionView,
  VisualSpec,
} from '../../shared/contracts';
import { getVisualOptionTileHeightClass, shouldUseVisualOptionGrid } from '../optionLayout';
import { FormattedText, MathText } from './FormattedText';
import { MAX_SHORTCUT_OPTIONS } from './session/examShortcuts';
import { ReadingRightAnswerPane, ReadingStimulusPane } from './ReadingRenderers';
import { VisualRenderer } from './VisualRenderer';
import { Collapsible, DisclosureChevron } from './ui/Collapsible';
import { useFocusTrap } from './ui/focusTrap';
import { useSlidingIndicator } from './ui/useSlidingIndicator';
import { WritingAnswerPane, WritingStimulusPane } from './WritingEditor';
import type { SessionClock } from '../sessionClock';

export const FORMAT_LABELS: Record<string, string> = {
  READ_FICTION_MCQ: 'Literary Comprehension',
  READ_VOCAB_CLOZE: 'Vocabulary Cloze',
  READ_POETRY_MCQ: 'Poetry Analysis',
  READ_GAPPED_TEXT: 'Gapped Text',
  READ_MULTIPLE_MATCH: 'Multiple Matching',
  MATH_MCQ_5: '5-Option MCQ',
  THINK_MCQ_4: '4-Option MCQ',
  WRIT_TYPED_TASK: 'Typed Response',
};

export type QuestionWorkspaceMode = 'exam' | 'review' | 'adminPreview';

type WorkspaceQuestion = StudentQuestionView | (QuestionItem & { stimulus?: StimulusGroup });

interface QuestionWorkspaceProps {
  mode: QuestionWorkspaceMode;
  question: WorkspaceQuestion;
  stimulus?: StimulusGroup;
  answersByPartId?: Record<string, string | null>;
  eliminatedByPartId?: Record<string, string[]>;
  highlights?: string[];
  activeGapIndex?: number;
  onSelectGapIndex?: (idx: number) => void;
  onSelectAnswer?: (partId: string, key: string | null) => void;
  onToggleEliminate?: (partId: string, key: string) => void;
  onAddHighlight?: (text: string) => void;
  onClearHighlights?: () => void;
  writingDraft?: { planNotes: string; responseText: string };
  onChangeWritingPlan?: (val: string) => void;
  onChangeWritingResponse?: (val: string) => void;
  reviewResults?: MarkingResult[];
  activeEvidenceRef?: EvidenceCitationRef | null;
  onSelectEvidenceRef?: (ref: EvidenceCitationRef | null) => void;
  footerNav?: ReactNode;
  embedded?: boolean;
  frozen?: boolean;
  /** Admin inspector shows explanations in its own tab; set false to avoid duplicating them here. */
  showReviewBlock?: boolean;
  /** Reading passage cohesion cue, e.g. "Passage 1, question 2 of 4". */
  passageLabel?: string;
  /** Exam clock, used by the Writing editor's pacing note. */
  writingClock?: SessionClock;
  /** Admin preview only: false hides the answer key so the item can be tried cold. */
  revealAnswer?: boolean;
  /** Stacked layout only: switch to this pane whenever the value changes (guided tour steps). */
  mobilePane?: 'stimulus' | 'answer';
}

const EMPTY_ANSWERS: Record<string, string | null> = {};
const EMPTY_ELIMINATED: Record<string, string[]> = {};
const EMPTY_HIGHLIGHTS: string[] = [];
const EMPTY_WRITING_DRAFT = { planNotes: '', responseText: '' };
const EMPTY_RESULTS: MarkingResult[] = [];
const NOOP = () => undefined;

export const QuestionWorkspace = memo(function QuestionWorkspace({
  mode,
  question,
  stimulus: stimulusProp,
  answersByPartId = EMPTY_ANSWERS,
  eliminatedByPartId = EMPTY_ELIMINATED,
  highlights = EMPTY_HIGHLIGHTS,
  activeGapIndex: controlledGapIdx,
  onSelectGapIndex,
  onSelectAnswer = NOOP,
  onToggleEliminate = NOOP,
  onAddHighlight = NOOP,
  onClearHighlights = NOOP,
  writingDraft = EMPTY_WRITING_DRAFT,
  onChangeWritingPlan = NOOP,
  onChangeWritingResponse = NOOP,
  reviewResults = EMPTY_RESULTS,
  activeEvidenceRef = null,
  onSelectEvidenceRef,
  footerNav,
  embedded = false,
  frozen = false,
  showReviewBlock = true,
  passageLabel,
  writingClock,
  revealAnswer = true,
  mobilePane,
}: QuestionWorkspaceProps) {
  const { t, sectionLabel, formatLabel, skillName } = useI18n();
  const [internalGapIdx, setInternalGapIdx] = useState(0);
  const [mobileTab, setMobileTab] = useState<'stimulus' | 'answer'>('stimulus');
  const [expandedBreakdown, setExpandedBreakdown] = useState(false);
  const workspaceUid = useId().replace(/:/g, '');
  const breakdownId = `ws-breakdown-${workspaceUid}`;
  const paneIdBase = `ws-pane-${workspaceUid}`;
  const paneTrackRef = useRef<HTMLDivElement>(null);
  const paneIndicator = useSlidingIndicator(paneTrackRef, mobileTab);
  const [zoomedOption, setZoomedOption] = useState<{ key: string; visual: VisualSpec } | null>(null);
  const optionZoomRef = useRef<HTMLDivElement>(null);
  useFocusTrap(optionZoomRef, zoomedOption !== null, { onEscape: () => setZoomedOption(null) });

  useEffect(() => {
    setInternalGapIdx(0);
    setZoomedOption(null);
  }, [question.questionId]);

  useEffect(() => {
    if (mobilePane) setMobileTab(mobilePane);
    else if (question.formatType === 'WRIT_TYPED_TASK') setMobileTab('stimulus');
  }, [mobilePane, question.questionId, question.formatType]);

  const activeGapIndex = controlledGapIdx ?? internalGapIdx;
  const setActiveGapIndex = onSelectGapIndex ?? setInternalGapIdx;
  const stim = stimulusProp || question.stimulus;
  const isReading = question.section === 'READ';
  const isWriting = question.formatType === 'WRIT_TYPED_TASK';
  // Every single-part MCQ (Reading, Maths, Thinking) reads on the left and answers on the right,
  // so option A sits at the same height on every question.
  const isMultiPartReading =
    question.formatType === 'READ_VOCAB_CLOZE' ||
    question.formatType === 'READ_GAPPED_TEXT' ||
    question.formatType === 'READ_MULTIPLE_MATCH';
  const isSingleMcq = !isWriting && !isMultiPartReading;
  // Admin preview with the answer hidden lets the item be tried locally (no progress writes).
  const tryMode = mode === 'adminPreview' && !revealAnswer && !isWriting;
  const readOnly = (mode !== 'exam' && !tryMode) || frozen;
  const showAnswerKey = mode === 'review' || (mode === 'adminPreview' && revealAnswer);
  const activePart = question.parts[0];

  const reviewByPartId = useMemo(() => {
    const map: Record<string, MarkingResult> = {};
    for (const r of reviewResults) {
      map[r.partId] = r;
    }
    return map;
  }, [reviewResults]);
  const stimulusNeedsAnswers =
    question.formatType === 'READ_GAPPED_TEXT' || question.formatType === 'READ_VOCAB_CLOZE';

  const handleCitationClick = (ref: EvidenceCitationRef) => {
    if (onSelectEvidenceRef) {
      const next = activeEvidenceRef?.refId === ref.refId ? null : ref;
      onSelectEvidenceRef(next);
      setMobileTab('stimulus');
    }
  };

  // Review & Admin Preview worked explanation + distractor breakdown block
  const renderReviewAndMetadataBlock = () => {
    if (mode === 'exam' || isWriting) return null;

    const fullParts = question.parts as (QuestionItem['parts'][number])[];
    const safePartIdx = Math.min(Math.max(0, activeGapIndex), Math.max(0, fullParts.length - 1));
    const primaryPart = fullParts[safePartIdx];
    const primaryRes = primaryPart ? reviewByPartId[primaryPart.partId] : undefined;
    const primaryExplanation =
      primaryRes?.workedExplanation || (mode === 'adminPreview' ? primaryPart?.workedExplanation : undefined);

    return (
      <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
        {(primaryExplanation || fullParts.length > 1) && (
          <div className="p-4 rounded-[12px] bg-white border border-line space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-sans-display text-[15px] font-semibold text-ink">
                {t('ws.workedExplanation')}
                {fullParts.length > 1
                  ? t('ws.partOfTotal', { current: safePartIdx + 1, total: fullParts.length })
                  : ''}
              </div>
              {mode === 'review' && primaryRes && (
                <span
                  className={`inline-flex items-center gap-1 text-[13px] font-semibold ${
                    primaryRes.isCorrect
                      ? 'text-mastered-text'
                      : primaryRes.selectedAnswer === null
                        ? 'text-ink-soft'
                        : 'text-repair-text'
                  }`}
                >
                  {primaryRes.isCorrect ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('ws.correctWithKey', { key: primaryRes.correctAnswerKey })}</span>
                    </>
                  ) : primaryRes.selectedAnswer === null ? (
                    <>
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{t('ws.unansweredWithKey', { key: primaryRes.correctAnswerKey })}</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-3.5 h-3.5" />
                      <span>
                        {t('ws.pickedWithKey', {
                          picked: primaryRes.selectedAnswer,
                          key: primaryRes.correctAnswerKey,
                        })}
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>

            {fullParts.length > 1 && (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t('ws.workedExplanation')}>
                {fullParts.map((part, pIdx) => (
                  <button
                    key={part.partId}
                    type="button"
                    role="tab"
                    aria-selected={pIdx === safePartIdx}
                    onClick={() => setActiveGapIndex(pIdx)}
                    className={`h-9 px-3 rounded-[8px] border text-[13px] font-semibold cursor-pointer transition-tactile ${
                      pIdx === safePartIdx
                        ? 'border-ink bg-ink text-white'
                        : 'border-line-strong bg-white text-ink-soft hover:text-ink hover:bg-canvas'
                    }`}
                  >
                    {t('ws.partLabel', { num: pIdx + 1 })}
                  </button>
                ))}
              </div>
            )}

            {primaryExplanation && (
              <FormattedText text={primaryExplanation} variant="explanation" />
            )}

            {mode === 'review' && primaryRes?.distractorRationale && (
              <p className="text-[14px] leading-[22px] text-ink bg-repair-bg px-3 py-2.5 rounded-[10px] whitespace-pre-line">
                <strong>{t('ws.whyDistractor', { key: primaryRes.selectedAnswer || '' })}</strong>{' '}
                {primaryRes.distractorRationale}
              </p>
            )}

            {/* Evidence citation buttons for active part */}
            {((mode === 'review' && primaryRes?.evidenceRefs) ||
              (mode === 'adminPreview' && primaryPart?.evidenceRefs)) &&
              ((primaryRes?.evidenceRefs || primaryPart?.evidenceRefs || []).length > 0) && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(primaryRes?.evidenceRefs || primaryPart?.evidenceRefs || []).map((ev, evIdx) => {
                    const isActive = activeEvidenceRef?.refId === ev.refId;
                    return (
                      <button
                        key={ev.refId}
                        type="button"
                        data-tour={evIdx === 0 ? 'review-evidence-btn' : undefined}
                        onClick={() => handleCitationClick(ev)}
                        className={`inline-flex h-9 items-center gap-1.5 px-3 rounded-[8px] border text-[13px] font-medium cursor-pointer transition-tactile ${
                          isActive
                            ? 'border-ink bg-stone text-ink'
                            : 'border-line-strong bg-white hover:bg-canvas text-ink'
                        }`}
                      >
                        <BookOpen className="w-3 h-3 text-ink-soft" />
                        <span>{t('ws.evidenceBadge', { id: ev.refId })}</span>
                      </button>
                    );
                  })}
                </div>
              )}
          </div>
        )}

        {/* Expandable full breakdown (all parts + all distractor rationales + skills) */}
        <div className="border border-line rounded-[12px] bg-white">
          <button
            type="button"
            id={`${breakdownId}-trigger`}
            onClick={() => setExpandedBreakdown((v) => !v)}
            aria-expanded={expandedBreakdown}
            aria-controls={`${breakdownId}-panel`}
            data-press="off"
            data-focus-ring="inset"
            className="w-full min-h-11 px-4 py-2.5 flex items-center justify-between gap-3 rounded-[12px] text-left text-[14px] font-semibold text-ink-soft transition-tactile duration-150 hover:text-ink active:bg-canvas cursor-pointer"
          >
            <span>
              {fullParts.length > 1
                ? t('ws.allPartsBreakdown', { count: fullParts.length })
                : t('ws.distractorBreakdown')}
            </span>
            <DisclosureChevron open={expandedBreakdown} />
          </button>

          <Collapsible
            open={expandedBreakdown}
            id={`${breakdownId}-panel`}
            labelledBy={`${breakdownId}-trigger`}
            innerClassName="px-4 pb-4 space-y-3 border-t border-line pt-3"
          >
              {fullParts.map((part, pIdx) => {
                const res = reviewByPartId[part.partId];
                const explanation = res?.workedExplanation || (mode === 'adminPreview' ? part.workedExplanation : '');
                const evList = res?.evidenceRefs || (mode === 'adminPreview' ? part.evidenceRefs : undefined) || [];
                const rationales = mode === 'adminPreview' ? part.distractorRationales : undefined;
                const answerKey = res?.correctAnswerKey || (mode === 'adminPreview' ? part.correctAnswerKey : '');

                return (
                  <div
                    key={part.partId}
                    className="p-3.5 rounded-[10px] bg-canvas border border-line space-y-2 text-[14px] leading-[22px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--text-primary)]">
                        {fullParts.length > 1 ? `${t('ws.partLabel', { num: pIdx + 1 })}: ` : ''}
                        {t('ws.answerKeyLabel')} {answerKey || '—'}
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {skillName(part.skillId)}
                      </span>
                    </div>
                    {mode === 'review' && res && (
                      <div
                        className={`font-semibold ${
                          res.isCorrect
                            ? 'text-mastered-text'
                            : res.selectedAnswer === null
                              ? 'text-ink-soft'
                              : 'text-repair-text'
                        }`}
                      >
                        {res.isCorrect
                          ? t('ws.correct')
                          : res.selectedAnswer === null
                            ? t('ws.unanswered')
                            : t('ws.picked', { key: res.selectedAnswer })}
                      </div>
                    )}
                    {explanation && (
                      <FormattedText text={explanation} variant="explanation" />
                    )}
                    {res?.distractorRationale && (
                      <p className="text-[var(--status-warn)] whitespace-pre-line">
                        <strong>{t('ws.distractorNote')}</strong> {res.distractorRationale}
                      </p>
                    )}
                    {rationales && Object.keys(rationales).length > 0 && (
                      <div className="space-y-1 pt-1">
                        {Object.entries(rationales).map(([optKey, note]) => (
                          <div key={optKey} className="text-[var(--text-secondary)] whitespace-pre-line">
                            <span className="font-mono font-bold mr-1.5">{optKey}:</span>
                            {note}
                          </div>
                        ))}
                      </div>
                    )}
                    {evList.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {evList.map((ev) => (
                          <button
                            key={ev.refId}
                            type="button"
                            onClick={() => handleCitationClick(ev)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer ${
                              activeEvidenceRef?.refId === ev.refId
                                ? 'border-ink bg-stone text-ink'
                                : 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                            }`}
                          >
                            <BookOpen className="w-3 h-3 text-ink-soft" />
                            <span>{t('ws.evidenceBadge', { id: ev.refId })}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
          </Collapsible>
        </div>
      </div>
    );
  };

  const singlePartReview = isSingleMcq && activePart ? reviewByPartId[activePart.partId] : undefined;
  const singlePartCorrectKey =
    singlePartReview?.correctAnswerKey ||
    (showAnswerKey ? (activePart as { correctAnswerKey?: string } | undefined)?.correctAnswerKey : undefined);

  return (
    <div
      className={
        embedded
          ? '@container flex flex-col border border-line rounded-[12px] overflow-hidden bg-canvas'
          : 'flex-1 min-h-0 flex flex-col'
      }
    >
      {/* Stacked-layout pane switcher (< 860px): sticks just below the exam rail, sliding pill */}
      <div
        role="group"
        aria-label={t('ws.paneSwitcherAria')}
        className="min-[860px]:hidden sticky top-[var(--exam-rail-h,0px)] z-20 border-b border-line bg-canvas px-4 py-2"
      >
        <div ref={paneTrackRef} className="relative isolate flex gap-2">
          <span
            aria-hidden="true"
            className="sliding-indicator pointer-events-none absolute left-0 top-0 -z-10 rounded-[8px] border border-line bg-white"
            style={paneIndicator.style}
          />
          {(
            [
              ['stimulus', t('ws.passageAndVisual')],
              ['answer', t('ws.questionAndAnswer')],
            ] as const
          ).map(([pane, label]) => {
            const active = mobileTab === pane;
            return (
              <button
                key={pane}
                type="button"
                aria-pressed={active}
                aria-controls={`${paneIdBase}-${pane}`}
                data-indicator-active={active ? 'true' : undefined}
                onClick={() => setMobileTab(pane)}
                className={`flex-1 min-w-0 min-h-11 px-3 py-1.5 rounded-[8px] border text-[14px] leading-[18px] font-sans-display font-semibold cursor-pointer transition-tactile ${
                  active
                    ? `text-ink ${paneIndicator.visible ? 'border-transparent' : 'bg-white border-line'}`
                    : 'border-transparent text-ink-soft hover:text-ink'
                }`}
              >
                <span className="block break-words">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={`${
          embedded
            ? 'grid grid-cols-1 @[760px]:grid-cols-12'
            : 'flex-1 min-h-0 w-full grid grid-cols-1 min-[860px]:grid-cols-12 overflow-hidden'
        } items-stretch`}
      >
        {/* LEFT PANE: #FFFFFF Open-Book Reading / Stimulus Sheet */}
        <section
          id={`${paneIdBase}-stimulus`}
          key={isWriting ? question.questionId : 'passage'}
          data-tour="exam-passage"
          aria-label={t('ws.passageAndVisual')}
          className={`min-w-0 ${mobileTab === 'stimulus' ? 'block' : 'hidden min-[860px]:block'} ${
            embedded
              ? '@[760px]:col-span-6 p-4 sm:p-5 border-b @[760px]:border-b-0 @[760px]:border-r'
              : `min-[860px]:col-span-6 px-4 py-5 min-[860px]:px-6 min-[860px]:py-6 xl:px-8 xl:py-8 border-b min-[860px]:border-b-0 min-[860px]:border-r min-[860px]:h-full min-[860px]:overflow-y-auto min-[860px]:overscroll-contain`
          } border-line bg-white ${isWriting ? 'py-4!' : ''}`}
        >
          {!isWriting && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] leading-[18px] text-ink-muted mb-4">
            <span className="font-sans-display font-semibold text-ink">
              {sectionLabel(question.section)}
            </span>
            <span>{formatLabel(question.formatType)}</span>
            {passageLabel && <span className="tabular-nums">{passageLabel}</span>}
          </div>}

          {isReading && isSingleMcq && activePart && (
            <div
              className={`${
                embedded ? '' : 'min-[860px]:sticky min-[860px]:-top-6 xl:-top-8 min-[860px]:z-10'
              } -mx-4 px-4 min-[860px]:-mx-6 min-[860px]:px-6 xl:-mx-8 xl:px-8 pb-4 mb-5 bg-white border-b border-line`}
            >
              <FormattedText text={activePart.promptText} variant="prompt" className="!font-medium" />
            </div>
          )}

          {isReading && (
            <ReadingStimulusPane
              question={question}
              stimulus={stim}
              answersByPartId={stimulusNeedsAnswers ? answersByPartId : EMPTY_ANSWERS}
              onSelectAnswer={onSelectAnswer}
              activeGapIndex={activeGapIndex}
              onSelectGapIndex={setActiveGapIndex}
              highlights={highlights}
              onAddHighlight={onAddHighlight}
              onClearHighlights={onClearHighlights}
              readOnly={readOnly}
              activeEvidenceRef={activeEvidenceRef}
            />
          )}

          {isWriting && (
            <WritingStimulusPane question={question} stimulus={stim} />
          )}

          {!isReading && !isWriting && (
            <div className="space-y-4 max-w-[65ch]">
              {question.stemPrefix && (
                <div className="bg-canvas px-3.5 py-3 rounded-[12px] border border-line">
                  <FormattedText text={question.stemPrefix} variant="boxedRules" />
                </div>
              )}
              {activePart && (
                <FormattedText text={activePart.promptText} variant="prompt" />
              )}
              <VisualRenderer visual={question.visual} />
            </div>
          )}
        </section>

        {/* RIGHT PANE: #FAF9F7 Answer Pane */}
        <section
          id={`${paneIdBase}-answer`}
          data-tour="exam-answer-panel"
          aria-label={t('ws.questionAndAnswer')}
          className={`min-w-0 ${mobileTab === 'answer' ? 'flex' : 'hidden min-[860px]:flex'} ${
            embedded
              ? '@[760px]:col-span-6 p-4 sm:p-5'
              : `min-[860px]:col-span-6 px-4 py-5 min-[860px]:px-6 min-[860px]:py-6 xl:px-8 xl:py-8 min-[860px]:h-full min-[860px]:overflow-y-auto min-[860px]:overscroll-contain`
          } bg-canvas flex-col justify-between gap-4`}
        >
          <div className="space-y-4">
            {isMultiPartReading && (
              <ReadingRightAnswerPane
                question={question}
                stimulus={stim}
                answersByPartId={answersByPartId}
                onSelectAnswer={onSelectAnswer}
                activeGapIndex={activeGapIndex}
                onSelectGapIndex={setActiveGapIndex}
                readOnly={readOnly}
                showAnswerKey={showAnswerKey}
                reviewByPartId={reviewByPartId}
              />
            )}

            {isWriting && !readOnly && (
              <WritingAnswerPane
                question={question}
                planNotes={writingDraft.planNotes}
                responseText={writingDraft.responseText}
                onChangePlan={onChangeWritingPlan}
                onChangeResponse={onChangeWritingResponse}
                clock={writingClock}
              />
            )}

            {isWriting && readOnly && (
              <div className="p-4 rounded-[12px] border border-line bg-white space-y-2 text-xs text-ink-soft">
                <div className="font-sans-display font-semibold text-ink">{t('ws.writingSpecsTitle')}</div>
                <div>{t('ws.genreLabel', { genre: question.writingSpec?.genre || 'Essay' })}</div>
                <div>{t('ws.audienceLabel', { audience: question.writingSpec?.audience || 'General' })}</div>
                <div>
                  {t('ws.targetWords', {
                    min: question.writingSpec?.recommendedWordRange?.[0] ?? 250,
                    max: question.writingSpec?.recommendedWordRange?.[1] ?? 480,
                  })}
                </div>
              </div>
            )}

            {isSingleMcq && activePart && (
              <div className="space-y-3">
                {/* Below 860px only one pane shows at a time, so repeat the stem above the options. */}
                <div className="min-[860px]:hidden">
                  <FormattedText text={activePart.promptText} variant="prompt" />
                </div>
                <div className="flex min-h-5 items-center justify-between gap-x-3 text-[13px] leading-5 text-ink-soft">
                  <span className="whitespace-nowrap">
                    {readOnly
                      ? t('ws.answerOptionsRange', {
                          first: activePart.options[0]?.key || 'A',
                          last: activePart.options[activePart.options.length - 1]?.key || 'D',
                        })
                      : t('ws.selectAnswerRange', {
                          first: activePart.options[0]?.key || 'A',
                          last: activePart.options[activePart.options.length - 1]?.key || 'D',
                        })}
                  </span>
                  {mode === 'exam' && !readOnly && (
                    <span className="hidden sm:block min-w-0 truncate text-ink-muted">
                      {t('ws.shortcutsHint', {
                        first: activePart.options[0]?.key || 'A',
                        last: activePart.options[Math.min(activePart.options.length, MAX_SHORTCUT_OPTIONS) - 1]?.key || 'D',
                        count: Math.min(activePart.options.length, MAX_SHORTCUT_OPTIONS),
                      })}
                    </span>
                  )}
                </div>

                {shouldUseVisualOptionGrid(activePart.options) ? (
                  <div
                    data-testid="visual-options-grid"
                    data-tour="exam-options"
                    className="grid grid-cols-2 gap-3"
                  >
                    {activePart.options.map((opt, optIdx) => {
                      const picked = answersByPartId[activePart.partId] === opt.key;
                      const elim = !readOnly && (eliminatedByPartId[activePart.partId] || []).includes(opt.key);
                      const isCorrect = singlePartCorrectKey === opt.key;
                      const isWrongSelected = readOnly && picked && singlePartCorrectKey && !isCorrect;
                      const tileHeightClass = getVisualOptionTileHeightClass(activePart.options.length);

                      return (
                        <div key={opt.key} className="relative flex flex-col">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() =>
                              !readOnly && onSelectAnswer(activePart.partId, picked ? null : opt.key)
                            }
                            aria-label={`Option ${opt.key}${opt.text ? `: ${opt.text}` : ''}`}
                            className={`w-full h-full text-left p-3 rounded-[12px] border transition-colors flex flex-col gap-2 ${
                              readOnly ? 'cursor-default' : 'cursor-pointer'
                            } ${
                              readOnly && isCorrect
                                ? 'border-mastered-text bg-mastered-bg'
                                : isWrongSelected
                                  ? 'border-repair-text bg-repair-bg'
                                  : picked
                                    ? 'border-ink bg-white shadow-[inset_0_0_0_1px_var(--text-primary)]'
                                    : elim
                                      ? 'border-line bg-canvas'
                                      : 'border-line-strong bg-white hover:bg-canvas'
                            }`}
                          >
                            <div className={`flex items-center justify-between gap-1.5 min-w-0 ${!readOnly ? 'pr-9' : ''}`}>
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-7 h-7 rounded-full border text-[13px] font-sans-display font-semibold flex items-center justify-center shrink-0 ${
                                    readOnly && isCorrect
                                      ? 'border-mastered-text bg-mastered-text text-white'
                                      : isWrongSelected
                                        ? 'border-repair-text bg-repair-text text-white'
                                        : picked
                                          ? 'border-ink bg-ink text-white'
                                          : 'border-line-strong text-ink-soft'
                                  }`}
                                >
                                  {opt.key}
                                </span>
                                {opt.text && (
                                  <span
                                    className={`text-[14px] font-medium text-ink truncate ${
                                      elim ? 'line-through text-ink-muted' : ''
                                    }`}
                                  >
                                    <MathText text={opt.text} />
                                  </span>
                                )}
                              </div>
                              {readOnly && isCorrect && (
                                <span className="inline-flex items-center gap-1 text-[12px] font-sans-display font-semibold text-mastered-text shrink-0">
                                  <Check aria-hidden="true" className="w-3.5 h-3.5" />
                                  {t('ws.correct')}
                                </span>
                              )}
                              {isWrongSelected && (
                                <span className="inline-flex items-center gap-1 text-[12px] font-sans-display font-semibold text-repair-text shrink-0">
                                  <X aria-hidden="true" className="w-3.5 h-3.5" />
                                  {t('ws.yourPick')}
                                </span>
                              )}
                            </div>

                            {opt.visual && (
                              <div
                                className={`w-full ${tileHeightClass} rounded-[8px] border border-line bg-white p-2 flex items-center justify-center overflow-hidden ${
                                  elim ? 'grayscale opacity-50' : ''
                                }`}
                              >
                                <VisualRenderer visual={opt.visual} compact variant="optionTile" />
                              </div>
                            )}
                          </button>

                          {!readOnly && (
                            <button
                              type="button"
                              data-tour={optIdx === 0 ? 'exam-eliminate-first' : undefined}
                              aria-label={`${t('ws.crossOutOption')} ${opt.key}`}
                              aria-pressed={elim}
                              title={t('ws.crossOutOption')}
                              onClick={() => onToggleEliminate(activePart.partId, opt.key)}
                              className={`absolute top-2 right-2 z-10 w-8 h-8 rounded-[8px] border flex items-center justify-center cursor-pointer transition-tactile before:absolute before:-inset-1.5 before:content-[''] ${
                                elim
                                  ? 'border-ink bg-ink text-white'
                                  : 'border-line-strong bg-white text-ink-muted hover:text-ink hover:bg-canvas'
                              }`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {opt.visual &&
                            (opt.visual.visualType === 'image_asset' ||
                              opt.visual.visualType === 'inline_svg') && (
                              <button
                                type="button"
                                aria-label={t('ws.zoomOption', { key: opt.key })}
                                title={t('ws.zoomOption', { key: opt.key })}
                                onClick={() => setZoomedOption({ key: opt.key, visual: opt.visual! })}
                                className="absolute bottom-3.5 right-3.5 z-10 w-8 h-8 rounded-[8px] border border-line-strong bg-white hover:bg-canvas text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer transition-tactile before:absolute before:-inset-1.5 before:content-['']"
                              >
                                <Maximize2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div data-tour="exam-options" className="space-y-3">
                    {activePart.options.map((opt, optIdx) => {
                      const picked = answersByPartId[activePart.partId] === opt.key;
                      const elim = !readOnly && (eliminatedByPartId[activePart.partId] || []).includes(opt.key);
                      const isCorrect = singlePartCorrectKey === opt.key;
                      const isWrongSelected = readOnly && picked && singlePartCorrectKey && !isCorrect;

                      return (
                        <div key={opt.key} className="flex items-stretch gap-2">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() =>
                              !readOnly && onSelectAnswer(activePart.partId, picked ? null : opt.key)
                            }
                            className={`flex-1 min-w-0 min-h-[52px] text-left px-4 py-3 rounded-[12px] border transition-colors flex items-center gap-3 ${
                              readOnly ? 'cursor-default' : 'cursor-pointer'
                            } ${
                              readOnly && isCorrect
                                ? 'border-mastered-text bg-mastered-bg'
                                : isWrongSelected
                                  ? 'border-repair-text bg-repair-bg'
                                  : picked
                                    ? 'border-ink bg-white shadow-[inset_0_0_0_1px_var(--text-primary)]'
                                    : elim
                                      ? 'border-line bg-canvas'
                                      : 'border-line-strong bg-white hover:bg-canvas'
                            }`}
                          >
                            <span
                              className={`w-7 h-7 rounded-full border text-[13px] font-sans-display font-semibold flex items-center justify-center shrink-0 ${
                                readOnly && isCorrect
                                  ? 'border-mastered-text bg-mastered-text text-white'
                                  : isWrongSelected
                                    ? 'border-repair-text bg-repair-text text-white'
                                    : picked
                                      ? 'border-ink bg-ink text-white'
                                      : 'border-line-strong text-ink-soft'
                              }`}
                            >
                              {opt.key}
                            </span>
                            <div className="flex-1 min-w-0 space-y-2">
                              {opt.text && (
                                <div
                                  className={`text-[15px] leading-6 font-medium text-ink whitespace-pre-line ${
                                    elim ? 'line-through text-ink-muted' : ''
                                  }`}
                                >
                                  <MathText text={opt.text} />
                                </div>
                              )}
                              {opt.visual && <VisualRenderer visual={opt.visual} compact />}
                            </div>
                            {readOnly && isCorrect && (
                              <span className="inline-flex items-center gap-1 text-[13px] font-sans-display font-semibold text-mastered-text shrink-0">
                                <Check aria-hidden="true" className="w-4 h-4" />
                                {t('ws.correct')}
                              </span>
                            )}
                            {isWrongSelected && (
                              <span className="inline-flex items-center gap-1 text-[13px] font-sans-display font-semibold text-repair-text shrink-0">
                                <X aria-hidden="true" className="w-4 h-4" />
                                {t('ws.yourPick')}
                              </span>
                            )}
                          </button>
                          {!readOnly && (
                            <button
                              type="button"
                              data-tour={optIdx === 0 ? 'exam-eliminate-first' : undefined}
                              aria-label={`${t('ws.crossOutOption')} ${opt.key}`}
                              aria-pressed={elim}
                              title={t('ws.crossOutOption')}
                              onClick={() => onToggleEliminate(activePart.partId, opt.key)}
                              className={`w-11 shrink-0 inline-flex items-center justify-center rounded-[12px] border cursor-pointer transition-tactile ${
                                elim
                                  ? 'border-ink bg-ink text-white'
                                  : 'border-line-strong bg-white text-ink-muted hover:text-ink hover:bg-canvas'
                              }`}
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {showReviewBlock && renderReviewAndMetadataBlock()}
          </div>

          {embedded && footerNav}
        </section>
      </div>

      {/* Pinned bottom action bar outside scrolling panes so top bar + Prev/Next always stay visible on iPad */}
      {!embedded && footerNav && (
        <div className="shrink-0 border-t border-line bg-white px-4 sm:px-5 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
          <div className="w-full min-h-11 flex items-center *:w-full">{footerNav}</div>
        </div>
      )}

      {zoomedOption &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="presentation"
            className="fixed inset-0 z-50 m-0 bg-ink/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 transition-opacity duration-150 starting:opacity-0"
            onClick={() => setZoomedOption(null)}
          >
            <div
              ref={optionZoomRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="ws-option-zoom-title"
              tabIndex={-1}
              className="max-w-3xl w-full max-h-[calc(100dvh-1.5rem)] overflow-auto bg-white rounded-[16px] border border-line p-4 sm:p-5 shadow-xl space-y-3 outline-none transition-[opacity,scale] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] starting:opacity-0 starting:scale-[0.97]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 id="ws-option-zoom-title" className="font-sans-display font-semibold text-sm text-ink">
                  {t('ws.optionHeading', { key: zoomedOption.key })}
                </h3>
                <button
                  type="button"
                  onClick={() => setZoomedOption(null)}
                  aria-label={t('ws.closeOptionZoom')}
                  className="p-1.5 rounded-[8px] hover:bg-shell text-ink-soft cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center justify-center min-h-[200px] max-h-[70vh] overflow-auto">
                <VisualRenderer visual={zoomedOption.visual} />
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
