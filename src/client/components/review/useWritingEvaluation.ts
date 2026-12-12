import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import type { WritingReviewEntry } from './reviewUtils';

interface UseWritingEvaluationArgs {
  sessionId: string;
  benchmark: boolean;
  writingReview: WritingReviewEntry[];
  setWritingReview: Dispatch<SetStateAction<WritingReviewEntry[]>>;
  onEvaluated?: () => void;
}

/** Benchmarks mark once on submission. All other writing requires a button press. */
export function useWritingEvaluation({
  sessionId,
  benchmark,
  writingReview,
  setWritingReview,
  onEvaluated,
}: UseWritingEvaluationArgs) {
  const { isZh } = useI18n();
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [evalError, setEvalError] = useState('');

  const autoMarked = useRef<Set<string>>(new Set());
  const onEvaluatedRef = useRef(onEvaluated);
  onEvaluatedRef.current = onEvaluated;

  const handleEvaluateWriting = async (submissionId: string) => {
    setEvaluatingId(submissionId);
    setEvalError('');
    try {
      const res = benchmark ? await api.markBenchmark(submissionId) : await api.evaluateWriting(submissionId);
      setWritingReview((prev) =>
        prev.map((w) =>
          w.submissionId === submissionId
            ? {
                ...w,
                evaluatingInProgress: false,
                evaluations: res.evaluations?.length ? res.evaluations
                  : 'evaluation' in res ? [res.evaluation, ...w.evaluations] : w.evaluations,
              }
            : w
        )
      );
      onEvaluatedRef.current?.();
    } catch (err) {
      setEvalError(
        err instanceof Error ? err.message : isZh ? '无法完成写作批改。' : 'Unable to evaluate writing.'
      );
    } finally {
      setEvaluatingId((curr) => (curr === submissionId ? null : curr));
    }
  };

  useEffect(() => {
    if (!benchmark) return;
    const essay = writingReview[0];
    if (!essay?.responseText?.trim() || essay.evaluations.length || autoMarked.current.has(essay.submissionId)) return;
    autoMarked.current.add(essay.submissionId);
    void handleEvaluateWriting(essay.submissionId);
  }, [benchmark, writingReview]);

  // After a reload, only read the result of an existing manual request. Never resubmit it.
  useEffect(() => {
    if (benchmark) return;
    const target = writingReview.find(w => w.evaluatingInProgress);
    if (!target) return;
    const id = target.submissionId;
    let cancelled = false;
    let remaining = 20;
    setEvaluatingId(id);
    const check = async () => {
      try {
        const refreshed = await api.getSession(sessionId);
        if (cancelled) return;
        const result = refreshed.writingReview?.find(w => w.submissionId === id);
        if (!result?.evaluatingInProgress) {
          if (result) setWritingReview(refreshed.writingReview!);
          setEvaluatingId(null);
          return;
        }
      } catch {
        // Transient read failure. Keep the same bounded polling window.
      }
      if (cancelled) return;
      if (--remaining > 0) timer = window.setTimeout(check, 2500);
      else setEvaluatingId(null);
    };
    let timer = window.setTimeout(check, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [benchmark, sessionId, writingReview, setWritingReview]);

  return { evaluatingId, evalError, evaluateWriting: handleEvaluateWriting };
}
