import type { SectionCode, SessionMode } from '../../shared/contracts';
import type { MessageKey } from './messages';

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const MODE_KEYS = {
  daily_adaptive: 'session.dailyTitle',
  spaced_review: 'home.dailyPracticeSet',
  section_drill: 'session.drillLabel',
  writing_sprint: 'home.modalWritingTitle',
  diagnostic: 'session.calibrationTitle',
  benchmark_exam: 'session.benchmarkLabel',
  repair_drill: 'repair.modeLabel',
  admin_calibration: 'session.adminCalibrationLabel',
} satisfies Record<SessionMode, MessageKey>;

export function sessionModeLabel(mode: SessionMode, t: Translate): string {
  return t(MODE_KEYS[mode]);
}

/** Recognize generated titles in saved sessions, leaving named papers as authored. */
export function sessionDisplayTitle(
  session: { title?: string; mode: SessionMode; plannedQuestionCount?: number },
  t: Translate,
): string {
  const { title = '', mode, plannedQuestionCount } = session;
  if (mode === 'repair_drill' && plannedQuestionCount) {
    return t('repair.sessionTitle', { count: plannedQuestionCount });
  }
  if (!title) return sessionModeLabel(mode, t);
  if (title === "Today's Adaptive Practice") return t('session.dailyTitle');
  if (title === 'Starter Calibration Test') return t('session.calibrationTitle');
  if (title === 'Writing Sprint (30 min)') return t('session.sprintTitle');

  const sectionLabel = (code: string) => t(`sectionShort.${code as SectionCode}`);
  const drill = /^(READ|MATH|THINK|WRIT) Practice Drill \((\d+) Qs\)$/.exec(title);
  if (drill) return t('session.drillTitle', { section: sectionLabel(drill[1]), count: drill[2] });

  const pool = /^Fresh Pool Mock \((?:(\d+) Qs|(READ|MATH|THINK|WRIT))\)$/.exec(title);
  if (pool) return pool[1]
    ? t('session.poolCountTitle', { count: pool[1] })
    : t('session.poolSectionTitle', { section: sectionLabel(pool[2]) });

  const paper = /^(PT[123]) Mock \((Full Test|READ|MATH|THINK|WRIT)\)$/.exec(title);
  if (paper) return t('session.paperTitle', {
    paper: paper[1], section: paper[2] === 'Full Test' ? t('home.modalFullExam') : sectionLabel(paper[2]),
  });

  const benchmark = /^Benchmark: (.+) \(Full Exam\)$/.exec(title);
  if (benchmark) return t('session.benchmarkTitle', {
    paper: benchmark[1] === 'Official Benchmark' ? t('session.benchmarkLabel') : benchmark[1],
  });
  const admin = /^Admin Calibration \((\d+) Qs( · Sandbox)?\)$/.exec(title);
  if (admin) return t(admin[2] ? 'session.adminSandboxTitle' : 'session.adminTitle', { count: admin[1] });
  return title;
}

export function formatDurationCompact(seconds: number, t: Translate, showBothUnits = false): string {
  const total = Math.max(0, Math.round(seconds));
  const min = Math.floor(total / 60);
  const sec = total % 60;
  if (!showBothUnits && !min) return t('time.seconds', { sec });
  if (!showBothUnits && !sec) return t('time.minutes', { min });
  return t('time.minutesSeconds', { min, sec: String(sec).padStart(2, '0') });
}
