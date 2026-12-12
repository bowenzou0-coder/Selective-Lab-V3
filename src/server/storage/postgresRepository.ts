import crypto from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type {
  BankImportManifest,
  BenchmarkReportRecord,
  DailyFocusPlan,
  ImportBatchRecord,
  LearnerAccountRecord,
  LearnerPreferences,
  LearningConfig,
  MediaAssetRecord,
  PartAttemptRecord,
  QuestionFlagRecord,
  QuestionItem,
  QuestionMasteryEvidence,
  QuestionMemoryState,
  RecurringTrapStat,
  SessionCheckpoint,
  SessionQuestionSnapshot,
  SessionRecord,
  SkillState,
  StimulusGroup,
  VisualSpec,
  WritingEvaluationRecord,
} from '../../shared/contracts.ts';
import type {
  FlashcardDeckRecord,
  FlashcardDeckSummary,
  FlashcardImportManifest,
  FlashcardImportResult,
  FlashcardQueueResponse,
  FlashcardSpotCheckOutcome,
  FlashcardStatsResponse,
  FlashcardWithState,
} from '../../shared/flashcards.ts';
import type { FsrsRating } from '../../shared/fsrs.ts';
import {
  pgCreateOrUpdateFlashcard,
  pgDeleteFlashcard,
  pgDeleteFlashcardDeck,
  pgExportFlashcardsForCli,
  pgGetFlashcard,
  pgGetFlashcardHub,
  pgGetFlashcardStats,
  pgGetFlashcardStudyQueue,
  pgImportFlashcardsManifest,
  pgListFlashcardDecks,
  pgListFlashcardReviewLogs,
  pgListFlashcards,
  pgPatchFlashcard,
  pgResetFlashcardProgress,
  pgSubmitFlashcardReview,
  pgUndoLastFlashcardReview,
  pgUpsertFlashcardDeck,
  type CreateOrUpdateFlashcardInput,
  type FlashcardListParams,
  type PatchFlashcardInput,
  type UpsertFlashcardDeckInput,
} from './postgresFlashcardsQueries.ts';
import { DEFAULT_LEARNING_CONFIG } from '../../shared/contracts.ts';
import { computeEvidenceRevision } from '../../shared/mastery.ts';
import { computeCanonicalHash, validateAndDryRunManifest } from '../manifestValidator.ts';
import { buildMediaMigrationManifest } from '../mediaService.ts';
import { getPostgresPoolConfig } from './postgresConfig.ts';
import {
  deleteLearnerPreferencesRow,
  deleteUserAccountRows,
  insertQuestionFlag,
  queryIsUserAdmin,
  queryLearnerPreferences,
  queryListUsers,
  queryProgressCounts,
  queryQuestionFlags,
  resetStudentProgressRows,
  resolveQuestionFlagRow,
  withdrawQuestionFlagRow,
  upsertLearnerPreferencesRow,
  upsertUserRow,
} from './postgresAccountQueries.ts';
import { exportPostgresBackup, restorePostgresBackup } from './postgresBackup.ts';
import {
  queryAdminBankStatusSummary,
  queryBatchSummaries,
  queryBenchmarkUnlockProgress,
  queryFilteredSelection,
  queryPoolHealthByLearner,
  queryQuestionsPaginatedSql,
  queryRecentAttemptsForSkills,
  queryRecurringTrapStats,
  querySessionSummaries,
  queryStudentDashboardBankSummary,
  queryStudentProgressStats,
  queryTodayAttemptCounts,
} from './postgresQueries.ts';
import { deepFreeze, QuestionBankCache } from './questionBankCache.ts';
import {
  ForbiddenError,
  NotFoundError,
  RevisionConflictError,
  type AccountDeleteResponse,
  type AdminBankStatusSummary,
  type AppRepository,
  type BackupRestoreReport,
  type CanonicalBackupBundle,
  type CheckpointSaveResult,
  type FinalizeSessionInput,
  type FinalizeSessionResult,
  type ImportBatchSummary,
  type LearnerActivityStats,
  type ListSessionsOptions,
  type SessionSummaryRow,
  type MigrationPreflightReport,
  type ProgressCountsResponse,
  type ProgressResetResponse,
  type QuestionMeta,
  type QuestionQueryParams,
  type QuestionQueryResult,
  type QuestionSelectionItem,
  type QuestionVersionSummary,
  type ReserveSessionResult,
  type StudentDashboardBankSummary,
  type StudentProgressBankStats,
  type SyncHydratePayload,
  type TodayAttemptCounts,
  type WritingSubmissionRecord,
  type WithdrawQuestionFlagResult,
} from './repository.ts';
import { selectLatestByFamily } from './repositoryUtils.ts';

const DEFAULT_STUDENT_ID = 'default-student';

declare global {
  var _nswSelectivePgPool: Pool | undefined;
}

export function createPostgresPool(): Pool {
  const pool = new Pool(getPostgresPoolConfig());
  pool.on('error', (err) => {
    console.error('Unexpected error on idle Postgres pool client:', err.message);
  });
  return pool;
}

export function getOrCreatePgPool(): Pool {
  if (!global._nswSelectivePgPool) {
    global._nswSelectivePgPool = createPostgresPool();
  }
  return global._nswSelectivePgPool;
}

type ManifestImportResult = Awaited<ReturnType<AppRepository['importManifest']>> & { replayed: boolean };
const schemaReadyByPool = new WeakMap<Pool, Promise<void>>();
const bankCacheByPool = new WeakMap<Pool, QuestionBankCache>();
// Bump with the newest object created by runSchemaInit so cold starts skip the DDL transaction.
const SCHEMA_MARKER = 'flashcard_review_logs_owner_time_idx';

type ActiveConfigRow = { configVersionId: string; versionNumber: number; config: LearningConfig };
/** Process-local active config per pool; short TTL bounds cross-instance staleness, local writes clear it. */
const ACTIVE_CONFIG_TTL_MS = 45_000;
const activeConfigCacheByPool = new WeakMap<Pool, { value: ActiveConfigRow; expiresAtMs: number }>();

