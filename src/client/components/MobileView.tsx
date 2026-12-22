import { useEffect, useState } from 'react';
import {
  Film,
  Home,
  LayoutGrid,
  Moon,
  Play,
  RotateCcw,
  Search,
  Shuffle,
  Sun,
  X,
} from 'lucide-react';
import type { CatalogShow, MediaItem, SiteConfig } from '../../shared/catalog';
import type { ThemeMode, UpNextRecommendation, WatchProgressEntry } from '../data/preferences';
import { CinemaPlayer } from './CinemaPlayer';

interface MobileViewProps {
  shows: CatalogShow[];
  categories: string[];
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
  siteConfig: SiteConfig;
  streamBaseUrl: string;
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

export function MobileView({
  shows: _shows,
  categories,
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
  siteConfig,
  streamBaseUrl,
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
}: MobileViewProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'home' | 'episodes' | 'library'>('home');
  const [selectedSeason, setSelectedSeason] = useState<number>(activeItem.season || 1);
  const resumeTime = watchProgress[activeItem.slug]?.currentTime || 0;
  const brandName = siteConfig.brandName || 'LUMINA';
  const logoUrl = siteConfig.logoUrl || '/logo.jpg';
  const searchPlaceholder = siteConfig.searchPlaceholder || 'Search or tap a poster below...';
  const exploreHeading = siteConfig.exploreHeading || 'Explore';
  const showAnnouncement = Boolean(
    siteConfig.announcementEnabled && siteConfig.announcementText?.trim()
  );

  useEffect(() => {
    if (activeItem.season) {
      setSelectedSeason(activeItem.season);
    }
  }, [activeItem.slug, activeItem.season]);

  function jumpTab(tab: 'home' | 'episodes' | 'library', sectionId: string) {
    setActiveTab(tab);
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div className="mob-shell">
      <header className="mob-header">
        <div className="mob-brand">
          <img src={logoUrl} alt={brandName} className="lm-brand-logo mob-logo-sm" />
          <strong>{brandName}</strong>
        </div>

        <div className="mob-header-actions">
          <button
            type="button"
            className="lm-icon-circle"
            onClick={onReshuffle}
            aria-label="Shuffle"
          >
            <Shuffle size={16} />
          </button>
          <button
            type="button"
            className="lm-icon-circle"
            onClick={() => setSearchOpen((s) => !s)}
            aria-label="Search"
          >
            {searchOpen ? <X size={17} /> : <Search size={17} />}
          </button>
          <button
            type="button"
            className="mob-theme-btn"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
          >
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </div>
      </header>

      {searchOpen && (
        <div className="mob-search-drawer">
          <input
            type="search"
            autoFocus
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
          />
        </div>
      )}

      {showAnnouncement && (
        <div className={`lm-announce lm-announce-${siteConfig.announcementColor || 'blue'}`}>
          {siteConfig.announcementText}
        </div>
      )}

      <section id="mob-player" className="mob-player-wrap">
        <CinemaPlayer
          item={activeItem}
          streamBaseUrl={streamBaseUrl}
          prevEpisode={prevEpisode}
          nextEpisode={nextEpisode}
          autoPlayNext={autoPlayNext}
          playRequestNonce={playRequestNonce}
          requestedStartAt={requestedStartAt}
          isMobileLayout={true}
          onToggleAutoPlayNext={onToggleAutoPlayNext}
          onSelectEpisode={(ep) =>
            onStartPlayback(ep.slug, 0, ep.slug === prevEpisode?.slug ? 'prev' : 'next')
          }
          onProgressUpdate={onProgressUpdate}
        />

        <div className="mob-now-info">
          <div className="mob-cta-row">
            <button
              type="button"
              className="lm-btn-primary mob-btn-full"
              onClick={() => onStartPlayback(activeItem.slug, 0)}
            >
              <Play size={18} fill="currentColor" />
              <span>Watch</span>
            </button>
            {resumeTime > 5 && (
              <button
                type="button"
                className="lm-btn-secondary mob-btn-full"
                onClick={() => onStartPlayback(activeItem.slug, resumeTime)}
              >
                <RotateCcw size={15} />
                <span>{formatClock(resumeTime)}</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Series Season 1 / Season 2 + Numbered Episode Grid */}
      {activeShow?.isSeries && (
        <section id="mob-episodes" className="mob-section">
          <div className="mob-section-head">
            <h2>{activeShow.title}</h2>
            <span>{activeItem.badge}</span>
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
        </section>
      )}

      {/* Category-Locked Local History Up-Next Queue (Up to 10) */}
      {recommendedNext.length > 0 && (
        <section className="mob-section">
          <div className="mob-section-head">
            <h2>{upNextTitle}</h2>
            <span>Top {recommendedNext.length}</span>
          </div>
          <div className="pc-upnext-list">
            {recommendedNext.map(({ show, reason }) => (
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
            ))}
          </div>
        </section>
      )}

      {/* Curated Custom Top Highlight Rail (e.g. This Week Special / Top) */}
      {featuredShows.length > 0 && (
        <section className="mob-section">
          <div className="mob-section-head">
            <h2>{heroTitle}</h2>
            <span>{featuredShows.length}</span>
          </div>
          <div className="lm-poster-grid-mobile">
            {featuredShows.map((show) => (
              <button
                key={`mob_hero_${show.id}`}
                type="button"
                className="lm-poster-card"
                onClick={() => onPlayShow(show)}
                aria-label={show.title}
              >
                <img src={show.poster} alt={show.title} loading="lazy" />
                <div className="lm-poster-scrim" />
                <span className="lm-poster-badge">{show.primaryItem.heroBadge || heroTitle}</span>
                <span className="lm-poster-play">
                  <Play size={20} fill="currentColor" />
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Horizontal Category Filter Pills */}
      <div className="mob-cat-rail">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            className={`mob-cat-pill ${activeCategory === cat ? 'is-active' : ''}`}
            onClick={() => onCategoryChange(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* JioHotstar Pure Poster Grid (Zero Text Clutter!) */}
      <section id="mob-library" className="mob-section">
        <div className="mob-section-head">
          <h2>{exploreHeading}</h2>
          <span>{filteredShows.length}</span>
        </div>
        <div className="lm-poster-grid-mobile">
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
                  <Play size={20} fill="currentColor" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {siteConfig.footerText?.trim() && (
        <footer className="lm-footer lm-footer-mob">{siteConfig.footerText}</footer>
      )}

      <nav className="mob-bottom-nav" aria-label="Mobile navigation">
        <button
          type="button"
          className={activeTab === 'home' ? 'is-active' : ''}
          onClick={() => jumpTab('home', 'mob-player')}
        >
          <Home size={19} />
          <span>Watch</span>
        </button>
        <button
          type="button"
          className={activeTab === 'episodes' ? 'is-active' : ''}
          onClick={() => jumpTab('episodes', activeShow?.isSeries ? 'mob-episodes' : 'mob-library')}
        >
          <Film size={19} />
          <span>{activeShow?.isSeries ? 'Episodes' : 'Shows'}</span>
        </button>
        <button
          type="button"
          className={activeTab === 'library' ? 'is-active' : ''}
          onClick={() => jumpTab('library', 'mob-library')}
        >
          <LayoutGrid size={19} />
          <span>Posters</span>
        </button>
      </nav>
    </div>
  );
}
