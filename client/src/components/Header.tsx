import {
  Bell,
  BellRing,
  BookOpen,
  Download,
  LogIn,
  LogOut,
  Moon,
  Radio,
  ShieldCheck,
  Sparkles,
  Sun,
  WifiOff,
} from 'lucide-react';
import { PublicUser } from '../types';
import { WsConnectionStatus } from '../lib/wsClient';

export type AppTheme = 'night' | 'daylight' | 'calm';

interface HeaderProps {
  wsStatus: WsConnectionStatus;
  user: PublicUser | null;
  pushEnabled: boolean;
  theme: AppTheme;
  isStandalone: boolean;
  onChangeTheme: (theme: AppTheme) => void;
  onEnablePush: () => void;
  onOpenInstall: () => void;
  onOpenGuide: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({
  wsStatus,
  user,
  pushEnabled,
  theme,
  isStandalone,
  onChangeTheme,
  onEnablePush,
  onOpenInstall,
  onOpenGuide,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  const statusLabel =
    wsStatus === 'live'
      ? 'Live WS'
      : wsStatus === 'reconnecting'
        ? 'Reconnecting…'
        : wsStatus === 'offline'
          ? 'Offline Cached'
          : 'Connecting…';

  const statusClass =
    wsStatus === 'live'
      ? 'pill pill-live'
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? 'pill pill-warn'
        : 'pill pill-offline';

  const nextTheme: AppTheme = theme === 'night' ? 'daylight' : theme === 'daylight' ? 'calm' : 'night';
  const themeLabel = theme === 'night' ? 'Night' : theme === 'daylight' ? 'Daylight' : 'Calm';

  return (
    <header className="topbar" role="banner">
      <div className="brand-row">
        <img
          src="/logo-mark.png"
          alt="Krikbuzz Live emblem"
          className="brand-logo"
          width={42}
          height={42}
        />
        <div>
          <h1 className="brand-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span>Krikbuzz</span>
            <span className="brand-live-tag">LIVE</span>
          </h1>
          <div className="brand-sub">Real-Time Cricket Match Centre · AI Grounded</div>
        </div>
      </div>

      <div className="header-actions">
        <span className={statusClass} aria-live="polite">
          {wsStatus === 'offline' ? (
            <WifiOff size={14} aria-hidden="true" />
          ) : wsStatus === 'live' ? (
            <span className="pulse-dot" aria-hidden="true" />
          ) : (
            <Radio size={14} aria-hidden="true" />
          )}
          {statusLabel}
        </span>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChangeTheme(nextTheme)}
          title={`Theme: ${themeLabel} (click to cycle Night / Daylight / Calm)`}
          aria-label={`Switch theme, current theme is ${themeLabel}`}
        >
          {theme === 'night' ? (
            <Moon size={14} aria-hidden="true" />
          ) : theme === 'daylight' ? (
            <Sun size={14} aria-hidden="true" />
          ) : (
            <Sparkles size={14} aria-hidden="true" />
          )}
          <span>{themeLabel}</span>
        </button>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onOpenGuide}
          title="Cricket 101 & Live Match Guide"
          aria-label="Open Cricket 101 and Live Match Guide"
        >
          <BookOpen size={14} aria-hidden="true" />
          <span>Guide</span>
        </button>

        {!isStandalone && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={onOpenInstall}
            title="Install Krikbuzz Live as a mobile or desktop app"
            aria-label="Get App"
          >
            <Download size={14} aria-hidden="true" />
            <span>Get App</span>
          </button>
        )}

        <button
          type="button"
          className={`btn btn-sm ${pushEnabled ? 'btn-primary' : ''}`}
          onClick={onEnablePush}
          aria-label={pushEnabled ? 'Wicket push notifications active' : 'Enable wicket push notifications'}
        >
          {pushEnabled ? <BellRing size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
          <span>{pushEnabled ? 'Alerts On' : 'Wicket Alerts'}</span>
        </button>

        {user ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="pill" title={user.email}>
              {user.role === 'admin' && <ShieldCheck size={14} color="var(--amber)" aria-hidden="true" />}
              <span>{user.name}</span>
              <span style={{ color: 'var(--text-muted)', textTransform: 'uppercase', fontSize: '0.67rem' }}>
                {user.role}
              </span>
            </span>
            <button type="button" className="btn btn-sm" onClick={onLogout} aria-label="Sign out">
              <LogOut size={14} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-sm btn-primary" onClick={onOpenAuth}>
            <LogIn size={14} aria-hidden="true" />
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}
