import { Play, RotateCcw, Sparkles } from 'lucide-react';
import type { MediaItem } from '../../shared/catalog';

interface HeroSectionProps {
  item: MediaItem;
  resumeTime: number | null;
  onWatchNow: (startAt?: number) => void;
}

function formatClock(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function HeroSection({ item, resumeTime, onWatchNow }: HeroSectionProps) {
  return (
    <section id="hero-section" className="lm-hero">
      <div className="lm-hero-media">
        <img src={item.poster} alt={item.title} className="lm-hero-poster" />
        <div className="lm-hero-scrim" />
      </div>

      <div className="lm-hero-inner">
        <div className="lm-hero-pills">
          <span className="lm-pill lm-pill-prism">
            <Sparkles size={12} />
            {item.badge}
          </span>
          <span className="lm-pill lm-pill-soft">{item.category}</span>
          <span className="lm-pill lm-pill-soft">{item.quality}</span>
          <span className="lm-pill lm-pill-soft">{item.year}</span>
        </div>

        <h1 className="lm-hero-title">{item.title}</h1>
        <p className="lm-hero-subtitle">{item.subtitle}</p>
        <p className="lm-hero-desc">{item.description}</p>

        <div className="lm-hero-actions">
          <button type="button" className="lm-btn-prism" onClick={() => onWatchNow(0)}>
            <Play size={18} fill="currentColor" />
            <span>Watch Now</span>
          </button>

          {resumeTime && resumeTime > 5 && (
            <button
              type="button"
              className="lm-btn-glass"
              onClick={() => onWatchNow(resumeTime)}
            >
              <RotateCcw size={16} />
              <span>Resume {formatClock(resumeTime)}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
