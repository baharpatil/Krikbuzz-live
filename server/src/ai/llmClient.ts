import { AppConfig } from '../config.js';
import { DiagnosticsService } from '../services/diagnostics.js';

export type ActiveLlmProvider = 'gemini' | 'groq' | 'openrouter' | 'fallback';

export interface LlmCompletionResult {
  text: string;
  provider: ActiveLlmProvider;
}

export class LlmClient {
  private resolvedGeminiModel: string | null = null;
  private triedGeminiModels = new Set<string>();

  constructor(
    private config: AppConfig,
    private diagnostics?: DiagnosticsService,
  ) {}

  getActiveProvider(): ActiveLlmProvider {
    const pref = this.config.aiProvider;
    if (pref === 'fallback') return 'fallback';
    if (pref === 'gemini') return this.config.geminiApiKey ? 'gemini' : 'fallback';
    if (pref === 'groq') return this.config.groqApiKey ? 'groq' : 'fallback';
    if (pref === 'openrouter') return this.config.openrouterApiKey ? 'openrouter' : 'fallback';

    if (this.config.geminiApiKey) return 'gemini';
    if (this.config.groqApiKey) return 'groq';
    if (this.config.openrouterApiKey) return 'openrouter';
    return 'fallback';
  }

  private async discoverActiveGeminiModel(apiKey: string, failedModel: string): Promise<string | null> {
    this.triedGeminiModels.add(failedModel);
    try {
      const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(listUrl, { signal: AbortSignal.timeout(3500) });
      if (res.ok) {
        const data = (await res.json()) as {
          models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
        };
        const supported = (data.models ?? [])
          .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map((m) => String(m.name ?? '').replace(/^models\//, ''))
          .filter((name) => name && !this.triedGeminiModels.has(name));

        const preferred =
          supported.find((n) => /flash-lite/i.test(n)) ??
          supported.find((n) => /flash/i.test(n) && !/thinking|exp/i.test(n)) ??
          supported.find((n) => /flash/i.test(n)) ??
          supported.find((n) => /gemini/i.test(n));

        if (preferred) {
          this.resolvedGeminiModel = preferred;
          return preferred;
        }
      }
    } catch {
      // Fall through to static candidate list
    }

    const fallbacks = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest'].filter(
      (m) => !this.triedGeminiModels.has(m),
    );
    const next = fallbacks[0] ?? null;
    if (next) this.resolvedGeminiModel = next;
    return next;
  }

  private async callGemini(
    apiKey: string,
    model: string,
    params: {
      systemPrompt: string;
      userPrompt: string;
      maxTokens: number;
      temperature: number;
      timeoutMs: number;
    },
  ): Promise<Response> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(params.timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: params.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: params.userPrompt }] }],
        generationConfig: {
          temperature: params.temperature,
          maxOutputTokens: params.maxTokens,
        },
      }),
    });
  }

  private async extractErrorDetail(res: Response): Promise<string> {
    try {
      const txt = await res.text();
      const parsed = JSON.parse(txt) as { error?: { message?: string } };
      const msg = parsed?.error?.message ?? txt;
      return msg.replace(/\s+/g, ' ').slice(0, 140);
    } catch {
      return '';
    }
  }

  async probeConnection(): Promise<{ ok: boolean; provider: ActiveLlmProvider; detail: string; latencyMs: number }> {
    const provider = this.getActiveProvider();
    if (provider === 'fallback') {
      return {
        ok: true,
        provider: 'fallback',
        detail: 'Deterministic grounded AI engine active (no external API key set in .env).',
        latencyMs: 0,
      };
    }

    const t0 = performance.now();
    const res = await this.complete({
      systemPrompt: 'Reply with exactly the word READY.',
      userPrompt: 'Ping',
      maxTokens: 10,
      temperature: 0,
      timeoutMs: 6000,
    });
    const latencyMs = Math.round(performance.now() - t0);
    if (res) {
      const modelNote = res.provider === 'gemini' ? ` [${this.resolvedGeminiModel ?? this.config.geminiModel}]` : '';
      return { ok: true, provider: res.provider, detail: `Connected cleanly${modelNote} (${res.text.slice(0, 40)})`, latencyMs };
    }
    return {
      ok: false,
      provider,
      detail: `Provider "${provider}" failed to respond. Check API key, model name, or quota in .env and server/src/ai/llmClient.ts.`,
      latencyMs,
    };
  }

  async complete(params: {
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
  }): Promise<LlmCompletionResult | null> {
    const provider = this.getActiveProvider();
    if (provider === 'fallback') return null;

    const timeoutMs = params.timeoutMs ?? 4500;
    const maxTokens = params.maxTokens ?? 180;
    const temperature = params.temperature ?? 0.2;

    try {
      if (provider === 'gemini' && this.config.geminiApiKey) {
        let modelToUse = this.resolvedGeminiModel ?? this.config.geminiModel;
        let res = await this.callGemini(this.config.geminiApiKey, modelToUse, {
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          maxTokens,
          temperature,
          timeoutMs,
        });

        // If configured model returns 404 or 429 (e.g. retired alias or limit:0 preview tier), probe another active Flash model
        if (res.status === 404 || res.status === 429) {
          const discovered = await this.discoverActiveGeminiModel(this.config.geminiApiKey, modelToUse);
          if (discovered) {
            modelToUse = discovered;
            res = await this.callGemini(this.config.geminiApiKey, modelToUse, {
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              maxTokens,
              temperature,
              timeoutMs,
            });
          }
        }

        if (!res.ok) {
          const detail = await this.extractErrorDetail(res);
          this.diagnostics?.recordAiStatus(
            'gemini',
            false,
            `HTTP ${res.status} (${modelToUse})${detail ? `: ${detail}` : ''}`,
          );
          return null;
        }
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) {
          this.diagnostics?.recordAiStatus('gemini', true, `Connected (${modelToUse})`);
          return { text, provider: 'gemini' };
        }
        this.diagnostics?.recordAiStatus('gemini', false, `Empty response (${modelToUse}) from Gemini API`);
        return null;
      }

      const isGroq = provider === 'groq';
      const apiKey = isGroq ? this.config.groqApiKey : this.config.openrouterApiKey;
      const model = isGroq ? this.config.groqModel : this.config.openrouterModel;
      const endpoint = isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';

      if (!apiKey) return null;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const detail = await this.extractErrorDetail(res);
        this.diagnostics?.recordAiStatus(provider, false, `HTTP ${res.status} from ${provider}${detail ? `: ${detail}` : ''}`);
        return null;
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (text) {
        this.diagnostics?.recordAiStatus(provider, true);
        return { text, provider };
      }
      this.diagnostics?.recordAiStatus(provider, false, `Empty response from ${provider}`);
      return null;
    } catch (err) {
      this.diagnostics?.recordAiStatus(
        provider,
        false,
        err instanceof Error ? err.message : 'Network or timeout error',
      );
      return null;
    }
  }
}
