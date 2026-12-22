import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Clock,
  Play,
  RotateCcw,
  Share2,
  X,
} from 'lucide-react';
import type { CatalogShow, MediaItem } from '../../shared/catalog';
import {
  formatClock,
  getProgressPercent,
  isResumableProgress,
  type WatchProgressEntry,
} from '../data/preferences';

interface ShowDetailModalProps {
  show: CatalogShow | null;
  isBookmarked: boolean;
  watchProgress: Record<string, WatchProgressEntry>;
  onClose: () => void;
  onPlayItem: (item: MediaItem, startAt?: number) => void;
  onToggleBookmark: (show: CatalogShow) => void;
  onShare: (item: MediaItem) => void;
  onSelectTag: (tag: string) => void;
}

export function ShowDetailModal({
  show,
  isBookmarked,
  watchProgress,
  onClose,
  onPlayItem,
  onToggleBookmark,
  onShare,
  onSelectTag,
}: ShowDetailModalProps) {
  const [season, setSeason] = useState<number>(1);

  useEffect(() => {
    if (!show) return;
    const nums = Object.keys(show.seasons).map(Number).sort((a, b) => a - b);
    setSeason(nums[0] || 1);
  }, [show]);

  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show, onClose]);

  if (!show) return null;

  const rep = show.primaryItem;
  const prog = watchProgress[rep.slug];
  const canResume = !show.isSeries && isResumableProgress(prog);
  const seasonNums = Object.keys(show.seasons).map(Number).sort((a, b) => a - b);

  return (
    <div className="lm-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={show.title}>
      <div className="lm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lm-modal-hero">
          <img src={show.banner || show.poster} alt={show.title} />
          <div className="lm-modal-hero-scrim" />
          <button
            type="button"
            className="lm-modal-close"
            onClick={onClose}
            aria-label="Close details"
          >
            <X size={18} />
          </button>

          <div className="lm-modal-hero-body">
            <div className="lm-hero-chips">
              <span className="lm-chip lm-chip-accent">{show.category}</span>
              {rep.year && <span className="lm-chip">{rep.year}</span>}
              {rep.quality && <span className="lm-chip">{rep.quality}</span>}
              {rep.sizeLabel && <span className="lm-chip">{rep.sizeLabel}</span>}
              {rep.durationLabel && <span className="lm-chip">{rep.durationLabel}</span>}
            </div>
            <h2>{show.title}</h2>
            <p className="lm-modal-subtitle">{show.subtitle}</p>
          </div>
        </div>

        <div className="lm-modal-content">
          <div className="lm-modal-actions">
            <button
              type="button"
              className="lm-btn-primary"
              onClick={() => {
                onPlayItem(rep, 0);
                onClose();
              }}
            >
              <Play size={17} fill="currentColor" />
              <span>{show.isSeries ? 'Play Episode 1' : 'Play Now'}</span>
            </button>

            {canResume && (
              <button
                type="button"
                className="lm-btn-secondary"
                onClick={() => {
                  onPlayItem(rep, prog.currentTime);
                  onClose();
                }}
              >
                <RotateCcw size={15} />
                <span>Resume {formatClock(prog.currentTime)}</span>
              </button>
            )}

            <button
              type="button"
              className={`lm-btn-secondary ${isBookmarked ? 'is-saved' : ''}`}
              onClick={() => onToggleBookmark(show)}
            >
              {isBookmarked ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
              <span>{isBookmarked ? 'In My List' : 'My List'}</span>
            </button>

            <button
              type="button"
              className="lm-btn-secondary"
              onClick={() => onShare(rep)}
            >
              <Share2 size={15} />
              <span>Share</span>
            </button>
          </div>

          <p className="lm-modal-desc">{rep.description}</p>

          {rep.formatNote && (
            <p className="lm-modal-note">{rep.formatNote}</p>
          )}

          {rep.tags && rep.tags.length > 0 && (
            <div className="lm-tag-row">
              {rep.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="lm-tag-chip"
                  onClick={() => {
                    onSelectTag(tag);
                    onClose();
                  }}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          {show.isSeries && (
            <div className="lm-modal-section">
              <div className="lm-modal-section-head">
                <h3>Episodes</h3>
                <div className="lm-season-row">
                  {seasonNums.map((sNum) => (
                    <button
                      key={sNum}
                      type="button"
                      className={`lm-season-pill ${season === sNum ? 'is-active' : ''}`}
                      onClick={() => setSeason(sNum)}
                    >
                      Season {sNum} ({show.seasons[sNum].length})
                    </button>
                  ))}
                </div>
              </div>

              <div className="lm-ep-list">
                {(show.seasons[season] || show.episodes).map((ep, idx) => {
                  const epNum = ep.episode ?? idx + 1;
                  const epProg = watchProgress[ep.slug];
                  const pct = getProgressPercent(epProg);
                  return (
                    <button
                      key={ep.slug}
                      type="button"
                      className="lm-ep-list-item"
                      onClick={() => {
                        onPlayItem(ep, isResumableProgress(epProg) ? epProg.currentTime : 0);
                        onClose();
                      }}
                    >
                      <span className="lm-ep-num">{String(epNum).padStart(2, '0')}</span>
                      <div className="lm-ep-info">
                        <strong>{ep.title}</strong>
                        <span>{ep.subtitle}</span>
                        {pct > 2 && (
                          <div className="lm-ep-prog">
                            <div style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      <span className="lm-ep-dur">{ep.durationLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!show.isSeries && rep.chapters && rep.chapters.length > 0 && (
            <div className="lm-modal-section">
              <h3>Scenes &amp; Chapters</h3>
              <div className="lm-scenes-grid">
                {rep.chapters.map((ch, idx) => (
                  <button
                    key={`${ch.label}-${idx}`}
                    type="button"
                    className="lm-scene-row"
                    onClick={() => {
                      onPlayItem(rep, ch.timeSeconds);
                      onClose();
                    }}
                  >
                    <span className="lm-scene-idx" style={{ backgroundColor: ch.tint }}>
                      {idx + 1}
                    </span>
                    <div className="lm-scene-info">
                      <strong>{ch.label}</strong>
                      <span>{ch.description}</span>
                    </div>
                    <span className="lm-scene-time">
                      <Clock size={12} />
                      {formatClock(ch.timeSeconds)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
