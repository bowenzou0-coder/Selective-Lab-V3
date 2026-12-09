import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Loader2,
  MousePointerClick,
  PenLine,
  Play,
  X,
} from 'lucide-react';
import type { EvidenceCitationRef, MarkingResult } from '../../../shared/contracts';
import { useI18n, type MessageKey } from '../../i18n';
import { createSessionClock } from '../../sessionClock';
import { QuestionWorkspace } from '../QuestionWorkspace';
import { PostSubmissionReview } from '../PostSubmissionReview';
import { IsometricCompassTimerIllustration } from '../StudioIllustrations';
import { SessionHeaderBar } from '../session/SessionHeaderBar';
import { SessionNavigatorDrawer } from '../session/SessionNavigatorDrawer';
import { SubmitConfirmDialog } from '../session/SubmitConfirmDialog';
import {
  hasOpenModal,
  isTextInputTarget,
  isTypingTarget,
  resolveExamShortcut,
  singleChoiceOptionKeysFor,
} from '../session/examShortcuts';
import {
  gradeSampleExam,
  gradeSampleQuestion,
  SAMPLE_EXAM_QUESTIONS,
  SAMPLE_REVIEW_VIEWS,
  SAMPLE_STUDENT_VIEWS,
} from './sampleExamData';
import { computeTourPlacement, padTargetRect, type TourRect } from './tourPlacement';

export interface GuidedSampleExamViewProps {
  onExitStudio: () => void;
  onStartCalibration: () => Promise<void>;
}

interface InteractiveCoachStep {
  id: string;
  phase: 'exam' | 'review';
  /** Question index (0..3) to show during this step. */
  questionIndex: number;
  /** Live DOM element to spotlight with a click-through cutout + anchored tour card. */
  spotlightSelector?: string;
  titleKey: MessageKey;
  bodyKey: MessageKey;
  actionHintKey: MessageKey;
  /** Automatically advance after a brief celebratory beat once the learner completes the action. */
  autoAdvanceOnComplete?: boolean;
  /** Centered completion card (final step). */
  centered?: boolean;
}

const EXAM_STEPS: InteractiveCoachStep[] = [
  {
    id: 'exam_highlight',
    phase: 'exam',
    questionIndex: 0,
    spotlightSelector: '[data-tour="exam-passage"]',
    titleKey: 'sampleTour.stepHighlightTitle',
    bodyKey: 'sampleTour.stepHighlightBody',
    actionHintKey: 'sampleTour.stepHighlightAction',
    autoAdvanceOnComplete: true,
  },
  {
    id: 'exam_gapped',
    phase: 'exam',
    questionIndex: 0,
    spotlightSelector: '[data-tour="exam-answer-panel"]',
    titleKey: 'sampleTour.stepGappedTitle',
    bodyKey: 'sampleTour.stepGappedBody',
    actionHintKey: 'sampleTour.stepGappedAction',
    autoAdvanceOnComplete: true,
  },
  {
    id: 'exam_eliminate',
    phase: 'exam',
    questionIndex: 1,
    spotlightSelector: '[data-tour="exam-eliminate-first"]',
    titleKey: 'sampleTour.stepEliminateTitle',
    bodyKey: 'sampleTour.stepEliminateBody',
    actionHintKey: 'sampleTour.stepEliminateAction',
    autoAdvanceOnComplete: true,
  },
  {
    id: 'exam_pick_option',
    phase: 'exam',
    questionIndex: 1,
    spotlightSelector: '[data-tour="exam-options"]',
    titleKey: 'sampleTour.stepPickOptionTitle',
    bodyKey: 'sampleTour.stepPickOptionBody',
    actionHintKey: 'sampleTour.stepPickOptionAction',
    autoAdvanceOnComplete: true,
  },
  {
    id: 'exam_coach_check',
    phase: 'exam',
    questionIndex: 1,
    spotlightSelector: '[data-tour="exam-coach-check"]',
    titleKey: 'sampleTour.examCoachTitle',
    bodyKey: 'sampleTour.examCoachBody',
    actionHintKey: 'sampleTour.examCoachTry',
    autoAdvanceOnComplete: false,
  },
  {
    id: 'exam_timer',
    phase: 'exam',
    questionIndex: 2,
    spotlightSelector: '[data-tour="exam-timer"]',
    titleKey: 'sampleTour.stepTimerTitle',
    bodyKey: 'sampleTour.stepTimerBody',
    actionHintKey: 'sampleTour.stepTimerAction',
    autoAdvanceOnComplete: true,
  },
  {
    id: 'exam_flag',
    phase: 'exam',
    questionIndex: 2,
    spotlightSelector: '[data-tour="exam-flag"]',
    titleKey: 'sampleTour.stepFlagTitle',
    bodyKey: 'sampleTour.stepFlagBody',
    actionHintKey: 'sampleTour.stepFlagAction',
    autoAdvanceOnComplete: true,
  },
  {
    id: 'exam_navigator',
    phase: 'exam',
    questionIndex: 2,
    spotlightSelector: '[data-tour="exam-nav-btn"]',
    titleKey: 'sampleTour.stepNavTitle',
    bodyKey: 'sampleTour.stepNavBody',
    actionHintKey: 'sampleTour.stepNavAction',
    autoAdvanceOnComplete: false,
  },
  {
    id: 'exam_writing',
    phase: 'exam',
    questionIndex: 3,
    spotlightSelector: '[data-tour="exam-writing-editor"]',
    titleKey: 'sampleTour.examWritTitle',
    bodyKey: 'sampleTour.examWritBody',
    actionHintKey: 'sampleTour.examWritTry',
    autoAdvanceOnComplete: true,
  },
  {
    id: 'exam_submit',
    phase: 'exam',
    questionIndex: 3,
    spotlightSelector: '[data-tour="exam-finish"]',
    titleKey: 'sampleTour.examSubmitTitle',
    bodyKey: 'sampleTour.examSubmitBody',
    actionHintKey: 'sampleTour.examSubmitTry',
    autoAdvanceOnComplete: false,
  },
];

