import { StorageAdapter } from '../db/adapter.js';
import { PubSubBus } from '../pubsub/bus.js';
import { BallRecord, CommentarySource } from '../types.js';
import { LlmClient } from './llmClient.js';

export class BallCommentaryService {
  private lastLlmAt = 0;
  private backoffUntil = 0;

  constructor(
    private llm: LlmClient,
    private db: StorageAdapter,
    private pubsub: PubSubBus,
  ) {}

  /**
   * Fires asynchronously after a ball is already persisted & broadcast over WS,
   * guaranteeing zero latency impact on the live feed (M6a).
   * Paces external LLM calls (>=8s cooldown, prioritizing wickets/boundaries)
   * so free-tier API quotas stay available for Ask the Match & Chat Moderation.
   */
  scheduleCommentaryEnrichment(ball: BallRecord): void {
    if (this.llm.getActiveProvider() === 'fallback') {
      return;
    }
    const now = Date.now();
    if (now < this.backoffUntil) return;

    const isKeyMoment = ball.isWicket || ball.batterRuns >= 4 || ball.extraType !== null || ball.ballInOver === 6;
    const minIntervalMs = isKeyMoment ? 6500 : 14000;
    if (now - this.lastLlmAt < minIntervalMs) {
      return;
    }

    this.lastLlmAt = now;
    void this.enrichBall(ball).catch(() => {
      // Non-fatal: instant grounded commentary stays intact
    });
  }

  async enrichBall(ball: BallRecord): Promise<void> {
    const ballFacts = {
      overBall: `${ball.over - 1}.${ball.ballInOver}`,
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      batterRuns: ball.batterRuns,
      extraType: ball.extraType,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      shotType: ball.shotType,
      ballSpeedKph: ball.ballSpeedKph,
      score: `${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets} (${ball.scoreSnapshot.overs} ov)`,
    };

    const result = await this.llm.complete({
      systemPrompt:
        'You are a live cricket commentator. Write exactly ONE vivid line (max 22 words) describing ONLY the delivery in BALL_DATA JSON. Do not invent crowd quotes, weather, career stats, or any event not present in BALL_DATA.',
      userPrompt: `BALL_DATA: ${JSON.stringify(ballFacts)}`,
      maxTokens: 70,
      temperature: 0.4,
      timeoutMs: 3500,
    });

    if (!result) {
      // Pause background commentary enrichment for 5 mins if external provider rate-limited/failed
      this.backoffUntil = Date.now() + 300_000;
      return;
    }
    const cleaned = result.text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
    if (!cleaned || cleaned.length > 200) return;

    // Grounding sanity check against outcome contradictions
    if (!ball.isWicket && /\b(out|wicket|bowled|caught out)\b/i.test(cleaned)) return;
    if (ball.batterRuns !== 6 && /\b(six|maximum)\b/i.test(cleaned)) return;
    if (ball.batterRuns !== 4 && /\b(four|boundary)\b/i.test(cleaned) && ball.runs < 4) return;

    const source: CommentarySource =
      result.provider === 'gemini' || result.provider === 'groq' || result.provider === 'openrouter'
        ? result.provider
        : 'instant';

    await this.db.updateBallCommentary(ball.matchId, ball.seq, cleaned, source);
    await this.pubsub.publish({
      type: 'commentary_update',
      matchId: ball.matchId,
      seq: ball.seq,
      commentary: cleaned,
      commentarySource: source,
    });
  }
}
