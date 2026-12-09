import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, ChevronDown, CloudCheck, CloudOff, Flag, Grid, RefreshCw, ShieldAlert } from 'lucide-react';
import { LanguageToggle, useI18n } from '../../i18n';
import { SESSION_NAVIGATOR_ID } from './SessionNavigatorDrawer';
import type { SessionClock } from '../../sessionClock';
import { ExamTimer } from './ExamTimer';
import { ShortcutHelpPopover } from './ShortcutHelpPopover';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'unsent' | 'failed' | 'conflict';

interface SessionHeaderBarProps {
  title: string;
  /** Learner-locked sessions hide the exit button. */
  isLockedStudentSession: boolean;
  isAdminRun: boolean;
  isSandbox?: boolean;
  sectionBadge: { current: number; total: number; label: string } | null;
  saveStatus: SaveStatus;
  clock: SessionClock;
  timerHidden: boolean;
  questionNumber: number;
  questionCount: number;
  isFlagged: boolean;
  navOpen: boolean;
  inspectorOpen: boolean;
  submitting: boolean;
  finishBtnLabel: string;
  /** Question navigator panel rendered under the rail when open. */
  navigator?: ReactNode;
  /** Thin read-only progress overview rendered directly under the rail. */
  progress?: ReactNode;
  /** Keyboard shortcut legend (`?`); omitted when shortcuts do not apply. */
  shortcutsOpen?: boolean;
  onShortcutsOpenChange?: (open: boolean) => void;
  onExit: () => void;
  onSaveNow: () => void;
  onToggleTimerHidden: () => void;
  onToggleFlag: () => void;
  onToggleNav: () => void;
  onToggleInspector: () => void;
  onFinish: () => void;
}

