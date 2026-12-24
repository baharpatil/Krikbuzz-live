import crypto from 'node:crypto';
import { BallRecord, InningsScorecard, InningsSummaryRecord, MatchRecord } from '../types.js';
import { LlmClient } from './llmClient.js';

export class InningsSummaryService {
  constructor(private llm: LlmClient) {}

  async generateSummary(
    match: MatchRecord,
    inningsNum: 1 | 2,
    roundBalls: BallRecord[],
  ): Promise<InningsSummaryRecord> {
    const inn: InningsScorecard =
      inningsNum === 1 ? match.scorecard.innings1 : (match.scorecard.innings2 ?? match.scorecard.innings1);

    const topBatter = [...inn.batsmen].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const topBowler = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0];
    const overEntries = Object.entries(inn.overRuns).sort((a, b) => b[1] - a[1]);
    const biggestOver = overEntries[0];

    const inningsBalls = roundBalls.filter((b) => b.innings === inningsNum);
    const totalFours = inn.batsmen.reduce((s, b) => s + b.fours, 0);
    const totalSixes = inn.batsmen.reduce((s, b) => s + b.sixes, 0);

    const deterministicHighlights: [string, string, string] = [
      topBatter
        ? `Top batting knock: ${topBatter.name} scored ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6, SR ${topBatter.strikeRate}).`
        : `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
      topBowler
        ? `Key bowling spell: ${topBowler.name} finished with ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs (Econ ${topBowler.economy}).`
        : `${inn.bowlingTeam} conceded ${inn.runs} runs across ${inn.overs} overs.`,
      biggestOver
        ? `Momentum surge: Over ${biggestOver[0]} produced ${biggestOver[1]} runs (${totalFours} fours & ${totalSixes} sixes across ${inningsBalls.length} deliveries).`
        : `Boundary tally: ${totalFours} fours and ${totalSixes} sixes struck in the innings.`,
    ];

    const scoreText = `${inn.runs}/${inn.wickets} (${inn.overs} ov, RR ${inn.runRate})`;
    let summaryText = `${inn.battingTeam} finished Innings ${inningsNum} on ${scoreText} against ${inn.bowlingTeam}.`;
    let highlights: string[] = deterministicHighlights;
    let source = 'verified-engine';

    if (this.llm.getActiveProvider() !== 'fallback') {
      const facts = {
        innings: inningsNum,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        scoreText,
        highlights: deterministicHighlights,
      };
      const llmRes = await this.llm.complete({
        systemPrompt:
          'Summarize this completed cricket innings in 1 short sentence plus exactly 3 concise bullet highlights strictly from FACTS JSON. Never invent stats or numbers not in FACTS. Return JSON: {"summary":"...","highlights":["...","...","..."]}',
        userPrompt: JSON.stringify(facts),
        maxTokens: 220,
        temperature: 0.2,
        timeoutMs: 4000,
      });
      if (llmRes) {
        try {
          const matchJson = llmRes.text.match(/\{[\s\S]*\}/);
          if (matchJson) {
            const parsed = JSON.parse(matchJson[0]) as { summary?: string; highlights?: unknown };
            if (
              typeof parsed.summary === 'string' &&
              Array.isArray(parsed.highlights) &&
              parsed.highlights.length === 3 &&
              parsed.highlights.every((h) => typeof h === 'string' && h.trim().length > 0)
            ) {
              summaryText = parsed.summary.trim();
              highlights = parsed.highlights.map((h) => String(h).trim());
              source = llmRes.provider;
            }
          }
        } catch {
          // Keep deterministic grounded highlights
        }
      }
    }

    return {
      id: crypto.randomUUID(),
      matchId: match.id,
      round: match.currentRound,
      innings: inningsNum,
      battingTeam: inn.battingTeam,
      scoreText,
      summaryText,
      highlights,
      source,
      createdAt: new Date().toISOString(),
    };
  }
}
