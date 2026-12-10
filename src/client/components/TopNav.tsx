import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Award,
  BarChart3,
  FlaskConical,
  Layers,
  LayoutGrid,
  LogOut,
  PanelLeft,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { LanguageToggle, useI18n } from '../i18n';

export interface StudioShellProps {
  currentPath: string;
  role: 'student' | 'admin' | null;
  /** Shows the private Flashcards tab (Joy + admins only). */
  flashcardsEnabled?: boolean;
  studentId?: string | null;
  email?: string;
  onNavigate: (path: string) => void;
  /** Warm a tab's chunk and data on hover/focus/touch so the switch paints instantly. */
  onPrefetch?: (path: string) => void;
  onSignOut: () => void;
  banner?: ReactNode;
  children: ReactNode;
}

type NavKey = 'dashboard' | 'benchmarks' | 'progress' | 'flashcards' | 'settings' | 'admin';
type SidebarMode = 'open' | 'rail';

const SIDEBAR_KEY = 'selective-lab:sidebar';
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SHORTCUT_LABEL = IS_MAC ? '⌘B' : 'Ctrl+B';

function readSidebarMode(): SidebarMode {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_KEY);
    if (saved === 'open' || saved === 'rail') return saved;
  } catch {
    // Storage can be unavailable (private mode); fall back to the width default.
  }
  return typeof window !== 'undefined' && window.innerWidth < 1200 ? 'rail' : 'open';
}

/** Below this width the sidebar stays a rail and expands as an overlay, so pages keep their layout. */
const NARROW_SHELL_QUERY = '(max-width: 1199px)';

