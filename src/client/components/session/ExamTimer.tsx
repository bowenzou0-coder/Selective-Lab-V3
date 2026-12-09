import { memo } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useI18n } from '../../i18n';
import { formatTimer, useClockValue, type SessionClock } from '../../sessionClock';

/** The only component that re-renders on every clock tick during an exam. */
export const ExamTimer = memo(function ExamTimer({
  clock,
  hidden,
  onToggleHidden,
}: {
  clock: SessionClock;
  hidden: boolean;
  onToggleHidden: () => void;
}) {
  const { t } = useI18n();
  const remainingSec = useClockValue(clock, (c) => c.getRemainingSec());
  const elapsedSec = useClockValue(clock, (c) => c.getElapsedSec());
  const urgent = !hidden && remainingSec !== null && remainingSec <= 30;
  const warning = !hidden && remainingSec !== null && remainingSec <= 120;

  return (
    <button
      type="button"
      onClick={onToggleHidden}
      aria-label={hidden ? t('session.showTimer') : t('session.hideTimer')}
      title={hidden ? t('session.showTimer') : t('session.hideTimer')}
      className={`inline-flex h-11 cursor-pointer items-center gap-2 rounded-[10px] border px-4 transition-tactile ${
        urgent
          ? 'border-repair-text/50 bg-repair-bg text-repair-text'
          : warning
            ? 'border-ink bg-white text-ink'
            : 'border-line-strong bg-white text-ink hover:bg-canvas'
      }`}
    >
      {hidden ? <Eye className="h-3.5 w-3.5 opacity-60" /> : <EyeOff className="h-3.5 w-3.5 opacity-55" />}
      <span
        data-testid="exam-timer-display"
        role="timer"
        aria-live="off"
        className="font-exam-clock text-[20px] leading-none tabular-nums tracking-tight"
      >
        {hidden ? '--:--' : formatTimer(remainingSec ?? elapsedSec)}
      </span>
    </button>
  );
});
