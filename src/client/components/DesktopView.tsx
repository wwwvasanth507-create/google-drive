import { useEffect, useState } from 'react';
import {
  Clock,
  Film,
  Home,
  Moon,
  Music2,
  Play,
  RotateCcw,
  Search,
  Shuffle,
  Sun,
} from 'lucide-react';
import type { CatalogShow, MediaItem } from '../../shared/catalog';
import type { ThemeMode, UpNextRecommendation, WatchProgressEntry } from '../data/preferences';
import { CinemaPlayer } from './CinemaPlayer';

interface DesktopViewProps {
  shows: CatalogShow[];
  heroTitle: string;
  featuredShows: CatalogShow[];
  filteredShows: CatalogShow[];
  recommendedNext: UpNextRecommendation[];
  upNextTitle: string;
  activeItem: MediaItem;
  activeShow: CatalogShow | null;
  prevEpisode: MediaItem | null;
  nextEpisode: MediaItem | null;
  autoPlayNext: boolean;
  activeCategory: string;
  searchQuery: string;
  theme: ThemeMode;
  watchProgress: Record<string, WatchProgressEntry>;
  playRequestNonce: number;
  requestedStartAt: number;
  onReshuffle: () => void;
  onToggleAutoPlayNext: () => void;
  onCategoryChange: (cat: string) => void;
  onSearchChange: (q: string) => void;
  onToggleTheme: () => void;
  onStartPlayback: (slug: string, startAt?: number, mode?: 'root' | 'next' | 'prev') => void;
  onPlayShow: (show: CatalogShow) => void;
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
  shows,
  heroTitle,
  featuredShows,
  filteredShows,
  recommendedNext,
  upNextTitle,
  activeItem,
  activeShow,
  prevEpisode,
  nextEpisode,
  autoPlayNext,
  activeCategory,
  searchQuery,
  theme,
  watchProgress,
  playRequestNonce,
  requestedStartAt,
  onReshuffle,
  onToggleAutoPlayNext,
  onCategoryChange,
  onSearchChange,
  onToggleTheme,
  onStartPlayback,
  onPlayShow,
  onProgressUpdate,
}: DesktopViewProps) {
  const resumeTime = watchProgress[activeItem.slug]?.currentTime || 0;
  const categories = ['All', ...Array.from(new Set(shows.map((s) => s.category)))];
  const [selectedSeason, setSelectedSeason] = useState<number>(activeItem.season || 1);

  useEffect(() => {
    if (activeItem.season) {
      setSelectedSeason(activeItem.season);
    }
  }, [activeItem.slug, activeItem.season]);

  return (
    <div className="pc-shell">
      <aside className="pc-sidebar">
        <div className="pc-brand">
          <img src="/logo.jpg" alt="LUMINA" className="lm-brand-logo" />
          <div>
            <strong>LUMINA</strong>
            <span>Cinema Studio</span>
          </div>
        </div>

        <nav className="pc-nav" aria-label="Desktop navigation">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`pc-nav-item ${activeCategory === cat ? 'is-active' : ''}`}
              onClick={() => onCategoryChange(cat)}
            >
              {cat === 'All' ? <Home size={18} /> : cat === 'Music Cinema' ? <Music2 size={18} /> : <Film size={18} />}
              <span>{cat === 'All' ? 'All Posters' : cat}</span>
            </button>
          ))}
        </nav>

        <div className="pc-sidebar-spacer" />

        <div className="pc-theme-box">
          <button type="button" className="pc-theme-toggle" onClick={onToggleTheme}>
            {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            <span>{theme === 'light' ? 'Dark Mode' : 'Light Mode'}</span>
          </button>
        </div>
      </aside>

      <div className="pc-main">
        <header className="pc-topbar">
          <div className="pc-search">
            <Search size={17} className="pc-search-icon" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search shows, movies, music..."
              aria-label="Search catalog"
            />
          </div>

          <div className="pc-topbar-right">
            <button
              type="button"
              className="lm-icon-circle"
              onClick={onReshuffle}
              title="Shuffle catalog"
            >
              <Shuffle size={17} />
            </button>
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

        <section id="player-stage" className="pc-theater-grid">
          <div className="pc-theater-primary">
            <CinemaPlayer
              item={activeItem}
              prevEpisode={prevEpisode}
              nextEpisode={nextEpisode}
              autoPlayNext={autoPlayNext}
              playRequestNonce={playRequestNonce}
              requestedStartAt={requestedStartAt}
              isMobileLayout={false}
              onToggleAutoPlayNext={onToggleAutoPlayNext}
              onSelectEpisode={(ep) =>
                onStartPlayback(ep.slug, 0, ep.slug === prevEpisode?.slug ? 'prev' : 'next')
              }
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

          {/* Right Panel: Season 1 / Season 2 Episode Grid OR Scenes + Up Next */}
          <aside className="pc-side-panel">
            {activeShow?.isSeries ? (
              <div className="pc-panel-block">
                <div className="pc-panel-head">
                  <h3>{activeShow.title}</h3>
                  <span>Episodes</span>
                </div>
                <div className="lm-season-row">
                  {Object.keys(activeShow.seasons)
                    .map(Number)
                    .sort((a, b) => a - b)
                    .map((sNum) => (
                      <button
                        key={sNum}
                        type="button"
                        className={`lm-season-pill ${selectedSeason === sNum ? 'is-active' : ''}`}
                        onClick={() => setSelectedSeason(sNum)}
                      >
                        S{sNum} ({activeShow.seasons[sNum].length})
                      </button>
                    ))}
                </div>
                <div className="lm-ep-grid">
                  {(activeShow.seasons[selectedSeason] || activeShow.episodes).map((ep, idx) => {
                    const num = ep.episode ?? idx + 1;
                    const isCurr = ep.slug === activeItem.slug;
                    return (
                      <button
                        key={ep.slug}
                        type="button"
                        className={`lm-ep-btn ${isCurr ? 'is-active' : ''}`}
                        onClick={() => onStartPlayback(ep.slug, 0)}
                      >
                        {String(num).padStart(2, '0')}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="pc-panel-block">
                <div className="pc-panel-head">
                  <h3>Scenes</h3>
                  <span>Jump</span>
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
            )}

            <div className="pc-panel-block">
              <div className="pc-panel-head">
                <h3>{upNextTitle}</h3>
                <span>{recommendedNext.length}</span>
              </div>
              <div className="pc-upnext-list">
                {recommendedNext.length > 0 ? (
                  recommendedNext.map(({ show, reason }) => (
                    <button
                      key={show.id}
                      type="button"
                      className="pc-upnext-item"
                      onClick={() => onStartPlayback(show.primaryItem.slug, 0, 'next')}
                    >
                      <img src={show.poster} alt={show.title} />
                      <div className="pc-upnext-meta">
                        <strong>{show.title}</strong>
                        <span>{reason} • {show.subtitle}</span>
                      </div>
                    </button>
                  ))
                ) : (
                  <p className="pc-desc" style={{ padding: '8px 4px', margin: 0 }}>
                    Add more titles in {activeItem.category} to grow this category queue.
                  </p>
                )}
              </div>
            </div>
          </aside>
        </section>

        {/* Curated Custom Top Banner Rail (e.g. This Week Special / Top) */}
        {featuredShows.length > 0 && (
          <section className="pc-catalog-section" style={{ paddingBottom: 0 }}>
            <div className="pc-section-title-row">
              <h2>{heroTitle}</h2>
              <span>{featuredShows.length}</span>
            </div>
            <div className="lm-poster-grid">
              {featuredShows.map((show) => {
                const isActive = show.episodes.some((e) => e.slug === activeItem.slug);
                return (
                  <button
                    key={`hero_${show.id}`}
                    type="button"
                    className={`lm-poster-card ${isActive ? 'is-active' : ''}`}
                    onClick={() => onPlayShow(show)}
                    aria-label={show.title}
                  >
                    <img src={show.poster} alt={show.title} loading="lazy" />
                    <div className="lm-poster-scrim" />
                    <span className="lm-poster-badge">
                      {show.primaryItem.heroBadge || heroTitle}
                    </span>
                    <span className="lm-poster-play">
                      <Play size={22} fill="currentColor" />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* JioHotstar-style Pure Poster Grid (NO text clutter below cards!) */}
        <section id="catalog-row" className="pc-catalog-section">
          <div className="pc-section-title-row">
            <h2>Explore</h2>
            <span>{filteredShows.length}</span>
          </div>

          <div className="lm-poster-grid">
            {filteredShows.map((show) => {
              const isActive = show.episodes.some((e) => e.slug === activeItem.slug);
              return (
                <button
                  key={show.id}
                  type="button"
                  className={`lm-poster-card ${isActive ? 'is-active' : ''}`}
                  onClick={() => onPlayShow(show)}
                  aria-label={show.title}
                >
                  <img src={show.poster} alt={show.title} loading="lazy" />
                  <div className="lm-poster-scrim" />
                  <span className="lm-poster-badge">
                    {show.isSeries ? `S1 • S${Object.keys(show.seasons).length}` : show.quality}
                  </span>
                  <span className="lm-poster-play">
                    <Play size={22} fill="currentColor" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
