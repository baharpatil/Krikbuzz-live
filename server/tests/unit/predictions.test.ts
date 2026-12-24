import { describe, expect, it } from 'vitest';
import { createInitialScorecard } from '../../src/cricket/engine.js';
import { getBucketForRuns, isOverLocked, scoreBucketPrediction } from '../../src/services/predictions.js';
import { MatchRecord } from '../../src/types.js';

function makeMatch(): MatchRecord {
  const now = new Date().toISOString();
  return {
    id: 'demo',
    title: 'Test Match',
    format: 'T5',
    status: 'live',
    teamA: 'Mumbai Mavericks',
    teamB: 'Chennai Challengers',
    venue: 'Wankhede',
    maxOvers: 5,
    currentRound: 1,
    currentInnings: 1,
    latestSeq: 0,
    simulatorRunning: false,
    scorecard: createInitialScorecard('Mumbai Mavericks', 'Chennai Challengers', 5),
    createdAt: now,
    updatedAt: now,
  };
}

describe('Predictions & Scoring (M4)', () => {
  it('maps over runs to exact buckets', () => {
    expect(getBucketForRuns(0)).toBe('0-5');
    expect(getBucketForRuns(5)).toBe('0-5');
    expect(getBucketForRuns(6)).toBe('6-10');
    expect(getBucketForRuns(10)).toBe('6-10');
    expect(getBucketForRuns(11)).toBe('11+');
    expect(getBucketForRuns(24)).toBe('11+');
  });

  it('scores 10 for exact bucket, 3 for adjacent bucket, 0 otherwise', () => {
    expect(scoreBucketPrediction('0-5', 4)).toEqual({ actualBucket: '0-5', points: 10 });
    expect(scoreBucketPrediction('6-10', 4)).toEqual({ actualBucket: '0-5', points: 3 });
    expect(scoreBucketPrediction('11+', 4)).toEqual({ actualBucket: '0-5', points: 0 });

    expect(scoreBucketPrediction('0-5', 8)).toEqual({ actualBucket: '6-10', points: 3 });
    expect(scoreBucketPrediction('6-10', 8)).toEqual({ actualBucket: '6-10', points: 10 });
    expect(scoreBucketPrediction('11+', 8)).toEqual({ actualBucket: '6-10', points: 3 });

    expect(scoreBucketPrediction('0-5', 16)).toEqual({ actualBucket: '11+', points: 0 });
    expect(scoreBucketPrediction('6-10', 16)).toEqual({ actualBucket: '11+', points: 3 });
    expect(scoreBucketPrediction('11+', 16)).toEqual({ actualBucket: '11+', points: 10 });
  });

  it('locks predictions once an over starts and allows future overs', () => {
    const match = makeMatch();
    expect(isOverLocked(match, 1, 1).locked).toBe(false);
    expect(isOverLocked(match, 1, 2).locked).toBe(false);

    match.scorecard.innings1.startedOvers.push(1);
    expect(isOverLocked(match, 1, 1).locked).toBe(true);
    expect(isOverLocked(match, 1, 2).locked).toBe(false);

    // Out-of-bounds over rejected
    expect(isOverLocked(match, 1, 6).locked).toBe(true);
  });
});
