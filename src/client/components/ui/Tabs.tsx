import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useSlidingIndicator } from './useSlidingIndicator';

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
  icon?: ReactNode;
}

interface TabListProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  baseId?: string;
  /** `pill` (default): segmented track with a sliding pill. `underline`: content tabs with a 2px ink rule. */
  variant?: 'pill' | 'underline';
  /** Underline variant only: wrap onto a second line instead of scrolling sideways. */
  wrap?: boolean;
}

export function tabIds(baseId: string, id: string) {
  return { tab: `${baseId}-tab-${id}`, panel: `${baseId}-panel-${id}` };
}

/** Keep the chosen tab fully visible when the list scrolls horizontally on narrow screens. */
function scrollTabIntoView(list: HTMLElement | null, tabId: string) {
  if (!list || list.scrollWidth <= list.clientWidth) return;
  const tab = list.querySelector<HTMLElement>(`#${CSS.escape(tabId)}`);
  if (!tab) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  tab.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
}

export function useTabsBaseId() {
  return useId().replace(/:/g, '');
}

/**
 * ARIA tablist with roving focus (Left/Right/Home/End) and a white pill that slides to the
 * selected tab (measured, so EN/ZH label widths stay exact). Pair with <TabPanel baseId>.
 */
export function TabList<T extends string>({
  items,
  value,
  onValueChange,
  ariaLabel,
  className = '',
  baseId,
  variant = 'pill',
  wrap = false,
}: TabListProps<T>) {
  const fallbackId = useTabsBaseId();
  const id = baseId ?? fallbackId;
  const listRef = useRef<HTMLDivElement>(null);
  const indicator = useSlidingIndicator(listRef, value);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = items.findIndex((item) => item.id === value);
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else return;
    e.preventDefault();
    onValueChange(items[next].id);
    const tab = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next];
    tab?.focus();
    if (tab) scrollTabIntoView(listRef.current, tab.id);
  };

  if (variant === 'underline') {
    return (
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        className={`flex max-w-full items-end ${
          wrap ? 'flex-wrap gap-x-5' : 'gap-6 overflow-x-auto overscroll-x-contain [scrollbar-width:none]'
        } ${className}`}
      >
        {items.map((item) => {
          const active = item.id === value;
          const ids = tabIds(id, item.id);
          return (
            <button
              key={item.id}
              id={ids.tab}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={ids.panel}
              tabIndex={active ? 0 : -1}
              onClick={() => {
                onValueChange(item.id);
                scrollTabIntoView(listRef.current, ids.tab);
              }}
              className={`relative inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap pb-px font-sans-display text-[15px] font-semibold transition-colors duration-150 after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full ${
                active ? 'text-ink after:bg-ink' : 'text-ink-muted hover:text-ink after:bg-transparent'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={`relative isolate inline-flex max-w-full items-center gap-0.5 overflow-x-auto overscroll-x-contain rounded-[12px] border border-line bg-shell p-1 [scrollbar-width:thin] ${className}`}
    >
      <span
        aria-hidden="true"
        className="sliding-indicator pointer-events-none absolute left-0 top-0 -z-10 rounded-[9px] bg-white shadow-[0_1px_2px_rgba(31,30,29,0.08)]"
        style={indicator.style}
      />
      {items.map((item) => {
        const active = item.id === value;
        const ids = tabIds(id, item.id);
        return (
          <button
            key={item.id}
            id={ids.tab}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={ids.panel}
            tabIndex={active ? 0 : -1}
            data-indicator-active={active ? 'true' : undefined}
            onClick={() => {
              onValueChange(item.id);
              scrollTabIntoView(listRef.current, ids.tab);
            }}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[9px] px-3 py-1.5 font-sans-display text-xs font-semibold transition-[background-color,color,box-shadow,scale] duration-150 ${
              active
                ? `text-ink ${indicator.visible ? '' : 'bg-white shadow-[0_1px_2px_rgba(31,30,29,0.08)]'}`
                : 'text-ink-soft hover:text-ink'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  baseId,
  id,
  active,
  children,
  className = '',
}: {
  baseId: string;
  id: string;
  active: boolean;
  children: ReactNode;
  className?: string;
}) {
  const ids = tabIds(baseId, id);
  if (!active) return null;
  return (
    <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab} tabIndex={0} className={`rounded-[4px] ${className}`}>
      {children}
    </div>
  );
}
