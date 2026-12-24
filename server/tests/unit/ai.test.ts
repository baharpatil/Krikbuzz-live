import { describe, expect, it } from 'vitest';
import { LlmClient } from '../../src/ai/llmClient.js';
import { ChatModerationService } from '../../src/ai/moderation.js';
import { AskMatchService } from '../../src/ai/qa.js';
import { loadConfig } from '../../src/config.js';
import { applyDelivery, createInitialScorecard } from '../../src/cricket/engine.js';
import { BallRecord, MatchRecord } from '../../src/types.js';

function createPlayedMatch(): { match: MatchRecord; balls: BallRecord[] } {
  const now = new Date().toISOString();
  let match: MatchRecord = {
    id: 'demo',
    title: 'Mumbai Mavericks vs Chennai Challengers',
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

  const balls: BallRecord[] = [];
  const outcomes = [4, 6, 1, 2];
  for (let i = 0; i < outcomes.length; i++) {
    const out = applyDelivery(match, i + 1, { extraType: null, batterRuns: outcomes[i], isWicket: false });
    balls.push(out.ball);
    match = { ...match, latestSeq: i + 1, scorecard: out.scorecard };
  }
  return { match, balls };
}

describe('AI Grounding & Moderation (M5, M6)', () => {
  it('answers top scorer accurately from stored data and refuses unanswerable questions', async () => {
    const { match, balls } = createPlayedMatch();
    const llm = new LlmClient(loadConfig({ aiProvider: 'fallback' }));
    const ask = new AskMatchService(llm);

    const topRes = await ask.ask('Who is the top scorer?', match, balls);
    expect(topRes.refused).toBe(false);
    expect(topRes.answer).toContain('Rohit Sharma');
    expect(topRes.answer).toContain('11'); // 4 + 6 + 1

    const weatherRes = await ask.ask('What is the weather forecast at the stadium?', match, balls);
    expect(weatherRes.refused).toBe(true);

    const careerRes = await ask.ask('What is Rohit Sharma career ODI batting average?', match, balls);
    expect(careerRes.refused).toBe(true);
  });

  it('rejects hallucinated LLM stats via numeric verification guard', async () => {
    const { match, balls } = createPlayedMatch();
    const fakeHallucinatingLlm = {
      getActiveProvider: () => 'gemini' as const,
      complete: async () => ({
        text: 'Rohit Sharma is the top scorer with 189 runs in 42 balls!',
        provider: 'gemini' as const,
      }),
    } as unknown as LlmClient;

    const ask = new AskMatchService(fakeHallucinatingLlm);
    const res = await ask.ask('Who is the top scorer?', match, balls);
    expect(res.source).toBe('verified-engine');
    expect(res.answer).toContain('11');
    expect(res.answer).not.toContain('189');
  });

  it('allows cricket banter and blocks profanity/harassment in fan chat', async () => {
    const llm = new LlmClient(loadConfig({ aiProvider: 'fallback' }));
    const mod = new ChatModerationService(llm);

    expect((await mod.moderate('What a killer yorker! Smashed that ball for six!')).allowed).toBe(true);
    expect((await mod.moderate('Mumbai Mavericks are destroying the bowling!')).allowed).toBe(true);

    const abuse1 = await mod.moderate('You are an idiot and shut up moron');
    expect(abuse1.allowed).toBe(false);

    const abuse2 = await mod.moderate('f*ck this team');
    expect(abuse2.allowed).toBe(false);

    // Slang / shortened profanity (e.g. fk u), adult content, and spam links/floods blocked
    expect((await mod.moderate('fk u')).allowed).toBe(false);
    expect((await mod.moderate('f k u')).allowed).toBe(false);
    expect((await mod.moderate('check out porn and onlyfans nudes')).allowed).toBe(false);
    expect((await mod.moderate('visit https://spam-betting.xyz for fixed match')).allowed).toBe(false);
    expect((await mod.moderate('whatsapp me 9876543210')).allowed).toBe(false);
    expect((await mod.moderate('aaaaaaaaaaaa')).allowed).toBe(false);
    expect((await mod.moderate('spam spam spam spam')).allowed).toBe(false);

    // Emojis & cricket terms containing substrings (Hardik, six, maiden) must remain allowed
    expect((await mod.moderate('🔥🔥🏏 What a six!')).allowed).toBe(true);
    expect((await mod.moderate('Hardik hits six after a maiden over!')).allowed).toBe(true);
  });

  it('supports emoji-enhanced questions in Ask the Match without losing grounding', async () => {
    const { match, balls } = createPlayedMatch();
    const llm = new LlmClient(loadConfig({ aiProvider: 'fallback' }));
    const ask = new AskMatchService(llm);

    const emojiTop = await ask.ask('🏆 Who is the top scorer? 🔥', match, balls);
    expect(emojiTop.refused).toBe(false);
    expect(emojiTop.answer).toContain('Rohit Sharma');

    const emojiOnly = await ask.ask('🏏', match, balls);
    expect(emojiOnly.refused).toBe(false);
    expect(emojiOnly.answer).toContain('Mumbai Mavericks');
  });

  it('auto-discovers an active Gemini Flash model when configured model returns 404', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes('/models?key=')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes('gemini-2.0-flash:generateContent')) {
        return new Response(JSON.stringify({ error: { message: 'Not Found' } }), { status: 404 });
      }
      if (u.includes('gemini-3.8-flash:generateContent')) {
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'READY' }] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    try {
      const client = new LlmClient(
        loadConfig({ aiProvider: 'gemini', geminiApiKey: 'test-key', geminiModel: 'gemini-2.0-flash' }),
      );
      const res = await client.probeConnection();
      expect(res.ok).toBe(true);
      expect(res.detail).toContain('gemini-3.8-flash');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
