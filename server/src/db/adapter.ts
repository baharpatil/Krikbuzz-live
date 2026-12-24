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

export interface CreateUserInput {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
}

export interface CreatePredictionInput {
  id: string;
  matchId: string;
  round: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface ScorePredictionUpdate {
  id: string;
  pointsAwarded: number;
  actualRuns: number;
  actualBucket: PredictionBucket;
}

export interface StorageAdapter {
  readonly kind: 'sqlite' | 'postgres';
  init(): Promise<void>;
  close(): Promise<void>;

  // Users
  createUser(input: CreateUserInput): Promise<UserRecord>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  getUserById(id: string): Promise<UserRecord | null>;

  // Matches & Balls
  upsertMatch(match: MatchRecord): Promise<void>;
  getMatch(matchId: string): Promise<MatchRecord | null>;
  listMatches(): Promise<MatchRecord[]>;
  updateMatchState(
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
  ): Promise<MatchRecord>;

  /**
   * Atomically assigns the next strictly increasing sequence number for a match,
   * inserts the ball, and updates the match's latestSeq/scorecard/status/innings.
   */
  appendBallAndUpdateMatch(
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
  ): Promise<{ ball: BallRecord; match: MatchRecord }>;

  getBallsAfter(matchId: string, sinceSeq: number, limit?: number): Promise<BallRecord[]>;
  getBallsByRound(matchId: string, round: number): Promise<BallRecord[]>;
  updateBallCommentary(matchId: string, seq: number, commentary: string, source: CommentarySource): Promise<void>;

  // Predictions & Leaderboard
  createPrediction(input: CreatePredictionInput): Promise<PredictionRecord>;
  getUserPredictions(matchId: string, round: number, userId: string): Promise<PredictionRecord[]>;
  getPendingPredictionsForOver(matchId: string, round: number, innings: 1 | 2, over: number): Promise<PredictionRecord[]>;
  scorePredictions(updates: ScorePredictionUpdate[]): Promise<void>;
  getLeaderboard(matchId: string, round: number): Promise<LeaderboardEntry[]>;

  // Chat
  createChatMessage(msg: ChatMessageRecord): Promise<ChatMessageRecord>;
  listChatMessages(matchId: string, limit?: number): Promise<ChatMessageRecord[]>;
  countRecentChatMessages(userId: string, sinceIso: string): Promise<number>;

  // Innings Summaries
  saveInningsSummary(summary: InningsSummaryRecord): Promise<InningsSummaryRecord>;
  listInningsSummaries(matchId: string, round: number): Promise<InningsSummaryRecord[]>;

  // Push Subscriptions
  savePushSubscription(sub: PushSubscriptionRecord): Promise<PushSubscriptionRecord>;
  deletePushSubscription(endpoint: string): Promise<void>;
  listPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]>;
}