const REVIEW_STEPS: InteractiveCoachStep[] = [
  {
    id: 'review_filter',
    phase: 'review',
    questionIndex: 0,
    spotlightSelector: '[data-tour="review-filters"]',
    titleKey: 'sampleTour.revOverviewTitle',
    bodyKey: 'sampleTour.revOverviewBody',
    actionHintKey: 'sampleTour.revOverviewTry',
    autoAdvanceOnComplete: false,
  },
  {
    id: 'review_evidence',
    phase: 'review',
    questionIndex: 0,
    spotlightSelector: '[data-tour="review-evidence-btn"]',
    titleKey: 'sampleTour.revEvidenceTitle',
    bodyKey: 'sampleTour.revEvidenceBody',
    actionHintKey: 'sampleTour.revEvidenceTry',
    autoAdvanceOnComplete: false,
  },
  {
    id: 'review_timing',
    phase: 'review',
    questionIndex: 1,
    spotlightSelector: '[data-tour="review-dwell"]',
    titleKey: 'sampleTour.revTimingTitle',
    bodyKey: 'sampleTour.revTimingBody',
    actionHintKey: 'sampleTour.revTimingTry',
    autoAdvanceOnComplete: false,
  },
  {
    id: 'review_writing',
    phase: 'review',
    questionIndex: 3,
    spotlightSelector: '[data-tour="review-writing-tabs"]',
    titleKey: 'sampleTour.revWritTitle',
    bodyKey: 'sampleTour.revWritBody',
    actionHintKey: 'sampleTour.revWritTry',
    autoAdvanceOnComplete: false,
  },
  {
    id: 'review_done',
    phase: 'review',
    questionIndex: 3,
    titleKey: 'sampleTour.revDoneTitle',
    bodyKey: 'sampleTour.revDoneBody',
    actionHintKey: 'sampleTour.revDoneTry',
    centered: true,
  },
];

const EMPTY_HIGHLIGHTS: string[] = [];
const SAMPLE_WRITING_SNIPPET =
  'Every week, our Year 6 class rushes between screens and schedules without pausing to build something real. Converting the disused brick annex into a shared rooftop garden would turn wasted concrete into a living outdoor classroom.';

type UndoItem =
  | { kind: 'answer'; partId: string; prev: string | null; next: string | null }
  | { kind: 'eliminate'; partId: string; prev: string[]; next: string[] }
  | { kind: 'flag'; questionId: string; prev: boolean; next: boolean };

/** Which stacked pane holds each exam-step target, so phones reveal it before the spotlight measures. */
const PANE_BY_SELECTOR: Record<string, 'stimulus' | 'answer'> = {
  '[data-tour="exam-passage"]': 'stimulus',
  '[data-tour="exam-answer-panel"]': 'answer',
  '[data-tour="exam-eliminate-first"]': 'answer',
  '[data-tour="exam-options"]': 'answer',
  '[data-tour="exam-writing-editor"]': 'answer',
};
/** Below this width the workspace stacks its panes and the page scrolls. */
const STACKED_MAX_W = 860;

function findSpotlightRect(selector: string | undefined, viewport: { w: number; h: number }): TourRect | null {
  if (!selector || typeof document === 'undefined') return null;
  const nodes = Array.from(document.querySelectorAll(selector));
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return padTargetRect({ top: r.top, left: r.left, width: r.width, height: r.height }, viewport, 5);
    }
  }
  return null;
}

/**
 * Proactive, interactive Guided Sample Exam + Post-Submission Review walkthrough.
 * Renders the real exam room and review components with a click-through spotlight cutout
 * and live action detection — guiding learners to highlight passages, place gapped answers,
 * eliminate distractors, use Coach check, toggle the timer, flag, navigate, write, submit,
 * filter review items, jump to passage evidence, and inspect the Band A exemplar.
 */
