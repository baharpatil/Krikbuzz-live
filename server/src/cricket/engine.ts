import crypto from 'node:crypto';
import {
  BallRecord,
  BatterStat,
  BowlerStat,
  ExtraType,
  InningsScorecard,
  MatchRecord,
  MatchScorecard,
  MatchStatus,
  RecentBallChip,
} from '../types.js';
import { generateRandomDelivery, getRosterForTeam, SimulatedDeliveryInput } from './rosters.js';

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function clampPct(n: number): number {
  return Math.max(2, Math.min(98, Math.round(n)));
}

export function computeWinProbability(sc: MatchScorecard): { battingTeam: number; bowlingTeam: number } {
  const maxBalls = sc.maxOvers * 6;
  const inn = sc.currentInnings === 1 ? sc.innings1 : (sc.innings2 ?? sc.innings1);

  if (sc.resultText) {
    if (sc.resultText.includes('Tied')) return { battingTeam: 50, bowlingTeam: 50 };
    if (sc.resultText.startsWith(sc.battingTeam)) return { battingTeam: 100, bowlingTeam: 0 };
    return { battingTeam: 0, bowlingTeam: 100 };
  }

  if (sc.currentInnings === 1) {
    const parRunRate = 8.4;
    const progress = sc.legalBalls / Math.max(1, maxBalls);
    const rrDelta = sc.legalBalls > 0 ? sc.runRate - parRunRate : 0;
    const wicketPenalty = inn.wickets * 4.5;
    const battingPct = clampPct(50 + rrDelta * (4 + progress * 4) - wicketPenalty);
    return { battingTeam: battingPct, bowlingTeam: 100 - battingPct };
  }

  const target = sc.target ?? sc.innings1.runs + 1;
  const runsNeeded = Math.max(0, target - sc.runs);
  const ballsLeft = Math.max(0, maxBalls - sc.legalBalls);
  if (runsNeeded === 0) return { battingTeam: 100, bowlingTeam: 0 };
  if (ballsLeft === 0 || inn.wickets >= 10) return { battingTeam: 0, bowlingTeam: 100 };

  const rrr = (runsNeeded * 6) / ballsLeft;
  const basePace = sc.legalBalls >= 6 ? Math.max(7.2, sc.runRate) : 8.5;
  const paceEdge = (basePace - rrr) * 5.2;
  const wicketsInHandBonus = (10 - inn.wickets - 5) * 3.8;
  const battingPct = clampPct(52 + paceEdge + wicketsInHandBonus);
  return { battingTeam: battingPct, bowlingTeam: 100 - battingPct };
}

function createInningsScorecard(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
): InningsScorecard {
  const batRoster = getRosterForTeam(battingTeam);
  const bowlRoster = getRosterForTeam(bowlingTeam);
  const opener1 = batRoster.batters[0];
  const opener2 = batRoster.batters[1];
  const openingBowler = bowlRoster.bowlers[0];

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    extras: { wides: 0, noBalls: 0, total: 0 },
    batsmen: [
      { name: opener1, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissal: null, battingOrder: 1 },
      { name: opener2, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissal: null, battingOrder: 2 },
    ],
    bowlers: [
      { name: openingBowler, legalBalls: 0, overs: '0.0', maidens: 0, runsConceded: 0, wickets: 0, economy: 0, wides: 0, noBalls: 0 },
    ],
    striker: opener1,
    nonStriker: opener2,
    currentBowler: openingBowler,
    fallOfWickets: [],
    overRuns: {},
    startedOvers: [],
    completedOvers: [],
    isCompleted: false,
  };
}

export function createInitialScorecard(teamA: string, teamB: string, maxOvers: number): MatchScorecard {
  const innings1 = createInningsScorecard(1, teamA, teamB);
  return {
    currentInnings: 1,
    maxOvers,
    battingTeam: teamA,
    bowlingTeam: teamB,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    target: null,
    requiredRunRate: null,
    isFreeHit: false,
    partnership: { runs: 0, balls: 0 },
    lastWicket: null,
    winProbability: { battingTeam: 50, bowlingTeam: 50 },
    innings1,
    innings2: null,
    resultText: null,
    recentBalls: [],
  };
}

