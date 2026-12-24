import { BallRecord, BatterStat, BowlerStat, InningsScorecard, MatchRecord } from '../types.js';
import { LlmClient } from './llmClient.js';

export interface GroundTruthSnapshot {
  matchId: string;
  title: string;
  venue: string;
  format: string;
  status: string;
  round: number;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  currentScore: string;
  currentOvers: string;
  currentRunRate: number;
  target: number | null;
  requiredRunRate: number | null;
  resultText: string | null;
  striker: string;
  nonStriker: string;
  currentBowler: string;
  totalBallsBowledInRound: number;
  totalFours: number;
  totalSixes: number;
  totalExtras: number;
  topScorer: (BatterStat & { innings: number; team: string }) | null;
  topWicketTaker: (BowlerStat & { innings: number; team: string }) | null;
  batsmen: Array<BatterStat & { innings: number; team: string }>;
  bowlers: Array<BowlerStat & { innings: number; team: string }>;
  inningsSummaries: Array<{
    innings: number;
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    extras: number;
  }>;
  recentBalls: Array<{
    seq: number;
    overBall: string;
    batter: string;
    bowler: string;
    runs: number;
    isWicket: boolean;
    extraType: string | null;
  }>;
}

export function buildMatchGroundTruth(match: MatchRecord, roundBalls: BallRecord[]): GroundTruthSnapshot {
  const sc = match.scorecard;
  const inningsList: InningsScorecard[] = [sc.innings1, ...(sc.innings2 ? [sc.innings2] : [])];

  const batsmen: Array<BatterStat & { innings: number; team: string }> = [];
  const bowlers: Array<BowlerStat & { innings: number; team: string }> = [];
  let totalFours = 0;
  let totalSixes = 0;
  let totalExtras = 0;

  for (const inn of inningsList) {
    totalExtras += inn.extras.total;
    for (const b of inn.batsmen) {
      totalFours += b.fours;
      totalSixes += b.sixes;
      batsmen.push({ ...b, innings: inn.innings, team: inn.battingTeam });
    }
    for (const bw of inn.bowlers) {
      bowlers.push({ ...bw, innings: inn.innings, team: inn.bowlingTeam });
    }
  }

  const activeBatsmen = batsmen.filter((b) => b.balls > 0 || b.runs > 0 || b.isOut);
  const topScorer =
    activeBatsmen.length > 0
      ? [...activeBatsmen].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;

  const activeBowlers = bowlers.filter((bw) => bw.legalBalls > 0 || bw.runsConceded > 0);
  const topWicketTaker =
    activeBowlers.length > 0
      ? [...activeBowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
      : null;

  const activeInn = sc.currentInnings === 1 ? sc.innings1 : (sc.innings2 ?? sc.innings1);

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    format: match.format,
    status: match.status,
    round: match.currentRound,
    currentInnings: sc.currentInnings,
    battingTeam: sc.battingTeam,
    bowlingTeam: sc.bowlingTeam,
    currentScore: `${sc.runs}/${sc.wickets}`,
    currentOvers: sc.overs,
    currentRunRate: sc.runRate,
    target: sc.target,
    requiredRunRate: sc.requiredRunRate,
    resultText: sc.resultText,
    striker: activeInn.striker,
    nonStriker: activeInn.nonStriker,
    currentBowler: activeInn.currentBowler,
    totalBallsBowledInRound: roundBalls.length,
    totalFours,
    totalSixes,
    totalExtras,
    topScorer,
    topWicketTaker,
    batsmen,
    bowlers,
    inningsSummaries: inningsList.map((inn) => ({
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      extras: inn.extras.total,
    })),
    recentBalls: roundBalls.slice(-10).map((b) => ({
      seq: b.seq,
      overBall: `${b.over - 1}.${b.ballInOver}`,
      batter: b.batter,
      bowler: b.bowler,
      runs: b.runs,
      isWicket: b.isWicket,
      extraType: b.extraType,
    })),
  };
}