export function GuidedSampleExamView({ onExitStudio, onStartCalibration }: GuidedSampleExamViewProps) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<'exam' | 'review'>('exam');
  const [coachStepIdx, setCoachStepIdx] = useState(0);
  const [launchingCalibration, setLaunchingCalibration] = useState(false);
  const [calibrationError, setCalibrationError] = useState('');

  // Real exam-room state (sandboxed in memory — zero API writes)
  const [clock] = useState(() => {
    const c = createSessionClock();
    const deadlineIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    c.setDeadline(deadlineIso, 15 * 60);
    c.setElapsed(0);
    c.setRunning(true);
    return c;
  });
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answersByPartId, setAnswersByPartId] = useState<Record<string, string | null>>({});
  const [flaggedQuestionIds, setFlaggedQuestionIds] = useState<string[]>([]);
  const [eliminatedByPartId, setEliminatedByPartId] = useState<Record<string, string[]>>({});
  const [highlightsByStimulusId, setHighlightsByStimulusId] = useState<Record<string, string[]>>({});
  const [writingDraft, setWritingDraft] = useState({ planNotes: '', responseText: '' });
  const [activeGapIndex, setActiveGapIndex] = useState(0);
  const [timerHidden, setTimerHidden] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);

  // Live interaction counters for proactive step detection
  const [timerToggledCount, setTimerToggledCount] = useState(0);
  const [navOpenedCount, setNavOpenedCount] = useState(0);
  const [reviewInteractions, setReviewInteractions] = useState<{
    filter: boolean;
    evidence: boolean;
    exemplar: boolean;
  }>({ filter: false, evidence: false, exemplar: false });

  // Coach Mode instant check state inside the sample exam
  const [coachCheckedIds, setCoachCheckedIds] = useState<string[]>([]);
  const [coachReviewByQid, setCoachReviewByQid] = useState<Record<string, MarkingResult[]>>({});
  const [coachEvidenceRef, setCoachEvidenceRef] = useState<EvidenceCitationRef | null>(null);

  // Undo/redo stack for the sample exam
  const undoStackRef = useRef<UndoItem[]>([]);
  const redoStackRef = useRef<UndoItem[]>([]);

  // Per-question dwell tracking
  const questionTimesRef = useRef<Record<string, number>>({});
  const enteredAtRef = useRef<{ questionId: string; atMs: number }>({
    questionId: SAMPLE_STUDENT_VIEWS[0].questionId,
    atMs: Date.now(),
  });

  // Submitted sample review payload
  const [submittedResult, setSubmittedResult] = useState<ReturnType<typeof gradeSampleExam> | null>(null);
  const [reviewJumpQid, setReviewJumpQid] = useState<string | undefined>(undefined);

  // Spotlight measurement + unclipped card height measurement
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [spotlightRect, setSpotlightRect] = useState<TourRect | null>(null);
  const [measuredCardHeight, setMeasuredCardHeight] = useState<number | undefined>(undefined);
  const cardBodyRef = useRef<HTMLDivElement>(null);
  const autoAdvancedStepRef = useRef<string | null>(null);

  const flushDwell = useCallback(() => {
    const cur = enteredAtRef.current;
    const now = Date.now();
    const delta = Math.max(0, (now - cur.atMs) / 1000);
    if (delta >= 0.5) {
      questionTimesRef.current[cur.questionId] = Math.round((questionTimesRef.current[cur.questionId] ?? 0) + delta);
    }
    cur.atMs = now;
    return { ...questionTimesRef.current };
  }, []);

  const steps = phase === 'exam' ? EXAM_STEPS : REVIEW_STEPS;
  const activeStep = steps[coachStepIdx] ?? steps[0];
  const currentQuestion = SAMPLE_STUDENT_VIEWS[currentIndex] ?? SAMPLE_STUDENT_VIEWS[0];
  const currentStimId = currentQuestion.stimulus?.stimulusId || currentQuestion.questionId;
  const isCurrentCoachChecked = coachCheckedIds.includes(currentQuestion.questionId);

  const goQuestion = useCallback(
    (nextIdx: number) => {
      const bounded = Math.max(0, Math.min(SAMPLE_STUDENT_VIEWS.length - 1, nextIdx));
      flushDwell();
      enteredAtRef.current = { questionId: SAMPLE_STUDENT_VIEWS[bounded].questionId, atMs: Date.now() };
      setCurrentIndex(bounded);
      setActiveGapIndex(0);
      setCoachEvidenceRef(null);
    },
    [flushDwell]
  );

  const handleStepTo = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(steps.length - 1, nextIdx));
      setCoachStepIdx(clamped);
      setNavOpen(false);
      const targetStep = steps[clamped];
      if (!targetStep) return;
      if (phase === 'exam') {
        goQuestion(targetStep.questionIndex);
      } else {
        setReviewJumpQid(SAMPLE_EXAM_QUESTIONS[targetStep.questionIndex]?.questionId);
      }
    },
    [steps, phase, goQuestion]
  );

  // Compute live completion status for the active interactive step
  const readStimId = SAMPLE_STUDENT_VIEWS[0].stimulus?.stimulusId || SAMPLE_STUDENT_VIEWS[0].questionId;
  const mathQid = SAMPLE_STUDENT_VIEWS[1].questionId;
  const mathPartId = SAMPLE_STUDENT_VIEWS[1].parts[0].partId;
  const thinkQid = SAMPLE_STUDENT_VIEWS[2].questionId;

  const isStepCompleted = useMemo(() => {
    switch (activeStep.id) {
      case 'exam_highlight':
        return (highlightsByStimulusId[readStimId] || []).length > 0;
      case 'exam_gapped':
        return SAMPLE_STUDENT_VIEWS[0].parts.every((p) => Boolean(answersByPartId[p.partId]));
      case 'exam_eliminate':
        return (eliminatedByPartId[mathPartId] || []).length > 0;
      case 'exam_pick_option':
        return Boolean(answersByPartId[mathPartId]);
      case 'exam_coach_check':
        return coachCheckedIds.includes(mathQid);
      case 'exam_timer':
        return timerToggledCount > 0;
      case 'exam_flag':
        return flaggedQuestionIds.includes(thinkQid);
      case 'exam_navigator':
        return navOpenedCount > 0;
      case 'exam_writing':
        return writingDraft.responseText.trim().length > 0;
      case 'exam_submit':
        return phase === 'review';
      case 'review_filter':
        return reviewInteractions.filter;
      case 'review_evidence':
        return reviewInteractions.evidence;
      case 'review_writing':
        return reviewInteractions.exemplar;
      default:
        return false;
    }
  }, [
    activeStep.id,
    highlightsByStimulusId,
    readStimId,
    answersByPartId,
    eliminatedByPartId,
    mathPartId,
    coachCheckedIds,
    mathQid,
    timerToggledCount,
    flaggedQuestionIds,
    thinkQid,
    navOpenedCount,
    writingDraft.responseText,
    phase,
    reviewInteractions,
  ]);

  // Proactive auto-advance on quick atomic actions once the learner completes the target interaction
  useEffect(() => {
    if (!isStepCompleted || !activeStep.autoAdvanceOnComplete) return;
    if (autoAdvancedStepRef.current === activeStep.id) return;
    autoAdvancedStepRef.current = activeStep.id;
    const timer = window.setTimeout(() => {
      if (coachStepIdx < steps.length - 1) {
        handleStepTo(coachStepIdx + 1);
      }
    }, 850);
    return () => window.clearTimeout(timer);
  }, [isStepCompleted, activeStep.autoAdvanceOnComplete, activeStep.id, coachStepIdx, steps.length, handleStepTo]);

  // Reset measured card height on step/phase/viewport width changes
  useLayoutEffect(() => {
    setMeasuredCardHeight(undefined);
  }, [phase, coachStepIdx, viewport.w]);

  // Keep spotlight rect synced to the active step's DOM target (and scroll target into view if needed)
  useLayoutEffect(() => {
    const sel = activeStep.spotlightSelector;
    if (!sel || activeStep.centered) {
      setSpotlightRect(null);
      return;
    }
    const measure = () => {
      const nextVp = { w: window.innerWidth, h: window.innerHeight };
      setViewport((prev) => (prev.w === nextVp.w && prev.h === nextVp.h ? prev : nextVp));
      setSpotlightRect(findSpotlightRect(sel, nextVp));
    };
    const ensureVisible = () => {
      const el = Array.from(document.querySelectorAll(sel)).find((node) => node.getBoundingClientRect().height > 0);
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (window.innerWidth < STACKED_MAX_W && PANE_BY_SELECTOR[sel]) {
        // Stacked phone layout: bring the target's top just under the sticky header + pane switcher,
        // leaving the bottom of the screen for the docked coach card.
        const railH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--exam-rail-h')) || 0;
        const topSafe = railH + 72;
        if (r.top < topSafe - 4 || r.top > window.innerHeight * 0.4) {
          window.scrollBy({ top: r.top - topSafe, behavior: 'auto' });
        }
        return;
      }
      if (r.top < 12 || r.bottom > window.innerHeight - 12) {
        el.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      }
    };
    ensureVisible();
    measure();
    const raf = window.requestAnimationFrame(measure);
    const t1 = window.setTimeout(() => {
      ensureVisible();
      measure();
    }, 160);
    const t2 = window.setTimeout(measure, 360);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [
    activeStep.spotlightSelector,
    activeStep.centered,
    phase,
    currentIndex,
    coachStepIdx,
    isStepCompleted,
    navOpen,
  ]);

  // Measure actual card height so placement guarantees zero clipping and zero internal scrolling
  useLayoutEffect(() => {
    const bodyEl = cardBodyRef.current;
    if (!bodyEl) return;
    const h = Math.ceil(bodyEl.scrollHeight);
    if (h > 0) {
      setMeasuredCardHeight((prev) => (prev === undefined || h > prev ? h : prev));
    }
  }, [phase, coachStepIdx, spotlightRect, viewport.w, viewport.h, isStepCompleted, calibrationError]);

  const handleSelectAnswer = useCallback(
    (partId: string, key: string | null) => {
      if (isCurrentCoachChecked) return;
      setAnswersByPartId((prev) => {
        const oldVal = prev[partId] ?? null;
        if (oldVal === key) return prev;
        undoStackRef.current.push({ kind: 'answer', partId, prev: oldVal, next: key });
        redoStackRef.current = [];
        return { ...prev, [partId]: key };
      });
    },
    [isCurrentCoachChecked]
  );

  const handleToggleEliminate = useCallback(
    (partId: string, key: string) => {
      if (isCurrentCoachChecked) return;
      setEliminatedByPartId((prev) => {
        const cur = prev[partId] || [];
        const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
        undoStackRef.current.push({ kind: 'eliminate', partId, prev: cur, next });
        redoStackRef.current = [];
        return { ...prev, [partId]: next };
      });
    },
    [isCurrentCoachChecked]
  );

  const handleToggleFlag = useCallback((qid: string) => {
    setFlaggedQuestionIds((prev) => {
      const was = prev.includes(qid);
      undoStackRef.current.push({ kind: 'flag', questionId: qid, prev: was, next: !was });
      redoStackRef.current = [];
      return was ? prev.filter((id) => id !== qid) : [...prev, qid];
    });
  }, []);

  const handleUndo = useCallback(() => {
    const entry = undoStackRef.current.pop();
    if (!entry) return;
    redoStackRef.current.push(entry);
    if (entry.kind === 'answer') {
      setAnswersByPartId((prev) => ({ ...prev, [entry.partId]: entry.prev }));
    } else if (entry.kind === 'eliminate') {
      setEliminatedByPartId((prev) => ({ ...prev, [entry.partId]: entry.prev }));
    } else if (entry.kind === 'flag') {
      setFlaggedQuestionIds((prev) =>
        entry.prev ? Array.from(new Set([...prev, entry.questionId])) : prev.filter((id) => id !== entry.questionId)
      );
    }
  }, []);

  const handleRedo = useCallback(() => {
    const entry = redoStackRef.current.pop();
    if (!entry) return;
    undoStackRef.current.push(entry);
    if (entry.kind === 'answer') {
      setAnswersByPartId((prev) => ({ ...prev, [entry.partId]: entry.next }));
    } else if (entry.kind === 'eliminate') {
      setEliminatedByPartId((prev) => ({ ...prev, [entry.partId]: entry.next }));
    } else if (entry.kind === 'flag') {
      setFlaggedQuestionIds((prev) =>
        entry.next ? Array.from(new Set([...prev, entry.questionId])) : prev.filter((id) => id !== entry.questionId)
      );
    }
  }, []);

  const handleAddHighlight = useCallback(
    (text: string) => {
      setHighlightsByStimulusId((prev) => {
        const cur = prev[currentStimId] || [];
        if (cur.includes(text)) return prev;
        return { ...prev, [currentStimId]: [...cur, text] };
      });
    },
    [currentStimId]
  );

  const handleClearHighlights = useCallback(() => {
    setHighlightsByStimulusId((prev) => ({ ...prev, [currentStimId]: [] }));
  }, [currentStimId]);

  const handleCoachCheck = useCallback(() => {
    if (currentQuestion.formatType === 'WRIT_TYPED_TASK' || isCurrentCoachChecked) return;
    const allAnswered = currentQuestion.parts.every((p) => Boolean(answersByPartId[p.partId]));
    if (!allAnswered) return;
    const results = gradeSampleQuestion(currentQuestion.questionId, answersByPartId);
    setCoachCheckedIds((prev) => Array.from(new Set([...prev, currentQuestion.questionId])));
    setCoachReviewByQid((prev) => ({ ...prev, [currentQuestion.questionId]: results }));
  }, [currentQuestion, isCurrentCoachChecked, answersByPartId]);

  const handleToggleTimerHidden = useCallback(() => {
    setTimerHidden((v) => !v);
    setTimerToggledCount((c) => c + 1);
  }, []);

  const handleToggleNav = useCallback(() => {
    setNavOpen((v) => {
      if (!v) setNavOpenedCount((c) => c + 1);
      return !v;
    });
  }, []);

  const handleSubmitSample = useCallback(() => {
    setSubmitConfirmOpen(false);
    setNavOpen(false);
    clock.setRunning(false);
    const times = flushDwell();
    const graded = gradeSampleExam({
      answersByPartId,
      writingDraft,
      questionTimeSecById: times,
    });
    setSubmittedResult(graded);
    setPhase('review');
    setCoachStepIdx(0);
    autoAdvancedStepRef.current = null;
    setReviewJumpQid(SAMPLE_EXAM_QUESTIONS[0].questionId);
  }, [answersByPartId, writingDraft, clock, flushDwell]);

  // Real keyboard shortcuts in the sample exam room (A–E, 1–5, ←/→, F, N, ?, Ctrl/Cmd+Z)
  const singleChoiceOptionKeys = useMemo(() => singleChoiceOptionKeysFor(currentQuestion), [currentQuestion]);
  useEffect(() => {
    if (phase !== 'exam') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTextInputTarget(e.target)) return;
      const action = resolveExamShortcut(e, {
        blocked: submitConfirmOpen || hasOpenModal(document),
        isWritingQuestion: currentQuestion.formatType === 'WRIT_TYPED_TASK',
        singleChoiceOptionKeys,
        canToggleInspector: false,
        inspectorOpen: false,
      });
      if (!action) return;
      if (action.type !== 'undo' && action.type !== 'redo' && isTypingTarget(e.target)) return;
      if (e.repeat && action.type !== 'prev' && action.type !== 'next') {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      switch (action.type) {
        case 'select': {
          const part = currentQuestion.parts[0];
          const picked = answersByPartId[part.partId];
          handleSelectAnswer(part.partId, picked === action.optionKey ? null : action.optionKey);
          break;
        }
        case 'prev':
          goQuestion(currentIndex - 1);
          break;
        case 'next':
          goQuestion(currentIndex + 1);
          break;
        case 'flag':
          handleToggleFlag(currentQuestion.questionId);
          break;
        case 'undo':
          handleUndo();
          break;
        case 'redo':
          handleRedo();
          break;
        case 'toggleNav':
          handleToggleNav();
          break;
        case 'toggleHelp':
          setShortcutsOpen((v) => !v);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    phase,
    submitConfirmOpen,
    currentQuestion,
    singleChoiceOptionKeys,
    answersByPartId,
    currentIndex,
    handleSelectAnswer,
    goQuestion,
    handleToggleFlag,
    handleUndo,
    handleRedo,
    handleToggleNav,
  ]);

  const answeredSlotsCount = useMemo(() => {
    let count = 0;
    for (const q of SAMPLE_STUDENT_VIEWS) {
      if (q.formatType === 'WRIT_TYPED_TASK') {
        if (writingDraft.responseText.trim().length > 0) count++;
      } else {
        for (const p of q.parts) {
          if (answersByPartId[p.partId]) count++;
        }
      }
    }
    return count;
  }, [answersByPartId, writingDraft.responseText]);

  const totalSlotsCount = useMemo(
    () => SAMPLE_STUDENT_VIEWS.reduce((sum, q) => sum + Math.max(1, q.parts.length), 0),
    []
  );

  const currentAllAnswered =
    currentQuestion.formatType !== 'WRIT_TYPED_TASK' &&
    currentQuestion.parts.every((p) => Boolean(answersByPartId[p.partId]));

  // If the learner arrives at Step 5 (Coach Check) without having selected a Maths option yet,
  // pre-select an option on 1 click or let them pick directly.
  const needsOptionBeforeCoachCheck =
    activeStep.id === 'exam_coach_check' && !answersByPartId[mathPartId] && !isCurrentCoachChecked;

  const footerNav = (
    <div className="flex items-center justify-between gap-3">
      <button
        type="button"
        disabled={currentIndex <= 0}
        onClick={() => goQuestion(currentIndex - 1)}
        className="px-4 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-shell text-sm font-sans-display font-medium text-ink inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer transition-tactile"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t('session.previous')}</span>
      </button>

      <div className="flex items-center gap-2">
        {currentQuestion.formatType !== 'WRIT_TYPED_TASK' && !isCurrentCoachChecked && (
          <button
            type="button"
            data-tour="exam-coach-check"
            disabled={!currentAllAnswered}
            onClick={handleCoachCheck}
            className="px-4 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-stone text-ink text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-tactile"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{t('session.coachCheckBtn')}</span>
          </button>
        )}
        {currentIndex < SAMPLE_STUDENT_VIEWS.length - 1 ? (
          <button
            type="button"
            onClick={() => goQuestion(currentIndex + 1)}
            className="px-5 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-tactile"
          >
            <span>{t('session.next')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setSubmitConfirmOpen(true)}
            className="px-5 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold cursor-pointer transition-tactile"
          >
            {t('session.finishTest')}
          </button>
        )}
      </div>
    </div>
  );

  const isLastExamStep = phase === 'exam' && coachStepIdx === steps.length - 1;
  const isLastReviewStep = phase === 'review' && coachStepIdx === steps.length - 1;
  const hideOverlayForModal = submitConfirmOpen || shortcutsOpen;
  const isCenteredCard = Boolean(activeStep.centered || !spotlightRect);
  const placement = computeTourPlacement(
    navOpen ? null : spotlightRect,
    viewport,
    activeStep.centered ? true : false,
    measuredCardHeight
  );
  // While the Navigator drawer is open, tuck the card cleanly at the bottom-left so it never covers the drawer
  const cardStyle: React.CSSProperties = navOpen
    ? { bottom: 16, left: 16, width: Math.min(410, viewport.w - 32), transform: 'none' }
    : placement.style;
  const caretSide = navOpen ? null : placement.caretSide;
  // Phones: the card docks at the bottom over a tall pane. Reserve that strip (a spacer lets the
  // page scroll content above it) and keep the spotlight to the part the learner can still reach.
  const phoneDock =
    phase === 'exam' && viewport.w < STACKED_MAX_W && !navOpen && !isCenteredCard && placement.floating === 'bottom';
  const dockReserve = phoneDock ? (measuredCardHeight ?? 300) + 32 : 0;
  const shownSpotlight: TourRect | null =
    phoneDock && spotlightRect
      ? {
          ...spotlightRect,
          height: Math.max(
            0,
            Math.min(spotlightRect.top + spotlightRect.height, viewport.h - dockReserve) - spotlightRect.top
          ),
        }
      : spotlightRect;
  const caretOffsetPx = placement.caretOffset;

  const interactiveTourOverlay =
    typeof document !== 'undefined' && !hideOverlayForModal
      ? createPortal(
          <>
            {/* Click-through SVG spotlight mask (dims surrounding UI slightly while keeping the real target 100% clickable) */}
            {(activeStep.centered || (shownSpotlight && !navOpen)) && (
              <svg
                className={`fixed inset-0 w-full h-full z-30 ${
                  activeStep.centered ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
                aria-hidden="true"
              >
                <defs>
                  <mask id="selective-lab-sample-tour-mask">
                    <rect x="0" y="0" width="100%" height="100%" fill="white" />
                    {shownSpotlight && !activeStep.centered && (
                      <rect
                        x={shownSpotlight.left}
                        y={shownSpotlight.top}
                        width={shownSpotlight.width}
                        height={shownSpotlight.height}
                        rx={12}
                        ry={12}
                        fill="black"
                        style={{
                          transition:
                            'x 320ms cubic-bezier(0.22, 1, 0.36, 1), y 320ms cubic-bezier(0.22, 1, 0.36, 1), width 320ms cubic-bezier(0.22, 1, 0.36, 1), height 320ms cubic-bezier(0.22, 1, 0.36, 1)',
                        }}
                      />
                    )}
                  </mask>
                </defs>
                <rect
                  x="0"
                  y="0"
                  width="100%"
                  height="100%"
                  fill={activeStep.centered ? 'rgba(31,30,29, 0.44)' : 'rgba(31,30,29, 0.22)'}
                  mask="url(#selective-lab-sample-tour-mask)"
                />
              </svg>
            )}

            {/* Pulsing Apricot Spotlight Ring around the live interactive control */}
            {shownSpotlight && !activeStep.centered && !navOpen && (
              <div
                aria-hidden="true"
                className="fixed z-30 pointer-events-none rounded-[13px] border-2 border-ink shadow-[0_0_0_4px_rgba(31,30,29,0.10)] tour-spotlight-ring"
                style={{
                  top: shownSpotlight.top,
                  left: shownSpotlight.left,
                  width: shownSpotlight.width,
                  height: shownSpotlight.height,
                }}
              >
                <span className="absolute -inset-1 rounded-[15px] border-2 border-stone/80 tour-beacon-halo" />
              </div>
            )}

            {/* Anchored Editorial Interactive Coach Card (never scrolls internally) */}
            <aside
              aria-label={t('sampleTour.dockAria')}
              style={cardStyle}
              className="fixed z-40 rounded-[20px] bg-white border border-ink/20 shadow-[0_22px_54px_rgba(31,30,29,0.24)] text-ink tour-card-glide"
            >
              {caretSide === 'left' && (
                <span
                  aria-hidden="true"
                  style={{ top: caretOffsetPx }}
                  className="absolute -left-[7px] w-3.5 h-3.5 rotate-45 bg-white border-l border-b border-ink/20"
                />
              )}
              {caretSide === 'right' && (
                <span
                  aria-hidden="true"
                  style={{ top: caretOffsetPx }}
                  className="absolute -right-[7px] w-3.5 h-3.5 rotate-45 bg-white border-r border-t border-ink/20"
                />
              )}
              {caretSide === 'bottom' && (
                <span
                  aria-hidden="true"
                  style={{ left: caretOffsetPx }}
                  className="absolute -bottom-[7px] w-3.5 h-3.5 rotate-45 bg-white border-r border-b border-ink/20"
                />
              )}
              {caretSide === 'top' && (
                <span
                  aria-hidden="true"
                  style={{ left: caretOffsetPx }}
                  className="absolute -top-[7px] w-3.5 h-3.5 rotate-45 bg-white border-l border-t border-ink/20"
                />
              )}

              <div
                ref={cardBodyRef}
                className={`${
                  placement.compactWide && !isCenteredCard ? 'p-4 space-y-3' : 'p-5 space-y-3.5'
                } rounded-[20px] tour-card-enter`}
              >
                {/* Top bar: phase label, progress pips, Skip tour + close */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-select text-[11px] font-sans-display font-semibold text-ink whitespace-nowrap">
                      <Compass className="w-3 h-3 text-ink-soft" />
                      <span>
                        {phase === 'exam' ? t('sampleTour.examPhaseLabel') : t('sampleTour.reviewPhaseLabel')}
                      </span>
                    </span>
                    <span className="text-[11px] font-sans-display font-medium text-ink-muted tabular-nums whitespace-nowrap">
                      {coachStepIdx + 1}/{steps.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={launchingCalibration}
                      onClick={onExitStudio}
                      className="relative h-8 inline-flex items-center px-2.5 rounded-[8px] before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-[''] text-xs font-sans-display font-medium text-ink-muted hover:text-ink hover:bg-canvas transition-tactile cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      {t('tour.skip')}
                    </button>
                    <button
                      type="button"
                      disabled={launchingCalibration}
                      onClick={onExitStudio}
                      aria-label={t('tour.skip')}
                      className="relative size-8 inline-flex items-center justify-center rounded-[8px] before:absolute before:-inset-1.5 before:content-[''] text-ink-muted hover:text-ink hover:bg-canvas transition-tactile cursor-pointer disabled:opacity-40"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Progress pips */}
                <div className="flex items-center gap-1.5">
                  {steps.map((s, idx) => (
                    <span
                      key={s.id}
                      aria-hidden="true"
                      className={`h-1.5 rounded-full transition-[width,background-color] duration-200 ${
                        idx === coachStepIdx
                          ? 'w-6 bg-ink'
                          : idx < coachStepIdx
                            ? 'w-2.5 bg-ink/45'
                            : 'w-2 bg-line'
                      }`}
                    />
                  ))}
                </div>

                {activeStep.centered && (
                  <div className="rounded-[14px] bg-select border border-line/80 px-5 py-3.5 flex items-center justify-between gap-4">
                    <span className="text-xs font-sans-display font-semibold text-ink/85">
                      {t('sampleTour.completeBadge')}
                    </span>
                    <div className="tour-illustration-float">
                      <IsometricCompassTimerIllustration className="w-[82px] h-[64px]" />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <h2 className="font-sans-display font-semibold text-[17px] tracking-[-0.015em] text-ink leading-snug">
                    {t(activeStep.titleKey)}
                  </h2>
                  <p className="text-[13.5px] text-ink-soft leading-relaxed">{t(activeStep.bodyKey)}</p>
                </div>

                {/* Live Interactive Action Pill (reacts in real time when the learner tries the UI!) */}
                {!activeStep.centered && (
                  <div
                    className={`px-3 py-2 rounded-[11px] border text-xs flex items-start gap-2 leading-relaxed transition-colors ${
                      isStepCompleted
                        ? 'bg-mastered-bg border-line-strong text-mastered-text'
                        : 'bg-canvas border-line text-ink'
                    }`}
                  >
                    {isStepCompleted ? (
                      <CheckCircle2 className="w-4 h-4 text-mastered-text shrink-0 mt-0.5" />
                    ) : (
                      <MousePointerClick className="w-4 h-4 text-ink shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <span className="block font-medium">
                        {isStepCompleted ? t('sampleTour.actionDone') : t(activeStep.actionHintKey)}
                      </span>
                      {activeStep.id === 'exam_writing' && !isStepCompleted && (
                        <button
                          type="button"
                          onClick={() =>
                            setWritingDraft((prev) => ({
                              ...prev,
                              responseText: prev.responseText || SAMPLE_WRITING_SNIPPET,
                            }))
                          }
                          className="inline-flex min-h-11 items-center gap-1.5 px-3 rounded-[9px] border border-ink/25 bg-white hover:bg-shell text-xs font-sans-display font-semibold text-ink cursor-pointer transition-tactile"
                        >
                          <PenLine className="w-3 h-3" />
                          <span>{t('sampleTour.fillSampleEssay')}</span>
                        </button>
                      )}
                      {needsOptionBeforeCoachCheck && (
                        <button
                          type="button"
                          onClick={() => handleSelectAnswer(mathPartId, 'C')}
                          className="inline-flex min-h-11 items-center gap-1.5 px-3 rounded-[9px] border border-ink/25 bg-white hover:bg-shell text-xs font-sans-display font-semibold text-ink cursor-pointer transition-tactile"
                        >
                          <span>{t('sampleTour.pickQuickOption')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {calibrationError && (
                  <div
                    role="alert"
                    className="px-3 py-2 rounded-[10px] bg-repair-bg text-repair-text text-xs font-medium"
                  >
                    {calibrationError}
                  </div>
                )}

                {/* Footer buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={coachStepIdx === 0 || launchingCalibration}
                    onClick={() => handleStepTo(coachStepIdx - 1)}
                    className="h-11 px-3.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink-soft inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer transition-tactile"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>{t('tour.back')}</span>
                  </button>

                  <div className="flex items-center gap-2">
                    {isLastExamStep ? (
                      <button
                        type="button"
                        onClick={handleSubmitSample}
                        className="h-11 px-4 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-tactile"
                      >
                        <span>{t('sampleTour.submitAndTourReview')}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    ) : isLastReviewStep ? (
                      <>
                        <button
                          type="button"
                          disabled={launchingCalibration}
                          onClick={onExitStudio}
                          className="h-11 px-3.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink-soft cursor-pointer disabled:opacity-50 transition-tactile"
                        >
                          {t('tour.finishSkipBtn')}
                        </button>
                        <button
                          type="button"
                          disabled={launchingCalibration}
                          onClick={async () => {
                            setLaunchingCalibration(true);
                            setCalibrationError('');
                            try {
                              await onStartCalibration();
                            } catch {
                              setCalibrationError(t('tour.calibrationError'));
                              setLaunchingCalibration(false);
                            }
                          }}
                          className="h-11 px-4 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-tactile"
                        >
                          {launchingCalibration ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                          <span>
                            {launchingCalibration ? t('tour.startingCalibration') : t('tour.startCalibrationBtn')}
                          </span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStepTo(coachStepIdx + 1)}
                        className={`h-11 px-4 rounded-[10px] text-xs font-sans-display font-semibold inline-flex items-center gap-1 cursor-pointer transition-tactile ${
                          isStepCompleted || activeStep.id === 'review_timing'
                            ? 'bg-ink hover:bg-ink-hover text-white'
                            : 'border border-ink/30 bg-select hover:bg-stone text-ink'
                        }`}
                      >
                        <span>{t('tour.next')}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </aside>
          </>,
          document.body
        )
      : null;

  const tutorialBanner = (
    <div className="border-b border-stone bg-select px-4 py-1.5 flex items-center justify-between gap-3 text-xs text-ink">
      <span className="font-sans-display font-medium">{t('sampleTour.sandboxBanner')}</span>
      <button
        type="button"
        disabled={launchingCalibration}
        onClick={onExitStudio}
        className="font-sans-display font-semibold underline underline-offset-2 hover:text-ink-hover cursor-pointer whitespace-nowrap disabled:opacity-40"
      >
        {t('tour.skip')}
      </button>
    </div>
  );

  if (phase === 'review' && submittedResult) {
    return (
      <>
        {tutorialBanner}
        <PostSubmissionReview
          sessionId="tutorial_sample_session"
          sessionTitle={t('sampleTour.sampleTitle')}
          sessionMode="section_drill"
          correctSlots={submittedResult.correctSlots}
          totalSlots={submittedResult.totalSlots}
          elapsedSec={Math.max(15, clock.getElapsedSec())}
          questions={SAMPLE_REVIEW_VIEWS}
          reviewResults={submittedResult.reviewResults}
          questionTimeSecById={submittedResult.questionTimeSecById}
          sessionImpact={submittedResult.sessionImpact}
          writingReview={submittedResult.writingReview}
          externalSelectedQuestionId={reviewJumpQid}
          onReviewInteraction={(evt) => {
            setReviewInteractions((prev) => (prev[evt] ? prev : { ...prev, [evt]: true }));
          }}
          onDoneHome={onExitStudio}
          onViewProgress={onExitStudio}
          allowSimilarPractice={false}
        />
        {interactiveTourOverlay}
      </>
    );
  }

  return (
    <div className="min-h-dvh min-[860px]:h-dvh min-[860px]:overflow-hidden flex flex-col bg-canvas text-ink">
      {tutorialBanner}

      <SessionHeaderBar
        title={t('sampleTour.sampleTitle')}
        isLockedStudentSession={false}
        isAdminRun={false}
        isSandbox
        sectionBadge={null}
        saveStatus="saved"
        clock={clock}
        timerHidden={timerHidden}
        questionNumber={currentIndex + 1}
        questionCount={SAMPLE_STUDENT_VIEWS.length}
        isFlagged={flaggedQuestionIds.includes(currentQuestion.questionId)}
        navOpen={navOpen}
        inspectorOpen={false}
        submitting={false}
        finishBtnLabel={t('session.finishTest')}
        onExit={onExitStudio}
        onSaveNow={() => undefined}
        onToggleTimerHidden={handleToggleTimerHidden}
        onToggleFlag={() => handleToggleFlag(currentQuestion.questionId)}
        onToggleNav={handleToggleNav}
        onToggleInspector={() => undefined}
        onFinish={() => setSubmitConfirmOpen(true)}
        shortcutsOpen={shortcutsOpen}
        onShortcutsOpenChange={setShortcutsOpen}
        navigator={
          <SessionNavigatorDrawer
            open={navOpen}
            sectionStart={0}
            currentIndex={currentIndex}
            questions={SAMPLE_STUDENT_VIEWS}
            answersByPartId={answersByPartId}
            flaggedQuestionIds={flaggedQuestionIds}
            writingResponse={writingDraft.responseText}
            answeredSlots={answeredSlotsCount}
            totalSlots={totalSlotsCount}
            onGoIndex={(idx) => {
              goQuestion(idx);
              if (activeStep.id === 'exam_navigator' && idx === 3) {
                setCoachStepIdx(8);
              }
            }}
            onClose={() => setNavOpen(false)}
          />
        }
      />

      <QuestionWorkspace
        mode={isCurrentCoachChecked && coachReviewByQid[currentQuestion.questionId] ? 'review' : 'exam'}
        frozen={isCurrentCoachChecked}
        question={currentQuestion}
        writingClock={clock}
        answersByPartId={answersByPartId}
        eliminatedByPartId={eliminatedByPartId}
        highlights={highlightsByStimulusId[currentStimId] || EMPTY_HIGHLIGHTS}
        activeGapIndex={activeGapIndex}
        onSelectGapIndex={setActiveGapIndex}
        onSelectAnswer={handleSelectAnswer}
        onToggleEliminate={handleToggleEliminate}
        onAddHighlight={handleAddHighlight}
        onClearHighlights={handleClearHighlights}
        writingDraft={writingDraft}
        onChangeWritingPlan={(val) => setWritingDraft((prev) => ({ ...prev, planNotes: val }))}
        onChangeWritingResponse={(val) => setWritingDraft((prev) => ({ ...prev, responseText: val }))}
        reviewResults={isCurrentCoachChecked ? coachReviewByQid[currentQuestion.questionId] : undefined}
        activeEvidenceRef={isCurrentCoachChecked ? coachEvidenceRef : null}
        onSelectEvidenceRef={isCurrentCoachChecked ? setCoachEvidenceRef : undefined}
        footerNav={footerNav}
        mobilePane={activeStep.spotlightSelector ? PANE_BY_SELECTOR[activeStep.spotlightSelector] : undefined}
      />
      {dockReserve > 0 && <div aria-hidden="true" className="min-[860px]:hidden shrink-0" style={{ height: dockReserve }} />}

      <SubmitConfirmDialog
        open={submitConfirmOpen}
        submitting={false}
        answeredSlots={answeredSlotsCount}
        totalSlots={totalSlotsCount}
        flaggedCount={flaggedQuestionIds.length}
        onCancel={() => setSubmitConfirmOpen(false)}
        onConfirm={handleSubmitSample}
      />

      {interactiveTourOverlay}
    </div>
  );
}