function cloneScorecard(sc: MatchScorecard): MatchScorecard {
  const copy = JSON.parse(JSON.stringify(sc)) as MatchScorecard;
  if (typeof copy.isFreeHit !== 'boolean') copy.isFreeHit = false;
  if (!copy.partnership) copy.partnership = { runs: 0, balls: 0 };
  if (copy.lastWicket === undefined) copy.lastWicket = null;
  if (!copy.winProbability) copy.winProbability = { battingTeam: 50, bowlingTeam: 50 };
  return copy;
}

function buildInstantCommentary(ball: {
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  batterRuns: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  shotType: string;
  ballSpeedKph: number;
  wasFreeHit: boolean;
}): string {
  const prefix = `${ball.over - 1}.${ball.ballInOver}`;
  const fhTag = ball.wasFreeHit ? ' (FREE HIT)' : '';
  if (ball.isWicket) {
    return `${prefix} ${ball.bowler} to ${ball.batter}, OUT (${ball.wicketType ?? 'dismissed'})${fhTag}! ${ball.shotType} at ${ball.ballSpeedKph} kph.`;
  }
  if (ball.extraType === 'wide') {
    return `${prefix} ${ball.bowler} to ${ball.batter}, WIDE! Drifts down leg for ${ball.runs} extra run${ball.runs > 1 ? 's' : ''}.`;
  }
  if (ball.extraType === 'noball') {
    return `${prefix} ${ball.bowler} oversteps, NO BALL! ${ball.batter} scores ${ball.batterRuns} off the bat — Free Hit coming up!`;
  }
  if (ball.batterRuns === 6) {
    return `${prefix} ${ball.bowler} to ${ball.batter}, SIX${fhTag}! ${ball.shotType} — sails over the ropes!`;
  }
  if (ball.batterRuns === 4) {
    return `${prefix} ${ball.bowler} to ${ball.batter}, FOUR${fhTag}! ${ball.shotType} races to the boundary.`;
  }
  if (ball.batterRuns === 0) {
    return `${prefix} ${ball.bowler} to ${ball.batter}, no run${fhTag}. ${ball.shotType} (${ball.ballSpeedKph} kph).`;
  }
  return `${prefix} ${ball.bowler} to ${ball.batter}, ${ball.batterRuns} run${ball.batterRuns > 1 ? 's' : ''}${fhTag}. ${ball.shotType}.`;
}

