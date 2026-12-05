import { useCallback, useEffect, useMemo, useState } from 'react';
import { DEFAULT_MEDIA_SLUG, MEDIA_CATALOG, type MediaItem } from '../shared/catalog';
import { CinemaPlayer } from './components/CinemaPlayer';
import { HeroSection } from './components/HeroSection';
import { Navbar } from './components/Navbar';
import { CatalogRow, ScenesRow } from './components/VideoRow';
import {
  loadWatchProgress,
  saveWatchProgress,
  type WatchProgressEntry,
} from './data/progress';

export function App() {
  const [activeSlug, setActiveSlug] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('watch');
    if (requested && MEDIA_CATALOG.some((item) => item.slug === requested)) {
      return requested;
    }
    return DEFAULT_MEDIA_SLUG;
  });

  const [watchProgress, setWatchProgress] = useState<Record<string, WatchProgressEntry>>(() =>
    loadWatchProgress()
  );
  const [scrolled, setScrolled] = useState(false);
  const [playRequestNonce, setPlayRequestNonce] = useState(0);
  const [requestedStartAt, setRequestedStartAt] = useState(0);

  const activeItem = useMemo<MediaItem>(
    () => MEDIA_CATALOG.find((item) => item.slug === activeSlug) || MEDIA_CATALOG[0],
    [activeSlug]
  );

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const scrollToSection = useCallback((sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const startPlayback = useCallback(
    (slug: string, startAt = 0) => {
      setActiveSlug(slug);
      setRequestedStartAt(startAt);
      setPlayRequestNonce((n) => n + 1);
      window.setTimeout(() => scrollToSection('player-stage'), 60);
    },
    [scrollToSection]
  );

  const handleProgressUpdate = useCallback(
    (slug: string, currentTime: number, duration: number) => {
      setWatchProgress(saveWatchProgress(slug, currentTime, duration));
    },
    []
  );

  const resumeTime = watchProgress[activeItem.slug]?.currentTime || null;

  return (
    <div className="lm-app">
      <div className="lm-aurora-bg" aria-hidden="true">
        <span className="lm-blob lm-blob-rose" />
        <span className="lm-blob lm-blob-violet" />
        <span className="lm-blob lm-blob-cyan" />
      </div>

      <Navbar scrolled={scrolled} onScrollToSection={scrollToSection} />

      <main className="lm-main">
        <HeroSection
          item={activeItem}
          resumeTime={resumeTime}
          onWatchNow={(startAt = 0) => startPlayback(activeItem.slug, startAt)}
        />

        <CinemaPlayer
          item={activeItem}
          playRequestNonce={playRequestNonce}
          requestedStartAt={requestedStartAt}
          onProgressUpdate={handleProgressUpdate}
        />

        <ScenesRow
          item={activeItem}
          onSelectScene={(seconds) => startPlayback(activeItem.slug, seconds)}
        />

        <CatalogRow
          items={MEDIA_CATALOG}
          activeSlug={activeItem.slug}
          watchProgress={watchProgress}
          onSelectItem={(item, startAt = 0) => startPlayback(item.slug, startAt)}
        />
      </main>

      <footer className="lm-footer">
        <div className="lm-footer-inner">
          <span className="lm-footer-brand">LUMINA</span>
          <span className="lm-footer-copy">Private Curated Cinema • Smooth Edge Streaming</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
