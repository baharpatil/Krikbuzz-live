export type MascotMood = 'live' | 'four' | 'six' | 'wicket' | 'freehit' | 'tense' | 'sleeping' | 'celebrating';

interface KrikkuMascotProps {
  mood: MascotMood;
  caption?: string;
}

const DEFAULT_CAPTIONS: Record<MascotMood, string> = {
  live: 'Krikku is locked in on the crease!',
  four: 'Cracking FOUR! Boundary glow!',
  six: 'MASSIVE SIX! Into the stands!',
  wicket: 'WICKET! Stumps rattled!',
  freehit: 'FREE HIT! Swing hard, no fear!',
  tense: 'Nail-biter finish — stay calm!',
  sleeping: 'Stumps drawn — waiting for next match',
  celebrating: 'Match complete! What a contest!',
};

export function KrikkuMascot({ mood, caption }: KrikkuMascotProps) {
  const isJumping = mood === 'six' || mood === 'four' || mood === 'celebrating';
  const ballFill =
    mood === 'wicket'
      ? '#ef4444'
      : mood === 'six'
        ? '#f59e0b'
        : mood === 'four'
          ? '#38bdf8'
          : mood === 'freehit'
            ? '#eab308'
            : '#10b981';

  return (
    <div className="mascot-wrap" aria-label={`Mascot Krikku: ${caption ?? DEFAULT_CAPTIONS[mood]}`}>
      <svg
        width="40"
        height="40"
        viewBox="0 0 64 64"
        className={isJumping ? 'mascot-jump' : 'mascot-bob'}
        aria-hidden="true"
      >
        {/* Helmet / cap */}
        <path d="M16 26 C16 14, 48 14, 48 26 Z" fill="#064e3b" stroke="#34d399" strokeWidth="2" />
        <path d="M44 23 L56 26 L44 28 Z" fill="#34d399" />

        {/* Cricket ball body */}
        <circle cx="32" cy="36" r="19" fill={ballFill} stroke="#ecfdf5" strokeWidth="2" />
        {/* Seam */}
        <path d="M20 26 Q26 36 20 46" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="2" strokeDasharray="3 3" />
        <path d="M44 26 Q38 36 44 46" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="2" strokeDasharray="3 3" />

        {/* Eyes */}
        {mood === 'sleeping' ? (
          <>
            <path d="M23 34 Q26 37 29 34" fill="none" stroke="#052e16" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M35 34 Q38 37 41 34" fill="none" stroke="#052e16" strokeWidth="2.4" strokeLinecap="round" />
            <text x="48" y="16" fontSize="10" fontWeight="800" fill="#93b5a4">zZ</text>
          </>
        ) : mood === 'wicket' ? (
          <>
            <circle cx="26" cy="34" r="3.4" fill="#fff" />
            <circle cx="26" cy="34" r="1.5" fill="#111" />
            <circle cx="38" cy="34" r="3.4" fill="#fff" />
            <circle cx="38" cy="34" r="1.5" fill="#111" />
            <circle cx="32" cy="43" r="3" fill="#450a0a" />
          </>
        ) : (
          <>
            <circle cx="26" cy="34" r="2.8" fill="#052e16" />
            <circle cx="27" cy="33" r="0.9" fill="#ffffff" />
            <circle cx="38" cy="34" r="2.8" fill="#052e16" />
            <circle cx="39" cy="33" r="0.9" fill="#ffffff" />
            {mood === 'tense' ? (
              <line x1="27" y1="43" x2="37" y2="42" stroke="#052e16" strokeWidth="2.2" strokeLinecap="round" />
            ) : (
              <path d="M26 41 Q32 47 38 41" fill="none" stroke="#052e16" strokeWidth="2.4" strokeLinecap="round" />
            )}
          </>
        )}

        {/* Blush cheeks */}
        <circle cx="21" cy="38" r="2.2" fill="rgba(255,255,255,0.28)" />
        <circle cx="43" cy="38" r="2.2" fill="rgba(255,255,255,0.28)" />

        {/* Sparkle on six/four */}
        {isJumping && (
          <>
            <circle cx="11" cy="18" r="2.5" fill="#fde047" />
            <circle cx="53" cy="15" r="2.5" fill="#fde047" />
          </>
        )}
      </svg>

      <div style={{ fontSize: '0.76rem', lineHeight: 1.25, maxWidth: 155 }}>
        <div style={{ fontWeight: 700, color: 'var(--text)' }}>Krikku</div>
        <div style={{ color: 'var(--text-muted)' }}>{caption ?? DEFAULT_CAPTIONS[mood]}</div>
      </div>
    </div>
  );
}
