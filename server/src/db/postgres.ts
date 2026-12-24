import { Pool } from 'pg';
import {
  CreatePredictionInput,
  CreateUserInput,
  ScorePredictionUpdate,
  StorageAdapter,
} from './adapter.js';
import { DuplicateError } from './sqlite.js';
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

export function normalizePostgresConnectionString(databaseUrl: string): string {
  try {
    const parsed = new URL(databaseUrl);
    // pg < 8.14 does not support channel_binding=require in query params (e.g. Neon default URLs)
    parsed.searchParams.delete('channel_binding');
    return parsed.toString();
  } catch {
    return databaseUrl.replace(/([?&])channel_binding=[^&]*&?/g, '$1').replace(/[?&]$/, '');
  }
}

export class PostgresStorageAdapter implements StorageAdapter {
  public readonly kind = 'postgres' as const;
  private pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: normalizePostgresConnectionString(databaseUrl),
      max: 20,
    });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('fan', 'admin')),
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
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
        simulator_running BOOLEAN NOT NULL,
        scheduled_at TIMESTAMPTZ,
        scorecard_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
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
        is_legal BOOLEAN NOT NULL,
        extra_type TEXT,
        runs INTEGER NOT NULL,
        batter_runs INTEGER NOT NULL,
        extras INTEGER NOT NULL,
        is_wicket BOOLEAN NOT NULL,
        wicket_type TEXT,
        batter TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        shot_type TEXT NOT NULL,
        ball_speed_kph INTEGER NOT NULL,
        commentary TEXT NOT NULL,
        commentary_source TEXT NOT NULL,
        score_snapshot_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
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
        created_at TIMESTAMPTZ NOT NULL,
        scored_at TIMESTAMPTZ,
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
        created_at TIMESTAMPTZ NOT NULL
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
        highlights_json JSONB NOT NULL,
        source TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        UNIQUE (match_id, round, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        match_id TEXT NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        keys_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );

      ALTER TABLE matches ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;
    `);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const now = new Date().toISOString();
    try {
      await this.pool.query(
        `INSERT INTO users (id, email, name, role, password_hash, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [input.id, input.email.toLowerCase(), input.name, input.role, input.passwordHash, now],
      );
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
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
    const { rows } = await this.pool.query(`SELECT * FROM users WHERE email = $1`, [email.toLowerCase()]);
    return rows[0] ? this.mapUser(rows[0]) : null;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
    return rows[0] ? this.mapUser(rows[0]) : null;
  }

  async upsertMatch(match: MatchRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO matches (
        id, title, format, status, team_a, team_b, venue, max_overs,
        current_round, current_innings, latest_seq, simulator_running,
        scheduled_at, scorecard_json, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16)
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        format = EXCLUDED.format,
        status = EXCLUDED.status,
        team_a = EXCLUDED.team_a,
        team_b = EXCLUDED.team_b,
        venue = EXCLUDED.venue,
        max_overs = EXCLUDED.max_overs,
        current_round = EXCLUDED.current_round,
        current_innings = EXCLUDED.current_innings,
        latest_seq = EXCLUDED.latest_seq,
        simulator_running = EXCLUDED.simulator_running,
        scheduled_at = EXCLUDED.scheduled_at,
        scorecard_json = EXCLUDED.scorecard_json,
        updated_at = EXCLUDED.updated_at`,
      [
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
        match.simulatorRunning,
        match.scheduledAt ?? null,
        JSON.stringify(match.scorecard),
        match.createdAt,
        match.updatedAt,
      ],
    );
  }

  async getMatch(matchId: string): Promise<MatchRecord | null> {
    const { rows } = await this.pool.query(`SELECT * FROM matches WHERE id = $1`, [matchId]);
    return rows[0] ? this.mapMatch(rows[0]) : null;
  }

  async listMatches(): Promise<MatchRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM matches ORDER BY CASE WHEN id = 'demo' THEN 0 ELSE 1 END, created_at ASC`,
    );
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
    if (!existing) throw new Error(`Match ${matchId} not found`);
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(`SELECT * FROM matches WHERE id = $1 FOR UPDATE`, [matchId]);
      if (!rows[0]) throw new Error(`Match ${matchId} not found`);
      const existing = this.mapMatch(rows[0]);
      const nextSeq = existing.latestSeq + 1;
      const built = buildBall(nextSeq, existing);
      const b = built.ball;

      await client.query(
        `INSERT INTO balls (
          id, match_id, round, seq, innings, over_num, ball_in_over, legal_ball_number,
          is_legal, extra_type, runs, batter_runs, extras, is_wicket, wicket_type,
          batter, non_striker, bowler, shot_type, ball_speed_kph,
          commentary, commentary_source, score_snapshot_json, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24)`,
        [
          b.id,
          b.matchId,
          b.round,
          b.seq,
          b.innings,
          b.over,
          b.ballInOver,
          b.legalBallNumber,
          b.isLegal,
          b.extraType,
          b.runs,
          b.batterRuns,
          b.extras,
          b.isWicket,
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
        ],
      );

      const now = new Date().toISOString();
      await client.query(
        `UPDATE matches SET
          status = $1, current_round = $2, current_innings = $3, latest_seq = $4,
          scorecard_json = $5::jsonb, updated_at = $6
         WHERE id = $7`,
        [
          built.status,
          built.currentRound,
          built.currentInnings,
          nextSeq,
          JSON.stringify(built.scorecard),
          now,
          matchId,
        ],
      );
      await client.query('COMMIT');
      return {
        ball: b,
        match: {
          ...existing,
          status: built.status,
          currentRound: built.currentRound,
          currentInnings: built.currentInnings,
          latestSeq: nextSeq,
          scorecard: built.scorecard,
          updatedAt: now,
        },
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getBallsAfter(matchId: string, sinceSeq: number, limit = 5000): Promise<BallRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
      [matchId, sinceSeq, limit],
    );
    return rows.map((r) => this.mapBall(r));
  }

  async getBallsByRound(matchId: string, round: number): Promise<BallRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM balls WHERE match_id = $1 AND round = $2 ORDER BY seq ASC`,
      [matchId, round],
    );
    return rows.map((r) => this.mapBall(r));
  }

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: CommentarySource,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE balls SET commentary = $1, commentary_source = $2 WHERE match_id = $3 AND seq = $4`,
      [commentary, source, matchId, seq],
    );
  }

  async createPrediction(input: CreatePredictionInput): Promise<PredictionRecord> {
    const now = new Date().toISOString();
    try {
      await this.pool.query(
        `INSERT INTO predictions (
          id, match_id, round, user_id, user_name, innings, over_num, bucket, status, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9)`,
        [
          input.id,
          input.matchId,
          input.round,
          input.userId,
          input.userName,
          input.innings,
          input.over,
          input.bucket,
          now,
        ],
      );
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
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
    const { rows } = await this.pool.query(
      `SELECT * FROM predictions WHERE match_id = $1 AND round = $2 AND user_id = $3 ORDER BY innings ASC, over_num ASC`,
      [matchId, round, userId],
    );
    return rows.map((r) => this.mapPrediction(r));
  }

  async getPendingPredictionsForOver(
    matchId: string,
    round: number,
    innings: 1 | 2,
    over: number,
  ): Promise<PredictionRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM predictions WHERE match_id = $1 AND round = $2 AND innings = $3 AND over_num = $4 AND status = 'pending'`,
      [matchId, round, innings, over],
    );
    return rows.map((r) => this.mapPrediction(r));
  }

  async scorePredictions(updates: ScorePredictionUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const now = new Date().toISOString();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const u of updates) {
        await client.query(
          `UPDATE predictions
           SET status = 'scored', points_awarded = $1, actual_runs = $2, actual_bucket = $3, scored_at = $4
           WHERE id = $5 AND status = 'pending'`,
          [u.pointsAwarded, u.actualRuns, u.actualBucket, now, u.id],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getLeaderboard(matchId: string, round: number): Promise<LeaderboardEntry[]> {
    const { rows } = await this.pool.query(
      `SELECT
        user_id,
        MAX(user_name) AS user_name,
        COALESCE(SUM(COALESCE(points_awarded, 0)), 0)::int AS points,
        COUNT(*)::int AS predictions_count,
        COALESCE(SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END), 0)::int AS exact_hits,
        COALESCE(SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END), 0)::int AS close_hits
       FROM predictions
       WHERE match_id = $1 AND round = $2
       GROUP BY user_id
       ORDER BY points DESC, exact_hits DESC, close_hits DESC, user_name ASC`,
      [matchId, round],
    );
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
    await this.pool.query(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [msg.id, msg.matchId, msg.userId, msg.userName, msg.userRole, msg.text, msg.createdAt],
    );
    return msg;
  }

  async listChatMessages(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM (
        SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2
      ) sub ORDER BY created_at ASC`,
      [matchId, limit],
    );
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: String(r.user_role) as UserRole,
      text: String(r.text),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async countRecentChatMessages(userId: string, sinceIso: string): Promise<number> {
    const { rows } = await this.pool.query(
      `SELECT COUNT(*)::int AS cnt FROM chat_messages WHERE user_id = $1 AND created_at >= $2`,
      [userId, sinceIso],
    );
    return Number(rows[0]?.cnt ?? 0);
  }

  async saveInningsSummary(summary: InningsSummaryRecord): Promise<InningsSummaryRecord> {
    await this.pool.query(
      `INSERT INTO innings_summaries (
        id, match_id, round, innings, batting_team, score_text, summary_text, highlights_json, source, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)
      ON CONFLICT (match_id, round, innings) DO UPDATE SET
        score_text = EXCLUDED.score_text,
        summary_text = EXCLUDED.summary_text,
        highlights_json = EXCLUDED.highlights_json,
        source = EXCLUDED.source`,
      [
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
      ],
    );
    return summary;
  }

  async listInningsSummaries(matchId: string, round: number): Promise<InningsSummaryRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM innings_summaries WHERE match_id = $1 AND round = $2 ORDER BY innings ASC`,
      [matchId, round],
    );
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      round: Number(r.round),
      innings: Number(r.innings) as 1 | 2,
      battingTeam: String(r.batting_team),
      scoreText: String(r.score_text),
      summaryText: String(r.summary_text),
      highlights: r.highlights_json as string[],
      source: String(r.source),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async savePushSubscription(sub: PushSubscriptionRecord): Promise<PushSubscriptionRecord> {
    await this.pool.query(
      `INSERT INTO push_subscriptions (id, user_id, match_id, endpoint, keys_json, created_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6)
       ON CONFLICT (endpoint) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         match_id = EXCLUDED.match_id,
         keys_json = EXCLUDED.keys_json`,
      [sub.id, sub.userId, sub.matchId, sub.endpoint, JSON.stringify(sub.keys), sub.createdAt],
    );
    return sub;
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await this.pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
  }

  async listPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]> {
    const { rows } = await this.pool.query(`SELECT * FROM push_subscriptions WHERE match_id = $1`, [matchId]);
    return rows.map((r) => ({
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : null,
      matchId: String(r.match_id),
      endpoint: String(r.endpoint),
      keys: r.keys_json as { p256dh: string; auth: string },
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  private mapUser(row: Record<string, unknown>): UserRecord {
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: String(row.role) as UserRole,
      passwordHash: String(row.password_hash),
      createdAt: new Date(String(row.created_at)).toISOString(),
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
      simulatorRunning: Boolean(row.simulator_running),
      scheduledAt: row.scheduled_at ? new Date(String(row.scheduled_at)).toISOString() : null,
      scorecard: row.scorecard_json as MatchScorecard,
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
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
      isLegal: Boolean(row.is_legal),
      extraType: row.extra_type ? (String(row.extra_type) as 'wide' | 'noball') : null,
      runs: Number(row.runs),
      batterRuns: Number(row.batter_runs),
      extras: Number(row.extras),
      isWicket: Boolean(row.is_wicket),
      wicketType: row.wicket_type ? String(row.wicket_type) : null,
      batter: String(row.batter),
      nonStriker: String(row.non_striker),
      bowler: String(row.bowler),
      shotType: String(row.shot_type),
      ballSpeedKph: Number(row.ball_speed_kph),
      commentary: String(row.commentary),
      commentarySource: String(row.commentary_source) as CommentarySource,
      scoreSnapshot: row.score_snapshot_json as BallRecord['scoreSnapshot'],
      createdAt: new Date(String(row.created_at)).toISOString(),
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
      createdAt: new Date(String(row.created_at)).toISOString(),
      scoredAt: row.scored_at ? new Date(String(row.scored_at)).toISOString() : null,
    };
  }
}