const OUT_OF_SCOPE_PATTERNS: Array<{ pattern: RegExp; topic: string }> = [
  { pattern: /\b(career|odi|test match|world cup|ipl\s+history|all[- ]time|last\s+season|last\s+year|2011|2019|2023|centuries|hundreds\s+in\s+career)\b/i, topic: 'historical or career statistics' },
  { pattern: /\b(weather|rain|forecast|temperature|humidity|pitch\s+report|crowd|attendance|ticket|umpire|referee|toss|salary|net\s+worth|age|birthday|wife|height|coach|owner)\b/i, topic: 'external match, bio, or weather details' },
  { pattern: /\b(who\s+will\s+win|predict\s+the\s+winner|chance\s+of\s+winning|what\s+will\s+happen|next\s+match|tomorrow)\b/i, topic: 'future outcome predictions' },
  { pattern: /\b(prime\s+minister|president|capital\s+of|bitcoin|stock\s+price|recipe|javascript|python|weather\s+in)\b/i, topic: 'off-topic general trivia' },
];

export interface AskMatchResponse {
  answer: string;
  grounded: true;
  refused: boolean;
  source: 'verified-engine' | 'gemini' | 'groq' | 'openrouter';
}

function collectAllowedNumbers(truth: GroundTruthSnapshot): Set<string> {
  const allowed = new Set<string>(['0', '1', '2', '3', '4', '6', '10']);
  const serialized = JSON.stringify(truth);
  const matches = serialized.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const m of matches) {
    allowed.add(m);
    if (m.includes('.')) {
      const [intPart] = m.split('.');
      allowed.add(intPart);
    }
  }
  return allowed;
}

function passesNumericGrounding(answer: string, truth: GroundTruthSnapshot): boolean {
  const nums = answer.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  if (nums.length === 0) return true;
  const allowed = collectAllowedNumbers(truth);
  for (const n of nums) {
    if (!allowed.has(n)) {
      return false;
    }
  }
  return true;
}