function manifestBatchId(manifest: object): string {
  const canonical = JSON.stringify(manifest, (key, value: unknown) => {
    if (key === 'evidenceRevision') return undefined;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
  return `batch_pg_${crypto.createHash('sha256').update(canonical).digest('hex')}`;
}

function manifestImportResult(batch: ImportBatchRecord, replayed: boolean): ManifestImportResult {
  return {
    imported: batch.newQuestionIds.length,
    versionBumped: batch.versionBumpedQuestionIds.length,
    skipped: batch.skippedQuestionIds.length,
    batch,
    replayed,
  };
}

export class PostgresRepository implements AppRepository {
  readonly backendName = 'postgres' as const;

  private readonly bank: QuestionBankCache;

  constructor(private readonly pool: Pool = getOrCreatePgPool()) {
    let bank = bankCacheByPool.get(pool);
    if (!bank) {
      bank = new QuestionBankCache(pool);
      bankCacheByPool.set(pool, bank);
    }
    this.bank = bank;
  }

  /** Drop the process-local bank copy after a local write (other writers are caught by the fingerprint). */
  private invalidateBank(): void {
    this.bank.invalidate();
  }

  /** Drop the cached active learning config (call after any write to admin_config_versions). */
  invalidateConfigCache(): void {
    activeConfigCacheByPool.delete(this.pool);
  }

  async ensureSchema(): Promise<void> {
    let schemaReady = schemaReadyByPool.get(this.pool);
    if (!schemaReady) {
      schemaReady = this.runSchemaInit().catch((err) => {
        schemaReadyByPool.delete(this.pool);
        throw err;
      });
      schemaReadyByPool.set(this.pool, schemaReady);
    }
    await schemaReady;
  }

  private async transaction<T>(
    work: (client: PoolClient) => Promise<T>,
    begin = 'BEGIN ISOLATION LEVEL READ COMMITTED'
  ): Promise<T> {
    const client = await this.pool.connect();
    let discardClient = false;
    try {
      await client.query(begin);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }

  private async runSchemaInit(): Promise<void> {
    const ddl = `
      CREATE TABLE IF NOT EXISTS users (
        uid TEXT PRIMARY KEY,
        role TEXT NOT NULL DEFAULT 'student',
        display_name TEXT NOT NULL,
        email TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS stimuli (
        stimulus_id TEXT PRIMARY KEY,
        stimulus_family_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        content_hash TEXT,
        section TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS questions (
        question_id TEXT PRIMARY KEY,
        question_family_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        content_hash TEXT,
        section TEXT NOT NULL,
        format_type TEXT NOT NULL,
        pool_type TEXT NOT NULL,
        qc_status TEXT NOT NULL,
        stimulus_id TEXT,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS import_batches (
        batch_id TEXT PRIMARY KEY,
        batch_label TEXT,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS media_assets (
        asset_id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS admin_config_versions (
        config_version_id TEXT PRIMARY KEY,
        version_number INTEGER NOT NULL,
        notes TEXT,
        config JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL DEFAULT 'default-student',
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
        data JSONB NOT NULL,
        started_at TIMESTAMPTZ NOT NULL,
        completed_at TIMESTAMPTZ
      );
      CREATE TABLE IF NOT EXISTS session_snapshots (
        session_id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        snapshots JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS part_attempts (
        attempt_id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL DEFAULT 'default-student',
        session_id TEXT NOT NULL,
        question_id TEXT NOT NULL,
        part_id TEXT NOT NULL,
        skill_id TEXT NOT NULL,
        is_correct BOOLEAN NOT NULL,
        is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS writing_submissions (
        submission_id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL DEFAULT 'default-student',
        session_id TEXT NOT NULL,
        question_id TEXT NOT NULL,
        data JSONB NOT NULL,
        submitted_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS writing_evaluations (
        evaluation_id TEXT PRIMARY KEY,
        submission_id TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS skill_states (
        student_id TEXT NOT NULL DEFAULT 'default-student',
        skill_id TEXT NOT NULL,
        data JSONB NOT NULL,
        PRIMARY KEY (student_id, skill_id)
      );
      CREATE TABLE IF NOT EXISTS question_memory (
        student_id TEXT NOT NULL DEFAULT 'default-student',
        question_family_id TEXT NOT NULL,
        data JSONB NOT NULL,
        PRIMARY KEY (student_id, question_family_id)
      );
      CREATE TABLE IF NOT EXISTS question_evidence (
        student_id TEXT NOT NULL,
        evidence_key TEXT NOT NULL,
        data JSONB NOT NULL,
        PRIMARY KEY (student_id, evidence_key)
      );
      CREATE TABLE IF NOT EXISTS question_flags (
        flag_id TEXT PRIMARY KEY,
        question_id TEXT NOT NULL,
        status TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS daily_focus_plans (
        student_id TEXT NOT NULL,
        plan_date TEXT NOT NULL,
        data JSONB NOT NULL,
        PRIMARY KEY (student_id, plan_date)
      );
      CREATE TABLE IF NOT EXISTS benchmark_reports (
        session_id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL DEFAULT 'default-student',
        completed_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS learner_preferences (
        student_id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS flashcard_decks (
        owner_id TEXT NOT NULL,
        deck_id TEXT NOT NULL,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        archived BOOLEAN NOT NULL DEFAULT FALSE,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (owner_id, deck_id)
      );
      CREATE TABLE IF NOT EXISTS flashcard_cards (
        owner_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        deck_id TEXT NOT NULL,
        suspended BOOLEAN NOT NULL DEFAULT FALSE,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (owner_id, card_id)
      );
      CREATE TABLE IF NOT EXISTS flashcard_states (
        owner_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        state TEXT NOT NULL,
        due_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (owner_id, card_id)
      );
      CREATE TABLE IF NOT EXISTS flashcard_review_logs (
        log_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        rating INTEGER NOT NULL,
        reviewed_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS questions_family_version_idx ON questions (question_family_id, version DESC);
      CREATE INDEX IF NOT EXISTS sessions_student_started_idx ON sessions (student_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS part_attempts_student_created_idx ON part_attempts (student_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS writing_submissions_student_idx ON writing_submissions (student_id);
      CREATE INDEX IF NOT EXISTS writing_evaluations_submission_idx ON writing_evaluations (submission_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS questions_status_pool_section_idx ON questions (qc_status, pool_type, section);
      CREATE INDEX IF NOT EXISTS questions_stimulus_idx ON questions (stimulus_id);
      CREATE INDEX IF NOT EXISTS questions_batch_idx ON questions ((data->>'batchId'));
      CREATE INDEX IF NOT EXISTS question_flags_status_idx ON question_flags (status);
      CREATE INDEX IF NOT EXISTS sessions_student_status_idx ON sessions (student_id, status, is_sandbox, started_at DESC);
      CREATE INDEX IF NOT EXISTS benchmark_reports_student_completed_idx ON benchmark_reports (student_id, completed_at DESC);
      CREATE INDEX IF NOT EXISTS question_flags_student_idx ON question_flags ((data->>'studentId'), created_at DESC);
      CREATE INDEX IF NOT EXISTS flashcard_cards_owner_deck_idx ON flashcard_cards (owner_id, deck_id, suspended);
      CREATE INDEX IF NOT EXISTS flashcard_states_owner_due_idx ON flashcard_states (owner_id, state, due_at);
      CREATE INDEX IF NOT EXISTS flashcard_review_logs_owner_time_idx ON flashcard_review_logs (owner_id, reviewed_at DESC);
    `;
    try {
      const ready = await this.pool.query<{ ready: boolean }>('SELECT to_regclass($1) IS NOT NULL AS ready', [SCHEMA_MARKER]);
      if (ready.rows[0]?.ready) return;
      await this.transaction(async (client) => {
        // IF NOT EXISTS alone can race with DDL from another cold function instance.
        await client.query("SELECT pg_advisory_xact_lock(hashtext('selective_lab_schema'), hashtext(current_schema()))");
        await client.query(ddl);
        await client.query(
          `INSERT INTO admin_config_versions (config_version_id, version_number, notes, config)
           SELECT $1, $2, $3, $4 WHERE NOT EXISTS (SELECT 1 FROM admin_config_versions)
           ON CONFLICT (config_version_id) DO NOTHING`,
          ['cfg_v1', 1, 'Default Selective Lab Learning Config', JSON.stringify(DEFAULT_LEARNING_CONFIG)]
        );
      });
    } catch (error) {
      console.error('Database schema initialization failed:', error);
      throw new Error('Database initialization failed. Please try again later.', { cause: error });
    }
  }

  async initAndSeedIfEmpty(seedManifest: BankImportManifest): Promise<void> {
    await this.ensureSchema();
    const seeded = await this.pool.query<{ seeded: boolean }>('SELECT EXISTS (SELECT 1 FROM questions) AS seeded');
    if (seeded.rows[0]?.seeded) return;
    this.invalidateBank();
    await this.transaction(async (client) => {
      await this.lockQuestionBank(client);
      const existing = await client.query('SELECT 1 FROM questions LIMIT 1');
      if (existing.rows.length === 0) {
        const batchId = manifestBatchId(seedManifest);
        if (!(await this.findManifestImport(client, batchId))) {
          await this.writeManifest(client, seedManifest, 'system_seed', batchId);
        }
      }
    });
  }

  async upsertUserFromAuth(input: {
    uid: string;
    email: string;
    displayName?: string;
    isBootstrappedAdmin: boolean;
  }): Promise<{ role: 'student' | 'admin' }> {
    await this.ensureSchema();
    return upsertUserRow(this.pool, input);
  }

  async isUserAdmin(uid: string): Promise<boolean> {
    await this.ensureSchema();
    return queryIsUserAdmin(this.pool, uid);
  }

  async listUsers(): Promise<LearnerAccountRecord[]> {
    await this.ensureSchema();
    return queryListUsers(this.pool);
  }

  async getProgressCounts(studentId: string): Promise<ProgressCountsResponse> {
    await this.ensureSchema();
    return queryProgressCounts(this.pool, studentId);
  }

  async resetStudentProgress(studentId: string): Promise<ProgressResetResponse> {
    await this.ensureSchema();
    return this.transaction(async (client) => {
      await this.lockStudentProgress(client, studentId);
      return resetStudentProgressRows(client, studentId);
    });
  }

  async getLearnerPreferences(studentId: string): Promise<LearnerPreferences | null> {
    await this.ensureSchema();
    return queryLearnerPreferences(this.pool, studentId || DEFAULT_STUDENT_ID);
  }

  async saveLearnerPreferences(studentId: string, prefs: LearnerPreferences): Promise<LearnerPreferences> {
    await this.ensureSchema();
    return upsertLearnerPreferencesRow(this.pool, studentId || DEFAULT_STUDENT_ID, prefs);
  }

  async deleteLearnerPreferences(studentId: string): Promise<void> {
    await this.ensureSchema();
    await deleteLearnerPreferencesRow(this.pool, studentId || DEFAULT_STUDENT_ID);
  }

  async deleteUserAccount(studentId: string): Promise<AccountDeleteResponse> {
    await this.ensureSchema();
    const sid = studentId || DEFAULT_STUDENT_ID;
    return this.transaction(async (client) => {
      await this.lockStudentProgress(client, sid);
      return deleteUserAccountRows(client, sid);
    });
  }

  async hydrateSyncData(studentId: string, payload: SyncHydratePayload): Promise<void> {
    try {
      await this.hydrateSyncDataImpl(studentId, payload);
    } finally {
      this.invalidateBank();
      this.invalidateConfigCache();
    }
  }

  private async hydrateSyncDataImpl(studentId: string, payload: SyncHydratePayload): Promise<void> {
    await this.ensureSchema();
    const uid = studentId || DEFAULT_STUDENT_ID;
    for (const s of payload.stimuli || []) {
      if (!s?.stimulusId) continue;
      await this.pool.query(
        `INSERT INTO stimuli (stimulus_id, stimulus_family_id, version, content_hash, section, data)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (stimulus_id) DO NOTHING`,
        [s.stimulusId, s.stimulusFamilyId, s.version, s.contentHash || null, s.section, JSON.stringify(s)]
      );
    }

    for (const q of payload.questions || []) {
      if (!q?.questionId) continue;
      await this.pool.query(
        `INSERT INTO questions (question_id, question_family_id, version, content_hash, section, format_type, pool_type, qc_status, stimulus_id, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (question_id) DO NOTHING`,
        [
          q.questionId,
          q.questionFamilyId,
          q.version,
          q.contentHash || null,
          q.section,
          q.formatType,
          q.poolType,
          q.qcStatus,
          q.stimulusId || null,
          JSON.stringify(q),
        ]
      );
    }

    for (const ov of payload.questionOverrides || []) {
      if (ov.qcStatus) await this.updateQuestionStatus(ov.questionId, ov.qcStatus).catch(() => {});
      if (ov.visual) await this.updateQuestionVisual(ov.questionId, ov.visual).catch(() => {});
    }

    for (const cfg of payload.configVersions || []) {
      if (!cfg?.configVersionId) continue;
      await this.pool.query(
        `INSERT INTO admin_config_versions (config_version_id, version_number, notes, config, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (config_version_id) DO NOTHING`,
        [cfg.configVersionId, cfg.versionNumber, cfg.notes || null, JSON.stringify(cfg.config), cfg.createdAt || new Date().toISOString()]
      );
    }

    for (const s of payload.sessions || []) {
      if (!s?.sessionId) continue;
      const stamped = { ...s, studentId: uid };
      await this.pool.query(
        `INSERT INTO sessions (session_id, student_id, mode, status, is_sandbox, data, started_at, completed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (session_id) DO NOTHING`,
        [s.sessionId, uid, s.mode, s.status, Boolean(s.isSandbox), JSON.stringify(stamped), s.startedAt, s.completedAt || null]
      );
    }

    for (const a of payload.attempts || []) {
      if (!a?.attemptId) continue;
      const tagged = { ...a, studentId: uid, isLegacy: a.evidenceRevision ? Boolean(a.isLegacy) : true };
      await this.pool.query(
        `INSERT INTO part_attempts (attempt_id, student_id, session_id, question_id, part_id, skill_id, is_correct, is_sandbox, data, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (attempt_id) DO NOTHING`,
        [a.attemptId, uid, a.sessionId, a.questionId, a.partId, a.skillId, a.isCorrect, Boolean(a.isSandbox), JSON.stringify(tagged), a.createdAt]
      );
    }

    if (payload.skillStates?.length) await this.upsertSkillStates(payload.skillStates, uid);
    if (payload.questionMemory?.length) await this.upsertQuestionMemory(payload.questionMemory, uid);

    for (const sub of payload.writingSubmissions || []) {
      if (!sub?.submissionId) continue;
      const { evaluations: _ev, ...rest } = sub;
      await this.pool.query(
        `INSERT INTO writing_submissions (submission_id, student_id, session_id, question_id, data, submitted_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (submission_id) DO NOTHING`,
        [sub.submissionId, uid, sub.sessionId, sub.questionId, JSON.stringify({ ...rest, studentId: uid }), sub.submittedAt]
      );
      for (const ev of sub.evaluations || []) {
        if (!ev?.evaluationId) continue;
        await this.pool.query(
          `INSERT INTO writing_evaluations (evaluation_id, submission_id, data, created_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (evaluation_id) DO NOTHING`,
          [ev.evaluationId, ev.submissionId, JSON.stringify(ev), ev.createdAt]
        );
      }
    }

    for (const fl of payload.flags || []) {
      if (!fl?.flagId) continue;
      await this.pool.query(
        `INSERT INTO question_flags (flag_id, question_id, status, data, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (flag_id) DO NOTHING`,
        [fl.flagId, fl.questionId, fl.status, JSON.stringify(fl), fl.createdAt]
      );
    }
  }

  async listQuestions(filter?: {
    section?: string;
    poolType?: string;
    qcStatus?: string;
    includeHistorical?: boolean;
  }): Promise<QuestionItem[]> {
    await this.ensureSchema();
    const hasNarrowFilter = Boolean(filter?.section || filter?.poolType || filter?.qcStatus);
    if (hasNarrowFilter && !this.bank.hasWarmSnapshot()) {
      const params: unknown[] = [];
      const where: string[] = [];
      if (filter?.section) {
        params.push(filter.section);
        where.push(`section = $${params.length}`);
      }
      if (filter?.poolType) {
        params.push(filter.poolType);
        where.push(`pool_type = $${params.length}`);
      }
      if (filter?.qcStatus) {
        params.push(filter.qcStatus);
        where.push(`qc_status = $${params.length}`);
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const sql = filter?.includeHistorical
        ? `SELECT data FROM questions ${whereSql}`
        : `WITH latest AS (SELECT DISTINCT ON (question_family_id) section, pool_type, qc_status, data FROM questions ORDER BY question_family_id, version DESC)
           SELECT data FROM latest ${whereSql}`;
      const { rows } = await this.pool.query<{ data: QuestionItem }>(sql, params);
      return rows.map((r) => deepFreeze(r.data));
    }
    const bank = await this.bank.get();
    const base = filter?.includeHistorical ? bank.all : bank.latest;
    return base.filter((q) => {
      if (filter?.section && q.section !== filter.section) return false;
      if (filter?.poolType && q.poolType !== filter.poolType) return false;
      if (filter?.qcStatus && q.qcStatus !== filter.qcStatus) return false;
      return true;
    });
  }

  async listQuestionsByIds(questionIds: string[]): Promise<QuestionItem[]> {
    await this.ensureSchema();
    const unique = Array.from(new Set(questionIds.filter(Boolean)));
    if (unique.length === 0) return [];
    const warm = this.bank.hasWarmSnapshot() ? await this.bank.peek() : null;
    if (warm) {
      return unique.map((id) => warm.byId.get(id)).filter((q): q is QuestionItem => Boolean(q));
    }
    const { rows } = await this.pool.query<{ data: QuestionItem }>(
      'SELECT data FROM questions WHERE question_id = ANY($1::text[])',
      [unique]
    );
    return rows.map((r) => deepFreeze(r.data));
  }

  async getPromptTitlesByQuestionId(questionIds: string[]): Promise<Map<string, string>> {
    if (!questionIds.length) return new Map();
    await this.ensureSchema();
    const { rows } = await this.pool.query<{ question_id: string; title: string | null }>(
      `SELECT q.question_id, s.data->>'title' AS title
       FROM questions q JOIN stimuli s ON s.stimulus_id = q.stimulus_id
       WHERE q.question_id = ANY($1::text[])`,
      [questionIds]
    );
    const titles = new Map<string, string>();
    for (const row of rows) {
      const title = row.title?.trim();
      if (title) titles.set(row.question_id, title);
    }
    return titles;
  }

  async listQuestionsByFamilies(familyIds: string[], questionIds: string[] = []): Promise<QuestionItem[]> {
    await this.ensureSchema();
    const fams = Array.from(new Set(familyIds.filter(Boolean)));
    const qids = Array.from(new Set(questionIds.filter(Boolean)));
    if (fams.length === 0 && qids.length === 0) return [];
    const { rows } = await this.pool.query<{ data: QuestionItem }>(
      'SELECT data FROM questions WHERE question_family_id = ANY($1::text[]) OR question_id = ANY($2::text[])',
      [fams, qids]
    );
    return rows.map((r) => deepFreeze(r.data));
  }

  async listSelectionQuestions(filter?: {
    section?: string;
    poolType?: string;
    qcStatus?: string;
    batchId?: string;
    batchTag?: string;
    includeHistorical?: boolean;
  }): Promise<QuestionSelectionItem[]> {
    await this.ensureSchema();
    // Only bypass the slim ~110 KB selection cache for historical rows or narrow batch queries when cold.
    // Standard student practice/section filters warm and reuse the in-memory selection snapshot!
    const hasNarrowBatchPushdown = Boolean(filter?.batchId || filter?.batchTag);
    if (filter?.includeHistorical || (hasNarrowBatchPushdown && !this.bank.hasWarmSelection())) {
      return queryFilteredSelection(this.pool, filter || {});
    }
    const latest = await this.bank.getLatestSelection();
    if (!filter?.section && !filter?.poolType && !filter?.qcStatus && !filter?.batchId && !filter?.batchTag) {
      return [...latest];
    }
    return latest.filter((q) => {
      if (filter.section && q.section !== filter.section) return false;
      if (filter.poolType && q.poolType !== filter.poolType) return false;
      if (filter.qcStatus && q.qcStatus !== filter.qcStatus) return false;
      if (filter.batchId && q.batchId !== filter.batchId) return false;
      if (filter.batchTag) {
        const ref = q.provenance?.sourceReference ?? '';
        const tag = q.questionId.includes('_pt1_') || ref.includes('PT1')
          ? 'PT1'
          : q.questionId.includes('_pt2_') || ref.includes('PT2')
            ? 'PT2'
            : q.questionId.includes('_pt3_') || ref.includes('PT3')
              ? 'PT3'
              : q.questionId.startsWith('q_read_') ||
                  q.questionId.startsWith('q_math_') ||
                  q.questionId.startsWith('q_think_') ||
                  q.questionId.startsWith('q_writ_')
                ? 'SMOKE'
                : 'CUSTOM';
        if (tag !== filter.batchTag) return false;
      }
      return true;
    });
  }

  async listQuestionMeta(filter?: { qcStatus?: string }): Promise<QuestionMeta[]> {
    await this.ensureSchema();
    const latest = await this.bank.getLatestMeta();
    return latest.filter((q) => !filter?.qcStatus || q.qcStatus === filter.qcStatus);
  }

  async listQuestionsPaginated(params?: QuestionQueryParams): Promise<QuestionQueryResult> {
    await this.ensureSchema();
    const batches = params?.includeSummary === false ? Promise.resolve([]) : this.listImportBatchSummaries();
    return queryQuestionsPaginatedSql(this.pool, params || {}, batches);
  }

  async listQuestionVersions(questionFamilyId: string): Promise<QuestionVersionSummary[]> {
    await this.ensureSchema();
    const { rows } = await this.pool.query<{ question: QuestionItem; stimulus: StimulusGroup | null }>(
      `SELECT q.data AS question, s.data AS stimulus FROM questions q
       LEFT JOIN stimuli s ON s.stimulus_id = q.stimulus_id
       WHERE q.question_family_id = $1 ORDER BY q.version DESC`,
      [questionFamilyId]
    );
    return rows.map(({ question, stimulus }) => ({ question, stimulus: stimulus ?? undefined }));
  }

  async listStimuliByIds(stimulusIds: string[]): Promise<Record<string, StimulusGroup>> {
    await this.ensureSchema();
    const unique = Array.from(new Set(stimulusIds.filter(Boolean)));
    if (unique.length === 0) return {};
    const warm = await this.bank.peek();
    if (warm) {
      const out: Record<string, StimulusGroup> = {};
      for (const id of unique) if (warm.stimuliById[id]) out[id] = warm.stimuliById[id];
      return out;
    }
    const { rows } = await this.pool.query('SELECT stimulus_id, data FROM stimuli WHERE stimulus_id = ANY($1)', [
      unique,
    ]);
    const out: Record<string, StimulusGroup> = {};
    for (const r of rows) out[r.stimulus_id] = r.data as StimulusGroup;
    return out;
  }

  async getQuestionWithStimulus(
    questionId: string
  ): Promise<{ question: QuestionItem; stimulus?: StimulusGroup } | null> {
    await this.ensureSchema();
    const warm = await this.bank.peek();
    if (warm) {
      const question = warm.byId.get(questionId);
      if (!question) return null;
      return { question, stimulus: question.stimulusId ? warm.stimuliById[question.stimulusId] : undefined };
    }
    const { rows: [row] } = await this.pool.query<{ question: QuestionItem; stimulus: StimulusGroup | null }>(
      `SELECT q.data AS question, s.data AS stimulus FROM questions q
       LEFT JOIN stimuli s ON s.stimulus_id = q.stimulus_id WHERE q.question_id = $1`,
      [questionId]
    );
    return row ? { question: row.question, stimulus: row.stimulus ?? undefined } : null;
  }

  async importManifest(
    manifest: BankImportManifest,
    importedBy = 'admin'
  ): Promise<ManifestImportResult> {
    await this.ensureSchema();
    const batchId = manifestBatchId(manifest);
    try {
      return await this.transaction(async (client) => {
        await this.lockQuestionBank(client);
        return (await this.findManifestImport(client, batchId)) ??
          this.writeManifest(client, manifest, importedBy, batchId);
      });
    } finally {
      this.invalidateBank();
    }
  }

  async validateAndImportManifest(raw: unknown, importedBy: string, options: { dryRun: boolean }) {
    if (!options.dryRun) await this.ensureSchema();
    // Key direct imports to the submitted JSON. Re-validating it against a changed
    // stimulus could otherwise produce a different normalized question for a retry.
    const batchId = raw && typeof raw === 'object' && !Array.isArray(raw) ? manifestBatchId(raw) : null;
    return this.transaction(async (client) => {
      if (!options.dryRun) await this.lockQuestionBank(client);
      const hasBatchesTable = !options.dryRun ||
        (await client.query("SELECT to_regclass('import_batches') AS batches")).rows[0].batches !== null;
      const previous = batchId && hasBatchesTable ? await this.findManifestImport(client, batchId) : null;
      if (previous) {
        const { batch } = previous;
        return {
          report: {
            valid: true,
            batchLabel: batch.batchLabel,
            stimuliCount: batch.stimuliCount,
            questionsCount: batch.questionsCount,
            newQuestions: 0,
            unchangedQuestions: batch.questionsCount,
            versionBumpedQuestions: 0,
            errors: [],
            warnings: [],
          },
          result: options.dryRun ? null : previous,
          replayed: true,
        };
      }
      const { questions, stimuliById } = await this.readQuestionBankForManifest(client, raw, options.dryRun);
      const { manifest, report } = validateAndDryRunManifest(raw, questions, Object.fromEntries(stimuliById));
      const result = batchId && manifest && report.valid && !options.dryRun
        ? await this.writeManifest(client, manifest, importedBy, batchId, { questions, stimuliById })
        : null;
      return { report, result, replayed: false };
    }, options.dryRun ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : undefined).finally(() => {
      if (!options.dryRun) this.invalidateBank();
    });
  }

  private async lockQuestionBank(client: PoolClient): Promise<void> {
    // Serialize version assignment with imports and other bank writers, even when the bank is empty.
    await client.query('LOCK TABLE stimuli, questions IN SHARE ROW EXCLUSIVE MODE');
  }

  private async readQuestionBankForManifest(client: PoolClient, raw: unknown, allowUninitialized = false) {
    if (allowUninitialized) {
      const { rows } = await client.query("SELECT to_regclass('questions') AS questions");
      if (!rows[0].questions) {
        return { questions: [], stimuliById: new Map<string, StimulusGroup>() };
      }
    }
    const stimIds = new Set<string>();
    const questionIds = new Set<string>();
    const familyIds = new Set<string>();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const m = raw as { stimuli?: unknown[]; questions?: unknown[] };
      if (Array.isArray(m.stimuli)) {
        for (const s of m.stimuli) {
          const sid = (s as { stimulusId?: unknown })?.stimulusId;
          if (typeof sid === 'string' && sid.trim()) stimIds.add(sid);
        }
      }
      if (Array.isArray(m.questions)) {
        for (const q of m.questions) {
          const obj = q as { questionId?: unknown; questionFamilyId?: unknown; stimulusId?: unknown };
          if (typeof obj?.questionId === 'string' && obj.questionId.trim()) {
            questionIds.add(obj.questionId);
            const fam =
              typeof obj.questionFamilyId === 'string' && obj.questionFamilyId.trim()
                ? obj.questionFamilyId
                : obj.questionId.replace(/_v\d+$/, '');
            familyIds.add(fam);
          } else if (typeof obj?.questionFamilyId === 'string' && obj.questionFamilyId.trim()) {
            familyIds.add(obj.questionFamilyId);
          }
          if (typeof obj?.stimulusId === 'string' && obj.stimulusId.trim()) {
            stimIds.add(obj.stimulusId);
          }
        }
      }
    }
    const [stimuli, questions] = await Promise.all([
      stimIds.size > 0
        ? client.query<{ stimulus_id: string; data: StimulusGroup }>(
            'SELECT stimulus_id, data FROM stimuli WHERE stimulus_id = ANY($1::text[])',
            [Array.from(stimIds)]
          )
        : Promise.resolve({ rows: [] as { stimulus_id: string; data: StimulusGroup }[] }),
      familyIds.size > 0 || questionIds.size > 0
        ? client.query<{ data: QuestionItem }>(
            'SELECT data FROM questions WHERE question_family_id = ANY($1::text[]) OR question_id = ANY($2::text[])',
            [Array.from(familyIds), Array.from(questionIds)]
          )
        : Promise.resolve({ rows: [] as { data: QuestionItem }[] }),
    ]);
    return {
      questions: questions.rows.map((row) => row.data),
      stimuliById: new Map(stimuli.rows.map((row) => [row.stimulus_id, row.data])),
    };
  }

  private async findManifestImport(client: PoolClient, batchId: string): Promise<ManifestImportResult | null> {
    const previous = await client.query<{ data: ImportBatchRecord }>(
      'SELECT data FROM import_batches WHERE batch_id = $1',
      [batchId]
    );
    return previous.rows[0] ? manifestImportResult(previous.rows[0].data, true) : null;
  }

  private async writeManifest(
    client: PoolClient,
    manifest: BankImportManifest,
    importedBy: string,
    batchId: string,
    bank?: Awaited<ReturnType<PostgresRepository['readQuestionBankForManifest']>>
  ): Promise<ManifestImportResult> {
    const nowIso = new Date().toISOString();
    const newQuestionIds: string[] = [];
    const versionBumpedQuestionIds: string[] = [];
    const skippedQuestionIds: string[] = [];
    const { questions, stimuliById } = bank ?? await this.readQuestionBankForManifest(client, manifest);
    const stimulusWrites: StimulusGroup[] = [];
    for (const s of manifest.stimuli || []) {
      const hash =
        s.contentHash ||
        computeCanonicalHash({
          title: s.title,
          preamble: s.preamble,
          mainTextMarkdown: s.mainTextMarkdown,
          extracts: s.extracts,
          visual: s.visual,
        });
      const payload: StimulusGroup = {
        ...s,
        contentHash: hash,
        batchId: s.batchId || batchId,
        createdAtIso: stimuliById.get(s.stimulusId)?.createdAtIso || s.createdAtIso || nowIso,
        updatedAtIso: nowIso,
      };
      stimuliById.set(s.stimulusId, payload);
      stimulusWrites.push(payload);
    }

    const latestByFamily = new Map(selectLatestByFamily(questions).map((q) => [q.questionFamilyId, q]));
    const existingIds = new Set(questions.map((q) => q.questionId));
    const questionWrites: QuestionItem[] = [];
    for (const rawQ of manifest.questions || []) {
      const q = structuredClone(rawQ);
      if (!q.poolType) q.poolType = manifest.defaultPoolType;
      if (!q.qcStatus) q.qcStatus = manifest.defaultQcStatus;
      q.contentHash ||=
        computeCanonicalHash({ parts: q.parts, stemPrefix: q.stemPrefix, visual: q.visual, writingSpec: q.writingSpec });
      const stim = q.stimulusId ? stimuliById.get(q.stimulusId) : undefined;

      const existing = latestByFamily.get(q.questionFamilyId);
      if (existing && existing.contentHash === q.contentHash && existing.version === q.version && existing.questionId === q.questionId) {
        skippedQuestionIds.push(q.questionId);
        continue;
      }
      if (existing) {
        const nextVersion = Math.max(existing.version + 1, q.version);
        if (nextVersion !== q.version || existingIds.has(q.questionId)) {
          q.questionId = `${q.questionFamilyId}_v${nextVersion}`;
        }
        q.version = nextVersion;
        q.createdAtIso = nowIso;
        q.evidenceRevision = computeEvidenceRevision(q, stim);
        versionBumpedQuestionIds.push(q.questionId);
      } else {
        q.createdAtIso ||= nowIso;
        q.evidenceRevision ||= computeEvidenceRevision(q, stim);
        newQuestionIds.push(q.questionId);
      }
      q.batchId ||= batchId;
      q.batchLabel ||= manifest.batchLabel;
      q.updatedAtIso = nowIso;
      latestByFamily.set(q.questionFamilyId, q);
      existingIds.add(q.questionId);
      questionWrites.push(q);
    }

    if (stimulusWrites.length) {
      await client.query(
        `INSERT INTO stimuli (stimulus_id, stimulus_family_id, version, content_hash, section, data)
         SELECT data->>'stimulusId', data->>'stimulusFamilyId', (data->>'version')::int,
                data->>'contentHash', data->>'section', data
         FROM jsonb_array_elements($1::jsonb) AS item(data)
         ON CONFLICT (stimulus_id) DO UPDATE SET
           stimulus_family_id = EXCLUDED.stimulus_family_id, version = EXCLUDED.version,
           content_hash = EXCLUDED.content_hash, section = EXCLUDED.section, data = EXCLUDED.data`,
        [JSON.stringify(stimulusWrites)]
      );
    }
    if (questionWrites.length) {
      await client.query(
        `INSERT INTO questions (question_id, question_family_id, version, content_hash, section, format_type, pool_type, qc_status, stimulus_id, data)
         SELECT data->>'questionId', data->>'questionFamilyId', (data->>'version')::int, data->>'contentHash',
                data->>'section', data->>'formatType', data->>'poolType', data->>'qcStatus', NULLIF(data->>'stimulusId', ''), data
         FROM jsonb_array_elements($1::jsonb) AS item(data)`,
        [JSON.stringify(questionWrites)]
      );
    }

    const batch: ImportBatchRecord = {
      batchId,
      batchLabel: manifest.batchLabel,
      createdAtIso: nowIso,
      importedBy,
      stimuliCount: (manifest.stimuli || []).length,
      questionsCount: (manifest.questions || []).length,
      newQuestionIds,
      versionBumpedQuestionIds,
      skippedQuestionIds,
    };
    await client.query(
      'INSERT INTO import_batches (batch_id, batch_label, data, created_at) VALUES ($1, $2, $3, $4)',
      [batch.batchId, batch.batchLabel || null, JSON.stringify(batch), nowIso]
    );

    return manifestImportResult(batch, false);
  }

  async listImportBatches(): Promise<ImportBatchRecord[]> {
    await this.ensureSchema();
    const { rows } = await this.pool.query('SELECT data FROM import_batches ORDER BY created_at DESC');
    return rows.map((r) => r.data as ImportBatchRecord);
  }

  async listImportBatchSummaries(): Promise<ImportBatchSummary[]> {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      `SELECT data - 'newQuestionIds' - 'versionBumpedQuestionIds' - 'skippedQuestionIds' AS data
       FROM import_batches ORDER BY created_at DESC`
    );
    return rows.map((r) => r.data as ImportBatchSummary);
  }

  async getImportBatch(batchId: string): Promise<ImportBatchRecord | null> {
    await this.ensureSchema();
    const { rows } = await this.pool.query('SELECT data FROM import_batches WHERE batch_id = $1', [batchId]);
    return rows.length ? (rows[0].data as ImportBatchRecord) : null;
  }

  async updateQuestionStatus(questionId: string, qcStatus: QuestionItem['qcStatus']): Promise<void> {
    await this.ensureSchema();
    const { rowCount } = await this.pool.query(
      `UPDATE questions SET qc_status = $2, data = data || $3::jsonb WHERE question_id = $1`,
      [questionId, qcStatus, JSON.stringify({ qcStatus, updatedAtIso: new Date().toISOString() })]
    );
    this.invalidateBank();
    if (!rowCount) throw new NotFoundError(`Question ${questionId} not found.`);
  }

  async bulkUpdateQuestionStatus(questionIds: string[], qcStatus: QuestionItem['qcStatus']): Promise<number> {
    await this.ensureSchema();
    const unique = Array.from(new Set(questionIds.filter(Boolean)));
    if (unique.length === 0) return 0;
    const { rowCount } = await this.pool.query(
      `UPDATE questions SET qc_status = $2, data = data || $3::jsonb WHERE question_id = ANY($1::text[])`,
      [unique, qcStatus, JSON.stringify({ qcStatus, updatedAtIso: new Date().toISOString() })]
    );
    this.invalidateBank();
    return rowCount ?? 0;
  }

  async getAdminBankStatusSummary(): Promise<AdminBankStatusSummary> {
    await this.ensureSchema();
    return queryAdminBankStatusSummary(this.pool);
  }

  async getStudentDashboardBankSummary(
    studentId: string,
    autoRetireMastered: boolean
  ): Promise<StudentDashboardBankSummary> {
    await this.ensureSchema();
    return queryStudentDashboardBankSummary(this.pool, studentId, autoRetireMastered);
  }

  async getTodayAttemptCounts(studentId: string, datePrefix: string): Promise<TodayAttemptCounts> {
    await this.ensureSchema();
    return queryTodayAttemptCounts(this.pool, studentId, datePrefix);
  }

  async getBenchmarkUnlockProgress(
    studentId: string,
    sinceIso: string
  ): Promise<{ correctPracticeAnswers: number }> {
    await this.ensureSchema();
    return queryBenchmarkUnlockProgress(this.pool, studentId, sinceIso);
  }

  async getStudentProgressStats(input: {
    studentId: string;
    writingSubmissionsCount: number;
    writingEvaluatedCount: number;
    policyVersion?: string;
  }): Promise<StudentProgressBankStats> {
    await this.ensureSchema();
    return queryStudentProgressStats(this.pool, input);
  }

  async getPoolHealthByLearner(studentIds: string[], dailyQuestionTarget: number) {
    await this.ensureSchema();
    return queryPoolHealthByLearner(this.pool, studentIds, dailyQuestionTarget);
  }

  async getBatchSummaries(studentId: string | null) {
    await this.ensureSchema();
    const batches = await this.listImportBatchSummaries();
    return queryBatchSummaries(this.pool, studentId, batches);
  }

  async deleteQuestions(questionIds: string[]): Promise<number> {
    await this.ensureSchema();
    const { rowCount } = await this.pool.query('DELETE FROM questions WHERE question_id = ANY($1::text[])', [questionIds]);
    this.invalidateBank();
    return rowCount ?? 0;
  }

  async updateQuestionVisual(questionId: string, visual: VisualSpec): Promise<void> {
    const bankItem = await this.getQuestionWithStimulus(questionId);
    if (!bankItem) throw new NotFoundError(`Question ${questionId} not found.`);
    const { question, stimulus } = bankItem;
    const { rowCount } = await this.pool.query(
      'UPDATE questions SET data = data || $2::jsonb WHERE question_id = $1',
      [questionId, JSON.stringify({
        visual,
        updatedAtIso: new Date().toISOString(),
        evidenceRevision: computeEvidenceRevision({ ...question, visual }, stimulus),
      })]
    );
    this.invalidateBank();
    if (!rowCount) throw new NotFoundError(`Question ${questionId} not found.`);
  }

  async getActiveConfig(): Promise<{ configVersionId: string; versionNumber: number; config: LearningConfig }> {
    const cached = activeConfigCacheByPool.get(this.pool);
    if (cached && cached.expiresAtMs > Date.now()) return structuredClone(cached.value);
    const value = await this.loadActiveConfig();
    activeConfigCacheByPool.set(this.pool, { value: structuredClone(value), expiresAtMs: Date.now() + ACTIVE_CONFIG_TTL_MS });
    return value;
  }

  private async loadActiveConfig(): Promise<ActiveConfigRow> {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      'SELECT config_version_id, version_number, config FROM admin_config_versions ORDER BY version_number DESC LIMIT 1'
    );
    if (rows.length === 0) {
      return { configVersionId: 'cfg_v1', versionNumber: 1, config: structuredClone(DEFAULT_LEARNING_CONFIG) };
    }
    const rawCfg = rows[0].config as LearningConfig;
    return {
      configVersionId: rows[0].config_version_id,
      versionNumber: rows[0].version_number,
      config: {
        ...structuredClone(DEFAULT_LEARNING_CONFIG),
        ...rawCfg,
        sessionDefaults: {
          ...DEFAULT_LEARNING_CONFIG.sessionDefaults,
          ...rawCfg.sessionDefaults,
          dailyQuestionLimitBySection: {
            ...DEFAULT_LEARNING_CONFIG.sessionDefaults.dailyQuestionLimitBySection,
            ...(rawCfg.sessionDefaults?.dailyQuestionLimitBySection || {}),
          },
        },
      },
    };
  }

  async listConfigVersions() {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      'SELECT config_version_id, version_number, notes, created_at, config FROM admin_config_versions ORDER BY version_number DESC'
    );
    return rows.map((r) => ({
      configVersionId: r.config_version_id as string,
      versionNumber: r.version_number as number,
      notes: (r.notes as string) || undefined,
      createdAt: new Date(r.created_at).toISOString(),
      config: r.config as LearningConfig,
    }));
  }

  async saveConfigVersion(
    config: LearningConfig,
    notes?: string
  ): Promise<{ configVersionId: string; versionNumber: number }> {
    await this.ensureSchema();
    return this.transaction(async (client) => {
      await client.query('LOCK TABLE admin_config_versions IN SHARE ROW EXCLUSIVE MODE');
      const { rows } = await client.query('SELECT COALESCE(MAX(version_number), 1) + 1 AS next FROM admin_config_versions');
      const versionNumber = rows[0].next as number;
      const configVersionId = `cfg_v${versionNumber}_${crypto.randomUUID().slice(0, 6)}`;
      await client.query(
        'INSERT INTO admin_config_versions (config_version_id, version_number, notes, config) VALUES ($1, $2, $3, $4)',
        [configVersionId, versionNumber, notes || null, JSON.stringify(config)]
      );
      return { configVersionId, versionNumber };
    }).finally(() => this.invalidateConfigCache());
  }

  async createSession(session: SessionRecord, snapshots: SessionQuestionSnapshot[] = []): Promise<void> {
    await this.ensureSchema();
    const studentId = session.studentId || DEFAULT_STUDENT_ID;
    await this.transaction(async (client) => {
      await this.lockStudentProgress(client, studentId);
      await this.insertSession(client, session, snapshots, studentId);
    });
  }

  private async lockStudentProgress(client: PoolClient, studentId: string): Promise<void> {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('selective_lab_progress'), hashtext($1))", [studentId]);
  }

  private async insertSession(
    client: PoolClient,
    session: SessionRecord,
    snapshots: SessionQuestionSnapshot[],
    studentId: string
  ): Promise<void> {
    const stored: SessionRecord = {
      ...session,
      studentId,
      checkpointRevision: session.checkpointRevision ?? 1,
    };
    await client.query(
      `INSERT INTO sessions (session_id, student_id, mode, status, is_sandbox, data, started_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [stored.sessionId, studentId, stored.mode, stored.status, Boolean(stored.isSandbox), JSON.stringify(stored),
        stored.startedAt, stored.completedAt ?? null]
    );
    if (snapshots.length > 0) {
      await client.query(
        'INSERT INTO session_snapshots (session_id, student_id, snapshots) VALUES ($1, $2, $3) ON CONFLICT (session_id) DO NOTHING',
        [stored.sessionId, studentId, JSON.stringify(snapshots)]
      );
    }
  }

  async reserveAndCreateSession(
    session: SessionRecord,
    snapshots: SessionQuestionSnapshot[] = []
  ): Promise<ReserveSessionResult> {
    await this.ensureSchema();
    const studentId = session.studentId || DEFAULT_STUDENT_ID;
    return this.transaction(async (client) => {
      // A row lock cannot reserve an account that has no session yet.
      await this.lockStudentProgress(client, studentId);
      if (!session.isSandbox) {
        const { rows } = await client.query(
          `SELECT data FROM sessions WHERE student_id = $1 AND status = 'in_progress' AND is_sandbox = FALSE
           ORDER BY started_at DESC LIMIT 1`,
          [studentId]
        );
        if (rows.length > 0) {
          const conflict = rows[0].data as SessionRecord;
          return { created: false, conflictSessionId: conflict.sessionId, conflictSession: conflict };
        }
      }
      await this.insertSession(client, session, snapshots, studentId);
      return { created: true };
    });
  }

  async getSession(sessionId: string, studentId?: string): Promise<SessionRecord | null> {
    await this.ensureSchema();
    const { rows } = await this.pool.query('SELECT data FROM sessions WHERE session_id = $1', [sessionId]);
    if (rows.length === 0) return null;
    const session = rows[0].data as SessionRecord;
    if (studentId && (session.studentId || DEFAULT_STUDENT_ID) !== studentId) return null;
    return session;
  }

  async getSessionSnapshots(studentId: string, sessionId: string): Promise<SessionQuestionSnapshot[]> {
    await this.ensureSchema();
    const { rows } = await this.pool.query<{ snapshots: SessionQuestionSnapshot[] }>(
      'SELECT snapshots FROM session_snapshots WHERE session_id = $1 AND student_id = $2',
      [sessionId, studentId || DEFAULT_STUDENT_ID]
    );
    return rows[0]?.snapshots.sort((a, b) => a.snapshotIndex - b.snapshotIndex) ?? [];
  }

  async saveSessionCheckpoint(
    sessionId: string,
    studentId: string,
    checkpoint: SessionCheckpoint,
    expectedRevision?: number
  ): Promise<CheckpointSaveResult> {
    await this.ensureSchema();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT data FROM sessions WHERE session_id = $1 FOR UPDATE', [sessionId]);
      if (rows.length === 0) throw new NotFoundError('Session not found.');
      const session = rows[0].data as SessionRecord;
      if ((session.studentId || DEFAULT_STUDENT_ID) !== studentId) {
        throw new ForbiddenError('Forbidden: session belongs to another user.');
      }
      if (session.status !== 'in_progress') {
        throw new RevisionConflictError('Session already submitted.', session.checkpointRevision ?? 1, session.checkpoint);
      }
      const currentRev = session.checkpointRevision ?? 1;
      if (expectedRevision !== undefined && expectedRevision !== currentRev) {
        throw new RevisionConflictError(
          `Checkpoint revision conflict: expected v${expectedRevision}, current v${currentRev}.`,
          currentRev,
          session.checkpoint
        );
      }
      const nextRev = currentRev + 1;
      session.checkpoint = checkpoint;
      session.checkpointRevision = nextRev;
      await client.query('UPDATE sessions SET data = $2 WHERE session_id = $1', [sessionId, JSON.stringify(session)]);
      await client.query('COMMIT');
      return { checkpointRevision: nextRev, savedAtIso: new Date().toISOString() };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async updateSessionProgressState(
    sessionId: string,
    studentId: string,
    mutate: (session: SessionRecord) => void,
    expectedRevision?: number
  ): Promise<{ session: SessionRecord; checkpointRevision: number }> {
    await this.ensureSchema();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT data FROM sessions WHERE session_id = $1 FOR UPDATE', [sessionId]);
      if (rows.length === 0) throw new NotFoundError('Session not found.');
      const session = rows[0].data as SessionRecord;
      if ((session.studentId || DEFAULT_STUDENT_ID) !== studentId) {
        throw new ForbiddenError('Forbidden: session belongs to another user.');
      }
      if (session.status !== 'in_progress') {
        throw new RevisionConflictError('Session already submitted.', session.checkpointRevision ?? 1, session.checkpoint);
      }
      const currentRev = session.checkpointRevision ?? 1;
      if (expectedRevision !== undefined && expectedRevision !== currentRev) {
        throw new RevisionConflictError(
          `Checkpoint revision conflict: expected v${expectedRevision}, current v${currentRev}.`,
          currentRev,
          session.checkpoint
        );
      }
      const updated = structuredClone(session);
      mutate(updated);
      const nextRev = currentRev + 1;
      updated.checkpointRevision = nextRev;
      await client.query('UPDATE sessions SET data = $2 WHERE session_id = $1', [sessionId, JSON.stringify(updated)]);
      await client.query('COMMIT');
      return { session: updated, checkpointRevision: nextRev };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async completeSession(
    sessionId: string,
    summary: { correctSlots: number; totalSlots: number; completedAt: string },
    studentId?: string
  ): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `UPDATE sessions SET status = 'submitted', data = data || $2::jsonb, completed_at = $3
       WHERE session_id = $1 AND ($4::text IS NULL OR student_id = $4)`,
      [sessionId, JSON.stringify({ ...summary, status: 'submitted' }), summary.completedAt, studentId]
    );
  }

  async finalizeSessionAtomically(input: FinalizeSessionInput): Promise<FinalizeSessionResult> {
    await this.ensureSchema();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.lockStudentProgress(client, input.studentId);
      const { rows } = await client.query('SELECT data FROM sessions WHERE session_id = $1 FOR UPDATE', [
        input.sessionId,
      ]);
      if (rows.length === 0) throw new NotFoundError('Session not found.');
      const existing = rows[0].data as SessionRecord;
      if ((existing.studentId || DEFAULT_STUDENT_ID) !== input.studentId) {
        throw new ForbiddenError('Forbidden: cannot submit another user session.');
      }
      if (existing.status === 'submitted' && existing.submissionSummary) {
        await client.query('COMMIT');
        return {
          alreadySubmitted: true,
          session: existing,
          submissionSummary: existing.submissionSummary,
        };
      }
      const currentRev = existing.checkpointRevision ?? 1;
      if (input.expectedRevision !== undefined && input.expectedRevision !== currentRev) {
        throw new RevisionConflictError(
          `Session checkpoint revision mismatch (expected ${input.expectedRevision}, current ${currentRev}).`,
          currentRev,
          existing.checkpoint || {
            currentIndex: 0,
            elapsedSec: 0,
            answersByPartId: {},
            flaggedQuestionIds: [],
          }
        );
      }

      if (input.attempts.length > 0) {
        await client.query(
          `INSERT INTO part_attempts (attempt_id, student_id, session_id, question_id, part_id, skill_id, is_correct, is_sandbox, data, created_at)
           SELECT * FROM unnest(
             $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
             $6::text[], $7::boolean[], $8::boolean[], $9::jsonb[], $10::timestamptz[]
           )
           ON CONFLICT (attempt_id) DO NOTHING`,
          [
            input.attempts.map((a) => a.attemptId),
            input.attempts.map(() => input.studentId),
            input.attempts.map((a) => a.sessionId),
            input.attempts.map((a) => a.questionId),
            input.attempts.map((a) => a.partId),
            input.attempts.map((a) => a.skillId),
            input.attempts.map((a) => a.isCorrect),
            input.attempts.map((a) => Boolean(a.isSandbox)),
            input.attempts.map((a) => JSON.stringify({ ...a, studentId: input.studentId })),
            input.attempts.map((a) => a.createdAt),
          ]
        );
      }

      if (input.skillStates.length > 0) {
        await client.query(
          `INSERT INTO skill_states (student_id, skill_id, data)
           SELECT $1, skill_id, data
           FROM unnest($2::text[], $3::jsonb[]) AS t(skill_id, data)
           ON CONFLICT (student_id, skill_id) DO UPDATE SET data = EXCLUDED.data`,
          [
            input.studentId,
            input.skillStates.map((s) => s.skillId),
            input.skillStates.map((s) => JSON.stringify(s)),
          ]
        );
      }

      if (input.questionMemory.length > 0) {
        await client.query(
          `INSERT INTO question_memory (student_id, question_family_id, data)
           SELECT $1, question_family_id, data
           FROM unnest($2::text[], $3::jsonb[]) AS t(question_family_id, data)
           ON CONFLICT (student_id, question_family_id) DO UPDATE SET data = EXCLUDED.data`,
          [
            input.studentId,
            input.questionMemory.map((m) => m.questionFamilyId),
            input.questionMemory.map((m) => JSON.stringify(m)),
          ]
        );
      }

      if (input.evidenceUpdates.length > 0) {
        await client.query(
          `INSERT INTO question_evidence (student_id, evidence_key, data)
           SELECT $1, evidence_key, data
           FROM unnest($2::text[], $3::jsonb[]) AS t(evidence_key, data)
           ON CONFLICT (student_id, evidence_key) DO UPDATE SET data = EXCLUDED.data`,
          [
            input.studentId,
            input.evidenceUpdates.map((ev) => ev.evidenceKey),
            input.evidenceUpdates.map((ev) => JSON.stringify(ev)),
          ]
        );
      }

      if (input.writingSubmissions.length > 0) {
        await client.query(
          `INSERT INTO writing_submissions (submission_id, student_id, session_id, question_id, data, submitted_at)
           SELECT * FROM unnest(
             $1::text[], $2::text[], $3::text[], $4::text[], $5::jsonb[], $6::timestamptz[]
           )
           ON CONFLICT (submission_id) DO NOTHING`,
          [
            input.writingSubmissions.map((sub) => sub.submissionId),
            input.writingSubmissions.map(() => input.studentId),
            input.writingSubmissions.map((sub) => sub.sessionId),
            input.writingSubmissions.map((sub) => sub.questionId),
            input.writingSubmissions.map((sub) => JSON.stringify({ ...sub, studentId: input.studentId })),
            input.writingSubmissions.map((sub) => sub.submittedAt),
          ]
        );
      }

      const nextRev = currentRev + 1;
      const updatedSession: SessionRecord = {
        ...existing,
        ...(input.sectionState ? { sectionState: input.sectionState, deadlineAt: undefined } : {}),
        status: 'submitted',
        expiredAutoSubmitted: Boolean(input.expiredAutoSubmitted || existing.expiredAutoSubmitted),
        checkpoint: input.checkpoint,
        checkpointRevision: nextRev,
        correctSlots: input.correctSlots,
        totalSlots: input.totalSlots,
        completedAt: input.completedAtIso,
        submissionSummary: input.submissionSummary,
      };
      await client.query(
        'UPDATE sessions SET status = $2, data = $3, completed_at = $4 WHERE session_id = $1',
        [input.sessionId, 'submitted', JSON.stringify(updatedSession), input.completedAtIso]
      );
      await client.query('COMMIT');
      return {
        alreadySubmitted: false,
        session: updatedSession,
        submissionSummary: input.submissionSummary,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async listSessions(
    limit = 50,
    studentId = DEFAULT_STUDENT_ID,
    includeSandbox = true,
    options: ListSessionsOptions = {}
  ): Promise<SessionRecord[]> {
    await this.ensureSchema();
    const column = options.omitSubmissionSummary ? "data - 'submissionSummary'" : 'data';
    const { rows } = await this.pool.query(
      `SELECT ${column} AS data FROM sessions WHERE student_id = $1 AND ($2::boolean OR NOT is_sandbox)
       ORDER BY started_at DESC LIMIT $3`,
      [studentId, includeSandbox, limit]
    );
    return rows.map((r) => r.data as SessionRecord);
  }

  async listSessionSummaries(
    limit = 50,
    studentId = DEFAULT_STUDENT_ID,
    includeSandbox = true
  ): Promise<SessionSummaryRow[]> {
    await this.ensureSchema();
    return querySessionSummaries(this.pool, studentId, includeSandbox, limit);
  }

  async listActiveSessions(studentId: string): Promise<SessionRecord[]> {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      `SELECT data FROM sessions WHERE student_id = $1 AND status = 'in_progress' AND NOT is_sandbox
       ORDER BY started_at DESC`,
      [studentId]
    );
    return rows.map((r) => r.data as SessionRecord);
  }

  async getLearnerActivity(studentIds: string[]): Promise<Record<string, LearnerActivityStats>> {
    await this.ensureSchema();
    const out: Record<string, LearnerActivityStats> = {};
    if (studentIds.length === 0) return out;
    const { rows } = await this.pool.query<{
      student_id: string; sessions_count: number; attempts_count: number; last_active: Date | null;
    }>(
      `SELECT ids.student_id,
              coalesce(s.n, 0)::int AS sessions_count,
              coalesce(a.n, 0)::int AS attempts_count,
              greatest(s.last_at, a.last_at) AS last_active
       FROM unnest($1::text[]) AS ids(student_id)
       LEFT JOIN (
         SELECT student_id, count(*) AS n, max(coalesce(completed_at, started_at)) AS last_at
         FROM sessions WHERE NOT is_sandbox AND student_id = ANY($1) GROUP BY student_id
       ) s USING (student_id)
       LEFT JOIN (
         SELECT student_id, count(*) AS n, max(created_at) AS last_at
         FROM part_attempts WHERE NOT is_sandbox AND student_id = ANY($1) GROUP BY student_id
       ) a USING (student_id)`,
      [studentIds]
    );
    for (const r of rows) {
      out[r.student_id] = {
        sessionsCount: r.sessions_count,
        attemptsCount: r.attempts_count,
        lastActiveAtIso: r.last_active ? new Date(r.last_active).toISOString() : undefined,
      };
    }
    return out;
  }

  async countHoldoutLeaks(holdoutQuestionIds: string[]): Promise<number> {
    await this.ensureSchema();
    if (holdoutQuestionIds.length === 0) return 0;
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM sessions s CROSS JOIN LATERAL jsonb_array_elements_text(s.data->'plannedQuestionIds') AS planned(qid)
       WHERE s.mode NOT IN ('benchmark_exam', 'admin_calibration') AND planned.qid = ANY($1::text[])`,
      [holdoutQuestionIds]
    );
    return rows[0]?.n ?? 0;
  }

  async appendPartAttempts(attempts: PartAttemptRecord[]): Promise<void> {
    await this.ensureSchema();
    for (const a of attempts) {
      const studentId = a.studentId || DEFAULT_STUDENT_ID;
      await this.pool.query(
        `INSERT INTO part_attempts (attempt_id, student_id, session_id, question_id, part_id, skill_id, is_correct, is_sandbox, data, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (attempt_id) DO NOTHING`,
        [a.attemptId, studentId, a.sessionId, a.questionId, a.partId, a.skillId, a.isCorrect, Boolean(a.isSandbox), JSON.stringify({ ...a, studentId }), a.createdAt]
      );
    }
  }

  async listPartAttempts(limit = 1000, studentId = DEFAULT_STUDENT_ID, includeSandbox = false): Promise<PartAttemptRecord[]> {
    await this.ensureSchema();
    const query = includeSandbox
      ? 'SELECT data FROM part_attempts WHERE student_id = $1 ORDER BY created_at DESC LIMIT $2'
      : 'SELECT data FROM part_attempts WHERE student_id = $1 AND is_sandbox = FALSE ORDER BY created_at DESC LIMIT $2';
    const { rows } = await this.pool.query(query, [studentId, limit]);
    return rows.map((r) => r.data as PartAttemptRecord);
  }

  async listRecentAttemptsForSkills(
    studentId: string,
    skillIds: string[],
    perSkillLimit = 20
  ): Promise<Map<string, boolean[]>> {
    await this.ensureSchema();
    return queryRecentAttemptsForSkills(this.pool, studentId, skillIds, perSkillLimit);
  }

  async getRecurringTrapStats(studentId: string, limit = 6): Promise<RecurringTrapStat[]> {
    await this.ensureSchema();
    return queryRecurringTrapStats(this.pool, studentId, limit);
  }

  async getQuestionEvidence(studentId: string): Promise<Record<string, QuestionMasteryEvidence>> {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      'SELECT evidence_key, data FROM question_evidence WHERE student_id = $1',
      [studentId]
    );
    const out: Record<string, QuestionMasteryEvidence> = {};
    for (const r of rows) out[r.evidence_key] = r.data as QuestionMasteryEvidence;
    return out;
  }

  async upsertQuestionEvidence(entries: QuestionMasteryEvidence[], studentId: string): Promise<void> {
    await this.ensureSchema();
    for (const ev of entries) {
      await this.pool.query(
        `INSERT INTO question_evidence (student_id, evidence_key, data) VALUES ($1, $2, $3)
         ON CONFLICT (student_id, evidence_key) DO UPDATE SET data = EXCLUDED.data`,
        [studentId, ev.evidenceKey, JSON.stringify(ev)]
      );
    }
  }

  async saveWritingSubmission(sub: WritingSubmissionRecord): Promise<void> {
    await this.ensureSchema();
    const studentId = sub.studentId || DEFAULT_STUDENT_ID;
    await this.transaction(async (client) => {
      await this.lockStudentProgress(client, studentId);
      await client.query(
        `INSERT INTO writing_submissions (submission_id, student_id, session_id, question_id, data, submitted_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (submission_id) DO NOTHING`,
        [sub.submissionId, studentId, sub.sessionId, sub.questionId, JSON.stringify({ ...sub, studentId }), sub.submittedAt]
      );
    });
  }

  async getWritingSubmission(
    submissionId: string,
    studentId?: string
  ): Promise<(WritingSubmissionRecord & { evaluations: WritingEvaluationRecord[] }) | null> {
    await this.ensureSchema();
    const subRes = await this.pool.query('SELECT data FROM writing_submissions WHERE submission_id = $1', [submissionId]);
    if (subRes.rows.length === 0) return null;
    const sub = subRes.rows[0].data as WritingSubmissionRecord;
    if (studentId && (sub.studentId || DEFAULT_STUDENT_ID) !== studentId) return null;
    const evalRes = await this.pool.query(
      'SELECT data FROM writing_evaluations WHERE submission_id = $1 ORDER BY created_at DESC',
      [submissionId]
    );
    return { ...sub, evaluations: evalRes.rows.map((r) => r.data as WritingEvaluationRecord) };
  }

  async listWritingSubmissions(studentId = DEFAULT_STUDENT_ID, sessionId?: string) {
    await this.ensureSchema();
    const { rows } = await this.pool.query<{ data: WritingSubmissionRecord; evaluations: WritingEvaluationRecord[] }>(
      `SELECT s.data,
              COALESCE((SELECT json_agg(e.data ORDER BY e.created_at DESC)
                        FROM writing_evaluations e WHERE e.submission_id = s.submission_id), '[]') AS evaluations
       FROM writing_submissions s
       WHERE s.student_id = $1 ${sessionId === undefined ? '' : 'AND s.session_id = $2'}
       ORDER BY s.submitted_at DESC`,
      sessionId === undefined ? [studentId] : [studentId, sessionId]
    );
    return rows.map(({ data, evaluations }) => ({ ...data, evaluations }));
  }

  async saveWritingEvaluation(ev: WritingEvaluationRecord, studentId?: string): Promise<void> {
    await this.ensureSchema();
    await this.transaction(async (client) => {
      const owner = studentId ?? (await client.query<{ student_id: string }>(
        'SELECT student_id FROM writing_submissions WHERE submission_id = $1',
        [ev.submissionId]
      )).rows[0]?.student_id;
      if (!owner) throw new NotFoundError('Writing submission not found.');
      await this.lockStudentProgress(client, owner);
      const { rowCount } = await client.query(
        `INSERT INTO writing_evaluations (evaluation_id, submission_id, data, created_at)
         SELECT $1, submission_id, $3, $4 FROM writing_submissions WHERE submission_id = $2 AND student_id = $5
         ON CONFLICT (evaluation_id) DO UPDATE SET data = EXCLUDED.data
         WHERE writing_evaluations.submission_id = EXCLUDED.submission_id`,
        [ev.evaluationId, ev.submissionId, JSON.stringify(ev), ev.createdAt, owner]
      );
      if (!rowCount) throw new NotFoundError('Writing submission not found.');
    });
  }

  async getSkillStates(studentId = DEFAULT_STUDENT_ID): Promise<Record<string, SkillState>> {
    await this.ensureSchema();
    const { rows } = await this.pool.query('SELECT skill_id, data FROM skill_states WHERE student_id = $1', [studentId]);
    const out: Record<string, SkillState> = {};
    for (const r of rows) out[r.skill_id] = r.data as SkillState;
    return out;
  }

  async upsertSkillStates(states: SkillState[], studentId = DEFAULT_STUDENT_ID): Promise<void> {
    await this.ensureSchema();
    for (const s of states) {
      await this.pool.query(
        `INSERT INTO skill_states (student_id, skill_id, data) VALUES ($1, $2, $3)
         ON CONFLICT (student_id, skill_id) DO UPDATE SET data = EXCLUDED.data`,
        [studentId, s.skillId, JSON.stringify(s)]
      );
    }
  }

  async getQuestionMemory(studentId = DEFAULT_STUDENT_ID): Promise<Record<string, QuestionMemoryState>> {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      'SELECT question_family_id, data FROM question_memory WHERE student_id = $1',
      [studentId]
    );
    const out: Record<string, QuestionMemoryState> = {};
    for (const r of rows) out[r.question_family_id] = r.data as QuestionMemoryState;
    return out;
  }

  async upsertQuestionMemory(entries: QuestionMemoryState[], studentId = DEFAULT_STUDENT_ID): Promise<void> {
    await this.ensureSchema();
    for (const m of entries) {
      await this.pool.query(
        `INSERT INTO question_memory (student_id, question_family_id, data) VALUES ($1, $2, $3)
         ON CONFLICT (student_id, question_family_id) DO UPDATE SET data = EXCLUDED.data`,
        [studentId, m.questionFamilyId, JSON.stringify(m)]
      );
    }
  }

  async saveQuestionFlag(flag: QuestionFlagRecord): Promise<void> {
    await this.ensureSchema();
    await insertQuestionFlag(this.pool, flag);
  }

  async listQuestionFlags(studentId?: string): Promise<QuestionFlagRecord[]> {
    await this.ensureSchema();
    return queryQuestionFlags(this.pool, studentId);
  }

  async withdrawQuestionFlag(flagId: string, studentId: string): Promise<WithdrawQuestionFlagResult> {
    await this.ensureSchema();
    return withdrawQuestionFlagRow(this.pool, flagId, studentId);
  }

  async resolveQuestionFlag(flagId: string): Promise<void> {
    await this.ensureSchema();
    await resolveQuestionFlagRow(this.pool, flagId);
  }

  async saveMediaAsset(asset: MediaAssetRecord): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO media_assets (asset_id, data, created_at) VALUES ($1, $2, $3)
       ON CONFLICT (asset_id) DO UPDATE SET data = EXCLUDED.data`,
      [asset.assetId, JSON.stringify(asset), asset.createdAtIso]
    );
  }

  async getMediaAsset(assetId: string): Promise<MediaAssetRecord | null> {
    await this.ensureSchema();
    const { rows } = await this.pool.query('SELECT data FROM media_assets WHERE asset_id = $1', [assetId]);
    return rows.length ? (rows[0].data as MediaAssetRecord) : null;
  }

  async listMediaAssets(): Promise<MediaAssetRecord[]> {
    await this.ensureSchema();
    const { rows } = await this.pool.query('SELECT data FROM media_assets ORDER BY created_at DESC');
    return rows.map((r) => r.data as MediaAssetRecord);
  }

  async exportFullBackup(): Promise<CanonicalBackupBundle> {
    await this.ensureSchema();
    return exportPostgresBackup((work, begin) => this.transaction(work, begin));
  }

  async restoreFullBackup(rawBundle: unknown, options: { dryRun: boolean }): Promise<BackupRestoreReport> {
    try {
      return await this.restoreFullBackupImpl(rawBundle, options);
    } finally {
      if (!options.dryRun) {
        this.invalidateBank();
        this.invalidateConfigCache();
      }
    }
  }

  private async restoreFullBackupImpl(rawBundle: unknown, options: { dryRun: boolean }): Promise<BackupRestoreReport> {
    await this.ensureSchema();
    return restorePostgresBackup((work, begin) => this.transaction(work, begin), rawBundle, options);
  }

  async runMigrationPreflight(uploadsDir = 'public/assets/uploads'): Promise<MigrationPreflightReport> {
    await this.ensureSchema();
    const [qRes, sRes, sessRes, snapRes, attRes, mediaAssets] = await Promise.all([
      this.pool.query('SELECT data FROM questions'),
      this.pool.query('SELECT data FROM stimuli'),
      this.pool.query('SELECT session_id FROM sessions'),
      this.pool.query('SELECT session_id FROM session_snapshots'),
      this.pool.query('SELECT data FROM part_attempts'),
      this.listMediaAssets(),
    ]);
    const questions = qRes.rows.map((r) => r.data as QuestionItem);
    const stimuli = sRes.rows.map((r) => r.data as StimulusGroup);
    const snapIds = new Set(snapRes.rows.map((r) => r.session_id as string));
    const attempts = attRes.rows.map((r) => r.data as PartAttemptRecord);

    const mediaManifest = await buildMediaMigrationManifest({
      questions,
      stimuli,
      mediaAssets,
      uploadsDir,
    });

    return {
      checkedAtIso: new Date().toISOString(),
      backendName: this.backendName,
      totalQuestions: questions.length,
      totalSessions: sessRes.rows.length,
      totalPartAttempts: attempts.length,
      sessionsMissingSnapshots: sessRes.rows.filter((r) => !snapIds.has(r.session_id as string)).length,
      attemptsMissingEvidenceRevision: attempts.filter((a) => !a.evidenceRevision).length,
      questionsMissingEvidenceRevision: questions.filter((q) => !q.evidenceRevision).length,
      legacyUntaggedAttempts: attempts.filter((a) => a.isLegacy).length,
      mediaNeedsUploadCount: mediaManifest.needsUploadCount,
      mediaMissingFilesCount: mediaManifest.missingFilesCount,
    };
  }

  async getDailyFocusPlan(studentId: string, planDate: string): Promise<DailyFocusPlan | null> {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      'SELECT data FROM daily_focus_plans WHERE student_id = $1 AND plan_date = $2',
      [studentId || DEFAULT_STUDENT_ID, planDate]
    );
    return rows.length ? (rows[0].data as DailyFocusPlan) : null;
  }

  async saveDailyFocusPlan(studentId: string, plan: DailyFocusPlan): Promise<void> {
    await this.ensureSchema();
    const sid = studentId || DEFAULT_STUDENT_ID;
    await this.pool.query(
      `INSERT INTO daily_focus_plans (student_id, plan_date, data)
       VALUES ($1, $2, $3)
       ON CONFLICT (student_id, plan_date) DO UPDATE SET data = EXCLUDED.data`,
      [sid, plan.planDate, JSON.stringify(plan)]
    );
  }

  async claimBenchmarkWork(id: string, owner: string, stage: 'pending' | 'graded'): Promise<boolean> {
    await this.ensureSchema();
    const result = await this.pool.query(
      `UPDATE benchmark_reports SET data = data || jsonb_build_object('busyUntil', now() + interval '5 minutes')
        WHERE session_id = $1 AND student_id = $2 AND data->>'writingStatus' = $3
          AND ($3 = 'pending' OR data->>'aiCoaching' IS NULL)
          AND COALESCE((data->>'busyUntil')::timestamptz, '-infinity') < now()`,
      [id, owner, stage]
    );
    return result.rowCount === 1;
  }

  async releaseBenchmarkWork(id: string, owner: string): Promise<void> {
    await this.pool.query("UPDATE benchmark_reports SET data = data - 'busyUntil' WHERE session_id = $1 AND student_id = $2 AND data ? 'busyUntil'", [id, owner]);
  }

  async saveBenchmarkReport(report: BenchmarkReportRecord): Promise<void> {
    await this.ensureSchema();
    const sid = report.studentId || DEFAULT_STUDENT_ID;
    await this.pool.query(
      `INSERT INTO benchmark_reports (session_id, student_id, completed_at, data)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (session_id) DO UPDATE SET completed_at = EXCLUDED.completed_at, data = EXCLUDED.data`,
      [report.sessionId, sid, report.completedAtIso, JSON.stringify({ ...report, studentId: sid, busyUntil: undefined })]
    );
  }

  async getBenchmarkReport(sessionId: string, studentId?: string): Promise<BenchmarkReportRecord | null> {
    await this.ensureSchema();
    const { rows } = studentId
      ? await this.pool.query('SELECT data FROM benchmark_reports WHERE session_id = $1 AND student_id = $2', [
          sessionId,
          studentId,
        ])
      : await this.pool.query('SELECT data FROM benchmark_reports WHERE session_id = $1', [sessionId]);
    return rows.length ? (rows[0].data as BenchmarkReportRecord) : null;
  }

  async listBenchmarkReportsBySessionIds(studentId: string, sessionIds: string[]): Promise<BenchmarkReportRecord[]> {
    if (!sessionIds.length) return [];
    await this.ensureSchema();
    const { rows } = await this.pool.query<{ data: BenchmarkReportRecord }>(
      'SELECT data FROM benchmark_reports WHERE student_id = $1 AND session_id = ANY($2::text[])',
      [studentId, sessionIds]
    );
    return rows.map((r) => r.data);
  }

  async listBenchmarkReports(studentId: string, limit = 50): Promise<BenchmarkReportRecord[]> {
    await this.ensureSchema();
    const { rows } = await this.pool.query(
      `SELECT data FROM benchmark_reports WHERE student_id = $1 ORDER BY completed_at DESC LIMIT $2`,
      [studentId || DEFAULT_STUDENT_ID, limit]
    );
    return rows.map((r) => r.data as BenchmarkReportRecord);
  }

  // ---------------------------------------------------------------------------
  // Flashcards
  // ---------------------------------------------------------------------------

  async getFlashcardHub(ownerId: string, nowIso?: string) {
    await this.ensureSchema();
    return pgGetFlashcardHub(this.pool, ownerId, nowIso);
  }

  async listFlashcardDecks(ownerId: string, nowIso?: string): Promise<FlashcardDeckSummary[]> {
    await this.ensureSchema();
    return pgListFlashcardDecks(this.pool, ownerId, nowIso);
  }

  async upsertFlashcardDeck(input: UpsertFlashcardDeckInput): Promise<FlashcardDeckRecord> {
    await this.ensureSchema();
    return pgUpsertFlashcardDeck((work, begin) => this.transaction(work, begin), input);
  }

  async deleteFlashcardDeck(ownerId: string, deckId: string): Promise<{ deletedDeck: boolean; deletedCards: number }> {
    await this.ensureSchema();
    return pgDeleteFlashcardDeck((work, begin) => this.transaction(work, begin), ownerId, deckId);
  }

  async listFlashcards(ownerId: string, params?: FlashcardListParams, nowIso?: string) {
    await this.ensureSchema();
    return pgListFlashcards(this.pool, ownerId, params, nowIso);
  }

  async getFlashcard(ownerId: string, cardId: string, nowIso?: string): Promise<FlashcardWithState | null> {
    await this.ensureSchema();
    return pgGetFlashcard(this.pool, ownerId, cardId, nowIso);
  }

  async createOrUpdateFlashcard(ownerId: string, input: CreateOrUpdateFlashcardInput): Promise<FlashcardWithState> {
    await this.ensureSchema();
    return pgCreateOrUpdateFlashcard((work, begin) => this.transaction(work, begin), ownerId, input);
  }

  async patchFlashcard(ownerId: string, cardId: string, patch: PatchFlashcardInput): Promise<FlashcardWithState | null> {
    await this.ensureSchema();
    return pgPatchFlashcard((work, begin) => this.transaction(work, begin), ownerId, cardId, patch);
  }

  async deleteFlashcard(ownerId: string, cardId: string): Promise<boolean> {
    await this.ensureSchema();
    return pgDeleteFlashcard((work, begin) => this.transaction(work, begin), ownerId, cardId);
  }

  async getFlashcardStudyQueue(
    ownerId: string,
    options?: { deckId?: string; limit?: number; nowIso?: string }
  ): Promise<FlashcardQueueResponse> {
    await this.ensureSchema();
    return pgGetFlashcardStudyQueue(this.pool, ownerId, options);
  }

  async submitFlashcardReview(
    ownerId: string,
    input: {
      cardId: string;
      rating: FsrsRating;
      durationMs: number;
      nowIso?: string;
      spotCheck?: FlashcardSpotCheckOutcome;
      requestedRating?: FsrsRating;
    }
  ) {
    await this.ensureSchema();
    return pgSubmitFlashcardReview((work, begin) => this.transaction(work, begin), ownerId, input);
  }

  async undoLastFlashcardReview(ownerId: string, logId?: string) {
    await this.ensureSchema();
    return pgUndoLastFlashcardReview((work, begin) => this.transaction(work, begin), ownerId, logId);
  }

  async resetFlashcardProgress(ownerId: string) {
    await this.ensureSchema();
    return pgResetFlashcardProgress((work, begin) => this.transaction(work, begin), ownerId);
  }

  async listFlashcardReviewLogs(ownerId: string, limit?: number) {
    await this.ensureSchema();
    return pgListFlashcardReviewLogs(this.pool, ownerId, limit);
  }

  async getFlashcardStats(ownerId: string, nowIso?: string): Promise<FlashcardStatsResponse> {
    await this.ensureSchema();
    return pgGetFlashcardStats(this.pool, ownerId, nowIso);
  }

  async importFlashcardsManifest(
    ownerId: string,
    manifest: FlashcardImportManifest,
    options?: { dryRun?: boolean; pruneDeckIds?: string[] }
  ): Promise<FlashcardImportResult> {
    await this.ensureSchema();
    return pgImportFlashcardsManifest((work, begin) => this.transaction(work, begin), ownerId, manifest, options);
  }

  async exportFlashcardsForCli(ownerId: string, deckNameOrId?: string): Promise<FlashcardImportManifest> {
    await this.ensureSchema();
    return pgExportFlashcardsForCli(this.pool, ownerId, deckNameOrId);
  }
}
