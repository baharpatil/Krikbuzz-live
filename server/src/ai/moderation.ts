import { LlmClient } from './llmClient.js';

export interface ModerationDecision {
  allowed: boolean;
  category: 'clean' | 'profanity' | 'adult' | 'harassment' | 'hate' | 'threat' | 'spam';
  reason: string;
}

const MODERATION_RULES: Array<{ pattern: RegExp; category: ModerationDecision['category']; reason: string }> = [
  {
    pattern:
      /\b(f+u+c+k+\w*|f[*_@#$.!]{1,2}[c*]k\w*|f\s+u\s+c\s+k|f+k+\s*u+|f+k+u+|f+k+|f+u+k+\w*|f+c+k+\w*|f\s+u+|fu|stfu|mofo|motherf\w*|s+h+i+t+\w*|sh[*_@#$.!]+t\w*|b+i+t+c+h+\w*|b[*_@#$.!]+tch\w*|a+s+s+h+o+l+e+\w*|a[$*_@]{2}h\w*|c+u+n+t+\w*|b+a+s+t+a+r+d+\w*|w+h+o+r+e+\w*|s+l+u+t+\w*|d+i+c+k+\w*|mc|bc|bsdk|bhosdike|bhenchod|behenchod|madarchod|chutiya|chutiye|gandu|harami|kamina|kamine|randi|loda|lawda|chut)\b/i,
    category: 'profanity',
    reason: 'Profanity and abusive slang are not permitted in fan chat.',
  },
  {
    pattern:
      /\b(porn\w*|xxx+|xnxx|xvideos|pornhub|onlyfans|nsfw|nudes?|naked|sex|sext\w*|horny|boobs|tits|cock|pussy|vagina|penis|blowjob|handjob|escort|call\s*girl|cam\s*girl|hot\s*girls|adultery|extramarital|cheat(?:ing)?\s+on\s+(?:my|your|his|her)\s+(?:wife|husband|partner)|sugar\s*daddy|milf|fetish|erotic|stripchat|chaturbate)\b/i,
    category: 'adult',
    reason: 'Adult, sexual, or explicit content is not permitted in fan chat.',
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
    pattern:
      /(https?:\/\/\S+|www\.\S+|\b[a-z0-9-]+\.(com|in|net|org|ru|tk|top|xyz|club|site|online|vip|io)\b\/?\S*|t\.me\/\S+|wa\.me\/\S+|bit\.ly\/\S+|\b(?:free\s+(?:crypto|bitcoin|nitro|money|cash)|whatsapp\s+me|telegram\s+me|dm\s+(?:me\s+)?for\s+(?:tips|links|nudes)|fixed\s+match|match\s+fixing|satta|betting\s+tips|dream11\s+hack|win\s+guaranteed)\b|(?:\+?\d[\d\s\-]{8,}\d))/i,
    category: 'spam',
    reason: 'Promotional links, betting/scam spam, and phone solicitation are blocked.',
  },
  {
    pattern: /([\p{L}\p{N}])\1{9,}|\b(\w{2,})\b(?:\s+\2\b){3,}/iu,
    category: 'spam',
    reason: 'Repetitive character or word flood spam is blocked.',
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
    .replace(/[*_.\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class ChatModerationService {
  constructor(private llm: LlmClient) {}

  async moderate(text: string): Promise<ModerationDecision> {
    const trimmed = text.trim();
    const normalized = normalizeForModeration(trimmed);
    const collapsed = normalized.replace(/\s+/g, '');

    for (const rule of MODERATION_RULES) {
      if (
        rule.pattern.test(trimmed) ||
        rule.pattern.test(normalized) ||
        (rule.category !== 'spam' && rule.pattern.test(collapsed))
      ) {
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
          'Allow enthusiastic cricket banter and emojis (e.g., "murdered that ball", "killer yorker", "destroyed the bowler", "what a smash", "🔥🔥🏏").',
          'Block ALL profanity (including shortened slang like "fk u", "fku", Hinglish abuse), adult/sexual/NSFW/adultery content, slurs, hate speech, threats, harassment, promotional links, betting/scam spam, and gibberish floods.',
          'Reply ONLY with JSON: {"allowed":true|false,"category":"clean|profanity|adult|harassment|hate|threat|spam","reason":"short reason"}',
        ].join(' '),
        userPrompt: JSON.stringify({ message: trimmed }),
        maxTokens: 90,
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
                reason: parsed.reason || 'Message flagged by AI moderation.',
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
