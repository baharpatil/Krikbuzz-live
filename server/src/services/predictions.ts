import crypto from 'node:crypto';
import { StorageAdapter } from '../db/adapter.js';
import { ScorePredictionUpdate } from '../db/adapter.js';
import { PubSubBus } from '../pubsub/bus.js';
import { MatchRecord, PredictionBucket, PredictionRecord } from '../types.js';

export const VALID_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'] as const;

export function isValidBucket(val: unknown): val is PredictionBucket {
  return typeof val === 'string' && (VALID_BUCKETS as readonly string[]).includes(val);
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scoreBucketPrediction(predicted: PredictionBucket, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: number;
} {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIdx = VALID_BUCKETS.indexOf(predicted);
  const actualIdx = VALID_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(predIdx - actualIdx);
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { actualBucket, points };
}

export function isOverLocked(match: MatchRecord, innings: 1 | 2, over: number): { locked: boolean; reason?: string } {
  if (over < 1 || over > match.maxOvers) {
    return { locked: true, reason: `Over must be between 1 and ${match.maxOvers}` };
  }
  if (match.status === 'completed') {
    return { locked: true, reason: 'Match round is already completed' };
  }
  if (innings < match.currentInnings) {
    return { locked: true, reason: `Innings ${innings} has already finished` };
  }
  const inn = innings === 1 ? match.scorecard.innings1 : match.scorecard.innings2;
  if (!inn) {
    // Innings 2 has not started yet, so all valid overs in innings 2 are still open!
    return { locked: false };
  }
  if (inn.isCompleted) {
    return { locked: true, reason: `Innings ${innings} is completed` };
  }
  if (inn.startedOvers.includes(over) || inn.completedOvers.includes(over)) {
    return { locked: true, reason: `Over ${over} of innings ${innings} has already started` };
  }
  return { locked: false };
}

export class PredictionService {
  constructor(
    private db: StorageAdapter,
    private pubsub: PubSubBus,
  ) {}

  async submitPrediction(params: {
    match: MatchRecord;
    userId: string;
    userName: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    const lockCheck = isOverLocked(params.match, params.innings, params.over);
    if (lockCheck.locked) {
      throw new OverLockedError(lockCheck.reason ?? 'Over is locked');
    }

    return this.db.createPrediction({
      id: crypto.randomUUID(),
      matchId: params.match.id,
      round: params.match.currentRound,
      userId: params.userId,
      userName: params.userName,
      innings: params.innings,
      over: params.over,
      bucket: params.bucket,
    });
  }

  async scoreCompletedOver(params: {
    matchId: string;
    round: number;
    innings: 1 | 2;
    over: number;
    actualRuns: number;
  }): Promise<void> {
    const pending = await this.db.getPendingPredictionsForOver(
      params.matchId,
      params.round,
      params.innings,
      params.over,
    );
    const actualBucket = getBucketForRuns(params.actualRuns);

    if (pending.length > 0) {
      const updates: ScorePredictionUpdate[] = pending.map((p) => {
        const scored = scoreBucketPrediction(p.bucket, params.actualRuns);
        return {
          id: p.id,
          pointsAwarded: scored.points,
          actualRuns: params.actualRuns,
          actualBucket: scored.actualBucket,
        };
      });
      await this.db.scorePredictions(updates);
    }

    const leaderboard = await this.db.getLeaderboard(params.matchId, params.round);
    await this.pubsub.publish({
      type: 'leaderboard',
      matchId: params.matchId,
      round: params.round,
      leaderboard,
      scoredOver: {
        innings: params.innings,
        over: params.over,
        actualRuns: params.actualRuns,
        actualBucket,
      },
    });
  }
}

export class OverLockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OverLockedError';
  }
}
