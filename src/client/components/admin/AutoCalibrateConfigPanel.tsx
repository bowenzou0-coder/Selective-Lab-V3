import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { api, type AdminLearnerSummary } from '../../api';
import { useI18n } from '../../i18n';
import { createUndoStack, useUndoRedoShortcuts, type UndoStack } from '../../undoHistory';
import {
  DEFAULT_AUTO_CALIBRATE,
  DEFAULT_LEARNING_CONFIG,
  DEFAULT_POOL_POLICY,
  type LearnerSrsHealthSnapshot,
  type LearningConfig,
} from '../../../shared/contracts';
import { LearnerOverrideCard } from './LearnerOverrideCard';
import { PlatformDefaultsSection } from './PlatformDefaultsSection';

export interface UndoableActionEntry {
  undo: () => void;
  redo: () => void;
}

interface AutoCalibrateConfigPanelProps {
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  monitoredStudentId?: string | null;
  monitoredLearner?: AdminLearnerSummary | null;
}

/** Adaptive tab: per-learner override on top, platform defaults and automated SRS health below. */
export function AutoCalibrateConfigPanel({
  onNotice,
  onError,
  monitoredStudentId = null,
  monitoredLearner = null,
}: AutoCalibrateConfigPanelProps) {
  const { t, formatDate } = useI18n();
  const [loading, setLoading] = useState(true);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [config, setConfigRaw] = useState<LearningConfig>(DEFAULT_LEARNING_CONFIG);
  const configRef = useRef<LearningConfig>(DEFAULT_LEARNING_CONFIG);
  configRef.current = config;
  const [savedConfig, setSavedConfig] = useState<LearningConfig>(DEFAULT_LEARNING_CONFIG);
  const [notes, setNotes] = useState('');
  const [srsHealth, setSrsHealth] = useState<LearnerSrsHealthSnapshot | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [optimizingHealth, setOptimizingHealth] = useState(false);
  const undoStackRef = useRef<UndoStack<UndoableActionEntry> | null>(null);
  if (!undoStackRef.current) {
    undoStackRef.current = createUndoStack<UndoableActionEntry>(60);
  }

  const recordUndo = useCallback((entry: UndoableActionEntry) => {
    undoStackRef.current!.push(entry);
  }, []);

  const clearUndo = useCallback(() => {
    undoStackRef.current!.clear();
  }, []);

  const setConfig = useCallback(
    (action: SetStateAction<LearningConfig>) => {
      const prev = configRef.current;
      const next = typeof action === 'function' ? (action as (cur: LearningConfig) => LearningConfig)(prev) : action;
      if (Object.is(prev, next) || JSON.stringify(prev) === JSON.stringify(next)) return;
      recordUndo({
        undo: () => {
          configRef.current = prev;
          setConfigRaw(prev);
        },
        redo: () => {
          configRef.current = next;
          setConfigRaw(next);
        },
      });
      configRef.current = next;
      setConfigRaw(next);
    },
    [recordUndo]
  );

  useUndoRedoShortcuts({
    enabled: !loading && !savingGlobal,
    onUndo: () => {
      const entry = undoStackRef.current!.undo();
      if (!entry) return false;
      entry.undo();
      onNotice(t('common.undidSetting'));
      return true;
    },
    onRedo: () => {
      const entry = undoStackRef.current!.redo();
      if (!entry) return false;
      entry.redo();
      onNotice(t('common.redidSetting'));
      return true;
    },
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getAdminConfig()
      .then((cfgRes) => {
        if (!active) return;
        const loaded = cfgRes.active.config;
        const normalized: LearningConfig = {
          ...DEFAULT_LEARNING_CONFIG,
          ...loaded,
          autoCalibrate: {
            ...DEFAULT_AUTO_CALIBRATE,
            ...(loaded.autoCalibrate || {}),
          },
          poolPolicy: {
            ...DEFAULT_POOL_POLICY,
            ...(loaded.poolPolicy || {}),
          },
        };
        configRef.current = normalized;
        setConfigRaw(normalized);
        setSavedConfig(normalized);
        clearUndo();
      })
      .catch((err) => {
        if (active) onError(err instanceof Error ? err.message : 'Unable to load adaptive settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const targetStudentId = monitoredLearner?.uid ?? monitoredStudentId ?? null;

  useEffect(() => {
    let active = true;
    if (!targetStudentId) {
      setSrsHealth(null);
      return;
    }
    setLoadingHealth(true);
    api
      .getAdminSrsHealth(targetStudentId)
      .then((res) => {
        if (active) setSrsHealth(res.srsHealth ?? null);
      })
      .catch(() => {
        if (active) setSrsHealth(null);
      })
      .finally(() => {
        if (active) setLoadingHealth(false);
      });
    return () => {
      active = false;
    };
  }, [targetStudentId]);

  const handleSaveGlobal = async () => {
    setSavingGlobal(true);
    try {
      const res = await api.saveAdminConfig(config, notes.trim() || undefined);
      setSavedConfig(config);
      setNotes('');
      onNotice(`Saved platform defaults (v${res.versionNumber}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save platform defaults.');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleRunHealthCheck = async () => {
    if (!targetStudentId) return;
    setOptimizingHealth(true);
    try {
      const res = await api.optimizeAdminSrsHealth(targetStudentId);
      setSrsHealth(res.srsHealth);
      onNotice(t('cfg.srsHealthDone'));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to run spaced-repetition health check.');
    } finally {
      setOptimizingHealth(false);
    }
  };

  if (loading) {
    return <div className="p-10 text-center text-sm text-ink-muted">{t('cfg.loading')}</div>;
  }

  const flashStatusLabel = (() => {
    if (!srsHealth) return '';
    const f = srsHealth.flashcards;
    if (f.status === 'optimized') return t('cfg.srsHealthStatusOptimized');
    if (f.status === 'using_defaults') return t('cfg.srsHealthStatusDefaults');
    return t('cfg.srsHealthStatusCollecting', { count: f.reviewTransitions });
  })();

  return (
    <div className="space-y-8">
      {/* 1. Per-Learner Daily Plan Override */}
      {monitoredLearner ? (
        <LearnerOverrideCard
          learner={monitoredLearner}
          config={config}
          onNotice={onNotice}
          onError={onError}
          onRecordUndo={recordUndo}
          onClearUndo={clearUndo}
        />
      ) : (
        <div className="rounded-[14px] bg-canvas border border-line px-5 py-4 space-y-1">
          <div className="text-xs font-sans-display font-semibold text-ink">
            {t('cfg.perStudentPreviewTitle')}
          </div>
          <p className="text-sm text-ink-soft">{t('cfg.perStudentPreviewEmpty')}</p>
        </div>
      )}

      {/* 2. Platform Defaults & Admin-Only Policies */}
      <PlatformDefaultsSection
        config={config}
        setConfig={setConfig}
        globalDirty={JSON.stringify(config) !== JSON.stringify(savedConfig)}
        notes={notes}
        onChangeNotes={setNotes}
        savingGlobal={savingGlobal}
        onSave={() => void handleSaveGlobal()}
        onDiscard={() => {
          setConfig(savedConfig);
          setNotes('');
        }}
      />

      {/* 3. Automated Spaced-Repetition Health (FSRS-5 + Question Bank SRS) */}
      <section className="rounded-[20px] bg-white border border-line p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-xl">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-ink" />
              <h3 className="font-sans-display font-semibold text-[15px] text-ink">
                {t('cfg.srsHealthTitle')}
              </h3>
              <span className="px-2.5 py-0.5 rounded-full bg-mastered-bg text-[11px] font-medium text-mastered-text">
                {t('cfg.srsHealthBadge')}
              </span>
            </div>
            <p className="text-sm text-ink-soft">{t('cfg.srsHealthDesc')}</p>
          </div>

          {targetStudentId && (
            <button
              type="button"
              disabled={optimizingHealth || loadingHealth}
              onClick={() => void handleRunHealthCheck()}
              className="px-3.5 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer transition-tactile disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${optimizingHealth ? 'animate-spin' : ''}`} />
              <span>{optimizingHealth ? t('cfg.srsHealthRunning') : t('cfg.srsHealthRunNow')}</span>
            </button>
          )}
        </div>

        {!targetStudentId ? (
          <p className="text-[13px] text-ink-muted">{t('cfg.srsHealthEmpty')}</p>
        ) : loadingHealth && !srsHealth ? (
          <p className="text-[13px] text-ink-muted">{t('cfg.srsHealthRunning')}</p>
        ) : srsHealth ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-[12px] border border-line bg-canvas p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans-display font-semibold text-xs text-ink">
                  {t('cfg.srsHealthFlashcards')}
                </span>
                <span className="text-[11px] font-medium text-mastered-text">
                  {flashStatusLabel}
                </span>
              </div>
              <div className="text-sm text-ink-soft tabular-nums">
                {t('cfg.srsHealthMetricsFlash', {
                  reviews: srsHealth.flashcards.reviewLogCount,
                  retention:
                    srsHealth.flashcards.observedRetention !== null
                      ? `${Math.round(srsHealth.flashcards.observedRetention * 100)}%`
                      : '—',
                  loss:
                    srsHealth.flashcards.logLoss !== null
                      ? srsHealth.flashcards.logLoss.toFixed(3)
                      : '—',
                })}
              </div>
              <div className="text-[11px] text-ink-muted">
                {t('cfg.srsHealthLastChecked', {
                  date: formatDate(srsHealth.flashcards.lastCheckedAtIso, true),
                })}
              </div>
            </div>

            <div className="rounded-[12px] border border-line bg-canvas p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans-display font-semibold text-xs text-ink">
                  {t('cfg.srsHealthQuestions')}
                </span>
                <span className="text-[11px] font-medium text-ink-soft tabular-nums">
                  {srsHealth.questionBank.repeatAccuracy !== null
                    ? `${Math.round(srsHealth.questionBank.repeatAccuracy * 100)}%`
                    : '—'}
                </span>
              </div>
              <div className="text-sm text-ink-soft tabular-nums">
                {t('cfg.srsHealthMetricsQuestions', {
                  tracked: srsHealth.questionBank.trackedFamilies,
                  due: srsHealth.questionBank.dueNow,
                  repair: srsHealth.questionBank.needsRepair,
                  mult: srsHealth.questionBank.spacedWeightMultiplier.toFixed(2),
                })}
              </div>
              <div className="text-[11px] text-ink-muted">
                {t('cfg.srsHealthLastChecked', {
                  date: formatDate(srsHealth.questionBank.lastCheckedAtIso, true),
                })}
              </div>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
