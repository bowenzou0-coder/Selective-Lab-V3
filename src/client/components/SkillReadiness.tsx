import { useMemo, useState } from 'react';
import type { SectionCode } from '../../shared/contracts';
import type { ProgressResponse } from '../api';
import { useI18n } from '../i18n';
import { SegmentedControl } from './ui/SegmentedControl';
import { SECTION_TONE, isSectionCode } from '../sectionTheme';

export function SkillReadiness({ skills }: { skills: ProgressResponse['skills'] }) {
  const { t, sectionShortLabel, skillName, familyLabel } = useI18n();
  const [sectionFilter, setSectionFilter] = useState<'ALL' | SectionCode>('ALL');
  const [onlyPracticed, setOnlyPracticed] = useState(false);

  const groupedByFamily = useMemo(() => {
    const groups = new Map<string, ProgressResponse['skills']>();
    for (const skill of skills) {
      if (sectionFilter !== 'ALL' && skill.section !== sectionFilter) continue;
      if (onlyPracticed && !skill.state?.attemptsCount) continue;
      const family = groups.get(skill.familyCode);
      if (family) family.push(skill);
      else groups.set(skill.familyCode, [skill]);
    }
    return Array.from(groups.entries());
  }, [skills, sectionFilter, onlyPracticed]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-sans-display font-semibold text-[24px] leading-[30px] tracking-[-0.015em] text-ink">
            {t('prog.skillReadinessTitle')}
          </h2>
          <p className="text-[15px] text-ink-soft mt-1">
            {t('prog.skillReadinessDesc')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            ariaLabel={t('prog.skillReadinessTitle')}
            tone="paper"
            segmentClassName="min-h-11 min-w-11 px-3.5 text-[13px]"
            value={sectionFilter}
            onChange={setSectionFilter}
            options={(['ALL', 'READ', 'MATH', 'THINK', 'WRIT'] as const).map((sec) => ({
              value: sec,
              label: sec === 'ALL' ? t('prog.allFilter') : sectionShortLabel(sec),
            }))}
          />
          <label className="inline-flex min-h-11 items-center gap-2 text-[14px] text-ink-soft cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={onlyPracticed}
              onChange={(e) => setOnlyPracticed(e.target.checked)}
              className="h-4 w-4 accent-ink"
            />
            <span>{t('prog.practicedOnly')}</span>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {groupedByFamily.map(([family, skills]) => (
          <div
            key={family}
            className="p-5 sm:p-6 rounded-[20px] bg-white border border-line space-y-4"
          >
            <div className="flex items-center gap-2 text-[15px] font-sans-display font-semibold text-ink">
              {isSectionCode(skills[0]?.section) && (
                <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${SECTION_TONE[skills[0].section].fill}`} />
              )}
              {familyLabel(family)}
            </div>
            <div className="space-y-3">
              {skills.map((sk) => {
                const pct = sk.state ? Math.round(sk.state.masteryScore * 100) : null;
                return (
                  <div key={sk.skillId} className="space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[14px]">
                      <span className="text-ink font-medium min-w-0 break-words">
                        {skillName(sk.skillId)}
                      </span>
                      <span className={`tabular-nums ml-auto text-right ${pct !== null ? 'text-ink-soft' : 'text-ink-muted'}`}>
                        {pct !== null
                          ? `${pct}% (${sk.state!.correctCount}/${sk.state!.attemptsCount})`
                          : t('prog.notTried')}
                        {sk.state?.plateauStatus && sk.state.plateauStatus !== 'none'
                          ? ` (${sk.state.plateauStatus})`
                          : ''}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-track overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-500 ease-out ${
                          isSectionCode(sk.section) ? SECTION_TONE[sk.section].fill : 'bg-ink'
                        }`}
                        style={{ width: `${pct ?? 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