/** Open sidebar or icon rail, remembered per device, toggled with Cmd/Ctrl+B. */
export function useSidebarMode() {
  const [savedMode, setMode] = useState<SidebarMode>(readSidebarMode);
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(NARROW_SHELL_QUERY).matches
  );
  const [overlayOpen, setOverlayOpen] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(NARROW_SHELL_QUERY);
    const onChange = () => {
      setNarrow(mq.matches);
      setOverlayOpen(false);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const closeOverlay = useCallback(() => setOverlayOpen(false), []);

  const toggle = useCallback(() => {
    if (window.matchMedia(NARROW_SHELL_QUERY).matches) {
      setOverlayOpen((open) => !open);
      return;
    }
    setMode((prev) => {
      const next = prev === 'open' ? 'rail' : 'open';
      try {
        window.localStorage.setItem(SIDEBAR_KEY, next);
      } catch {
        // Ignore unavailable storage; the choice still applies for this visit.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'b') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  useEffect(() => {
    if (!overlayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverlayOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlayOpen]);

  const overlay = narrow && overlayOpen;
  const mode: SidebarMode = narrow ? (overlayOpen ? 'open' : 'rail') : savedMode;
  return { mode, toggle, overlay, closeOverlay };
}

/** Label that appears to the right of a rail control on hover or keyboard focus. */
function RailTip({ label }: { label: string }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-[calc(100%+10px)] top-1/2 z-40 -translate-y-1/2 whitespace-nowrap rounded-[8px] bg-ink px-2.5 py-1.5 text-[12.5px] font-medium text-white opacity-0 shadow-[0_8px_28px_rgba(31,30,29,0.12)] transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-[350ms] group-focus-visible:opacity-100 group-data-[tip-dismissed]:!opacity-0"
    >
      {label}
    </span>
  );
}

export function StudioShell({
  currentPath,
  role,
  flashcardsEnabled = false,
  email,
  onNavigate,
  onPrefetch,
  onSignOut,
  banner,
  children,
}: StudioShellProps) {
  const { t, locale, setLocale } = useI18n();
  const { mode, toggle, overlay, closeOverlay } = useSidebarMode();
  const rail = mode === 'rail';

  const activeKey: NavKey = currentPath.startsWith('/admin')
    ? 'admin'
    : currentPath.startsWith('/settings')
      ? 'settings'
      : currentPath.startsWith('/benchmarks')
        ? 'benchmarks'
        : currentPath.startsWith('/progress')
          ? 'progress'
          : flashcardsEnabled && currentPath.startsWith('/flashcards')
            ? 'flashcards'
            : 'dashboard';

  const handleNav = (key: NavKey) => {
    closeOverlay();
    if (key === 'dashboard') {
      onNavigate('/');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const hrefByKey: Record<Exclude<NavKey, 'dashboard'>, string> = {
      benchmarks: '/benchmarks',
      progress: '/progress',
      flashcards: '/flashcards',
      settings: '/settings',
      admin: '/admin',
    };
    onNavigate(hrefByKey[key]);
  };

  const navItems: { key: NavKey; label: string; shortLabel: string; href: string; icon: typeof LayoutGrid }[] = [
    { key: 'dashboard', label: t('nav.dashboard'), shortLabel: t('nav.dashboardShort'), href: '/', icon: LayoutGrid },
    { key: 'benchmarks', label: t('nav.benchmarks'), shortLabel: t('nav.benchmarksShort'), href: '/benchmarks', icon: Award },
    { key: 'progress', label: t('nav.progress'), shortLabel: t('nav.progressShort'), href: '/progress', icon: BarChart3 },
    ...(flashcardsEnabled === true
      ? [{ key: 'flashcards' as const, label: t('nav.flashcards'), shortLabel: t('nav.flashcardsShort'), href: '/flashcards', icon: Layers }]
      : []),
    { key: 'settings', label: t('nav.settings'), shortLabel: t('nav.settingsShort'), href: '/settings', icon: Settings },
    ...(role === 'admin'
      ? [{ key: 'admin' as const, label: t('nav.admin'), shortLabel: t('nav.adminShort'), href: '/admin', icon: SlidersHorizontal }]
      : []),
  ];

  const prefetchHandlers = (href: string) =>
    onPrefetch
      ? {
          onPointerEnter: () => onPrefetch(href),
          onFocus: () => onPrefetch(href),
          onTouchStart: () => onPrefetch(href),
        }
      : {};

  const toggleLabel = `${rail ? t('nav.expandSidebar') : t('nav.collapseSidebar')} (${SHORTCUT_LABEL})`;
  const otherLocale = locale === 'zh-CN' ? 'en' : 'zh-CN';
  const otherLocaleName = otherLocale === 'en' ? 'English' : '中文';

  const brandLink = (
    <a
      href="/"
      aria-label={t('app.name')}
      onClick={(e) => {
        e.preventDefault();
        handleNav('dashboard');
      }}
      className={`flex min-w-0 items-center gap-[7px] rounded-[10px] text-ink ${rail ? 'h-11 w-11 justify-center' : 'h-11 px-1.5'}`}
    >
      <FlaskConical className="h-[19px] w-[19px] shrink-0" strokeWidth={1.6} aria-hidden="true" />
      {!rail && (
        <span className="truncate font-serif-display text-[17px] font-bold leading-none tracking-[-0.02em]">{t('app.name')}</span>
      )}
    </a>
  );

  const toggleButton = (
    <button
      type="button"
      onClick={toggle}
      aria-label={toggleLabel}
      aria-expanded={!rail}
      title={rail ? undefined : toggleLabel}
      className="group relative grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-[10px] text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
    >
      <PanelLeft className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
      {rail && <RailTip label={toggleLabel} />}
    </button>
  );

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      {banner}

      {/* Mobile top brand header */}
      <header className="md:hidden px-4 pt-3 pb-2.5 flex items-center justify-between gap-2 bg-canvas border-b border-line">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            handleNav('dashboard');
          }}
          className="flex min-w-0 items-center gap-2 text-ink"
        >
          <FlaskConical className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <span className="truncate font-serif-display text-[19px] font-bold leading-none tracking-[-0.015em]">{t('app.name')}</span>
        </a>
        <div className="flex items-center gap-1.5 shrink-0">
          <LanguageToggle compact />
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex min-h-11 items-center gap-1.5 px-2.5 rounded-[10px] text-xs font-sans-display font-medium text-ink-soft hover:text-ink hover:bg-stone transition-tactile cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>{t('nav.signOut')}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row w-full">
        {/* Full-height shell column; the sticky aside inside keeps nav in view on long pages. */}
        <div
          className={`hidden md:block shrink-0 bg-shell border-r border-line transition-[width] duration-200 ease-[var(--ease-move)] ${
            rail || overlay ? 'w-[var(--sidebar-rail)]' : 'w-[var(--sidebar-open)]'
          }`}
        >
        {overlay && (
          <button
            type="button"
            aria-label={t('nav.collapseSidebar')}
            onClick={closeOverlay}
            className="fixed inset-0 z-40 cursor-default bg-ink/10"
          />
        )}
        <aside
          data-sidebar={mode}
          onKeyDown={(e) => {
            // Escape hides a rail tooltip without moving focus; it returns on the next focus.
            if (e.key === 'Escape') (e.target as HTMLElement).closest('.group')?.setAttribute('data-tip-dismissed', '');
          }}
          onBlurCapture={(e) => (e.target as HTMLElement).closest('.group')?.removeAttribute('data-tip-dismissed')}
          className={`flex h-dvh flex-col ${
            overlay
              ? 'fixed left-0 top-0 z-50 w-[var(--sidebar-open)] border-r border-line bg-shell shadow-[0_22px_54px_rgba(31,30,29,0.18)]'
              : 'sticky top-0 z-30'
          } ${rail ? 'items-center px-3 py-4' : 'px-2.5 py-4'}`}
        >
          {rail ? (
            <div className="flex flex-col items-center gap-1 pb-3">
              {brandLink}
              {toggleButton}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-0.5 pb-4">
              {brandLink}
              {toggleButton}
            </div>
          )}

          <nav
            className={`flex-1 min-h-0 flex flex-col gap-1 ${rail ? 'items-center pt-2' : 'overflow-y-auto'}`}
            aria-label={t('nav.mainAria')}
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeKey === item.key;
              return (
                <a
                  key={item.key}
                  href={item.href}
                  data-tour={`nav-${item.key}`}
                  {...prefetchHandlers(item.href)}
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav(item.key);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={rail ? item.label : undefined}
                  className={`group relative flex items-center rounded-[10px] text-[15px] transition-[background-color,color,box-shadow,scale] duration-150 ease-out active:scale-[0.98] whitespace-nowrap ${
                    rail ? 'h-11 w-11 justify-center' : 'h-11 gap-3 px-3'
                  } ${
                    isActive
                      ? 'bg-white text-ink font-sans-display font-semibold shadow-[0_0_0_1px_var(--border-hairline),0_1px_2px_rgba(31,30,29,0.04)]'
                      : 'text-ink-soft font-sans-text hover:text-ink hover:bg-white/60'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  {rail ? <RailTip label={item.label} /> : <span className="truncate">{item.label}</span>}
                </a>
              );
            })}
          </nav>

          {rail ? (
            <div className="flex flex-col items-center gap-1 pt-3 border-t border-line w-full">
              <button
                type="button"
                onClick={() => setLocale(otherLocale)}
                aria-label={t('nav.switchLanguage', { lang: otherLocaleName })}
                className="group relative grid h-11 w-11 cursor-pointer place-items-center rounded-[10px] text-[12px] font-sans-display font-semibold text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
              >
                {locale === 'zh-CN' ? '中' : 'EN'}
                <RailTip label={t('nav.switchLanguage', { lang: otherLocaleName })} />
              </button>
              <button
                type="button"
                onClick={onSignOut}
                aria-label={t('nav.signOut')}
                className="group relative grid h-11 w-11 cursor-pointer place-items-center rounded-[10px] text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
              >
                <LogOut className="h-[17px] w-[17px]" strokeWidth={1.8} aria-hidden="true" />
                <RailTip label={t('nav.signOut')} />
              </button>
            </div>
          ) : (
            <div className="pt-3 border-t border-line flex flex-col gap-2">
              <p className="px-3 pt-1 text-[12.5px] text-ink-muted truncate">
                {role === 'admin' ? t('nav.adminWorkspace') : email || t('nav.syncedAccount')}
              </p>
              <div className="px-2">
                <LanguageToggle />
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full flex items-center gap-2.5 h-11 px-3 rounded-[10px] text-[14px] font-sans-text text-ink-soft hover:text-ink hover:bg-white/60 transition-tactile cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-4 h-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span>{t('nav.signOut')}</span>
              </button>
            </div>
          )}
        </aside>
        </div>

        <div className="flex-1 min-w-0 pb-24 md:pb-0 overflow-x-clip">{children}</div>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-canvas/95 backdrop-blur border-t border-line px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] flex items-center justify-around gap-1"
        aria-label={t('nav.mobileAria')}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeKey === item.key;
          return (
            <a
              key={item.key}
              href={item.href}
              data-tour={`nav-${item.key}`}
              {...prefetchHandlers(item.href)}
              onClick={(e) => {
                e.preventDefault();
                handleNav(item.key);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`flex-1 min-w-0 min-h-11 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-[10px] text-[11px] transition-[background-color,color,transform,translate,scale] duration-150 ease-out active:scale-[0.97] ${
                isActive
                  ? 'bg-white text-ink font-sans-display font-semibold shadow-[0_0_0_1px_var(--border-hairline)]'
                  : 'text-ink-soft font-medium'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}
