import {
  Clock,
  Film,
  Home,
  Moon,
  Music2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { MediaItem } from '../../shared/catalog';
import type { ThemeMode, WatchProgressEntry } from '../data/preferences';
import { CinemaPlayer } from './CinemaPlayer';

interface DesktopViewProps {
  items: MediaItem[];
  filteredItems: MediaItem[];
  activeItem: MediaItem;
  activeCategory: string;
  searchQuery: string;
  theme: ThemeMode;
  watchProgress: Record<string, WatchProgressEntry>;
  playRequestNonce: number;
  requestedStartAt: number;
  onCategoryChange: (cat: string) => void;
  onSearchChange: (q: string) => void;
  onToggleTheme: () => void;
  onStartPlayback: (slug: string, startAt?: number) => void;
  onProgressUpdate: (slug: string, currentTime: number, duration: number) => void;
}

function formatClock(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function DesktopView({
  items,
  filteredItems,
  activeItem,
  activeCategory,
  searchQuery,
  theme,
  watchProgress,
  playRequestNonce,
  requestedStartAt,
  onCategoryChange,
  onSearchChange,
  onToggleTheme,
  onStartPlayback,
  onProgressUpdate,
}: DesktopViewProps) {
  const resumeTime = watchProgress[activeItem.slug]?.currentTime || 0;

  return (
    <div className="pc-shell">
      {/* Left Desktop Sidebar */}
      <aside className="pc-sidebar">
        <div className="pc-brand">
          <span className="lm-brand-dot">
            <Sparkles size={16} />
          </span>
          <div>
            <strong>LUMINA</strong>
            <span>Cinema Studio</span>
          </div>
        </div>

        <nav className="pc-nav" aria-label="Desktop navigation">
          <button
            type="button"
            className={`pc-nav-item ${activeCategory === 'All' ? 'is-active' : ''}`}
            onClick={() => onCategoryChange('All')}
          >
            <Home size={18} />
            <span>All Titles</span>
          </button>
          <button
            type="button"
            className={`pc-nav-item ${activeCategory === 'Movies' ? 'is-active' : ''}`}
            onClick={() => onCategoryChange('Movies')}
          >
            <Film size={18} />
            <span>Tamil Movies</span>
          </button>
          <button
            type="button"
            className={`pc-nav-item ${activeCategory === 'Music Cinema' ? 'is-active' : ''}`}
            onClick={() => onCategoryChange('Music Cinema')}
          >
            <Music2 size={18} />
            <span>Music Cinema</span>
          </button>
        </nav>

        <div className="pc-sidebar-spacer" />

        <div className="pc-theme-box">
          <button type="button" className="pc-theme-toggle" onClick={onToggleTheme}>
            {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            <span>{theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}</span>
          </button>
        </div>
      </aside>

      {/* Main Desktop Workspace */}
      <div className="pc-main">
        <header className="pc-topbar">
          <div className="pc-search">
            <Search size={17} className="pc-search-icon" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search movies, music videos, actors..."
              aria-label="Search catalog"
            />
          </div>

          <div className="pc-topbar-right">
            <span className="pc-count-pill">{items.length} Titles Ready</span>
            <button
              type="button"
              className="lm-icon-circle"
              onClick={onToggleTheme}
              title={theme === 'light' ? 'Dark Mode' : 'Light Mode'}
            >
              {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            </button>
          </div>
        </header>

        {/* 2-Column Theater Stage */}
        <section id="player-stage" className="pc-theater-grid">
          <div className="pc-theater-primary">
            <CinemaPlayer
              item={activeItem}
              playRequestNonce={playRequestNonce}
              requestedStartAt={requestedStartAt}
              isMobileLayout={false}
              onProgressUpdate={onProgressUpdate}
            />

            <div className="pc-now-playing-card">
              <div className="pc-now-head">
                <div>
                  <div className="pc-badges">
                    <span className="lm-chip lm-chip-blue">{activeItem.badge}</span>
                    <span className="lm-chip">{activeItem.quality}</span>
                    <span className="lm-chip">{activeItem.durationLabel}</span>
                    <span className="lm-chip">{activeItem.sizeLabel}</span>
                  </div>
                  <h1 className="pc-title">{activeItem.title}</h1>
                  <p className="pc-subtitle">{activeItem.subtitle}</p>
                </div>

                <div className="pc-cta-row">
                  <button
                    type="button"
                    className="lm-btn-primary"
                    onClick={() => onStartPlayback(activeItem.slug, 0)}
                  >
                    <Play size={17} fill="currentColor" />
                    <span>Play Now</span>
                  </button>
                  {resumeTime > 5 && (
                    <button
                      type="button"
                      className="lm-btn-secondary"
                      onClick={() => onStartPlayback(activeItem.slug, resumeTime)}
                    >
                      <RotateCcw size={15} />
                      <span>Resume {formatClock(resumeTime)}</span>
                    </button>
                  )}
                </div>
              </div>
              <p className="pc-desc">{activeItem.description}</p>
            </div>
          </div>

          {/* Right Side Panel: Scenes + Up Next */}
          <aside className="pc-side-panel">
            <div className="pc-panel-block">
              <div className="pc-panel-head">
                <h3>Scenes in {activeItem.title}</h3>
                <span>Jump direct</span>
              </div>
              <div className="pc-scenes-list">
                {activeItem.chapters.map((ch, idx) => (
                  <button
                    key={ch.label}
                    type="button"
                    className="pc-scene-row"
                    onClick={() => onStartPlayback(activeItem.slug, ch.timeSeconds)}
                  >
                    <span className="pc-scene-idx" style={{ backgroundColor: ch.tint }}>
                      {idx + 1}
                    </span>
                    <div className="pc-scene-info">
                      <strong>{ch.label}</strong>
                      <span>{ch.description}</span>
                    </div>
                    <span className="pc-scene-time">
                      <Clock size={12} />
                      {formatClock(ch.timeSeconds)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="pc-panel-block">
              <div className="pc-panel-head">
                <h3>Up Next</h3>
                <span>JSON Catalog</span>
              </div>
              <div className="pc-upnext-list">
                {items.map((entry) => {
                  const isActive = entry.slug === activeItem.slug;
                  const prog = watchProgress[entry.slug];
                  return (
                    <button
                      key={entry.slug}
                      type="button"
                      className={`pc-upnext-item ${isActive ? 'is-active' : ''}`}
                      onClick={() => onStartPlayback(entry.slug, prog?.currentTime || 0)}
                    >
                      <img src={entry.poster} alt={entry.title} />
                      <div className="pc-upnext-meta">
                        <strong>{entry.title}</strong>
                        <span>
                          {entry.category} • {entry.durationLabel}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>
        </section>

        {/* Full Catalog Grid */}
        <section id="catalog-row" className="pc-catalog-section">
          <div className="pc-section-title-row">
            <h2>Browse Library</h2>
            <span>{filteredItems.length} available</span>
          </div>

          <div className="pc-catalog-grid">
            {filteredItems.map((entry) => {
              const isActive = entry.slug === activeItem.slug;
              const prog = watchProgress[entry.slug];
              const pct =
                prog && prog.duration > 0
                  ? Math.min(100, Math.round((prog.currentTime / prog.duration) * 100))
                  : 0;

              return (
                <button
                  key={entry.slug}
                  type="button"
                  className={`lm-card ${isActive ? 'is-active' : ''}`}
                  onClick={() => onStartPlayback(entry.slug, prog?.currentTime || 0)}
                >
                  <div className="lm-card-thumb">
                    <img src={entry.poster} alt={entry.title} loading="lazy" />
                    <span className="lm-card-badge">{isActive ? 'PLAYING' : entry.quality}</span>
                    <span className="lm-card-dur">{entry.durationLabel}</span>
                    <span className="lm-card-play">
                      <Play size={18} fill="currentColor" />
                    </span>
                    {pct > 0 && (
                      <div className="lm-card-prog">
                        <div style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="lm-card-body">
                    <h3>{entry.title}</h3>
                    <p>{entry.subtitle}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
