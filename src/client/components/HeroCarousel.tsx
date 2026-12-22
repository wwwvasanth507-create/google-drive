import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Info,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { CatalogShow } from '../../shared/catalog';
import {
  formatClock,
  isResumableProgress,
  type WatchProgressEntry,
} from '../data/preferences';

interface HeroCarouselProps {
  heading: string;
  shows: CatalogShow[];
  watchlistIds: Set<string>;
  watchProgress: Record<string, WatchProgressEntry>;
  onPlay: (show: CatalogShow, resume?: boolean) => void;
  onInfo: (show: CatalogShow) => void;
  onToggleBookmark: (show: CatalogShow) => void;
}

export function HeroCarousel({
  heading,
  shows,
  watchlistIds,
  watchProgress,
  onPlay,
  onInfo,
  onToggleBookmark,
}: HeroCarouselProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const safeCount = shows.length;
  const activeIdx = safeCount > 0 ? index % safeCount : 0;
  const active = shows[activeIdx];

  useEffect(() => {
    if (safeCount <= 1 || paused) return;
    const t = window.setInterval(() => {
      setIndex((i) => (i + 1) % safeCount);
    }, 6500);
    return () => window.clearInterval(t);
  }, [safeCount, paused]);

  if (!active) return null;

  const rep = active.primaryItem;
  const bgUrl = active.banner || active.poster;
  const saved = watchlistIds.has(active.id);
  const prog = watchProgress[rep.slug];
  const canResume = !active.isSeries && isResumableProgress(prog);

  return (
    <section
      className="lm-hero"
      aria-label={heading}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="lm-hero-bg">
        <img key={bgUrl} src={bgUrl} alt="" className="lm-hero-img" />
        <div className="lm-hero-overlay" />
        <div className="lm-hero-vignette" />
      </div>

      <div className="lm-hero-content">
        <div className="lm-hero-kicker">
          <Sparkles size={13} />
          <span>{rep.heroBadge || heading}</span>
        </div>

        <h1 className="lm-hero-title">{active.title}</h1>

        <div className="lm-hero-chips">
          <span className="lm-chip lm-chip-accent">{rep.category}</span>
          {rep.year && <span className="lm-chip">{rep.year}</span>}
          {rep.quality && <span className="lm-chip">{rep.quality}</span>}
          {active.isSeries ? (
            <span className="lm-chip">
              {Object.keys(active.seasons).length} Seasons • {active.episodes.length} Ep
            </span>
          ) : (
            rep.durationLabel && <span className="lm-chip">{rep.durationLabel}</span>
          )}
        </div>

        <p className="lm-hero-desc">{rep.description || active.subtitle}</p>

        <div className="lm-hero-actions">
          <button
            type="button"
            className="lm-btn-primary lm-btn-lg"
            onClick={() => onPlay(active, false)}
          >
            <Play size={18} fill="currentColor" />
            <span>{active.isSeries ? 'Watch Series' : 'Play Now'}</span>
          </button>

          {canResume && (
            <button
              type="button"
              className="lm-btn-glass lm-btn-lg"
              onClick={() => onPlay(active, true)}
            >
              <RotateCcw size={16} />
              <span>Resume {formatClock(prog.currentTime)}</span>
            </button>
          )}

          <button
            type="button"
            className={`lm-btn-glass ${saved ? 'is-saved' : ''}`}
            onClick={() => onToggleBookmark(active)}
          >
            {saved ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}
            <span>{saved ? 'Saved' : 'My List'}</span>
          </button>

          <button
            type="button"
            className="lm-btn-glass"
            onClick={() => onInfo(active)}
          >
            <Info size={17} />
            <span>Details</span>
          </button>
        </div>
      </div>

      {safeCount > 1 && (
        <>
          <button
            type="button"
            className="lm-hero-nav is-prev"
            aria-label="Previous featured title"
            onClick={() => setIndex((activeIdx - 1 + safeCount) % safeCount)}
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            className="lm-hero-nav is-next"
            aria-label="Next featured title"
            onClick={() => setIndex((activeIdx + 1) % safeCount)}
          >
            <ChevronRight size={20} />
          </button>
          <div className="lm-hero-dots" role="tablist" aria-label="Featured slides">
            {shows.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === activeIdx}
                aria-label={`Slide ${idx + 1}: ${s.title}`}
                className={`lm-hero-dot ${idx === activeIdx ? 'is-active' : ''}`}
                onClick={() => setIndex(idx)}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
