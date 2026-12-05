import { Clock, Play, Plus, Trash2 } from 'lucide-react';
import type { CatalogVideo, VideoChapter } from '../../shared/drive';
import type { WatchProgressEntry } from '../data/featured';

interface ChaptersRowProps {
  video: CatalogVideo;
  onSelectChapter: (seconds: number) => void;
}

function formatChapterTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function ChaptersRow({ video, onSelectChapter }: ChaptersRowProps) {
  if (!video.chapters || video.chapters.length === 0) {
    return null;
  }

  return (
    <section id="chapters-row" className="cd-section">
      <div className="cd-section-head">
        <div>
          <span className="cd-section-eyebrow">JUMP TO SCENE</span>
          <h2 className="cd-section-title">Key Moments in {video.title}</h2>
        </div>
      </div>

      <div className="cd-chapters-grid">
        {video.chapters.map((chapter: VideoChapter, index: number) => (
          <button
            key={chapter.label}
            type="button"
            className="cd-chapter-card"
            onClick={() => onSelectChapter(chapter.timeSeconds)}
          >
            <div className="cd-chapter-thumb">
              <img
                src={`/api/thumb/${encodeURIComponent(video.id)}`}
                alt={chapter.label}
                loading="lazy"
              />
              <div className="cd-chapter-overlay">
                <span className="cd-chapter-index">0{index + 1}</span>
                <span className="cd-chapter-play">
                  <Play size={16} fill="currentColor" />
                </span>
              </div>
              <span className="cd-chapter-time">
                <Clock size={11} />
                {formatChapterTime(chapter.timeSeconds)}
              </span>
            </div>
            <div className="cd-chapter-body">
              <h3>{chapter.label}</h3>
              <p>{chapter.description}</p>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

interface LibraryRowProps {
  videos: CatalogVideo[];
  activeVideoId: string;
  watchProgress: Record<string, WatchProgressEntry>;
  onSelectVideo: (video: CatalogVideo, startAt?: number) => void;
  onRemoveCustom: (videoId: string) => void;
  onOpenAddModal: () => void;
}

export function LibraryRow({
  videos,
  activeVideoId,
  watchProgress,
  onSelectVideo,
  onRemoveCustom,
  onOpenAddModal,
}: LibraryRowProps) {
  return (
    <section id="library-row" className="cd-section">
      <div className="cd-section-head">
        <div>
          <span className="cd-section-eyebrow">PERSONAL STREAMING VAULT</span>
          <h2 className="cd-section-title">Your Google Drive Catalog</h2>
        </div>
        <button type="button" className="cd-btn-secondary" onClick={onOpenAddModal}>
          <Plus size={16} />
          <span>Add Drive Link</span>
        </button>
      </div>

      <div className="cd-cards-grid">
        {videos.map((item) => {
          const isActive = item.id === activeVideoId;
          const progress = watchProgress[item.id];
          const progressPct =
            progress && progress.duration > 0
              ? Math.min(100, Math.round((progress.currentTime / progress.duration) * 100))
              : 0;

          return (
            <article
              key={item.id}
              className={`cd-video-card ${isActive ? 'is-active' : ''}`}
            >
              <div
                className="cd-card-poster"
                onClick={() => onSelectVideo(item, progress?.currentTime || 0)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectVideo(item, progress?.currentTime || 0);
                  }
                }}
              >
                <img
                  src={`/api/thumb/${encodeURIComponent(item.id)}`}
                  alt={item.title}
                  loading="lazy"
                />
                <div className="cd-card-scrim" />
                <span className="cd-card-badge">{isActive ? 'NOW PLAYING' : item.badge}</span>
                {item.sizeFormatted && (
                  <span className="cd-card-size">{item.sizeFormatted}</span>
                )}
                <div className="cd-card-play-pill">
                  <Play size={18} fill="currentColor" />
                </div>

                {progressPct > 0 && (
                  <div className="cd-card-progress-track">
                    <div
                      className="cd-card-progress-fill"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="cd-card-info">
                <div className="cd-card-title-row">
                  <h3 onClick={() => onSelectVideo(item, progress?.currentTime || 0)}>
                    {item.title}
                  </h3>
                  {item.isCustom && (
                    <button
                      type="button"
                      className="cd-card-delete"
                      onClick={() => onRemoveCustom(item.id)}
                      title="Remove from library"
                      aria-label={`Remove ${item.title}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                <p>{item.subtitle || item.description}</p>
              </div>
            </article>
          );
        })}

        <button type="button" className="cd-add-card" onClick={onOpenAddModal}>
          <span className="cd-add-card-icon">
            <Plus size={26} />
          </span>
          <strong>Stream Another Link</strong>
          <span>Paste any public Google Drive file link</span>
        </button>
      </div>
    </section>
  );
}