function formatDismissalText(wicketType: string, bowler: string, fielders: string[]): string {
  const fielder = fielders[Math.floor(Math.random() * fielders.length)];
  switch (wicketType) {
    case 'bowled':
      return `b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'caught behind':
      return `c wk b ${bowler}`;
    case 'run out':
      return `run out (${fielder})`;
    default:
      return `c ${fielder} b ${bowler}`;
  }
}

export interface DeliveryOutcome {
  ball: BallRecord;
  status: MatchStatus;
  currentRound: number;
  currentInnings: 1 | 2;
  scorecard: MatchScorecard;
  completedOver: { innings: 1 | 2; over: number; actualRuns: number } | null;
  completedInnings: 1 | 2 | null;
  startedNewRound: boolean;
}

export function applyDelivery(
  match: MatchRecord,
  nextSeq: number,
  input?: SimulatedDeliveryInput,
): DeliveryOutcome {
  let round = match.currentRound;
  let scorecard = cloneScorecard(match.scorecard);
  let startedNewRound = false;

  if (match.status === 'completed') {
    round += 1;
    scorecard = createInitialScorecard(match.teamA, match.teamB, match.maxOvers);
    startedNewRound = true;
  }

  const inningsNum: 1 | 2 = scorecard.currentInnings;
  const inn = inningsNum === 1 ? scorecard.innings1 : scorecard.innings2!;
  const batRoster = getRosterForTeam(inn.battingTeam);
  const bowlRoster = getRosterForTeam(inn.bowlingTeam);

  const currentOver = Math.floor(inn.legalBalls / 6) + 1;
  if (!inn.startedOvers.includes(currentOver)) {
    inn.startedOvers.push(currentOver);
  }

  const oversRemaining = Math.max(0, scorecard.maxOvers - Math.floor(inn.legalBalls / 6));
  const generated = generateRandomDelivery(oversRemaining, inn.wickets);

  const wasFreeHit = scorecard.isFreeHit;
  const extraType: ExtraType = input?.extraType !== undefined ? input.extraType : generated.extraType;
  const isLegal = extraType === null;

  let isWicket = extraType === 'wide' ? false : (input?.isWicket ?? generated.isWicket);
  let wicketType: string | null = isWicket ? (input?.wicketType ?? generated.wicketType ?? 'caught') : null;

  // Authentic cricket Free Hit rule: batter cannot be dismissed bowled/caught/lbw on a Free Hit (only run out!)
  if (wasFreeHit && isWicket && wicketType !== 'run out' && input?.isWicket !== true) {
    isWicket = false;
    wicketType = null;
  }

  const batterRuns = isWicket
    ? 0
    : extraType === 'wide'
      ? 0
      : Math.max(0, Math.min(6, input?.batterRuns ?? generated.batterRuns));
  const extras = extraType === null ? 0 : 1;
  const totalRuns = batterRuns + extras;
  const shotType = input?.shotType ?? generated.shotType;
  const ballSpeedKph = input?.ballSpeedKph ?? generated.ballSpeedKph;

  // Next delivery becomes a Free Hit on no-ball; wide preserves existing Free Hit; legal ball clears it
  if (extraType === 'noball') {
    scorecard.isFreeHit = true;
  } else if (isLegal) {
    scorecard.isFreeHit = false;
  }

  const strikerName = inn.striker;
  const nonStrikerName = inn.nonStriker;
  const bowlerName = inn.currentBowler;

  // Update team totals
  inn.runs += totalRuns;
  if (extraType === 'wide') {
    inn.extras.wides += extras;
    inn.extras.total += extras;
  } else if (extraType === 'noball') {
    inn.extras.noBalls += extras;
    inn.extras.total += extras;
  }
  if (isLegal) {
    inn.legalBalls += 1;
  }
  inn.overs = formatOvers(inn.legalBalls);
  inn.runRate = computeRunRate(inn.runs, inn.legalBalls);
  inn.overRuns[String(currentOver)] = (inn.overRuns[String(currentOver)] ?? 0) + totalRuns;

  // Partnership tracking
  scorecard.partnership.runs += totalRuns;
  if (extraType !== 'wide') {
    scorecard.partnership.balls += 1;
  }

  // Update batter stats
  let batterStat: BatterStat | undefined = inn.batsmen.find((b) => b.name === strikerName);
  if (!batterStat) {
    batterStat = {
      name: strikerName,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      isOut: false,
      dismissal: null,
      battingOrder: inn.batsmen.length + 1,
    };
    inn.batsmen.push(batterStat);
  }
  if (extraType !== 'wide') {
    batterStat.balls += 1;
  }
  batterStat.runs += batterRuns;
  if (batterRuns === 4) batterStat.fours += 1;
  if (batterRuns === 6) batterStat.sixes += 1;
  batterStat.strikeRate = batterStat.balls > 0 ? Number(((batterStat.runs / batterStat.balls) * 100).toFixed(1)) : 0;

  // Update bowler stats
  let bowlerStat: BowlerStat | undefined = inn.bowlers.find((b) => b.name === bowlerName);
  if (!bowlerStat) {
    bowlerStat = {
      name: bowlerName,
      legalBalls: 0,
      overs: '0.0',
      maidens: 0,
      runsConceded: 0,
      wickets: 0,
      economy: 0,
      wides: 0,
      noBalls: 0,
    };
    inn.bowlers.push(bowlerStat);
  }
  if (isLegal) bowlerStat.legalBalls += 1;
  bowlerStat.runsConceded += totalRuns;
  if (extraType === 'wide') bowlerStat.wides += 1;
  if (extraType === 'noball') bowlerStat.noBalls += 1;
  if (isWicket && wicketType !== 'run out') bowlerStat.wickets += 1;
  bowlerStat.overs = formatOvers(bowlerStat.legalBalls);
  bowlerStat.economy = bowlerStat.legalBalls > 0 ? Number(((bowlerStat.runsConceded * 6) / bowlerStat.legalBalls).toFixed(2)) : 0;

  const ballInOver = isLegal ? ((inn.legalBalls - 1) % 6) + 1 : (inn.legalBalls % 6) + 1;
  const overBallLabel = `${currentOver - 1}.${ballInOver}`;

  // Handle wicket
  if (isWicket) {
    inn.wickets += 1;
    batterStat.isOut = true;
    batterStat.dismissal = formatDismissalText(wicketType ?? 'caught', bowlerName, bowlRoster.fielders);
    scorecard.lastWicket = `${strikerName} ${batterStat.runs}(${batterStat.balls}) · ${batterStat.dismissal}`;
    scorecard.partnership = { runs: 0, balls: 0 };
    inn.fallOfWickets.push({
      wicket: inn.wickets,
      runs: inn.runs,
      over: inn.overs,
      batter: strikerName,
    });
    if (inn.wickets < 10) {
      const nextBatter = batRoster.batters.find(
        (name) => !inn.batsmen.some((b) => b.name === name),
      );
      if (nextBatter) {
        inn.batsmen.push({
          name: nextBatter,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          strikeRate: 0,
          isOut: false,
          dismissal: null,
          battingOrder: inn.batsmen.length + 1,
        });
        inn.striker = nextBatter;
      }
    }
  } else if (batterRuns % 2 === 1) {
    // Rotate strike on odd runs
    inn.striker = nonStrikerName;
    inn.nonStriker = strikerName;
  }

  let completedOver: { innings: 1 | 2; over: number; actualRuns: number } | null = null;
  const isOverComplete = isLegal && inn.legalBalls % 6 === 0;
  if (isOverComplete) {
    if (!inn.completedOvers.includes(currentOver)) {
      inn.completedOvers.push(currentOver);
    }
    if ((inn.overRuns[String(currentOver)] ?? 0) === 0) {
      bowlerStat.maidens += 1;
    }
    completedOver = {
      innings: inningsNum,
      over: currentOver,
      actualRuns: inn.overRuns[String(currentOver)] ?? 0,
    };
    const prevStriker = inn.striker;
    inn.striker = inn.nonStriker;
    inn.nonStriker = prevStriker;

    const currentBowlerIdx = bowlRoster.bowlers.indexOf(bowlerName);
    const nextBowler = bowlRoster.bowlers[(currentBowlerIdx + 1) % bowlRoster.bowlers.length];
    inn.currentBowler = nextBowler;
    if (!inn.bowlers.some((b) => b.name === nextBowler)) {
      inn.bowlers.push({
        name: nextBowler,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      });
    }
  }

  const snapshot = {
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.overs,
    runRate: inn.runRate,
    target: scorecard.target,
  };

  const chipLabel = isWicket
    ? 'W'
    : extraType === 'wide'
      ? `${totalRuns}wd`
      : extraType === 'noball'
        ? `${totalRuns}nb`
        : totalRuns === 0
          ? '•'
          : String(totalRuns);

  const chip: RecentBallChip = {
    seq: nextSeq,
    overBall: overBallLabel,
    label: chipLabel,
    runs: totalRuns,
    isWicket,
    extraType,
  };
  scorecard.recentBalls = [...scorecard.recentBalls.slice(-11), chip];

  // Check innings or match end
  let nextStatus: MatchStatus = 'live';
  let nextInnings: 1 | 2 = inningsNum;
  let completedInnings: 1 | 2 | null = null;

  const maxLegalBalls = scorecard.maxOvers * 6;
  if (inningsNum === 1) {
    const innings1Ended = inn.wickets >= 10 || inn.legalBalls >= maxLegalBalls;
    if (innings1Ended) {
      inn.isCompleted = true;
      completedInnings = 1;
      if (!completedOver) {
        if (!inn.completedOvers.includes(currentOver)) inn.completedOvers.push(currentOver);
        completedOver = {
          innings: 1,
          over: currentOver,
          actualRuns: inn.overRuns[String(currentOver)] ?? 0,
        };
      }
      const target = inn.runs + 1;
      scorecard.target = target;
      const innings2 = createInningsScorecard(2, match.teamB, match.teamA);
      scorecard.innings2 = innings2;
      scorecard.currentInnings = 2;
      nextInnings = 2;
      scorecard.battingTeam = innings2.battingTeam;
      scorecard.bowlingTeam = innings2.bowlingTeam;
      scorecard.runs = 0;
      scorecard.wickets = 0;
      scorecard.legalBalls = 0;
      scorecard.overs = '0.0';
      scorecard.runRate = 0;
      scorecard.isFreeHit = false;
      scorecard.partnership = { runs: 0, balls: 0 };
      scorecard.lastWicket = null;
      scorecard.requiredRunRate = computeRunRate(target, maxLegalBalls);
    } else {
      scorecard.battingTeam = inn.battingTeam;
      scorecard.bowlingTeam = inn.bowlingTeam;
      scorecard.runs = inn.runs;
      scorecard.wickets = inn.wickets;
      scorecard.legalBalls = inn.legalBalls;
      scorecard.overs = inn.overs;
      scorecard.runRate = inn.runRate;
      scorecard.requiredRunRate = null;
    }
  } else {
    const target = scorecard.target ?? scorecard.innings1.runs + 1;
    const chased = inn.runs >= target;
    const innings2Ended = chased || inn.wickets >= 10 || inn.legalBalls >= maxLegalBalls;
    scorecard.battingTeam = inn.battingTeam;
    scorecard.bowlingTeam = inn.bowlingTeam;
    scorecard.runs = inn.runs;
    scorecard.wickets = inn.wickets;
    scorecard.legalBalls = inn.legalBalls;
    scorecard.overs = inn.overs;
    scorecard.runRate = inn.runRate;

    const remainingRuns = Math.max(0, target - inn.runs);
    const remainingBalls = Math.max(0, maxLegalBalls - inn.legalBalls);
    scorecard.requiredRunRate =
      remainingRuns > 0 && remainingBalls > 0 ? computeRunRate(remainingRuns, remainingBalls) : 0;

    if (innings2Ended) {
      inn.isCompleted = true;
      completedInnings = 2;
      nextStatus = 'completed';
      scorecard.isFreeHit = false;
      if (!completedOver) {
        if (!inn.completedOvers.includes(currentOver)) inn.completedOvers.push(currentOver);
        completedOver = {
          innings: 2,
          over: currentOver,
          actualRuns: inn.overRuns[String(currentOver)] ?? 0,
        };
      }
      if (chased) {
        scorecard.resultText = `${inn.battingTeam} won by ${10 - inn.wickets} wicket${10 - inn.wickets === 1 ? '' : 's'}`;
      } else if (inn.runs === target - 1) {
        scorecard.resultText = 'Match Tied!';
      } else {
        const margin = target - 1 - inn.runs;
        scorecard.resultText = `${inn.bowlingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
      }
    }
  }

  scorecard.winProbability = computeWinProbability(scorecard);

  const instantCommentary = buildInstantCommentary({
    over: currentOver,
    ballInOver,
    batter: strikerName,
    bowler: bowlerName,
    runs: totalRuns,
    batterRuns,
    extraType,
    isWicket,
    wicketType,
    shotType,
    ballSpeedKph,
    wasFreeHit,
  });

  const ball: BallRecord = {
    id: crypto.randomUUID(),
    matchId: match.id,
    round,
    seq: nextSeq,
    innings: inningsNum,
    over: currentOver,
    ballInOver,
    legalBallNumber: inn.legalBalls,
    isLegal,
    extraType,
    runs: totalRuns,
    batterRuns,
    extras,
    isWicket,
    wicketType,
    batter: strikerName,
    nonStriker: nonStrikerName,
    bowler: bowlerName,
    shotType,
    ballSpeedKph,
    commentary: instantCommentary,
    commentarySource: 'instant',
    scoreSnapshot: snapshot,
    createdAt: new Date().toISOString(),
  };

  return {
    ball,
    status: nextStatus,
    currentRound: round,
    currentInnings: nextInnings,
    scorecard,
    completedOver,
    completedInnings,
    startedNewRound,
  };
}
