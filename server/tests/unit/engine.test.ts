import { describe, expect, it } from 'vitest';
import { applyDelivery, computeRunRate, createInitialScorecard, formatOvers } from '../../src/cricket/engine.js';
import { MatchRecord } from '../../src/types.js';

function makeMatch(maxOvers = 2): MatchRecord {
  const now = new Date().toISOString();
  return {
    id: 'demo',
    title: 'Mumbai Mavericks vs Chennai Challengers',
    format: `T${maxOvers}`,
    status: 'live',
    teamA: 'Mumbai Mavericks',
    teamB: 'Chennai Challengers',
    venue: 'Wankhede Stadium',
    maxOvers,
    currentRound: 1,
    currentInnings: 1,
    latestSeq: 0,
    simulatorRunning: false,
    scorecard: createInitialScorecard('Mumbai Mavericks', 'Chennai Challengers', maxOvers),
    createdAt: now,
    updatedAt: now,
  };
}

describe('Cricket Engine (M2)', () => {
  it('formats overs and computes run rate accurately', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(11)).toBe('1.5');
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(15, 6)).toBe(15);
    expect(computeRunRate(20, 9)).toBe(13.33);
  });

  it('does not count wides or no-balls as legal balls and tracks extras properly', () => {
    let match = makeMatch(2);

    // Wide delivery: 1 run, 0 legal balls, batter faces 0 balls
    const wide = applyDelivery(match, 1, { extraType: 'wide', batterRuns: 0, isWicket: false });
    expect(wide.ball.isLegal).toBe(false);
    expect(wide.scorecard.legalBalls).toBe(0);
    expect(wide.scorecard.overs).toBe('0.0');
    expect(wide.scorecard.runs).toBe(1);
    expect(wide.scorecard.innings1.extras.wides).toBe(1);
    expect(wide.scorecard.innings1.batsmen[0].balls).toBe(0);

    match = { ...match, latestSeq: 1, scorecard: wide.scorecard };

    // No-ball with boundary 4: 5 total runs, 0 legal balls, batter gets 4 runs & 1 ball faced
    const nb = applyDelivery(match, 2, { extraType: 'noball', batterRuns: 4, isWicket: false });
    expect(nb.ball.isLegal).toBe(false);
    expect(nb.scorecard.legalBalls).toBe(0);
    expect(nb.scorecard.overs).toBe('0.0');
    expect(nb.scorecard.runs).toBe(6);
    expect(nb.scorecard.innings1.extras.noBalls).toBe(1);
    expect(nb.scorecard.innings1.batsmen[0].runs).toBe(4);
    expect(nb.scorecard.innings1.batsmen[0].balls).toBe(1);
  });

  it('rotates strike on odd runs and completes an over after 6 legal balls', () => {
    let match = makeMatch(2);
    const opener1 = match.scorecard.innings1.striker;
    const opener2 = match.scorecard.innings1.nonStriker;

    // Ball 1: single -> openers swap
    const b1 = applyDelivery(match, 1, { extraType: null, batterRuns: 1, isWicket: false });
    expect(b1.scorecard.innings1.striker).toBe(opener2);
    expect(b1.scorecard.innings1.nonStriker).toBe(opener1);
    match = { ...match, latestSeq: 1, scorecard: b1.scorecard };

    // Balls 2..6: dots -> over completes, strike swaps back
    for (let i = 2; i <= 6; i++) {
      const outcome = applyDelivery(match, i, { extraType: null, batterRuns: 0, isWicket: false });
      match = { ...match, latestSeq: i, scorecard: outcome.scorecard };
      if (i === 6) {
        expect(outcome.completedOver).toEqual({ innings: 1, over: 1, actualRuns: 1 });
        expect(outcome.scorecard.overs).toBe('1.0');
        expect(outcome.scorecard.innings1.striker).toBe(opener1);
      }
    }
  });

  it('transitions from innings 1 to innings 2, chases target, and loops to round 2 monotonically', () => {
    let match = makeMatch(1); // 1-over innings
    let seq = 0;

    // Bowl 6 balls of 2 runs each -> 12/0 -> Innings 2 target 13
    for (let i = 0; i < 6; i++) {
      seq += 1;
      const out = applyDelivery(match, seq, { extraType: null, batterRuns: 2, isWicket: false });
      match = {
        ...match,
        latestSeq: seq,
        status: out.status,
        currentInnings: out.currentInnings,
        currentRound: out.currentRound,
        scorecard: out.scorecard,
      };
      if (i === 5) {
        expect(out.completedInnings).toBe(1);
        expect(out.currentInnings).toBe(2);
        expect(out.scorecard.target).toBe(13);
      }
    }

    // Chase 13 with three sixes -> completes innings 2 & match
    for (let i = 0; i < 3; i++) {
      seq += 1;
      const out = applyDelivery(match, seq, { extraType: null, batterRuns: 6, isWicket: false });
      match = {
        ...match,
        latestSeq: seq,
        status: out.status,
        currentInnings: out.currentInnings,
        currentRound: out.currentRound,
        scorecard: out.scorecard,
      };
    }

    expect(match.status).toBe('completed');
    expect(match.scorecard.resultText).toContain('won by 10 wickets');

    // Next ball starts Round 2 with strictly increasing seq!
    seq += 1;
    const nextRound = applyDelivery(match, seq, { extraType: null, batterRuns: 4, isWicket: false });
    expect(nextRound.startedNewRound).toBe(true);
    expect(nextRound.currentRound).toBe(2);
    expect(nextRound.ball.seq).toBe(seq);
    expect(nextRound.scorecard.runs).toBe(4);
  });

  it('enforces Free Hit after no-ball, tracks partnership, and bounds win probability', () => {
    let match = makeMatch(5);

    const nb = applyDelivery(match, 1, { extraType: 'noball', batterRuns: 2, isWicket: false });
    expect(nb.scorecard.isFreeHit).toBe(true);
    expect(nb.scorecard.partnership).toEqual({ runs: 3, balls: 1 });
    match = { ...match, latestSeq: 1, scorecard: nb.scorecard };

    // On a free hit (random delivery), bowled/caught dismissals are prevented unless explicitly forced or run out
    const fhFollowup = applyDelivery(match, 2, { extraType: null, batterRuns: 4, isWicket: false });
    expect(fhFollowup.scorecard.isFreeHit).toBe(false);
    expect(fhFollowup.scorecard.partnership).toEqual({ runs: 7, balls: 2 });
    expect(fhFollowup.scorecard.winProbability.battingTeam).toBeGreaterThanOrEqual(0);
    expect(fhFollowup.scorecard.winProbability.battingTeam).toBeLessThanOrEqual(100);
    expect(
      fhFollowup.scorecard.winProbability.battingTeam + fhFollowup.scorecard.winProbability.bowlingTeam,
    ).toBe(100);

    match = { ...match, latestSeq: 2, scorecard: fhFollowup.scorecard };
    const wicketBall = applyDelivery(match, 3, { extraType: null, batterRuns: 0, isWicket: true, wicketType: 'bowled' });
    expect(wicketBall.scorecard.partnership).toEqual({ runs: 0, balls: 0 });
    expect(wicketBall.scorecard.lastWicket).toBeTruthy();
  });
});
