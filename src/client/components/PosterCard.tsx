import { useEffect, useState } from 'react';
import { Bookmark, BookmarkCheck, Film, Info, Play } from 'lucide-react';
import type { CatalogShow } from '../../shared/catalog';
import { getProgressPercent, type WatchProgressEntry } from '../data/preferences';

interface PosterCardProps {
  show: CatalogShow;
  isActive?: boolean;
  isBookmarked?: boolean;
  badgeLabel?: string;
  progressEntry?: WatchProgressEntry;
  compact?: boolean;
  onPlay: (show: CatalogShow) => void;
  onInfo: (show: CatalogShow) => void;
  onToggleBookmark: (show: CatalogShow) => void;
}

export function PosterCard({
  show,
  isActive = false,
  isBookmarked = false,
  badgeLabel,
  progressEntry,
  compact = false,
  onPlay,
  onInfo,
  onToggleBookmark,
}: PosterCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [show.poster]);
  const progressPct = getProgressPercent(progressEntry);
  const topBadge =
    badgeLabel ||
    (show.isSeries ? `${Object.keys(show.seasons).length}S • ${show.episodes.length}EP` : show.quality);
  const subMeta = show.isSeries
    ? `${show.category} • ${show.episodes.length} Episodes`
    : [show.primaryItem.year, show.primaryItem.durationLabel || show.category]
        .filter(Boolean)
        .join(' • ');

  return (
    <article className={`lm-card ${isActive ? 'is-active' : ''} ${compact ? 'is-compact' : ''}`}>
      <div
        className="lm-card-media"
        role="button"
        tabIndex={0}
        aria-label={`Play ${show.title}`}
        onClick={() => onPlay(show)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlay(show);
          }
        }}
      >
        {!imgFailed && show.poster ? (
          <img
            src={show.poster}
            alt={show.title}
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="lm-card-fallback">
            <Film size={28} />
            <span>{show.title}</span>
          </div>
        )}

        <div className="lm-card-scrim" />

        <div className="lm-card-top">
          {topBadge && (
            <span className={`lm-card-badge ${badgeLabel ? 'is-hero' : ''}`}>{topBadge}</span>
          )}
          <div className="lm-card-quick-actions">
            <button
              type="button"
              className={`lm-card-action ${isBookmarked ? 'is-saved' : ''}`}
              aria-label={isBookmarked ? `Remove ${show.title} from My List` : `Save ${show.title} to My List`}
              title={isBookmarked ? 'Saved in My List' : 'Save to My List'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleBookmark(show);
              }}
            >
              {isBookmarked ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
            </button>
            <button
              type="button"
              className="lm-card-action"
              aria-label={`Details for ${show.title}`}
              title="Details & Episodes"
              onClick={(e) => {
                e.stopPropagation();
                onInfo(show);
              }}
            >
              <Info size={14} />
            </button>
          </div>
        </div>

        {isActive && <span className="lm-card-playing">NOW PLAYING</span>}

        <span className="lm-card-play" aria-hidden="true">
          <Play size={19} fill="currentColor" style={{ marginLeft: 2 }} />
        </span>

        {progressPct > 2 && progressPct < 96 && (
          <div className="lm-card-progress" aria-label={`${Math.round(progressPct)}% watched`}>
            <div className="lm-card-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      <div className="lm-card-meta">
        <h3 className="lm-card-title" title={show.title}>
          {show.title}
        </h3>
        <p className="lm-card-sub">{subMeta}</p>
      </div>
    </article>
  );
}
