import { FormEvent, useRef, useState } from 'react';
import { Bot, Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';
import { api, ApiError } from '../lib/api';

interface AskMatchProps {
  matchId: string;
  token: string | null;
}

interface QaItem {
  id: string;
  question: string;
  answer: string;
  refused: boolean;
  source: string;
}

const SAMPLE_QUESTIONS = [
  '🏆 Who is the top scorer?',
  '🎯 Who has taken the most wickets?',
  '🔥 How many sixes and fours?',
  '⚡ What happened on the last ball?',
  'What is the weather forecast?',
];

const ASK_EMOJIS = ['🏆', '🏏', '🔥', '🎯', '⚡', '📊', '👏'];

export function AskMatch({ matchId, token }: AskMatchProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakAnswers, setSpeakAnswers] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);
  const recognitionRef = useRef<any>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const submitQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setLoading(true);
    setVoiceError(null);
    try {
      const res = await api.askMatch(matchId, trimmed, token);
      const entry: QaItem = {
        id: `${Date.now()}-${Math.random()}`,
        question: trimmed,
        answer: res.answer,
        refused: res.refused,
        source: res.source,
      };
      setHistory((prev) => [entry, ...prev].slice(0, 12));
      setQuestion('');

      if (speakAnswers && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.answer);
        utter.rate = 1.03;
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setVoiceError(err instanceof ApiError ? err.message : 'Unable to reach Ask Match AI');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const insertEmoji = (emoji: string) => {
    setQuestion((prev) => `${prev}${emoji}`);
    inputRef.current?.focus();
  };

  const toggleVoice = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError('Voice transcription is not supported in this browser (try Chrome or Safari). You can still type or tap prompts above!');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    setVoiceError(null);
    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    let finalTranscript = '';
    recognition.onstart = () => setListening(true);
    recognition.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += transcript;
        } else {
          interim += transcript;
        }
      }
      setQuestion((finalTranscript || interim).trim());
    };
    recognition.onerror = (event: any) => {
      setListening(false);
      const code = String(event?.error ?? 'unknown');
      if (code === 'network' || code === 'service-not-allowed') {
        setVoiceError(
          'Live browser speech service is unavailable in this embedded window (requires Chrome/Safari with online speech access). Type your question or use the quick prompts above!',
        );
      } else if (code === 'not-allowed') {
        setVoiceError('Microphone permission was blocked. Allow mic access in browser settings or type your question.');
      } else if (code === 'no-speech') {
        setVoiceError('No speech detected — tap the mic again and speak clearly.');
      } else {
        setVoiceError(`Voice input paused (${code}). You can type or tap a quick prompt above.`);
      }
    };
    recognition.onend = () => {
      setListening(false);
      if (finalTranscript.trim()) {
        void submitQuestion(finalTranscript.trim());
      }
    };
    recognition.start();
  };

  return (
    <section className="card" aria-label="Ask the match AI">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Bot size={17} color="var(--emerald-bright)" aria-hidden="true" />
          Ask the Match
        </h2>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setSpeakAnswers((v) => !v)}
          aria-pressed={speakAnswers}
          title="Read AI answers aloud"
        >
          {speakAnswers ? <Volume2 size={14} color="var(--emerald-bright)" /> : <VolumeX size={14} />}
          <span>{speakAnswers ? 'Voice Out On' : 'Voice Out'}</span>
        </button>
      </div>

      <p style={{ margin: '0 0 10px', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
        Strictly grounded in stored ball-by-ball facts — supports text, voice (Chrome/Safari), and emojis!
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {SAMPLE_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            className="btn btn-sm"
            style={{ fontSize: '0.74rem' }}
            disabled={loading}
            onClick={() => void submitQuestion(q)}
          >
            {q}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 8 }} aria-label="Ask AI emoji shortcuts">
        {ASK_EMOJIS.map((em) => (
          <button
            key={em}
            type="button"
            className="cheer-btn"
            style={{ padding: '2px 7px', fontSize: '0.9rem' }}
            onClick={() => insertEmoji(em)}
            aria-label={`Insert ${em} into question`}
          >
            {em}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <input
          ref={inputRef}
          className="input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? 'Listening… speak your cricket question' : 'Ask e.g. "🏆 Who is the top scorer?"'}
          aria-label="Ask a question about the match"
        />
        <button
          type="button"
          className={`btn ${listening ? 'btn-danger' : ''}`}
          onClick={toggleVoice}
          aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
          title="Voice Ask the Match"
        >
          {listening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>
        <button type="submit" className="btn btn-primary" disabled={loading || !question.trim()} aria-label="Ask question">
          <Send size={15} />
        </button>
      </form>

      {voiceError && (
        <div className="alert alert-warn" role="alert" style={{ marginBottom: 10 }}>
          <span>{voiceError}</span>
        </div>
      )}

      {history.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
          {history.map((item) => (
            <div
              key={item.id}
              style={{
                padding: 10,
                borderRadius: 10,
                background: 'var(--surface-elevated)',
                border: `1px solid ${item.refused ? 'rgba(245, 158, 11, 0.4)' : 'var(--border)'}`,
              }}
            >
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                Q: {item.question}
              </div>
              <div style={{ fontSize: '0.88rem', lineHeight: 1.4 }}>{item.answer}</div>
              <div style={{ marginTop: 6, fontSize: '0.7rem', color: item.refused ? 'var(--amber)' : 'var(--emerald-bright)' }}>
                {item.refused ? 'Guardrail Refusal · Not in match data' : `Grounded Fact · ${item.source}`}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
