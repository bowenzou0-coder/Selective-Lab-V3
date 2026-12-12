import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ApplicantGenderFilter, NswBenchmarkReport, SchoolCutoffEstimate, SchoolGenderType } from '../../shared/nswBenchmark';
import { useI18n } from '../i18n';
import { SegmentedControl } from './ui/SegmentedControl';

type Range = 'all' | 'near' | 'top';

const schoolTypes = {
  coed: { label: 'bm.coed', style: 'bg-reading rounded-full' },
  boys: { label: 'bm.boysOnly', style: 'bg-thinking-text rounded-[2px]' },
  girls: { label: 'bm.girlsOnly', style: 'bg-writing-text rotate-45 rounded-[2px]' },
} as const;

function SchoolMarker({ gender, active = false }: { gender: SchoolGenderType; active?: boolean }) {
  return <span aria-hidden="true" className={`block shrink-0 ${schoolTypes[gender].style} ${active
    ? 'size-3.5 ring-2 ring-white outline-2 outline-offset-2 outline-ink'
    : 'size-2 sm:size-2.5 ring-1 ring-white'}`} />;
}

export function SchoolCutoffChart({ report, onFilter }: {
  report: NswBenchmarkReport;
  onFilter: (filter: ApplicantGenderFilter) => void;
}) {
  const { t } = useI18n();
  const [range, setRange] = useState<Range>('all');
  const [selected, setSelected] = useState('');
  const score = report.scaledScore120;
  const schools = [...report.schools].sort((a, b) => a.firstRoundCutoff120 - b.firstRoundCutoff120);
  const near = [...schools].sort((a, b) => Math.abs(a.deltaFromFirstRound) - Math.abs(b.deltaFromFirstRound));
  const visible = range === 'all' ? schools : range === 'top' ? schools.slice(-5)
    : schools.filter(s => near.slice(0, 5).includes(s));
  const current = visible.find(s => s.school.id === selected) ?? (range === 'top' ? schools[schools.length - 1] : near[0]);
  const index = visible.indexOf(current);
  const gap = (s: SchoolCutoffEstimate) => t(s.deltaFromFirstRound === 0 ? 'bm.atLine' : s.deltaFromFirstRound > 0 ? 'bm.above' : 'bm.below',
    { n: Math.abs(s.deltaFromFirstRound).toFixed(1) });
  const pick = (i: number) => setSelected(visible[i].school.id);
  // The same linear axis covers the learner and both cutoffs, even far outside the school range.
  const low = Math.min(score, ...visible.map(s => s.reserveCutoff120));
  const high = Math.max(score, ...visible.map(s => s.firstRoundCutoff120));
  const step = [2, 5, 10, 20, 30].find(n => (high - low) / n <= 5) ?? 30;
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step;
  const y = (v: number) => 100 * (max - v) / (max - min);
  const x = (i: number) => 100 * i / (visible.length - 1);
  const curve = visible.map((s, i) => `${x(i)},${y(s.firstRoundCutoff120)}`);
  const reserve = visible.map((s, i) => `${x(i)},${y(s.reserveCutoff120)}`);
  const ticks = Array.from({ length: (max - min) / step + 1 }, (_, i) => min + i * step);
  const pickAt = (el: HTMLDivElement, clientX: number) => {
    const box = el.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    pick(Math.round(fraction * (visible.length - 1)));
  };
  const controls = 'rounded-[10px] border border-edge bg-white size-11 shrink-0 grid place-items-center cursor-pointer hover:bg-shell disabled:opacity-35 disabled:cursor-default';

  return (
    <section aria-label={t('bm.cutoffs')} className="space-y-4 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-sans-display font-semibold">{t('bm.cutoffs')}</h3>
        <SegmentedControl<ApplicantGenderFilter> ariaLabel={t('bench.genderFilterLabel')} value={report.genderFilter}
          onChange={v => { setSelected(''); onFilter(v); }}
          options={[{ value: 'all', label: t('bench.genderAll') }, { value: 'girls', label: t('bench.genderGirls') }, { value: 'boys', label: t('bench.genderBoys') }]} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] sm:text-sm">
          <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-4 gap-y-2">
            <span className="inline-flex items-center gap-2 font-semibold text-mastered-text"><span className="w-5 border-t-2 border-dashed" />{t('bm.you')} {score.toFixed(1)}</span>
            <span className="inline-flex items-center gap-2"><span className="w-5 border-t-2" />{t('bm.first')}</span>
            <span className="inline-flex items-center gap-2 text-ink-soft"><span className="w-5 h-3 bg-ink/10 border-b border-ink-soft" />{t('bm.tagReserve')}</span>
          </div>
          <div className="flex items-center gap-x-4">
            {(['coed', 'boys', 'girls'] as const).map(gender => (
              <span key={gender} className="inline-flex items-center gap-2">
                <SchoolMarker gender={gender} />{t(schoolTypes[gender].label)}
              </span>
            ))}
          </div>
        </div>
        <SegmentedControl<Range> ariaLabel={t('bm.range')} value={range} segmentClassName="px-3 min-h-11"
          onChange={v => { setRange(v); setSelected(''); }}
          options={[{ value: 'all', label: t('bm.all', { n: schools.length }) }, { value: 'near', label: t('bm.near') }, { value: 'top', label: t('bm.top') }]} />
      </div>

      <div className="pt-4 pb-1 pl-10 pr-3 sm:pr-5">
        <div className="relative h-48 sm:h-56" aria-hidden="true">
          {ticks.map(v => (
            <div key={v} className="absolute w-full border-t border-line" style={{ top: y(v) + '%' }}>
              <span className="absolute right-full pr-3 -translate-y-1/2 text-[13px] text-ink-soft">{v}</span>
            </div>
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            <polygon points={[...curve, ...[...reserve].reverse()].join(' ')} fill="currentColor" opacity=".09" />
            <polyline points={reserve.join(' ')} fill="none" stroke="currentColor" opacity=".55" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
            <polyline points={curve.join(' ')} fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="absolute w-full border-t-2 border-dashed border-mastered-text" style={{ top: y(score) + '%' }} />
          <div className="absolute border-l-2 border-mastered-text" style={{
            left: x(index) + '%', top: y(Math.max(score, current.firstRoundCutoff120)) + '%',
            height: Math.abs(y(score) - y(current.firstRoundCutoff120)) + '%',
          }} />
          <span className="absolute size-3 rounded-full bg-mastered-text ring-2 ring-white -translate-1/2" style={{ left: x(index) + '%', top: y(score) + '%' }} />
          {visible.map((s, i) => (
            <span key={s.school.id} style={{ left: x(i) + '%', top: y(s.firstRoundCutoff120) + '%' }}
              className={`absolute -translate-1/2 ${i === index ? 'z-10' : ''}`}>
              <SchoolMarker gender={s.school.gender} active={i === index} />
            </span>
          ))}
          <div className="absolute whitespace-nowrap bg-white/95 [--lift:32px] sm:[--lift:14px] rounded-md px-2 py-1 text-sm leading-tight font-semibold shadow-[0_0_0_1px_var(--border-hairline)]"
            style={{
              left: x(index) + '%', top: y(current.firstRoundCutoff120) + '%',
              transform: `translate(-${x(index)}%, ${y(current.firstRoundCutoff120) < 26 ? 'var(--lift)' : 'calc(-100% - var(--lift))'})`,
            }}>
            {current.school.shortName} · {current.firstRoundCutoff120.toFixed(1)}
          </div>
          <div className="absolute inset-0 z-20 cursor-crosshair touch-pan-y"
            onPointerMove={e => { if (e.pointerType === 'mouse' || e.buttons === 1) pickAt(e.currentTarget, e.clientX); }}
            onClick={e => pickAt(e.currentTarget, e.clientX)} />
        </div>
        <div className="flex justify-between gap-2 pt-4 text-[13px] text-ink-soft">
          <span>{visible[0].school.shortName}</span>
          <span className="text-right">{visible.at(-1)?.school.shortName}</span>
        </div>
      </div>

      <div className="rounded-[14px] border border-line bg-canvas p-3 sm:p-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-1 basis-72 min-w-0 items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <select value={current.school.id} aria-label={t('bm.chooseSchool')} onChange={e => setSelected(e.target.value)}
              className="w-full h-11 appearance-none rounded-[10px] border border-edge bg-white pl-3 pr-9 font-sans-display font-semibold text-base cursor-pointer hover:border-ink">
              {visible.map(s => <option key={s.school.id} value={s.school.id}>{s.school.shortName}</option>)}
            </select>
            <ChevronDown className="absolute top-3 right-2.5 pointer-events-none" size={20} />
          </div>
          <button type="button" aria-label={t('bm.prevSchool')} className={controls} disabled={!index} onClick={() => pick(index - 1)}><ChevronLeft size={20} /></button>
          <button type="button" aria-label={t('bm.nextSchool')} className={controls} disabled={index === visible.length - 1} onClick={() => pick(index + 1)}><ChevronRight size={20} /></button>
        </div>
        <div aria-live="polite" aria-atomic="true" className="flex-auto text-sm sm:text-right space-y-0.5">
          <p className="block min-[480px]:hidden text-sm text-ink-soft">{current.school.name}</p>
          <p className="inline-flex items-center gap-2 font-semibold text-[15px] sm:text-base">
            <SchoolMarker gender={current.school.gender} />
            <span className="text-sm font-medium whitespace-nowrap">{t(schoolTypes[current.school.gender].label)}</span>
            <span className="text-ink-muted">·</span><span>{gap(current)}</span>
          </p>
          <p className="text-ink-soft">{t('bm.first')} {current.firstRoundCutoff120.toFixed(1)} · {t('bm.tagReserve')} {current.reserveCutoff120.toFixed(1)} · {t('bm.spots', { n: current.estimatedGeneralSpots })}</p>
        </div>
      </div>
      <details>
        <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{t('bm.list')}</summary>
        <table className="w-full text-sm text-right">
          <thead><tr><th className="text-left">{t('bm.school')}</th><th>{t('bm.first')}</th><th>{t('bm.tagReserve')}</th><th>{t('bm.gap')}</th></tr></thead>
          <tbody>{schools.map(s => <tr key={s.school.id} className="border-t border-line">
            <th scope="row" className="text-left py-2 font-medium">
              <span className="inline-flex items-center gap-2"><SchoolMarker gender={s.school.gender} />
                {s.school.shortName}<span className="sr-only">{t(schoolTypes[s.school.gender].label)}</span>
              </span>
            </th>
            <td>{s.firstRoundCutoff120.toFixed(1)}</td><td>{s.reserveCutoff120.toFixed(1)}</td>
            <td className={s.deltaFromFirstRound >= 0 ? 'font-semibold text-mastered-text' : ''}>{s.deltaFromFirstRound > 0 ? '+' : ''}{s.deltaFromFirstRound.toFixed(1)}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </section>
  );
}
