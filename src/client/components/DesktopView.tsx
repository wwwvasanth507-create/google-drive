import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Clock,
  Compass,
  Film,
  History,
  Moon,
  Play,
  RotateCcw,
  Search,
  Share2,
  Shuffle,
  SlidersHorizontal,
  Sun,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type { CatalogShow, MediaItem, SiteConfig } from '../../shared/catalog';
import {
  formatClock,
  getProgressPercent,
  isResumableProgress,
  type ThemeMode,
  type UpNextRecommendation,
  type WatchHistoryEntry,
  type WatchProgressEntry,
} from '../data/preferences';
import { CinemaPlayer } from './CinemaPlayer';
import { HeroCarousel } from './HeroCarousel';
import { PosterCard } from './PosterCard';
import { LoadMoreBar } from './LoadMoreBar';

import type {
  OfflineDownloadProgress,
  OfflineVideoMeta,
} from '../data/offlineStore';

export type AppTab = 'discover' | 'watch' | 'mylist' | 'history';
export type SortMode = 'for-you' | 'newest' | 'title-asc' | 'shuffle';

export interface SharedViewProps {
  loading: boolean;
  activeTab: AppTab;
  shows: CatalogShow[];
  categories: string[];
  heroTitle: string;
  featuredShows: CatalogShow[];
  continueWatching: Array<{ show: CatalogShow; item: MediaItem; entry: WatchProgressEntry }>;
  filteredShows: CatalogShow[];
  watchlistShows: CatalogShow[];
  watchlistIds: Set<string>;
  history: WatchHistoryEntry[];
  availableTags: string[];
  activeTag: string | null;
  sortMode: SortMode;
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
  offlineVideos: OfflineVideoMeta[];
  activeOfflineBlobUrl: string | null;
  activeDownloadable: boolean;
  activeDownloadProgress: OfflineDownloadProgress | null;
  onStartDownload: (item: MediaItem) => void;
  onCancelDownload: () => void;
  onDeleteOffline: (slug: string) => void;
  onTabChange: (tab: AppTab) => void;
  onReshuffle: () => void;
  onToggleAutoPlayNext: () => void;
  onCategoryChange: (cat: string) => void;
  onTagChange: (tag: string | null) => void;
  onSortChange: (mode: SortMode) => void;
  onSearchChange: (q: string) => void;
  onOpenSearch: () => void;
  onToggleTheme: () => void;
  onStartPlayback: (slug: string, startAt?: number, mode?: 'root' | 'next' | 'prev') => void;
  onPlayShow: (show: CatalogShow, resume?: boolean) => void;
  onOpenInfo: (show: CatalogShow) => void;
  onToggleBookmark: (show: CatalogShow) => void;
  onShare: (item: MediaItem, currentTime?: number) => void;
  onProgressUpdate: (slug: string, currentTime: number, duration: number) => void;
  onRemoveContinue: (slug: string) => void;
  onClearHistory: () => void;
  totalCatalogItems?: number;
  hasMorePages?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}

