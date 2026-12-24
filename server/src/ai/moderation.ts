import { LlmClient } from './llmClient.js';

export interface ModerationDecision {
  allowed: boolean;
  category: 'clean' | 'profanity' | 'harassment' | 'hate' | 'threat' | 'spam';
  reason: string;
}

const SEVERE_ABUSE_PATTERNS: Array<{ pattern: RegExp; category: ModerationDecision['category']; reason: string }> = [
  {
    pattern: /\b(f+u+c+k+\w*|f[*_@#$.!]{1,2}[c*]k\w*|f\s+u\s+c\s+k|s+h+i+t+\w*|sh[*_@#$.!]+t\w*|b+i+t+c+h+\w*|b[*_@#$.!]+tch\w*|a+s+s+h+o+l+e+\w*|a[$*_@]{2}h\w*|c+u+n+t+\w*|b+a+s+t+a+r+d+\w*|w+h+o+r+e+\w*|s+l+u+t+\w*|d+i+c+k+h+e+a+d+\w*)\b/i,
    category: 'profanity',
    reason: 'Profanity is not permitted in fan chat.',
  },
  {
    pattern: /\b(n+i+g+g+\w*|f+a+g+g*\w*|r+e+t+a+r+d+\w*|c+h+i+n+k+\w*|k+i+k+e+\w*)\b/i,
    category: 'hate',
    reason: 'Hate speech or slurs are strictly blocked.',
  },
  {
    pattern: /\b(k+y+s+|kill\s+your\s*self|go\s+die|hope\s+you\s+die|i\s+will\s+kill\s+you|shoot\s+you|bomb\s+the)\b/i,
    category: 'threat',
    reason: 'Violent threats or self-harm harassment are blocked.',
  },
  {
    pattern: /\b(you\s+are\s+(an?\s+)?(idiot|moron|stupid|loser|scum|trash|garbage|pathetic)|shut\s+up\s+(idiot|moron|loser)|stupid\s+(fan|idiot|loser)|eat\s+shit)\b/i,
    category: 'harassment',
    reason: 'Personal insults and harassment are blocked.',
  },
  {
    pattern: /(https?:\/\/\S+\.(ru|tk|top|xyz)\b|free\s+(crypto|bitcoin|nitro)|whatsapp\s+me\s+for\s+tips)/i,
    category: 'spam',
    reason: 'Unsolicited spam or suspicious links are blocked.',
  },
];

function normalizeForModeration(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@]/g, 'a')
    .replace(/[0]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[4]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[*_.\-]+/g, '');
}

export class ChatModerationService {
  constructor(private llm: LlmClient) {}

  async moderate(text: string): Promise<ModerationDecision> {
    const trimmed = text.trim();
    const normalized = normalizeForModeration(trimmed);

    for (const rule of SEVERE_ABUSE_PATTERNS) {
      if (rule.pattern.test(trimmed) || rule.pattern.test(normalized)) {
        return {
          allowed: false,
          category: rule.category,
          reason: rule.reason,
        };
      }
    }

    if (this.llm.getActiveProvider() !== 'fallback') {
      const llmRes = await this.llm.complete({
        systemPrompt: [
          'You moderate live cricket fan chat.',
          'Allow enthusiastic cricket banter (e.g., "murdered that ball", "killer yorker", "destroyed the bowler", "what a smash").',
          'Block profanity, slurs, hate speech, threats, personal harassment/abuse, and spam/scam links.',
          'Reply ONLY with JSON: {"allowed":true|false,"category":"clean|profanity|harassment|hate|threat|spam","reason":"short reason"}',
        ].join(' '),
        userPrompt: JSON.stringify({ message: trimmed }),
        maxTokens: 80,
        temperature: 0,
        timeoutMs: 3000,
      });

      if (llmRes) {
        try {
          const match = llmRes.text.match(/\{[\s\S]*\}/);
          if (match) {
            const parsed = JSON.parse(match[0]) as Partial<ModerationDecision>;
            if (typeof parsed.allowed === 'boolean' && !parsed.allowed) {
              return {
                allowed: false,
                category: parsed.category ?? 'harassment',
                reason: parsed.reason || 'Message flagged as abusive by AI moderation.',
              };
            }
          }
        } catch {
          // Ignore malformed LLM moderation JSON and keep deterministic decision
        }
      }
    }

    return {
      allowed: true,
      category: 'clean',
      reason: 'Clean fan chat message',
    };
  }
}
