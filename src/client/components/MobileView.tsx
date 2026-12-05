import { useState } from 'react';
import {
  Clock,
  Film,
  Home,
  LayoutGrid,
  Moon,
  Play,
  RotateCcw,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type { MediaItem } from '../../shared/catalog';
import type { ThemeMode, WatchProgressEntry } from '../data/preferences';
import { CinemaPlayer } from './CinemaPlayer';

interface MobileViewProps {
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

export function MobileView({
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
}: MobileViewProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'home' | 'scenes' | 'library'>('home');
  const resumeTime = watchProgress[activeItem.slug]?.currentTime || 0;
  const categories = ['All', ...Array.from(new Set(items.map((item) => item.category)))];

  function jumpTab(tab: 'home' | 'scenes' | 'library', sectionId: string) {
    setActiveTab(tab);
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div className="mob-shell">
      {/* Compact Google-clean Mobile Header */}
      <header className="mob-header">
        <div className="mob-brand">
          <img src="/logo.jpg" alt="LUMINA" className="lm-brand-logo mob-logo-sm" />
          <strong>LUMINA</strong>
        </div>

        <div className="mob-header-actions">
          <button
            type="button"
            className="lm-icon-circle"
            onClick={() => setSearchOpen((s) => !s)}
            aria-label="Toggle search"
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
            <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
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
            placeholder="Search movies or music..."
          />
        </div>
      )}

      {/* Mobile Player Stage right near the top */}
      <section id="mob-player" className="mob-player-wrap">
        <CinemaPlayer
          item={activeItem}
          playRequestNonce={playRequestNonce}
          requestedStartAt={requestedStartAt}
          isMobileLayout={true}
          onProgressUpdate={onProgressUpdate}
        />

        <div className="mob-now-info">
          <div className="mob-chips">
            <span className="lm-chip lm-chip-blue">{activeItem.badge}</span>
            <span className="lm-chip">{activeItem.quality}</span>
            <span className="lm-chip">{activeItem.durationLabel}</span>
          </div>
          <h1 className="mob-title">{activeItem.title}</h1>
          <p className="mob-subtitle">{activeItem.subtitle}</p>
          <p className="mob-desc">{activeItem.description}</p>

          <div className="mob-cta-row">
            <button
              type="button"
              className="lm-btn-primary mob-btn-full"
              onClick={() => onStartPlayback(activeItem.slug, 0)}
            >
              <Play size={17} fill="currentColor" />
              <span>Watch Now</span>
            </button>
            {resumeTime > 5 && (
              <button
                type="button"
                className="lm-btn-secondary mob-btn-full"
                onClick={() => onStartPlayback(activeItem.slug, resumeTime)}
              >
                <RotateCcw size={15} />
                <span>Resume {formatClock(resumeTime)}</span>
              </button>
            )}
          </div>
        </div>
      </section>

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

      {/* Swipeable Scenes */}
      <section id="mob-scenes" className="mob-section">
        <div className="mob-section-head">
          <h2>Key Scenes</h2>
          <span>Swipe →</span>
        </div>
        <div className="mob-scenes-rail">
          {activeItem.chapters.map((ch, idx) => (
            <button
              key={ch.label}
              type="button"
              className="mob-scene-card"
              onClick={() => onStartPlayback(activeItem.slug, ch.timeSeconds)}
            >
              <div className="mob-scene-thumb">
                <img src={activeItem.poster} alt={ch.label} loading="lazy" />
                <span className="mob-scene-idx" style={{ backgroundColor: ch.tint }}>
                  0{idx + 1}
                </span>
                <span className="mob-scene-time">
                  <Clock size={11} />
                  {formatClock(ch.timeSeconds)}
                </span>
              </div>
              <div className="mob-scene-text">
                <strong>{ch.label}</strong>
                <span>{ch.description}</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Mobile Catalog List */}
      <section id="mob-library" className="mob-section">
        <div className="mob-section-head">
          <h2>All Titles</h2>
          <span>{filteredItems.length} ready</span>
        </div>
        <div className="mob-catalog-list">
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
                className={`mob-catalog-item ${isActive ? 'is-active' : ''}`}
                onClick={() => onStartPlayback(entry.slug, prog?.currentTime || 0)}
              >
                <div className="mob-catalog-thumb">
                  <img src={entry.poster} alt={entry.title} loading="lazy" />
                  <span className="mob-catalog-play">
                    <Play size={15} fill="currentColor" />
                  </span>
                  {pct > 0 && (
                    <div className="lm-card-prog">
                      <div style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <div className="mob-catalog-meta">
                  <span className="mob-catalog-badge">{entry.quality}</span>
                  <strong>{entry.title}</strong>
                  <p>{entry.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Fixed Bottom Mobile App Navigation */}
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
          className={activeTab === 'scenes' ? 'is-active' : ''}
          onClick={() => jumpTab('scenes', 'mob-scenes')}
        >
          <Film size={19} />
          <span>Scenes</span>
        </button>
        <button
          type="button"
          className={activeTab === 'library' ? 'is-active' : ''}
          onClick={() => jumpTab('library', 'mob-library')}
        >
          <LayoutGrid size={19} />
          <span>Library</span>
        </button>
      </nav>
    </div>
  );
}
