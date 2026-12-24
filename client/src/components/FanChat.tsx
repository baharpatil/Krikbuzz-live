import { FormEvent, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { ApiError } from '../lib/api';
import { ChatMessageRecord, PublicUser } from '../types';

interface FanChatProps {
  messages: ChatMessageRecord[];
  user: PublicUser | null;
  onSendMessage: (text: string) => Promise<void>;
  onOpenAuth: () => void;
}

export function FanChat({ messages, user, onSendMessage, onOpenAuth }: FanChatProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    setErrorMsg(null);
    setSending(true);
    try {
      await onSendMessage(trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setErrorMsg(`Let's keep the stands friendly — blocked by AI moderation: ${err.details?.reason ?? err.message}`);
        } else if (err.status === 429) {
          setErrorMsg(`Catch your breath! Rate limit (5 msgs / 10s). Try again in ${err.details?.retryAfterSeconds ?? 5}s.`);
        } else {
          setErrorMsg(err.message);
        }
      } else {
        setErrorMsg('Failed to send message');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card" aria-label="Live Fan Chat">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <MessageSquare size={17} color="var(--emerald-bright)" aria-hidden="true" />
          Fan Chat
        </h2>
        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>AI Moderated · 5 msgs/10s</span>
      </div>

      <div className="feed-list" style={{ maxHeight: 320, marginBottom: 10 }}>
        {messages.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: '10px 0' }}>
            Stadium stand is quiet — drop the first cheer!
          </p>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'var(--surface-elevated)',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginBottom: 3 }}>
                <span style={{ fontWeight: 700, color: m.userRole === 'admin' ? 'var(--amber)' : 'var(--emerald-bright)' }}>
                  {m.userName}
                  {m.userRole === 'admin' ? ' · ADMIN' : ''}
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
              <div style={{ fontSize: '0.88rem', lineHeight: 1.35, wordBreak: 'break-word' }}>{m.text}</div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 10 }}>
          <ShieldAlert size={16} aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', gap: 8 }}>
        <input
          className="input"
          type="text"
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Cheer your team… (cricket banter welcome)' : 'Sign in to join fan chat'}
          aria-label="Fan chat message"
        />
        <button type="submit" className="btn btn-primary" disabled={sending || (Boolean(user) && !text.trim())} aria-label="Send message">
          <Send size={15} aria-hidden="true" />
        </button>
      </form>
    </section>
  );
}