function normalizeQuestionText(question: string): string {
  // Expand key cricket emojis into keywords while stripping general pictographs for clean matching
  return question
    .replace(/🏆|🥇|👑/g, ' top scorer ')
    .replace(/🎯/g, ' most wickets ')
    .replace(/🔥|💥|6️⃣|4️⃣/g, ' sixes fours ')
    .replace(/⚡/g, ' last ball ')
    .replace(/🏏|📊|📈/g, ' score status ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}

function answerFromDeterministicTruth(question: string, truth: GroundTruthSnapshot): { answer: string; matched: boolean; refused: boolean } {
  const q = normalizeQuestionText(question);

  if (truth.totalBallsBowledInRound === 0 && /\b(top\s+scorer|most\s+runs|wicket|last\s+ball|sixes|fours|bowler|batter)\b/i.test(q)) {
    return {
      answer: `No deliveries have been bowled yet in round ${truth.round} of ${truth.title}, so those statistics are not available yet.`,
      matched: true,
      refused: true,
    };
  }

  // Specific player lookup first
  const matchingBatter = truth.batsmen.find((b) => q.includes(b.name.toLowerCase()) || b.name.toLowerCase().split(' ').some((part) => part.length > 3 && q.includes(part)));
  const matchingBowler = truth.bowlers.find((bw) => q.includes(bw.name.toLowerCase()) || bw.name.toLowerCase().split(' ').some((part) => part.length > 3 && q.includes(part)));

  if (matchingBatter || matchingBowler) {
    const parts: string[] = [];
    if (matchingBatter) {
      const status = matchingBatter.isOut ? `out (${matchingBatter.dismissal ?? 'dismissed'})` : 'not out';
      parts.push(
        `${matchingBatter.name} (${matchingBatter.team}, Innings ${matchingBatter.innings}): ${matchingBatter.runs} runs off ${matchingBatter.balls} balls (${matchingBatter.fours} fours, ${matchingBatter.sixes} sixes, SR ${matchingBatter.strikeRate}, ${status}).`,
      );
    }
    if (matchingBowler) {
      parts.push(
        `${matchingBowler.name} bowling (Innings ${matchingBowler.innings}): ${matchingBowler.wickets}/${matchingBowler.runsConceded} in ${matchingBowler.overs} overs (Econ ${matchingBowler.economy}).`,
      );
    }
    return { answer: parts.join(' '), matched: true, refused: false };
  }

  if (/\b(top\s*scorer|highest\s*score|most\s*runs|leading\s*scorer|who\s+scored\s+most)\b/i.test(q)) {
    if (!truth.topScorer) {
      return { answer: 'No batter has faced a ball yet in this round.', matched: true, refused: true };
    }
    const b = truth.topScorer;
    return {
      answer: `The top scorer so far is ${b.name} (${b.team}) with ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, strike rate ${b.strikeRate}).`,
      matched: true,
      refused: false,
    };
  }

  if (/\b(most\s*wickets|top\s*bowler|best\s*bowler|leading\s*wicket|wicket\s*taker)\b/i.test(q)) {
    if (!truth.topWicketTaker) {
      return { answer: 'No bowling figures have been recorded yet in this round.', matched: true, refused: true };
    }
    const bw = truth.topWicketTaker;
    return {
      answer: `The leading bowler so far is ${bw.name} (${bw.team}) with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runsConceded} runs in ${bw.overs} overs (economy ${bw.economy}).`,
      matched: true,
      refused: false,
    };
  }

  if (/\b(who\s+is\s+batting|current\s+bat|on\s+strike|striker|crease)\b/i.test(q)) {
    const striker = truth.batsmen.find((b) => b.name === truth.striker && b.innings === truth.currentInnings);
    const nonStriker = truth.batsmen.find((b) => b.name === truth.nonStriker && b.innings === truth.currentInnings);
    return {
      answer: `At the crease for ${truth.battingTeam}: ${truth.striker}* (${striker?.runs ?? 0} off ${striker?.balls ?? 0}) and ${truth.nonStriker} (${nonStriker?.runs ?? 0} off ${nonStriker?.balls ?? 0}), facing ${truth.currentBowler}.`,
      matched: true,
      refused: false,
    };
  }

  if (/\b(who\s+is\s+bowling|current\s+bowler)\b/i.test(q)) {
    const bw = truth.bowlers.find((b) => b.name === truth.currentBowler && b.innings === truth.currentInnings);
    return {
      answer: `${truth.currentBowler} is currently bowling for ${truth.bowlingTeam} (${bw?.wickets ?? 0}/${bw?.runsConceded ?? 0} in ${bw?.overs ?? '0.0'} overs, economy ${bw?.economy ?? 0}).`,
      matched: true,
      refused: false,
    };
  }

  if (/\b(six|sixes|four|fours|boundar|extras|wide|no\s*ball)\b/i.test(q)) {
    return {
      answer: `Across the current round: ${truth.totalSixes} sixes, ${truth.totalFours} fours, and ${truth.totalExtras} extras have been recorded across ${truth.totalBallsBowledInRound} deliveries.`,
      matched: true,
      refused: false,
    };
  }

  if (/\b(last\s+ball|recent\s+ball|previous\s+ball|latest\s+delivery)\b/i.test(q)) {
    const last = truth.recentBalls[truth.recentBalls.length - 1];
    if (!last) {
      return { answer: 'No balls have been bowled yet in this round.', matched: true, refused: true };
    }
    const outcome = last.isWicket ? 'WICKET' : last.extraType ? `${last.runs} (${last.extraType})` : `${last.runs} run${last.runs === 1 ? '' : 's'}`;
    return {
      answer: `Latest delivery (seq #${last.seq}, over ${last.overBall}): ${last.bowler} to ${last.batter} — ${outcome}. Score is ${truth.currentScore} (${truth.currentOvers} ov).`,
      matched: true,
      refused: false,
    };
  }

  if (/\b(score|run\s*rate|crr|rrr|target|overs|status|summary|who\s+is\s+winning|lead)\b/i.test(q)) {
    const chasePart =
      truth.target !== null
        ? ` Target is ${truth.target} (required run rate ${truth.requiredRunRate ?? 0}).`
        : '';
    const resultPart = truth.resultText ? ` Result: ${truth.resultText}.` : '';
    return {
      answer: `🏏 ${truth.battingTeam} are ${truth.currentScore} in ${truth.currentOvers} overs (CRR ${truth.currentRunRate}) in Innings ${truth.currentInnings}.${chasePart}${resultPart}`,
      matched: true,
      refused: false,
    };
  }

  return { answer: '', matched: false, refused: false };
}

export class AskMatchService {
  constructor(private llm: LlmClient) {}

  async ask(question: string, match: MatchRecord, roundBalls: BallRecord[]): Promise<AskMatchResponse> {
    const trimmed = question.trim();
    const truth = buildMatchGroundTruth(match, roundBalls);

    // 1. Refusal gate for out-of-scope / unanswerable questions
    for (const rule of OUT_OF_SCOPE_PATTERNS) {
      if (rule.pattern.test(trimmed)) {
        return {
          answer: `I can only answer questions grounded in this match's stored ball-by-ball data. Details about ${rule.topic} are not available in the match database.`,
          grounded: true,
          refused: true,
          source: 'verified-engine',
        };
      }
    }

    // 2. Compute deterministic ground-truth answer if question matches stored stats
    const deterministic = answerFromDeterministicTruth(trimmed, truth);

    // 3. If LLM is configured, ask it strictly using MATCH_FACTS JSON, then run numeric verification
    if (this.llm.getActiveProvider() !== 'fallback') {
      const llmRes = await this.llm.complete({
        systemPrompt: [
          'You are the Krikbuzz Live Match Analyst.',
          'Answer the fan question using ONLY the JSON inside MATCH_FACTS.',
          'NEVER invent, extrapolate, or recall any number, player career stat, or external fact outside MATCH_FACTS.',
          'If MATCH_FACTS does not contain enough data to answer the question, explicitly refuse by saying: "I cannot answer that from the stored match data."',
          'Keep the answer concise (1-3 sentences).',
        ].join(' '),
        userPrompt: `QUESTION: ${trimmed}\nMATCH_FACTS: ${JSON.stringify(truth)}`,
        maxTokens: 160,
        temperature: 0,
        timeoutMs: 4000,
      });

      if (llmRes) {
        const cleaned = llmRes.text.trim();
        const llmRefused = /\b(cannot answer|not available|not present|no data|don't have|do not have)\b/i.test(cleaned);
        if (passesNumericGrounding(cleaned, truth)) {
          // If LLM refused something our deterministic engine DOES know, prefer verified deterministic fact
          if (llmRefused && deterministic.matched && !deterministic.refused) {
            return {
              answer: deterministic.answer,
              grounded: true,
              refused: false,
              source: 'verified-engine',
            };
          }
          return {
            answer: cleaned,
            grounded: true,
            refused: llmRefused,
            source: llmRes.provider === 'fallback' ? 'verified-engine' : llmRes.provider,
          };
        }
      }
    }

    // 4. Deterministic verified answer or safe refusal
    if (deterministic.matched) {
      return {
        answer: deterministic.answer,
        grounded: true,
        refused: deterministic.refused,
        source: 'verified-engine',
      };
    }

    return {
      answer: `I can only answer questions backed by the stored match scorecard and ball feed (such as current score, top scorer, top bowler, run rate, boundaries, or recent deliveries). That question cannot be verified from the stored data for ${truth.title}.`,
      grounded: true,
      refused: true,
      source: 'verified-engine',
    };
  }
}
