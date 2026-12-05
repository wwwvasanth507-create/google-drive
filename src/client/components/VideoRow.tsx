import { Clock, Play } from 'lucide-react';
import type { MediaChapter, MediaItem } from '../../shared/catalog';
import type { WatchProgressEntry } from '../data/progress';

interface ScenesRowProps {
  item: MediaItem;
  onSelectScene: (seconds: number) => void;
}

function formatSceneTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function ScenesRow({ item, onSelectScene }: ScenesRowProps) {
  if (!item.chapters.length) return null;

  return (
    <section id="scenes-row" className="lm-section">
      <div className="lm-section-head">
        <div>
          <span className="lm-section-kicker">JUMP TO MOMENT</span>
          <h2 className="lm-section-title">Featured Scenes</h2>
        </div>
      </div>

      <div className="lm-scenes-rail">
        {item.chapters.map((scene: MediaChapter, index: number) => (
          <button
            key={scene.label}
            type="button"
            className="lm-scene-card"
            onClick={() => onSelectScene(scene.timeSeconds)}
            style={{ ['--scene-tint' as string]: scene.tint }}
          >
            <div className="lm-scene-media">
              <img src={item.poster} alt={scene.label} loading="lazy" />
              <div className="lm-scene-scrim" />
              <span className="lm-scene-num">0{index + 1}</span>
              <span className="lm-scene-time">
                <Clock size={11} />
                {formatSceneTime(scene.timeSeconds)}
              </span>
              <span className="lm-scene-play">
                <Play size={15} fill="currentColor" />
              </span>
            </div>
            <div className="lm-scene-body">
              <h3>{scene.label}</h3>
              <p>{scene.description}</p>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

interface CatalogRowProps {
  items: MediaItem[];
  activeSlug: string;
  watchProgress: Record<string, WatchProgressEntry>;
  onSelectItem: (item: MediaItem, startAt?: number) => void;
}

export function CatalogRow({
  items,
  activeSlug,
  watchProgress,
  onSelectItem,
}: CatalogRowProps) {
  return (
    <section id="catalog-row" className="lm-section">
      <div className="lm-section-head">
        <div>
          <span className="lm-section-kicker">CURATED COLLECTION</span>
          <h2 className="lm-section-title">Now Streaming</h2>
        </div>
      </div>

      <div className="lm-catalog-grid">
        {items.map((item) => {
          const isActive = item.slug === activeSlug;
          const prog = watchProgress[item.slug];
          const pct =
            prog && prog.duration > 0
              ? Math.min(100, Math.round((prog.currentTime / prog.duration) * 100))
              : 0;

          return (
            <button
              key={item.slug}
              type="button"
              className={`lm-catalog-card ${isActive ? 'is-active' : ''}`}
              onClick={() => onSelectItem(item, prog?.currentTime || 0)}
            >
              <div className="lm-catalog-poster">
                <img src={item.poster} alt={item.title} loading="lazy" />
                <div className="lm-catalog-scrim" />
                <span className="lm-catalog-badge">{isActive ? 'PLAYING' : item.quality}</span>
                <span className="lm-catalog-duration">{item.durationLabel}</span>
                <span className="lm-catalog-play">
                  <Play size={18} fill="currentColor" />
                </span>
                {pct > 0 && (
                  <div className="lm-catalog-prog-track">
                    <div className="lm-catalog-prog-fill" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
              <div className="lm-catalog-body">
                <h3>{item.title}</h3>
                <p>{item.subtitle}</p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