export function DesktopView(props: SharedViewProps) {
  const {
    loading,
    activeTab,
    shows,
    categories,
    heroTitle,
    featuredShows,
    continueWatching,
    filteredShows,
    watchlistShows,
    watchlistIds,
    history,
    availableTags,
    activeTag,
    sortMode,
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
    onTabChange,
    onReshuffle,
    onToggleAutoPlayNext,
    onCategoryChange,
    onTagChange,
    onSortChange,
    onSearchChange,
    onOpenSearch,
    onToggleTheme,
    onStartPlayback,
    onPlayShow,
    onOpenInfo,
    onToggleBookmark,
    onShare,
    onProgressUpdate,
    onRemoveContinue,
    onClearHistory,
    totalCatalogItems,
    hasMorePages,
    loadingMore,
    onLoadMore,
  } = props;

  const [selectedSeason, setSelectedSeason] = useState<number>(activeItem.season || 1);
  const [theaterMode, setTheaterMode] = useState<boolean>(false);

  useEffect(() => {
    if (activeItem.season) setSelectedSeason(activeItem.season);
  }, [activeItem.slug, activeItem.season]);

  const brandName = siteConfig.brandName || 'LUMINA';
  const tagline = siteConfig.tagline || 'Cinema Studio';
  const logoUrl = siteConfig.logoUrl || '/logo.jpg';
  const exploreHeading = siteConfig.exploreHeading || 'Explore';
  const searchPlaceholder = siteConfig.searchPlaceholder || 'Search movies, series, songs...';
  const showAnnouncement = Boolean(
    siteConfig.announcementEnabled && siteConfig.announcementText?.trim()
  );

  const resumeEntry = watchProgress[activeItem.slug];
  const canResume =
    siteConfig.resumePlaybackEnabled !== false && isResumableProgress(resumeEntry);
  const activeSaved = activeShow ? watchlistIds.has(activeShow.id) : false;

  const showCategoryShelves =
    activeTab === 'discover' &&
    activeCategory === 'All' &&
    !activeTag &&
    !searchQuery.trim() &&
    sortMode === 'for-you';

  return (
    <div className="lm-shell">
      <header className="lm-topbar">
        <div className="lm-topbar-inner">
          <button
            type="button"
            className="lm-brand"
            onClick={() => {
              onCategoryChange('All');
              onTagChange(null);
              onTabChange('discover');
            }}
          >
            <img src={logoUrl} alt={brandName} className="lm-brand-logo" />
            <div className="lm-brand-text">
              <strong>{brandName}</strong>
              <span>{tagline}</span>
            </div>
          </button>

          <nav className="lm-nav" aria-label="Primary navigation">
            <button
              type="button"
              className={`lm-nav-link ${activeTab === 'discover' ? 'is-active' : ''}`}
              onClick={() => onTabChange('discover')}
            >
              <Compass size={16} />
              <span>Discover</span>
            </button>
            <button
              type="button"
              className={`lm-nav-link ${activeTab === 'watch' ? 'is-active' : ''}`}
              onClick={() => onTabChange('watch')}
            >
              <Tv size={16} />
              <span>Now Playing</span>
            </button>
            <button
              type="button"
              className={`lm-nav-link ${activeTab === 'mylist' ? 'is-active' : ''}`}
              onClick={() => onTabChange('mylist')}
            >
              <Bookmark size={16} />
              <span>My List</span>
              {watchlistShows.length > 0 && <em className="lm-nav-count">{watchlistShows.length}</em>}
            </button>
            <button
              type="button"
              className={`lm-nav-link ${activeTab === 'history' ? 'is-active' : ''}`}
              onClick={() => onTabChange('history')}
            >
              <History size={16} />
              <span>History</span>
            </button>
          </nav>

          <div className="lm-topbar-actions">
            <button
              type="button"
              className="lm-search-trigger"
              onClick={onOpenSearch}
              title="Search (/ or Ctrl+K)"
            >
              <Search size={15} />
              <span>{searchPlaceholder}</span>
              <kbd>/</kbd>
            </button>

            <button
              type="button"
              className="lm-icon-btn"
              onClick={() => {
                onReshuffle();
                onSortChange('shuffle');
              }}
              title="Shuffle catalog"
              aria-label="Shuffle catalog"
            >
              <Shuffle size={17} />
            </button>

            <button
              type="button"
              className="lm-icon-btn"
              onClick={onToggleTheme}
              title={theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              aria-label="Toggle theme"
            >
              {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            </button>
          </div>
        </div>
      </header>

      <main className="lm-container">
        {showAnnouncement && (
          <div className={`lm-announce lm-announce-${siteConfig.announcementColor || 'blue'}`}>
            {siteConfig.announcementText}
          </div>
        )}

        {/* DISCOVER VIEW */}
        {activeTab === 'discover' && (
          <div className="lm-page-stack">
            {loading ? (
              <div className="lm-skel-hero" />
            ) : (
              featuredShows.length > 0 && (
                <HeroCarousel
                  heading={heroTitle}
                  shows={featuredShows}
                  watchlistIds={watchlistIds}
                  watchProgress={watchProgress}
                  onPlay={onPlayShow}
                  onInfo={onOpenInfo}
                  onToggleBookmark={onToggleBookmark}
                />
              )
            )}

            {/* Continue Watching Rail */}
            {continueWatching.length > 0 && (
              <section className="lm-section">
                <div className="lm-section-head">
                  <h2>Continue Watching</h2>
                  <span className="lm-section-count">{continueWatching.length}</span>
                </div>
                <div className="lm-continue-rail">
                  {continueWatching.map(({ show, item, entry }) => {
                    const pct = getProgressPercent(entry);
                    const left = Math.max(0, entry.duration - entry.currentTime);
                    return (
                      <div key={item.slug} className="lm-cw-card">
                        <div
                          className="lm-cw-media"
                          role="button"
                          tabIndex={0}
                          onClick={() => onStartPlayback(item.slug, entry.currentTime)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onStartPlayback(item.slug, entry.currentTime);
                            }
                          }}
                        >
                          <img src={item.banner || item.poster} alt={item.title} loading="lazy" />
                          <div className="lm-card-scrim" />
                          <button
                            type="button"
                            className="lm-cw-dismiss"
                            aria-label={`Remove ${item.title} from continue watching`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveContinue(item.slug);
                            }}
                          >
                            <X size={13} />
                          </button>
                          <span className="lm-card-play">
                            <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
                          </span>
                          <div className="lm-card-progress">
                            <div className="lm-card-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                        <div className="lm-cw-meta">
                          <strong>{show.isSeries ? item.title : show.title}</strong>
                          <span>{formatClock(left)} left • {Math.round(pct)}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Category & Filter Bar */}
            <section className="lm-section">
              <div className="lm-filter-bar">
                <div className="lm-cat-pills" role="tablist" aria-label="Categories">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      aria-selected={activeCategory === cat}
                      className={`lm-cat-pill ${activeCategory === cat ? 'is-active' : ''}`}
                      onClick={() => {
                        onCategoryChange(cat);
                        onTagChange(null);
                      }}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="lm-sort-wrap">
                  <SlidersHorizontal size={14} />
                  <select
                    aria-label="Sort catalog"
                    value={sortMode}
                    onChange={(e) => onSortChange(e.target.value as SortMode)}
                  >
                    <option value="for-you">For You</option>
                    <option value="newest">Newest First</option>
                    <option value="title-asc">Title A–Z</option>
                    <option value="shuffle">Shuffle</option>
                  </select>
                </div>
              </div>

              {availableTags.length > 0 && (
                <div className="lm-tag-rail">
                  {activeTag && (
                    <button
                      type="button"
                      className="lm-tag-chip is-clear"
                      onClick={() => onTagChange(null)}
                    >
                      <X size={12} /> Clear #{activeTag}
                    </button>
                  )}
                  {availableTags.slice(0, 14).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={`lm-tag-chip ${activeTag === tag ? 'is-active' : ''}`}
                      onClick={() => onTagChange(activeTag === tag ? null : tag)}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}

              {searchQuery.trim() && (
                <div className="lm-active-query">
                  <span>
                    Showing results for <strong>&ldquo;{searchQuery}&rdquo;</strong> ({filteredShows.length})
                  </span>
                  <button type="button" className="lm-link-btn" onClick={() => onSearchChange('')}>
                    Clear Search
                  </button>
                </div>
              )}
            </section>

            {/* Category Shelves when viewing All */}
            {!loading && showCategoryShelves &&
              categories
                .filter((c) => c !== 'All')
                .map((cat) => {
                  const catShows = shows.filter((s) => s.category === cat);
                  if (catShows.length < 2) return null;
                  return (
                    <section key={cat} className="lm-section">
                      <div className="lm-section-head">
                        <h2>{cat}</h2>
                        <button
                          type="button"
                          className="lm-link-btn"
                          onClick={() => onCategoryChange(cat)}
                        >
                          View all ({catShows.length})
                        </button>
                      </div>
                      <div className="lm-shelf-row">
                        {catShows.slice(0, 10).map((show) => (
                          <PosterCard
                            key={`shelf_${cat}_${show.id}`}
                            show={show}
                            isActive={show.episodes.some((e) => e.slug === activeItem.slug)}
                            isBookmarked={watchlistIds.has(show.id)}
                            progressEntry={watchProgress[show.primaryItem.slug]}
                            compact
                            onPlay={onPlayShow}
                            onInfo={onOpenInfo}
                            onToggleBookmark={onToggleBookmark}
                          />
                        ))}
                      </div>
                    </section>
                  );
                })}

            {/* Full Explore Grid */}
            <section className="lm-section">
              <div className="lm-section-head">
                <h2>
                  {activeCategory === 'All' ? exploreHeading : activeCategory}
                  {activeTag ? ` • #${activeTag}` : ''}
                </h2>
                <span className="lm-section-count">
                  {typeof totalCatalogItems === 'number' && totalCatalogItems > filteredShows.length && !searchQuery && !activeTag
                    ? totalCatalogItems.toLocaleString()
                    : filteredShows.length}
                </span>
              </div>

              {loading ? (
                <div className="lm-poster-grid">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div key={i} className="lm-skel-card" />
                  ))}
                </div>
              ) : filteredShows.length > 0 ? (
                <>
                  <div className="lm-poster-grid">
                    {filteredShows.map((show) => (
                      <PosterCard
                        key={show.id}
                        show={show}
                        isActive={show.episodes.some((e) => e.slug === activeItem.slug)}
                        isBookmarked={watchlistIds.has(show.id)}
                        progressEntry={watchProgress[show.primaryItem.slug]}
                        onPlay={onPlayShow}
                        onInfo={onOpenInfo}
                        onToggleBookmark={onToggleBookmark}
                      />
                    ))}
                  </div>
                  {onLoadMore && !searchQuery && !activeTag && (
                    <LoadMoreBar
                      hasMore={Boolean(hasMorePages)}
                      loadingMore={Boolean(loadingMore)}
                      loadedCount={filteredShows.length}
                      totalCount={totalCatalogItems}
                      onLoadMore={onLoadMore}
                    />
                  )}
                </>
              ) : (
                <div className="lm-empty-state">
                  <Film size={36} />
                  <h3>No titles found</h3>
                  <p>Try clearing your search, category, or tag filter.</p>
                  <button
                    type="button"
                    className="lm-btn-primary"
                    onClick={() => {
                      onSearchChange('');
                      onCategoryChange('All');
                      onTagChange(null);
                    }}
                  >
                    Reset Filters
                  </button>
                </div>
              )}
            </section>
          </div>
        )}

        {/* WATCH THEATER VIEW */}
        {activeTab === 'watch' && (
          <div className="lm-page-stack">
            <section className={`lm-theater ${theaterMode ? 'is-theater' : ''}`}>
              <div className="lm-theater-main">
                <CinemaPlayer
                  item={activeItem}
                  streamBaseUrl={streamBaseUrl}
                  prevEpisode={prevEpisode}
                  nextEpisode={nextEpisode}
                  autoPlayNext={autoPlayNext}
                  theaterMode={theaterMode}
                  playRequestNonce={playRequestNonce}
                  requestedStartAt={requestedStartAt}
                  isMobileLayout={false}
                  onToggleTheaterMode={() => setTheaterMode((v) => !v)}
                  onToggleAutoPlayNext={onToggleAutoPlayNext}
                  onSelectEpisode={(ep) =>
                    onStartPlayback(ep.slug, 0, ep.slug === prevEpisode?.slug ? 'prev' : 'next')
                  }
                  onProgressUpdate={onProgressUpdate}
                  onShare={onShare}
                />

                <div className="lm-now-card">
                  <div className="lm-now-top">
                    <div className="lm-now-info">
                      <div className="lm-hero-chips">
                        <span className="lm-chip lm-chip-accent">{activeItem.badge}</span>
                        <span className="lm-chip">{activeItem.category}</span>
                        {activeItem.year && <span className="lm-chip">{activeItem.year}</span>}
                        {activeItem.quality && <span className="lm-chip">{activeItem.quality}</span>}
                        {activeItem.durationLabel && <span className="lm-chip">{activeItem.durationLabel}</span>}
                        {activeItem.sizeLabel && <span className="lm-chip">{activeItem.sizeLabel}</span>}
                      </div>
                      <h1>{activeItem.title}</h1>
                      <p className="lm-now-sub">{activeItem.subtitle}</p>
                    </div>

                    <div className="lm-now-actions">
                      <button
                        type="button"
                        className="lm-btn-primary"
                        onClick={() => onStartPlayback(activeItem.slug, 0)}
                      >
                        <Play size={16} fill="currentColor" />
                        <span>Play</span>
                      </button>

                      {canResume && (
                        <button
                          type="button"
                          className="lm-btn-secondary"
                          onClick={() => onStartPlayback(activeItem.slug, resumeEntry.currentTime)}
                        >
                          <RotateCcw size={15} />
                          <span>Resume {formatClock(resumeEntry.currentTime)}</span>
                        </button>
                      )}

                      {activeShow && (
                        <button
                          type="button"
                          className={`lm-btn-secondary ${activeSaved ? 'is-saved' : ''}`}
                          onClick={() => onToggleBookmark(activeShow)}
                        >
                          {activeSaved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
                          <span>{activeSaved ? 'Saved' : 'My List'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        className="lm-btn-secondary"
                        onClick={() => onShare(activeItem, resumeEntry?.currentTime || 0)}
                      >
                        <Share2 size={15} />
                        <span>Share</span>
                      </button>
                    </div>
                  </div>

                  <p className="lm-now-desc">{activeItem.description}</p>
                  {activeItem.formatNote && (
                    <p className="lm-modal-note">{activeItem.formatNote}</p>
                  )}

                  {activeItem.tags && activeItem.tags.length > 0 && (
                    <div className="lm-tag-row">
                      {activeItem.tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className="lm-tag-chip"
                          onClick={() => {
                            onTagChange(tag);
                            onTabChange('discover');
                          }}
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <aside className="lm-theater-side">
                {activeShow?.isSeries ? (
                  <div className="lm-panel">
                    <div className="lm-panel-head">
                      <h3>{activeShow.title}</h3>
                      <span>{activeShow.episodes.length} Ep</span>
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
                        const pct = getProgressPercent(watchProgress[ep.slug]);
                        return (
                          <button
                            key={ep.slug}
                            type="button"
                            className={`lm-ep-btn ${isCurr ? 'is-active' : ''} ${pct > 90 ? 'is-done' : ''}`}
                            onClick={() => onStartPlayback(ep.slug, 0)}
                            title={ep.title}
                          >
                            <span>{String(num).padStart(2, '0')}</span>
                            {pct > 2 && pct <= 90 && (
                              <i className="lm-ep-bar" style={{ width: `${pct}%` }} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  activeItem.chapters.length > 0 && (
                    <div className="lm-panel">
                      <div className="lm-panel-head">
                        <h3>Scenes</h3>
                        <span>Jump</span>
                      </div>
                      <div className="lm-scenes-list">
                        {activeItem.chapters.map((ch, idx) => (
                          <button
                            key={`${ch.label}-${idx}`}
                            type="button"
                            className="lm-scene-row"
                            onClick={() => onStartPlayback(activeItem.slug, ch.timeSeconds)}
                          >
                            <span className="lm-scene-idx" style={{ backgroundColor: ch.tint }}>
                              {idx + 1}
                            </span>
                            <div className="lm-scene-info">
                              <strong>{ch.label}</strong>
                              <span>{ch.description}</span>
                            </div>
                            <span className="lm-scene-time">
                              <Clock size={11} />
                              {formatClock(ch.timeSeconds)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                )}

                <div className="lm-panel">
                  <div className="lm-panel-head">
                    <h3>{upNextTitle}</h3>
                    <span>{recommendedNext.length}</span>
                  </div>
                  <div className="lm-upnext-list">
                    {recommendedNext.length > 0 ? (
                      recommendedNext.map(({ show, reason }) => (
                        <button
                          key={show.id}
                          type="button"
                          className="lm-upnext-row"
                          onClick={() => onStartPlayback(show.primaryItem.slug, 0, 'next')}
                        >
                          <img src={show.poster} alt={show.title} loading="lazy" />
                          <div className="lm-upnext-meta">
                            <strong>{show.title}</strong>
                            <span>{reason} • {show.primaryItem.durationLabel || show.category}</span>
                          </div>
                        </button>
                      ))
                    ) : (
                      <p className="lm-muted-note">
                        More titles in {activeItem.category} will appear here automatically.
                      </p>
                    )}
                  </div>
                </div>
              </aside>
            </section>

            {featuredShows.length > 0 && (
              <section className="lm-section">
                <div className="lm-section-head">
                  <h2>More You Might Like</h2>
                  <button type="button" className="lm-link-btn" onClick={() => onTabChange('discover')}>
                    Browse All
                  </button>
                </div>
                <div className="lm-poster-grid">
                  {filteredShows.slice(0, 12).map((show) => (
                    <PosterCard
                      key={`watch_more_${show.id}`}
                      show={show}
                      isActive={show.episodes.some((e) => e.slug === activeItem.slug)}
                      isBookmarked={watchlistIds.has(show.id)}
                      progressEntry={watchProgress[show.primaryItem.slug]}
                      onPlay={onPlayShow}
                      onInfo={onOpenInfo}
                      onToggleBookmark={onToggleBookmark}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* MY LIST VIEW */}
        {activeTab === 'mylist' && (
          <section className="lm-section">
            <div className="lm-section-head">
              <h2>My List</h2>
              <span className="lm-section-count">{watchlistShows.length}</span>
            </div>
            {watchlistShows.length > 0 ? (
              <div className="lm-poster-grid">
                {watchlistShows.map((show) => (
                  <PosterCard
                    key={show.id}
                    show={show}
                    isActive={show.episodes.some((e) => e.slug === activeItem.slug)}
                    isBookmarked={true}
                    progressEntry={watchProgress[show.primaryItem.slug]}
                    onPlay={onPlayShow}
                    onInfo={onOpenInfo}
                    onToggleBookmark={onToggleBookmark}
                  />
                ))}
              </div>
            ) : (
              <div className="lm-empty-state">
                <Bookmark size={36} />
                <h3>Your list is empty</h3>
                <p>Tap the bookmark icon on any movie, series, or song to save it for later.</p>
                <button type="button" className="lm-btn-primary" onClick={() => onTabChange('discover')}>
                  Discover Titles
                </button>
              </div>
            )}
          </section>
        )}

        {/* HISTORY VIEW */}
        {activeTab === 'history' && (
          <section className="lm-section">
            <div className="lm-section-head">
              <h2>Watch History</h2>
              {history.length > 0 && (
                <button type="button" className="lm-btn-secondary lm-btn-sm" onClick={onClearHistory}>
                  <Trash2 size={14} />
                  <span>Clear History</span>
                </button>
              )}
            </div>
            {history.length > 0 ? (
              <div className="lm-history-list">
                {history.map((h) => {
                  const prog = watchProgress[h.slug];
                  const pct = getProgressPercent(prog);
                  return (
                    <button
                      key={`${h.slug}-${h.watchedAt}`}
                      type="button"
                      className="lm-history-row"
                      onClick={() =>
                        onStartPlayback(h.slug, isResumableProgress(prog) ? prog.currentTime : 0)
                      }
                    >
                      <img src={h.poster} alt={h.title} loading="lazy" />
                      <div className="lm-history-meta">
                        <strong>{h.title}</strong>
                        <span>{h.category} • {h.subtitle}</span>
                        {pct > 2 && (
                          <div className="lm-ep-prog">
                            <div style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      <div className="lm-history-right">
                        <span className="lm-history-time">
                          {new Date(h.watchedAt).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                        <span className="lm-btn-primary lm-btn-sm">
                          <Play size={12} fill="currentColor" />
                          <span>{isResumableProgress(prog) ? 'Resume' : 'Watch'}</span>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="lm-empty-state">
                <History size={36} />
                <h3>No watch history yet</h3>
                <p>Titles you play will appear here so you can easily jump back in.</p>
                <button type="button" className="lm-btn-primary" onClick={() => onTabChange('discover')}>
                  Start Watching
                </button>
              </div>
            )}
          </section>
        )}

        {siteConfig.footerText?.trim() && (
          <footer className="lm-footer">{siteConfig.footerText}</footer>
        )}
      </main>
    </div>
  );
}
