import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Film,
  Link2,
  Play,
  Plus,
  Radio,
  Sparkles,
} from 'lucide-react';
import type { CatalogVideo, DriveVideoMeta } from '../../shared/drive';

interface HeroSectionProps {
  video: CatalogVideo;
  liveMeta: DriveVideoMeta | null;
  resumeTime: number | null;
  onPlayNow: (startAt?: number) => void;
  onQuickPlayUrl: (rawUrl: string) => Promise<void>;
  onOpenAddModal: () => void;
}

function formatClock(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function HeroSection({
  video,
  liveMeta,
  resumeTime,
  onPlayNow,
  onQuickPlayUrl,
  onOpenAddModal,
}: HeroSectionProps) {
  const [quickInput, setQuickInput] = useState('');
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const displayTitle = liveMeta?.title && video.isCustom ? liveMeta.title : video.title;
  const sizeBadge = liveMeta?.sizeFormatted || video.sizeFormatted || 'HD Stream';

  async function handleQuickSubmit(e: FormEvent) {
    e.preventDefault();
    if (!quickInput.trim()) return;
    setQuickError(null);
    setQuickLoading(true);
    try {
      await onQuickPlayUrl(quickInput);
      setQuickInput('');
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Could not load that Drive link');
    } finally {
      setQuickLoading(false);
    }
  }

  return (
    <section id="hero-section" className="cd-hero">
      <div className="cd-hero-backdrop">
        <img
          src={`/api/thumb/${encodeURIComponent(video.id)}`}
          alt={displayTitle}
          className="cd-hero-img"
        />
        <div className="cd-hero-scrim" />
        <div className="cd-hero-glow" />
      </div>

      <div className="cd-hero-content">
        <div className="cd-hero-badges">
          <span className="cd-pill cd-pill-crimson">
            <Radio size={12} />
            {video.badge}
          </span>
          <span className="cd-pill cd-pill-glass">
            <Film size={12} />
            {sizeBadge}
          </span>
          <span className="cd-pill cd-pill-glass">
            <CheckCircle2 size={12} />
            Edge Direct Stream
          </span>
          {video.year && <span className="cd-pill cd-pill-glass">{video.year}</span>}
        </div>

        <h1 className="cd-hero-title">{displayTitle}</h1>

        {video.subtitle && <p className="cd-hero-subtitle">{video.subtitle}</p>}

        <p className="cd-hero-desc">{video.description}</p>

        <div className="cd-hero-tags">
          {video.tags.map((tag) => (
            <span key={tag} className="cd-tag">
              {tag}
            </span>
          ))}
        </div>

        <div className="cd-hero-actions">
          <button type="button" className="cd-btn-primary" onClick={() => onPlayNow(0)}>
            <Play size={19} fill="currentColor" />
            <span>Play Direct</span>
          </button>

          {resumeTime && resumeTime > 5 && (
            <button
              type="button"
              className="cd-btn-secondary"
              onClick={() => onPlayNow(resumeTime)}
            >
              <Sparkles size={17} />
              <span>Resume {formatClock(resumeTime)}</span>
            </button>
          )}

          <button type="button" className="cd-btn-ghost" onClick={onOpenAddModal}>
            <Plus size={17} />
            <span>Add to Library</span>
          </button>

          <a
            href={video.driveUrl}
            target="_blank"
            rel="noreferrer"
            className="cd-btn-ghost"
          >
            <ExternalLink size={16} />
            <span>Drive Source</span>
          </a>
        </div>

        <form className="cd-quick-stream" onSubmit={handleQuickSubmit}>
          <div className="cd-quick-input-wrap">
            <Link2 size={16} className="cd-quick-icon" />
            <input
              type="text"
              value={quickInput}
              onChange={(e) => {
                setQuickInput(e.target.value);
                if (quickError) setQuickError(null);
              }}
              placeholder="Paste any public Google Drive video URL or File ID to stream instantly..."
              aria-label="Google Drive URL or File ID"
            />
          </div>
          <button
            type="submit"
            className="cd-quick-submit"
            disabled={quickLoading || !quickInput.trim()}
          >
            {quickLoading ? 'Loading...' : 'Stream Link'}
          </button>
        </form>

        {quickError && <p className="cd-quick-error">{quickError}</p>}
      </div>
    </section>
  );
}
