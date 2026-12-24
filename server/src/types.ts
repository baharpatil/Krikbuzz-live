export type UserRole = 'fan' | 'admin';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';
export type ExtraType = 'wide' | 'noball' | null;

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
  battingOrder: number;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  over: string;
  batter: string;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    wides: number;
    noBalls: number;
    total: number;
  };
  batsmen: BatterStat[];
  bowlers: BowlerStat[];
  striker: string;
  nonStriker: string;
  currentBowler: string;
  fallOfWickets: FallOfWicket[];
  overRuns: Record<string, number>;
  startedOvers: number[];
  completedOvers: number[];
  isCompleted: boolean;
}

export interface RecentBallChip {
  seq: number;
  overBall: string;
  label: string;
  runs: number;
  isWicket: boolean;
  extraType: ExtraType;
}

export interface MatchScorecard {
  currentInnings: 1 | 2;
  maxOvers: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRunRate: number | null;
  isFreeHit: boolean;
  partnership: {
    runs: number;
    balls: number;
  };
  lastWicket: string | null;
  winProbability: {
    battingTeam: number;
    bowlingTeam: number;
  };
  innings1: InningsScorecard;
  innings2: InningsScorecard | null;
  resultText: string | null;
  recentBalls: RecentBallChip[];
}

export type CommentarySource = 'instant' | 'gemini' | 'groq' | 'openrouter';

export interface BallRecord {
  id: string;
  matchId: string;
  round: number;
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  legalBallNumber: number;
  isLegal: boolean;
  extraType: ExtraType;
  runs: number;
  batterRuns: number;
  extras: number;
  isWicket: boolean;
  wicketType: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  shotType: string;
  ballSpeedKph: number;
  commentary: string;
  commentarySource: CommentarySource;
  scoreSnapshot: {
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    target: number | null;
  };
  createdAt: string;
}

export type MatchStatus = 'live' | 'innings_break' | 'upcoming' | 'completed';

export interface MatchRecord {
  id: string;
  title: string;
  format: string;
  status: MatchStatus;
  teamA: string;
  teamB: string;
  venue: string;
  maxOvers: number;
  currentRound: number;
  currentInnings: 1 | 2;
  latestSeq: number;
  simulatorRunning: boolean;
  scheduledAt: string | null;
  scorecard: MatchScorecard;
  createdAt: string;
  updatedAt: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  round: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: 'pending' | 'scored';
  pointsAwarded: number | null;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  closeHits: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  round: number;
  innings: 1 | 2;
  battingTeam: string;
  scoreText: string;
  summaryText: string;
  highlights: string[];
  source: string;
  createdAt: string;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string | null;
  matchId: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: string;
}

export type WsBroadcastEvent =
  | { type: 'ball'; matchId: string; seq: number; ball: BallRecord; scorecard: MatchScorecard; round: number }
  | { type: 'commentary_update'; matchId: string; seq: number; commentary: string; commentarySource: CommentarySource }
  | { type: 'chat'; matchId: string; message: ChatMessageRecord }
  | { type: 'reaction'; matchId: string; emoji: string; userName: string; timestamp: string }
  | { type: 'leaderboard'; matchId: string; round: number; leaderboard: LeaderboardEntry[]; scoredOver?: { innings: number; over: number; actualRuns: number; actualBucket: PredictionBucket } }
  | { type: 'innings_summary'; matchId: string; summary: InningsSummaryRecord }
  | { type: 'match_reset'; matchId: string; round: number; match: MatchRecord }
  | { type: 'match_updated'; matchId: string; match: MatchRecord }
  | { type: 'match_created'; matchId: string; match: MatchRecord };