/** Quiet exam-room top rail: title and save state, centred countdown, then flag/navigator/finish. */
export function SessionHeaderBar({
  title,
  isLockedStudentSession,
  isAdminRun,
  isSandbox = false,
  sectionBadge,
  saveStatus,
  clock,
  timerHidden,
  questionNumber,
  questionCount,
  isFlagged,
  navOpen,
  inspectorOpen,
  submitting,
  finishBtnLabel,
  navigator,
  progress,
  shortcutsOpen = false,
  onShortcutsOpenChange,
  onExit,
  onSaveNow,
  onToggleTimerHidden,
  onToggleFlag,
  onToggleNav,
  onToggleInspector,
  onFinish,
}: SessionHeaderBarProps) {
  const { t } = useI18n();
  const headerRef = useRef<HTMLElement>(null);

  // Publish the rail's live height so the stacked (< lg) pane switcher can stick right below it.
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty('--exam-rail-h', `${header.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--exam-rail-h');
    };
  }, []);

  return (
    <header ref={headerRef} data-tour="exam-header" className="shrink-0 sticky top-0 z-30 border-b border-line bg-white">
      <div className="mx-auto px-4 sm:px-5 min-h-[60px] py-2 grid grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2">
        {/* Left: exit, plain title, section and a neutral save state */}
        <div className="flex items-center gap-2 min-w-0">
          {!isLockedStudentSession && (
            <button
              type="button"
              onClick={onExit}
              aria-label={isAdminRun ? t('session.backToBank') : t('session.exitAria')}
              className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 px-3 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-ink-soft hover:text-ink cursor-pointer shrink-0 transition-tactile"
            >
              <ArrowLeft className="w-4 h-4" />
              {isAdminRun && <span className="hidden sm:inline text-[13px] font-sans-display font-semibold">{t('session.backToBank')}</span>}
            </button>
          )}

          <div className="flex min-w-0 flex-col justify-center">
            <span className="font-sans-display font-semibold text-[15px] leading-5 text-ink truncate">
              {title}
            </span>
            <div className="flex min-w-0 items-center gap-x-2.5 gap-y-0.5 flex-wrap text-[13px] leading-[18px] text-ink-muted">

            {sectionBadge && (
              <span className="whitespace-nowrap">
                {t('session.sectionOfTotal', {
                  current: sectionBadge.current,
                  total: sectionBadge.total,
                })}{' '}
                ({sectionBadge.label})
              </span>
            )}

            {isAdminRun && (
              <span
                className="inline-flex items-center px-2 rounded-full border border-line-strong text-[12px] font-medium text-ink whitespace-nowrap"
              >
                {isSandbox ? t('session.sandboxBadge') : t('session.liveRunBadge')}
              </span>
            )}

            {saveStatus === 'saving' && (
              <span role="status" className="inline-flex items-center gap-1 whitespace-nowrap">
                <RefreshCw className="w-3 h-3 shrink-0 animate-spin motion-reduce:animate-none" />
                {t('session.saving')}
              </span>
            )}
            {saveStatus === 'saved' && (
              <span role="status" className="inline-flex items-center gap-1 whitespace-nowrap">
                <CloudCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{t('session.saved')}</span>
              </span>
            )}
            {saveStatus === 'unsent' && (
              <span className="inline-flex items-center gap-1.5 text-ink whitespace-nowrap">
                <span>{t('session.unsentDraft')}</span>
                <button
                  type="button"
                  onClick={onSaveNow}
                  className="font-semibold underline underline-offset-2 hover:text-ink-hover cursor-pointer"
                >
                  {t('session.saveNow')}
                </button>
              </span>
            )}
            {saveStatus === 'failed' && (
              <span role="alert" className="inline-flex items-center gap-1.5 text-repair-text font-medium whitespace-nowrap">
                <CloudOff className="w-3 h-3 shrink-0" />
                <span>{t('session.saveFailed')}</span>
                <button
                  type="button"
                  onClick={onSaveNow}
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3 shrink-0" />
                  {t('session.retry')}
                </button>
              </span>
            )}
            {saveStatus === 'conflict' && (
              <span className="inline-flex items-center gap-1 text-ink font-semibold whitespace-nowrap">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>{t('session.conflictChip')}</span>
              </span>
            )}
            </div>
          </div>
        </div>

        {/* Center: mono countdown (click to hide) */}
        <div data-tour="exam-timer" className="flex items-center justify-end lg:justify-center">
          <ExamTimer clock={clock} hidden={timerHidden} onToggleHidden={onToggleTimerHidden} />
        </div>

        {/* Right: Question X of Y, Flag, Navigator, Language, Finish test */}
        <div className="col-span-2 lg:col-span-1 flex items-center justify-end gap-2 flex-wrap lg:flex-nowrap">
          <div className="mr-auto lg:mr-1 text-[14px] font-medium text-ink-soft tabular-nums whitespace-nowrap">
            {t('session.qOfTotal', { current: questionNumber, total: questionCount })}
          </div>

          <button
            type="button"
            data-tour="exam-flag"
            onClick={onToggleFlag}
            aria-pressed={isFlagged}
            aria-label={isFlagged ? t('session.flagged') : t('session.flag')}
            aria-keyshortcuts="F"
            className={`inline-flex h-11 min-w-11 items-center justify-center gap-1.5 px-3 rounded-[10px] border text-[14px] font-sans-display font-medium cursor-pointer whitespace-nowrap transition-tactile ${
              isFlagged
                ? 'border-ink bg-white text-ink shadow-[inset_0_0_0_1px_var(--text-primary)]'
                : 'border-line-strong bg-white text-ink-soft hover:text-ink hover:bg-canvas'
            }`}
          >
            <Flag className="w-4 h-4" fill={isFlagged ? 'currentColor' : 'none'} />
            <span className="hidden sm:inline">{isFlagged ? t('session.flagged') : t('session.flag')}</span>
          </button>

          <button
            type="button"
            data-tour="exam-nav-btn"
            onClick={onToggleNav}
            aria-expanded={navOpen}
            aria-controls={SESSION_NAVIGATOR_ID}
            aria-keyshortcuts="N"
            aria-label={t('session.navigator')}
            className={`inline-flex h-11 min-w-11 items-center justify-center gap-1.5 px-3 rounded-[10px] border text-[14px] font-sans-display font-medium cursor-pointer whitespace-nowrap transition-tactile ${
              navOpen
                ? 'border-ink bg-canvas text-ink'
                : 'border-line-strong bg-white hover:bg-canvas text-ink'
            }`}
          >
            <Grid className="w-4 h-4" />
            <span className="hidden lg:inline">{t('session.navigator')}</span>
            <ChevronDown
              className={`w-4 h-4 opacity-70 transition-transform ${
                navOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isAdminRun && (
            <button
              type="button"
              onClick={onToggleInspector}
              aria-pressed={inspectorOpen}
              aria-keyshortcuts="I"
              title={t('session.inspectorToggleAria')}
              className={`inline-flex h-11 min-w-11 items-center justify-center gap-1.5 px-3 rounded-[10px] border text-[14px] font-sans-display font-medium cursor-pointer whitespace-nowrap transition-tactile ${
                inspectorOpen
                  ? 'border-ink bg-canvas text-ink'
                  : 'border-line-strong bg-white text-ink hover:bg-canvas'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              <span>{t('session.inspector')}</span>
              <kbd className="hidden sm:inline rounded border border-current/30 px-1 font-mono-code text-[10px] leading-4 opacity-70">I</kbd>
            </button>
          )}

          {/* Keyboard shortcuts and language stay off phones so the rail keeps to one action row. */}
          {onShortcutsOpenChange && (
            <span className="hidden sm:inline-flex">
              <ShortcutHelpPopover open={shortcutsOpen} onOpenChange={onShortcutsOpenChange} />
            </span>
          )}

          <span className="hidden sm:inline-flex">
            <LanguageToggle compact />
          </span>

          <button
            type="button"
            data-tour="exam-finish"
            disabled={submitting}
            onClick={onFinish}
            className="inline-flex h-11 items-center px-4 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[14px] font-sans-display font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60 transition-tactile"
          >
            {finishBtnLabel}
          </button>
        </div>
      </div>

      {progress}
      {navigator}
    </header>
  );
}
