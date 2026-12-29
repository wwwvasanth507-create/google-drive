import { useEffect, useRef, useState } from 'react';
import {
  BellRing,
  Check,
  Copy,
  Download,
  Share,
  Smartphone,
  Sparkles,
  Tv,
  Zap,
} from 'lucide-react';

interface InstallAppGateProps {
  brandName: string;
  logoUrl: string;
  onInstalled?: () => void;
}

export function isRunningAsInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone
  );
  return standaloneMedia || iosStandalone;
}

function detectMobileEnv() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isInApp = /FBAN|FBAV|Instagram|WhatsApp|Telegram|Line|Snapchat|Twitter|wv\)/i.test(ua);
  return { isIOS, isAndroid, isInApp };
}

/**
 * Mobile-only notification-style install prompt.
 * Desktop browsers are never blocked.
 */
export function InstallAppGate({ brandName, logoUrl, onInstalled }: InstallAppGateProps) {
  const [hasPrompt, setHasPrompt] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(window.__luminaInstallPrompt) : false
  );
  const [installing, setInstalling] = useState(false);
  const [installDone, setInstallDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const env = detectMobileEnv();

  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onReady = () => setHasPrompt(Boolean(window.__luminaInstallPrompt));
    const onDone = () => {
      setInstallDone(true);
      setHasPrompt(false);
      setStatusNote('App installed! Launching installed app...');
      onInstalled?.();
    };
    const mql = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = () => {
      if (isRunningAsInstalledApp()) onInstalled?.();
    };
    window.addEventListener('lumina:install-ready', onReady);
    window.addEventListener('lumina:app-installed', onDone);
    mql?.addEventListener?.('change', onDisplayChange);
    return () => {
      window.removeEventListener('lumina:install-ready', onReady);
      window.removeEventListener('lumina:app-installed', onDone);
      mql?.removeEventListener?.('change', onDisplayChange);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, [onInstalled]);

  async function handleInstallClick() {
    const promptEvent = window.__luminaInstallPrompt;
    if (!promptEvent) {
      setStatusNote('Tap browser menu (⋮) → "Install app" or "Add to Home screen".');
      return;
    }

    setInstalling(true);
    setStatusNote(null);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallDone(true);
        setStatusNote('Installing! Open the LUMINA icon from your Home Screen.');
        window.__luminaInstallPrompt = null;
        setHasPrompt(false);
      } else {
        setStatusNote('Please install the app on mobile to enjoy full-screen cinema.');
      }
    } catch {
      setStatusNote('Tap browser menu (⋮) → "Install app" to continue.');
    } finally {
      setInstalling(false);
    }
  }

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusNote(window.location.href);
    }
  }

  return (
    <div className="lm-mob-install-backdrop" role="dialog" aria-modal="true" aria-label={`Install ${brandName}`}>
      <div className="lm-install-glow lm-install-glow-1" />
      <div className="lm-install-glow lm-install-glow-2" />

      {/* Animated push-notification style banner at top */}
      <div className="lm-notif-toast">
        <div className="lm-notif-icon">
          <BellRing size={16} />
        </div>
        <div className="lm-notif-body">
          <strong>{brandName} App Update</strong>
          <span>Tap Install below for full-screen HD mobile playback</span>
        </div>
        <span className="lm-notif-time">now</span>
      </div>

      {/* Bottom mobile app install sheet */}
      <div className="lm-install-sheet">
        <div className="lm-sheet-handle" />

        <div className="lm-sheet-head">
          <img src={logoUrl || '/icons/icon-192.png'} alt={brandName} className="lm-install-logo" />
          <div className="lm-sheet-title-wrap">
            <span className="lm-install-badge">
              <Smartphone size={11} />
              <span>Mobile App</span>
            </span>
            <h1>Install {brandName}</h1>
            <p className="lm-sheet-sub">
              Get the native full-screen experience right from your Home Screen.
            </p>
          </div>
        </div>

        <div className="lm-install-perks">
          <span><Tv size={13} /> True Fullscreen</span>
          <span><Zap size={13} /> Fast Launch</span>
          <span><Sparkles size={13} /> Live Sync</span>
        </div>

        {env.isInApp ? (
          <div className="lm-install-steps">
            <h3>Open in {env.isIOS ? 'Safari' : 'Chrome'} First</h3>
            <p className="lm-install-step-note">
              In-app browsers (WhatsApp / Instagram / Telegram) can&apos;t install apps directly.
            </p>
            <button
              type="button"
              className="lm-btn-primary lm-btn-shimmer lm-btn-lg lm-install-cta"
              onClick={() => void handleCopyUrl()}
            >
              {copied ? <Check size={18} /> : <Copy size={18} />}
              <span>{copied ? 'Link Copied!' : 'Copy Link to Open in Browser'}</span>
            </button>
          </div>
        ) : env.isIOS ? (
          <div className="lm-install-steps">
            <h3>Add to Home Screen (iPhone / iPad)</h3>
            <ol>
              <li>
                <span className="lm-step-num">1</span>
                <span>Tap <Share size={13} style={{ verticalAlign: 'middle' }} /> <strong>Share</strong> at the bottom of Safari.</span>
              </li>
              <li>
                <span className="lm-step-num">2</span>
                <span>Choose <strong>Add to Home Screen</strong>.</span>
              </li>
              <li>
                <span className="lm-step-num">3</span>
                <span>Open <strong>{brandName}</strong> from your Home Screen.</span>
              </li>
            </ol>
          </div>
        ) : (
          <div className="lm-sheet-action-block">
            <button
              type="button"
              className="lm-btn-primary lm-btn-shimmer lm-btn-pulse lm-btn-lg lm-install-cta"
              disabled={installing}
              onClick={() => void handleInstallClick()}
            >
              <Download size={19} />
              <span>
                {installing
                  ? 'Opening Installer...'
                  : hasPrompt
                  ? `Install ${brandName} App`
                  : `Install from Browser Menu`}
              </span>
            </button>
            {!hasPrompt && (
              <p className="lm-sheet-hint">
                Tap browser menu <strong>(⋮)</strong> → <strong>Install app</strong> / <strong>Add to Home screen</strong>.
              </p>
            )}
          </div>
        )}

        {statusNote && (
          <div className={`lm-install-note ${installDone ? 'is-ok' : ''}`}>{statusNote}</div>
        )}

        <div className="lm-install-foot">
          <button
            type="button"
            className="lm-link-btn"
            onClick={() => {
              if (isRunningAsInstalledApp()) {
                onInstalled?.();
              } else {
                setStatusNote('Open the installed LUMINA icon from your Home Screen to enter.');
              }
            }}
          >
            Already installed? Check now
          </button>
        </div>
      </div>
    </div>
  );
}
