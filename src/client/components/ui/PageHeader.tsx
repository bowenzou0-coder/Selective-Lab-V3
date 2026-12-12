import type { ReactNode } from 'react';

/** Shared page wrapper: one gutter, width and top padding for every student and admin page. */
export const PAGE_MAIN_CLASS = 'px-4 sm:px-8 lg:px-10 pt-6 pb-10 sm:pt-7 max-w-[1240px] mx-auto text-ink';

interface PageHeaderProps {
  title: ReactNode;
  /** One short line under the title (or a row of meta). */
  subtitle?: ReactNode;
  /** Right-aligned actions or status beside the title. */
  children?: ReactNode;
}

/** Compact serif page title so content starts high on a 1024px-tall iPad. */
export function PageHeader({ title, subtitle, children }: PageHeaderProps) {
  return (
    <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 space-y-1.5">
        <h1 className="font-serif-display font-normal text-[28px] leading-[34px] sm:text-[34px] sm:leading-[40px] tracking-[-0.015em] text-balance text-ink">
          {title}
        </h1>
        {subtitle && <div className="max-w-[68ch] text-[15px] leading-[23px] text-ink-soft text-pretty">{subtitle}</div>}
      </div>
      {children}
    </header>
  );
}
