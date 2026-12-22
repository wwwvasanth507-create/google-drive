import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import '../styles/index.css';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __luminaInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

// Capture beforeinstallprompt immediately before React mounts so it is never missed
window.__luminaInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__luminaInstallPrompt = e as BeforeInstallPromptEvent;
  window.dispatchEvent(new CustomEvent('lumina:install-ready'));
});

window.addEventListener('appinstalled', () => {
  window.__luminaInstallPrompt = null;
  window.dispatchEvent(new CustomEvent('lumina:app-installed'));
});

// Register PWA Service Worker (required for install prompt on Chrome/Edge)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
