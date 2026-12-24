import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

const require = createRequire(import.meta.url);
import {
  CreatePredictionInput,
  CreateUserInput,
  ScorePredictionUpdate,
  StorageAdapter,
} from './adapter.js';
import {
  BallRecord,
  ChatMessageRecord,
  CommentarySource,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchScorecard,
  MatchStatus,
  PredictionBucket,
  PredictionRecord,
  PushSubscriptionRecord,
  UserRecord,
  UserRole,
} from '../types.js';

export class DuplicateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateError';
  }
}

export class SqliteStorageAdapter implements StorageAdapter {
  public readonly kind = 'sqlite' as const;
  private db!: DatabaseSyncType;
  private readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
  }

  async init(): Promise<void> {
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('fan', 'admin')),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        format TEXT NOT NULL,
        status TEXT NOT NULL,
        team_a TEXT NOT NULL,
        team_b TEXT NOT NULL,
        venue TEXT NOT NULL,
        max_overs INTEGER NOT NULL,
        current_round INTEGER NOT NULL,
        current_innings INTEGER NOT NULL,
        latest_seq INTEGER NOT NULL,
        simulator_running INTEGER NOT NULL,
        scheduled_at TEXT,
        scorecard_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        round INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        legal_ball_number INTEGER NOT NULL,
        is_legal INTEGER NOT NULL,
        extra_type TEXT,
        runs INTEGER NOT NULL,
        batter_runs INTEGER NOT NULL,
        extras INTEGER NOT NULL,
        is_wicket INTEGER NOT NULL,
        wicket_type TEXT,
        batter TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        shot_type TEXT NOT NULL,
        ball_speed_kph INTEGER NOT NULL,
        commentary TEXT NOT NULL,
        commentary_source TEXT NOT NULL,
        score_snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (match_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_round ON balls (match_id, round, seq);

      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        round INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
        status TEXT NOT NULL CHECK (status IN ('pending', 'scored')),
        points_awarded INTEGER,
        actual_runs INTEGER,
        actual_bucket TEXT,
        created_at TEXT NOT NULL,
        scored_at TEXT,
        UNIQUE (match_id, round, user_id, innings, over_num)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions (match_id, round, innings, over_num);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages (match_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_chat_user_created ON chat_messages (user_id, created_at);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        round INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        batting_team TEXT NOT NULL,
        score_text TEXT NOT NULL,
        summary_text TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (match_id, round, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        match_id TEXT NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        keys_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    // Non-destructive column migration for existing SQLite databases
    const matchCols = this.db.prepare(`PRAGMA table_info(matches)`).all() as Array<{ name: string }>;
    if (!matchCols.some((c) => c.name === 'scheduled_at')) {
      this.db.exec(`ALTER TABLE matches ADD COLUMN scheduled_at TEXT`);
    }
  }

  async close(): Promise<void> {
    this.db?.close();
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO users (id, email, name, role, password_hash, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(input.id, input.email.toLowerCase(), input.name, input.role, input.passwordHash, now);
    } catch (err: unknown) {
      if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
        throw new DuplicateError('Email is already registered');
      }
      throw err;
    }

    return {
      id: input.id,
      email: input.email.toLowerCase(),
      name: input.name,
      role: input.role,
      passwordHash: input.passwordHash,
      createdAt: now,
    };
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const row = this.db
      .prepare(`SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = ?`)
      .get(email.toLowerCase()) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const row = this.db
      .prepare(`SELECT id, email, name, role, password_hash, created_at FROM users WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  async upsertMatch(match: MatchRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO matches (
          id, title, format, status, team_a, team_b, venue, max_overs,
          current_round, current_innings, latest_seq, simulator_running,
          scheduled_at, scorecard_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          format = excluded.format,
          status = excluded.status,
          team_a = excluded.team_a,
          team_b = excluded.team_b,
          venue = excluded.venue,
          max_overs = excluded.max_overs,
          current_round = excluded.current_round,
          current_innings = excluded.current_innings,
          latest_seq = excluded.latest_seq,
          simulator_running = excluded.simulator_running,
          scheduled_at = excluded.scheduled_at,
          scorecard_json = excluded.scorecard_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        match.id,
        match.title,
        match.format,
        match.status,
        match.teamA,
        match.teamB,
        match.venue,
        match.maxOvers,
        match.currentRound,
        match.currentInnings,
        match.latestSeq,
        match.simulatorRunning ? 1 : 0,
        match.scheduledAt ?? null,
        JSON.stringify(match.scorecard),
        match.createdAt,
        match.updatedAt,
      );
  }

  async getMatch(matchId: string): Promise<MatchRecord | null> {
    const row = this.db.prepare(`SELECT * FROM matches WHERE id = ?`).get(matchId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapMatch(row) : null;
  }

  async listMatches(): Promise<MatchRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM matches ORDER BY CASE WHEN id = 'demo' THEN 0 ELSE 1 END, created_at ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMatch(r));
  }

  async updateMatchState(
    matchId: string,
    patch: {
      status?: MatchStatus;
      currentRound?: number;
      currentInnings?: 1 | 2;
      latestSeq?: number;
      simulatorRunning?: boolean;
      scheduledAt?: string | null;
      scorecard?: MatchScorecard;
    },
  ): Promise<MatchRecord> {
    const existing = await this.getMatch(matchId);
    if (!existing) {
      throw new Error(`Match ${matchId} not found`);
    }
    const updated: MatchRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      currentRound: patch.currentRound ?? existing.currentRound,
      currentInnings: patch.currentInnings ?? existing.currentInnings,
      latestSeq: patch.latestSeq ?? existing.latestSeq,
      simulatorRunning: patch.simulatorRunning ?? existing.simulatorRunning,
      scheduledAt: patch.scheduledAt !== undefined ? patch.scheduledAt : existing.scheduledAt,
      scorecard: patch.scorecard ?? existing.scorecard,
      updatedAt: new Date().toISOString(),
    };
    await this.upsertMatch(updated);
    return updated;
  }

  async appendBallAndUpdateMatch(
    matchId: string,
    buildBall: (
      nextSeq: number,
      currentMatch: MatchRecord,
    ) => {
      ball: BallRecord;
      status: MatchStatus;
      currentRound: number;
      currentInnings: 1 | 2;
      scorecard: MatchScorecard;
    },
  ): Promise<{ ball: BallRecord; match: MatchRecord }> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare(`SELECT * FROM matches WHERE id = ?`).get(matchId) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        throw new Error(`Match ${matchId} not found`);
      }
      const existing = this.mapMatch(row);
      const nextSeq = existing.latestSeq + 1;
      const built = buildBall(nextSeq, existing);
      const b = built.ball;

      this.db
        .prepare(
          `INSERT INTO balls (
            id, match_id, round, seq, innings, over_num, ball_in_over, legal_ball_number,
            is_legal, extra_type, runs, batter_runs, extras, is_wicket, wicket_type,
            batter, non_striker, bowler, shot_type, ball_speed_kph,
            commentary, commentary_source, score_snapshot_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          b.id,
          b.matchId,
          b.round,
          b.seq,
          b.innings,
          b.over,
          b.ballInOver,
          b.legalBallNumber,
          b.isLegal ? 1 : 0,
          b.extraType,
          b.runs,
          b.batterRuns,
          b.extras,
          b.isWicket ? 1 : 0,
          b.wicketType,
          b.batter,
          b.nonStriker,
          b.bowler,
          b.shotType,
          b.ballSpeedKph,
          b.commentary,
          b.commentarySource,
          JSON.stringify(b.scoreSnapshot),
          b.createdAt,
        );

      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE matches SET
            status = ?, current_round = ?, current_innings = ?, latest_seq = ?,
            scorecard_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          built.status,
          built.currentRound,
          built.currentInnings,
          nextSeq,
          JSON.stringify(built.scorecard),
          now,
          matchId,
        );

      this.db.exec('COMMIT');

      const updatedMatch: MatchRecord = {
        ...existing,
        status: built.status,
        currentRound: built.currentRound,
        currentInnings: built.currentInnings,
        latestSeq: nextSeq,
        scorecard: built.scorecard,
        updatedAt: now,
      };
      return { ball: b, match: updatedMatch };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  async getBallsAfter(matchId: string, sinceSeq: number, limit = 5000): Promise<BallRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`)
      .all(matchId, sinceSeq, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapBall(r));
  }

  async getBallsByRound(matchId: string, round: number): Promise<BallRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM balls WHERE match_id = ? AND round = ? ORDER BY seq ASC`)
      .all(matchId, round) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapBall(r));
  }

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: CommentarySource,
  ): Promise<void> {
    this.db
      .prepare(`UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?`)
      .run(commentary, source, matchId, seq);
  }

  async createPrediction(input: CreatePredictionInput): Promise<PredictionRecord> {
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO predictions (
            id, match_id, round, user_id, user_name, innings, over_num, bucket, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(
          input.id,
          input.matchId,
          input.round,
          input.userId,
          input.userName,
          input.innings,
          input.over,
          input.bucket,
          now,
        );
    } catch (err: unknown) {
      if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
        throw new DuplicateError('Prediction already submitted for this over');
      }
      throw err;
    }

    return {
      id: input.id,
      matchId: input.matchId,
      round: input.round,
      userId: input.userId,
      userName: input.userName,
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      status: 'pending',
      pointsAwarded: null,
      actualRuns: null,
      actualBucket: null,
      createdAt: now,
      scoredAt: null,
    };
  }

  async getUserPredictions(matchId: string, round: number, userId: string): Promise<PredictionRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions WHERE match_id = ? AND round = ? AND user_id = ? ORDER BY innings ASC, over_num ASC`,
      )
      .all(matchId, round, userId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPrediction(r));
  }

  async getPendingPredictionsForOver(
    matchId: string,
    round: number,
    innings: 1 | 2,
    over: number,
  ): Promise<PredictionRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions WHERE match_id = ? AND round = ? AND innings = ? AND over_num = ? AND status = 'pending'`,
      )
      .all(matchId, round, innings, over) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPrediction(r));
  }

  async scorePredictions(updates: ScorePredictionUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const stmt = this.db.prepare(
        `UPDATE predictions
         SET status = 'scored', points_awarded = ?, actual_runs = ?, actual_bucket = ?, scored_at = ?
         WHERE id = ? AND status = 'pending'`,
      );
      for (const u of updates) {
        stmt.run(u.pointsAwarded, u.actualRuns, u.actualBucket, now, u.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async getLeaderboard(matchId: string, round: number): Promise<LeaderboardEntry[]> {
    const rows = this.db
      .prepare(
        `SELECT
          user_id,
          MAX(user_name) AS user_name,
          COALESCE(SUM(COALESCE(points_awarded, 0)), 0) AS points,
          COUNT(*) AS predictions_count,
          COALESCE(SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
          COALESCE(SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END), 0) AS close_hits
         FROM predictions
         WHERE match_id = ? AND round = ?
         GROUP BY user_id
         ORDER BY points DESC, exact_hits DESC, close_hits DESC, user_name ASC`,
      )
      .all(matchId, round) as Array<Record<string, unknown>>;

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: String(r.user_id),
      name: String(r.user_name),
      points: Number(r.points),
      predictionsCount: Number(r.predictions_count),
      exactHits: Number(r.exact_hits),
      closeHits: Number(r.close_hits),
    }));
  }

  async createChatMessage(msg: ChatMessageRecord): Promise<ChatMessageRecord> {
    this.db
      .prepare(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(msg.id, msg.matchId, msg.userId, msg.userName, msg.userRole, msg.text, msg.createdAt);
    return msg;
  }

  async listChatMessages(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
        ) ORDER BY created_at ASC`,
      )
      .all(matchId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: String(r.user_role) as UserRole,
      text: String(r.text),
      createdAt: String(r.created_at),
    }));
  }

  async countRecentChatMessages(userId: string, sinceIso: string): Promise<number> {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM chat_messages WHERE user_id = ? AND created_at >= ?`)
      .get(userId, sinceIso) as Record<string, unknown>;
    return Number(row?.cnt ?? 0);
  }

  async saveInningsSummary(summary: InningsSummaryRecord): Promise<InningsSummaryRecord> {
    this.db
      .prepare(
        `INSERT INTO innings_summaries (
          id, match_id, round, innings, batting_team, score_text, summary_text, highlights_json, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(match_id, round, innings) DO UPDATE SET
          score_text = excluded.score_text,
          summary_text = excluded.summary_text,
          highlights_json = excluded.highlights_json,
          source = excluded.source`,
      )
      .run(
        summary.id,
        summary.matchId,
        summary.round,
        summary.innings,
        summary.battingTeam,
        summary.scoreText,
        summary.summaryText,
        JSON.stringify(summary.highlights),
        summary.source,
        summary.createdAt,
      );
    return summary;
  }

  async listInningsSummaries(matchId: string, round: number): Promise<InningsSummaryRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM innings_summaries WHERE match_id = ? AND round = ? ORDER BY innings ASC`)
      .all(matchId, round) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      round: Number(r.round),
      innings: Number(r.innings) as 1 | 2,
      battingTeam: String(r.batting_team),
      scoreText: String(r.score_text),
      summaryText: String(r.summary_text),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      source: String(r.source),
      createdAt: String(r.created_at),
    }));
  }

  async savePushSubscription(sub: PushSubscriptionRecord): Promise<PushSubscriptionRecord> {
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (id, user_id, match_id, endpoint, keys_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           user_id = excluded.user_id,
           match_id = excluded.match_id,
           keys_json = excluded.keys_json`,
      )
      .run(sub.id, sub.userId, sub.matchId, sub.endpoint, JSON.stringify(sub.keys), sub.createdAt);
    return sub;
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    this.db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).run(endpoint);
  }

  async listPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM push_subscriptions WHERE match_id = ?`)
      .all(matchId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : null,
      matchId: String(r.match_id),
      endpoint: String(r.endpoint),
      keys: JSON.parse(String(r.keys_json)) as { p256dh: string; auth: string },
      createdAt: String(r.created_at),
    }));
  }

  private mapUser(row: Record<string, unknown>): UserRecord {
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: String(row.role) as UserRole,
      passwordHash: String(row.password_hash),
      createdAt: String(row.created_at),
    };
  }

  private mapMatch(row: Record<string, unknown>): MatchRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      format: String(row.format),
      status: String(row.status) as MatchStatus,
      teamA: String(row.team_a),
      teamB: String(row.team_b),
      venue: String(row.venue),
      maxOvers: Number(row.max_overs),
      currentRound: Number(row.current_round),
      currentInnings: Number(row.current_innings) as 1 | 2,
      latestSeq: Number(row.latest_seq),
      simulatorRunning: Number(row.simulator_running) === 1,
      scheduledAt: row.scheduled_at ? String(row.scheduled_at) : null,
      scorecard: JSON.parse(String(row.scorecard_json)) as MatchScorecard,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapBall(row: Record<string, unknown>): BallRecord {
    return {
      id: String(row.id),
      matchId: String(row.match_id),
      round: Number(row.round),
      seq: Number(row.seq),
      innings: Number(row.innings) as 1 | 2,
      over: Number(row.over_num),
      ballInOver: Number(row.ball_in_over),
      legalBallNumber: Number(row.legal_ball_number),
      isLegal: Number(row.is_legal) === 1,
      extraType: row.extra_type ? (String(row.extra_type) as 'wide' | 'noball') : null,
      runs: Number(row.runs),
      batterRuns: Number(row.batter_runs),
      extras: Number(row.extras),
      isWicket: Number(row.is_wicket) === 1,
      wicketType: row.wicket_type ? String(row.wicket_type) : null,
      batter: String(row.batter),
      nonStriker: String(row.non_striker),
      bowler: String(row.bowler),
      shotType: String(row.shot_type),
      ballSpeedKph: Number(row.ball_speed_kph),
      commentary: String(row.commentary),
      commentarySource: String(row.commentary_source) as CommentarySource,
      scoreSnapshot: JSON.parse(String(row.score_snapshot_json)),
      createdAt: String(row.created_at),
    };
  }

  private mapPrediction(row: Record<string, unknown>): PredictionRecord {
    return {
      id: String(row.id),
      matchId: String(row.match_id),
      round: Number(row.round),
      userId: String(row.user_id),
      userName: String(row.user_name),
      innings: Number(row.innings) as 1 | 2,
      over: Number(row.over_num),
      bucket: String(row.bucket) as PredictionBucket,
      status: String(row.status) as 'pending' | 'scored',
      pointsAwarded: row.points_awarded !== null && row.points_awarded !== undefined ? Number(row.points_awarded) : null,
      actualRuns: row.actual_runs !== null && row.actual_runs !== undefined ? Number(row.actual_runs) : null,
      actualBucket: row.actual_bucket ? (String(row.actual_bucket) as PredictionBucket) : null,
      createdAt: String(row.created_at),
      scoredAt: row.scored_at ? String(row.scored_at) : null,
    };
  }
}
