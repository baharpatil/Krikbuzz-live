import { useEffect } from 'react';
import { CheckCircle2, Download, Smartphone, WifiOff, X } from 'lucide-react';

interface InstallAppModalProps {
  canPromptInstall: boolean;
  isStandalone: boolean;
  onTriggerNativeInstall: () => Promise<void>;
  onClose: () => void;
}

export function InstallAppModal({
  canPromptInstall,
  isStandalone,
  onTriggerNativeInstall,
  onClose,
}: InstallAppModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="install-title" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 id="install-title" style={{ margin: 0, fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Smartphone size={18} color="var(--emerald-bright)" />
            Get Krikbuzz Live App (PWA)
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close install guide">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <img
            src="/logo-mark.png"
            alt="Krikbuzz Live App Icon"
            width={54}
            height={54}
            style={{ borderRadius: 14, border: '1px solid var(--border-strong)', flexShrink: 0 }}
          />
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
            Krikbuzz Live is both a live website and an installable Progressive Web App (PWA) — no app store needed!
            Once installed, it launches full-screen from your home screen and keeps your scorecard cached offline.
          </p>
        </div>

        {isStandalone ? (
          <div className="alert alert-info" style={{ marginBottom: 12 }}>
            <CheckCircle2 size={17} />
            <span>You are already running Krikbuzz Live as an installed App!</span>
          </div>
        ) : canPromptInstall ? (
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', marginBottom: 14, padding: '11px 14px' }}
            onClick={() => void onTriggerNativeInstall()}
          >
            <Download size={16} />
            Install Krikbuzz App Now
          </button>
        ) : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.84rem' }}>
          <div className="card" style={{ padding: 12, background: 'var(--surface-elevated)' }}>
            <strong>Android (Chrome / Edge)</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              Open the site menu (⋮) and tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
            </p>
          </div>
          <div className="card" style={{ padding: 12, background: 'var(--surface-elevated)' }}>
            <strong>iPhone / iPad (Safari)</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              Tap the <strong>Share</strong> button (□↑) at the bottom, scroll down, and tap <strong>Add to Home Screen</strong>.
            </p>
          </div>
          <div className="card" style={{ padding: 12, background: 'var(--surface-elevated)' }}>
            <strong>Desktop (Chrome / Edge)</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              Click the install icon in the right side of the address bar, or open browser menu → <strong>Save and share → Install Krikbuzz Live</strong>.
            </p>
          </div>
          <div className="alert alert-info">
            <WifiOff size={16} />
            <span>
              <strong>Offline Test:</strong> Switch to Airplane Mode or Chrome DevTools Offline after loading once — the app and last synced scorecard still open!
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
