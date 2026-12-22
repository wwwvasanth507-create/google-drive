import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Monitor,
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

function detectEnvironment() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobile/i.test(ua);
  const isInApp = /FBAN|FBAV|Instagram|WhatsApp|Telegram|Line|Snapchat|Twitter|wv\)/i.test(ua);
  const isMacSafari = !isIOS && /Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Edg/i.test(ua);
  return { isIOS, isAndroid, isMobile, isInApp, isMacSafari };
}

export function InstallAppGate({ brandName, logoUrl, onInstalled }: InstallAppGateProps) {
  const [hasPrompt, setHasPrompt] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(window.__luminaInstallPrompt) : false
  );
  const [installing, setInstalling] = useState(false);
  const [installDone, setInstallDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const env = detectEnvironment();

  useEffect(() => {
    const onReady = () => setHasPrompt(Boolean(window.__luminaInstallPrompt));
    const onDone = () => {
      setInstallDone(true);
      setHasPrompt(false);
      setStatusNote('App installed! Opening your installed app...');
      onInstalled?.();
    };
    window.addEventListener('lumina:install-ready', onReady);
    window.addEventListener('lumina:app-installed', onDone);
    const poll = window.setInterval(() => {
      if (isRunningAsInstalledApp()) {
        onInstalled?.();
      } else if (window.__luminaInstallPrompt) {
        setHasPrompt(true);
      }
    }, 1000);
    return () => {
      window.removeEventListener('lumina:install-ready', onReady);
      window.removeEventListener('lumina:app-installed', onDone);
      window.clearInterval(poll);
    };
  }, [onInstalled]);

  async function handleInstallClick() {
    const promptEvent = window.__luminaInstallPrompt;
    if (!promptEvent) {
      setStatusNote(
        env.isMobile
          ? 'Tap the browser menu (⋮) → "Install app" or "Add to Home screen".'
          : 'Click the Install icon inside your browser address bar or Menu → "Install LUMINA".'
      );
      return;
    }

    setInstalling(true);
    setStatusNote(null);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallDone(true);
        setStatusNote('Installed! Launch LUMINA from your Home Screen or Desktop.');
        window.__luminaInstallPrompt = null;
        setHasPrompt(false);
      } else {
        setStatusNote('Installation is required to continue. Tap "Install App" whenever ready.');
      }
    } catch {
      setStatusNote('Please use your browser menu → "Install app" to continue.');
    } finally {
      setInstalling(false);
    }
  }

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusNote(window.location.href);
    }
  }

  return (
    <div className="lm-install-gate" role="dialog" aria-modal="true" aria-label={`Install ${brandName}`}>
      <div className="lm-install-glow lm-install-glow-1" />
      <div className="lm-install-glow lm-install-glow-2" />

      <div className="lm-install-card">
        <div className="lm-install-icon-wrap">
          <img src={logoUrl || '/icons/icon-192.png'} alt={brandName} className="lm-install-logo" />
          <span className="lm-install-badge">
            {env.isMobile ? <Smartphone size={12} /> : <Monitor size={12} />}
            <span>{env.isMobile ? 'Mobile App Required' : 'Desktop App Required'}</span>
          </span>
        </div>

        <h1>Install {brandName} App</h1>
        <p className="lm-install-lead">
          To watch movies, series, and music in full-screen HD, please install the{' '}
          <strong>{brandName}</strong> app and launch it from your{' '}
          {env.isMobile ? 'Home Screen' : 'Desktop / App Dock'}.
        </p>

        <div className="lm-install-perks">
          <span><Tv size={14} /> Full-Screen Cinema</span>
          <span><Zap size={14} /> Instant Launch</span>
          <span><Sparkles size={14} /> Live Sync</span>
        </div>

        {env.isInApp ? (
          <div className="lm-install-steps">
            <h3>Open in {env.isIOS ? 'Safari' : 'Chrome'} to Install</h3>
            <p className="lm-install-step-note">
              In-app browsers (WhatsApp / Instagram / Telegram) cannot install apps directly.
            </p>
            <button type="button" className="lm-btn-primary lm-btn-lg lm-install-cta" onClick={() => void handleCopyUrl()}>
              {copied ? <Check size={18} /> : <Copy size={18} />}
              <span>{copied ? 'Link Copied — Open in Browser' : 'Copy Link to Open in Browser'}</span>
            </button>
          </div>
        ) : env.isIOS ? (
          <div className="lm-install-steps">
            <h3>Install on iPhone / iPad (3 Quick Steps)</h3>
            <ol>
              <li>
                <span className="lm-step-num">1</span>
                <span>Tap the <Share size={13} style={{ verticalAlign: 'middle' }} /> <strong>Share</strong> button at the bottom of Safari.</span>
              </li>
              <li>
                <span className="lm-step-num">2</span>
                <span>Scroll down and tap <strong>Add to Home Screen</strong>.</span>
              </li>
              <li>
                <span className="lm-step-num">3</span>
                <span>Tap <strong>Add</strong>, then open <strong>{brandName}</strong> from your Home Screen.</span>
              </li>
            </ol>
          </div>
        ) : hasPrompt ? (
          <button
            type="button"
            className="lm-btn-primary lm-btn-lg lm-install-cta"
            disabled={installing}
            onClick={() => void handleInstallClick()}
          >
            <Download size={19} />
            <span>{installing ? 'Opening Installer...' : `Install ${brandName} App Now`}</span>
          </button>
        ) : env.isMacSafari ? (
          <div className="lm-install-steps">
            <h3>Install on Mac (Safari)</h3>
            <ol>
              <li><span className="lm-step-num">1</span><span>Click <strong>File</strong> in the top menu bar.</span></li>
              <li><span className="lm-step-num">2</span><span>Choose <strong>Add to Dock…</strong></span></li>
              <li><span className="lm-step-num">3</span><span>Launch <strong>{brandName}</strong> from your Dock.</span></li>
            </ol>
          </div>
        ) : (
          <div className="lm-install-steps">
            <h3>{env.isMobile ? 'Install from Browser Menu' : 'Install from Address Bar'}</h3>
            <ol>
              <li>
                <span className="lm-step-num">1</span>
                <span>
                  {env.isMobile
                    ? 'Tap the menu (⋮) in Chrome or Edge.'
                    : 'Click the Install icon (⊕) on the right side of the address bar.'}
                </span>
              </li>
              <li>
                <span className="lm-step-num">2</span>
                <span>Select <strong>Install {brandName}</strong> / <strong>Add to Home screen</strong>.</span>
              </li>
              <li>
                <span className="lm-step-num">3</span>
                <span>Open the installed <strong>{brandName}</strong> app icon to start watching.</span>
              </li>
            </ol>
            <button
              type="button"
              className="lm-btn-secondary lm-install-cta"
              onClick={() => void handleInstallClick()}
            >
              <ExternalLink size={15} />
              <span>Retry Install Prompt</span>
            </button>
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
                setStatusNote('Still running in browser tab. Please open the installed LUMINA app icon.');
              }
            }}
          >
            Already installed? Check again
          </button>
        </div>
      </div>
    </div>
  );
}
