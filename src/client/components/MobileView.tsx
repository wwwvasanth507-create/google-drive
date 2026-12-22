import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Compass,
  Film,
  History,
  Moon,
  Play,
  RotateCcw,
  Search,
  Share2,
  Shuffle,
  Sun,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import {
  formatClock,
  getProgressPercent,
  isResumableProgress,
} from '../data/preferences';
import { CinemaPlayer } from './CinemaPlayer';
import type { SharedViewProps } from './DesktopView';
import { HeroCarousel } from './HeroCarousel';
import { PosterCard } from './PosterCard';

export function MobileView(props: SharedViewProps) {
  const {
    loading,
    activeTab,
    categories,
    heroTitle,
    featuredShows,
    continueWatching,
    filteredShows,
    watchlistShows,
    watchlistIds,
    history,
    activeTag,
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
  } = props;

  const [selectedSeason, setSelectedSeason] = useState<number>(activeItem.season || 1);

  useEffect(() => {
    if (activeItem.season) setSelectedSeason(activeItem.season);
  }, [activeItem.slug, activeItem.season]);

  const brandName = siteConfig.brandName || 'LUMINA';
  const logoUrl = siteConfig.logoUrl || '/logo.jpg';
  const exploreHeading = siteConfig.exploreHeading || 'Explore';
  const showAnnouncement = Boolean(
    siteConfig.announcementEnabled && siteConfig.announcementText?.trim()
  );

  const resumeEntry = watchProgress[activeItem.slug];
  const canResume = isResumableProgress(resumeEntry);
  const activeSaved = activeShow ? watchlistIds.has(activeShow.id) : false;

  return (
    <div className="mob-shell">
      <header className="mob-header">
        <button
          type="button"
          className="lm-brand"
          onClick={() => {
            onCategoryChange('All');
            onTagChange(null);
            onTabChange('discover');
          }}
        >
          <img src={logoUrl} alt={brandName} className="lm-brand-logo mob-logo-sm" />
          <div className="lm-brand-text">
            <strong>{brandName}</strong>
          </div>
        </button>

        <div className="mob-header-actions">
          <button type="button" className="lm-icon-btn" onClick={onReshuffle} aria-label="Shuffle">
            <Shuffle size={16} />
          </button>
          <button type="button" className="lm-icon-btn" onClick={onOpenSearch} aria-label="Search">
            <Search size={17} />
          </button>
          <button type="button" className="lm-icon-btn" onClick={onToggleTheme} aria-label="Toggle theme">
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </div>
      </header>

      <main className="mob-main">
        {showAnnouncement && (
          <div className={`lm-announce lm-announce-${siteConfig.announcementColor || 'blue'}`}>
            {siteConfig.announcementText}
          </div>
        )}

        {/* DISCOVER */}
        {activeTab === 'discover' && (
          <div className="lm-page-stack">
            {loading ? (
              <div className="lm-skel-hero mob-skel-hero" />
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

            {continueWatching.length > 0 && (
              <section className="lm-section">
                <div className="lm-section-head">
                  <h2>Continue Watching</h2>
                  <span className="lm-section-count">{continueWatching.length}</span>
                </div>
                <div className="lm-continue-rail">
                  {continueWatching.map(({ show, item, entry }) => {
                    const pct = getProgressPercent(entry);
                    return (
                      <div key={item.slug} className="lm-cw-card mob-cw-card">
                        <div
                          className="lm-cw-media"
                          role="button"
                          tabIndex={0}
                          onClick={() => onStartPlayback(item.slug, entry.currentTime)}
                        >
                          <img src={item.banner || item.poster} alt={item.title} loading="lazy" />
                          <div className="lm-card-scrim" />
                          <button
                            type="button"
                            className="lm-cw-dismiss"
                            aria-label="Remove"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveContinue(item.slug);
                            }}
                          >
                            <X size={12} />
                          </button>
                          <span className="lm-card-play">
                            <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                          </span>
                          <div className="lm-card-progress">
                            <div className="lm-card-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                        <div className="lm-cw-meta">
                          <strong>{show.isSeries ? item.title : show.title}</strong>
                          <span>{Math.round(pct)}% watched</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="mob-cat-rail" role="tablist" aria-label="Categories">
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

            {(searchQuery.trim() || activeTag) && (
              <div className="lm-active-query">
                <span>
                  {searchQuery.trim() ? `"${searchQuery}"` : ''}
                  {activeTag ? ` #${activeTag}` : ''} ({filteredShows.length})
                </span>
                <button
                  type="button"
                  className="lm-link-btn"
                  onClick={() => {
                    onSearchChange('');
                    onTagChange(null);
                  }}
                >
                  Clear
                </button>
              </div>
            )}

            <section className="lm-section">
              <div className="lm-section-head">
                <h2>{activeCategory === 'All' ? exploreHeading : activeCategory}</h2>
                <span className="lm-section-count">{filteredShows.length}</span>
              </div>

              {loading ? (
                <div className="lm-poster-grid-mobile">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="lm-skel-card" />
                  ))}
                </div>
              ) : filteredShows.length > 0 ? (
                <div className="lm-poster-grid-mobile">
                  {filteredShows.map((show) => (
                    <PosterCard
                      key={show.id}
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
              ) : (
                <div className="lm-empty-state">
                  <Film size={32} />
                  <h3>No titles found</h3>
                  <button
                    type="button"
                    className="lm-btn-primary lm-btn-sm"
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

        {/* WATCH */}
        {activeTab === 'watch' && (
          <div className="lm-page-stack">
            <section className="mob-player-wrap">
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
                onShare={onShare}
              />

              <div className="mob-now-card">
                <div className="lm-hero-chips">
                  <span className="lm-chip lm-chip-accent">{activeItem.badge}</span>
                  {activeItem.quality && <span className="lm-chip">{activeItem.quality}</span>}
                  {activeItem.durationLabel && <span className="lm-chip">{activeItem.durationLabel}</span>}
                </div>
                <h1>{activeItem.title}</h1>
                <p className="lm-now-sub">{activeItem.subtitle}</p>

                <div className="mob-cta-row">
                  <button
                    type="button"
                    className="lm-btn-primary mob-btn-grow"
                    onClick={() => onStartPlayback(activeItem.slug, 0)}
                  >
                    <Play size={16} fill="currentColor" />
                    <span>Watch</span>
                  </button>
                  {canResume && (
                    <button
                      type="button"
                      className="lm-btn-secondary mob-btn-grow"
                      onClick={() => onStartPlayback(activeItem.slug, resumeEntry.currentTime)}
                    >
                      <RotateCcw size={14} />
                      <span>{formatClock(resumeEntry.currentTime)}</span>
                    </button>
                  )}
                  {activeShow && (
                    <button
                      type="button"
                      className={`lm-icon-btn ${activeSaved ? 'is-saved' : ''}`}
                      onClick={() => onToggleBookmark(activeShow)}
                      aria-label="Save to My List"
                    >
                      {activeSaved ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}
                    </button>
                  )}
                  <button
                    type="button"
                    className="lm-icon-btn"
                    onClick={() => onShare(activeItem, resumeEntry?.currentTime || 0)}
                    aria-label="Share"
                  >
                    <Share2 size={16} />
                  </button>
                </div>

                {activeItem.description && (
                  <p className="lm-now-desc">{activeItem.description}</p>
                )}
              </div>
            </section>

            {activeShow?.isSeries && (
              <section className="lm-panel">
                <div className="lm-panel-head">
                  <h3>{activeShow.title}</h3>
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

            {recommendedNext.length > 0 && (
              <section className="lm-panel">
                <div className="lm-panel-head">
                  <h3>{upNextTitle}</h3>
                  <span>{recommendedNext.length}</span>
                </div>
                <div className="lm-upnext-list">
                  {recommendedNext.map(({ show, reason }) => (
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
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* MY LIST */}
        {activeTab === 'mylist' && (
          <section className="lm-section">
            <div className="lm-section-head">
              <h2>My List</h2>
              <span className="lm-section-count">{watchlistShows.length}</span>
            </div>
            {watchlistShows.length > 0 ? (
              <div className="lm-poster-grid-mobile">
                {watchlistShows.map((show) => (
                  <PosterCard
                    key={show.id}
                    show={show}
                    isActive={show.episodes.some((e) => e.slug === activeItem.slug)}
                    isBookmarked={true}
                    progressEntry={watchProgress[show.primaryItem.slug]}
                    compact
                    onPlay={onPlayShow}
                    onInfo={onOpenInfo}
                    onToggleBookmark={onToggleBookmark}
                  />
                ))}
              </div>
            ) : (
              <div className="lm-empty-state">
                <Bookmark size={32} />
                <h3>Your list is empty</h3>
                <button type="button" className="lm-btn-primary lm-btn-sm" onClick={() => onTabChange('discover')}>
                  Discover Titles
                </button>
              </div>
            )}
          </section>
        )}

        {/* HISTORY */}
        {activeTab === 'history' && (
          <section className="lm-section">
            <div className="lm-section-head">
              <h2>History</h2>
              {history.length > 0 && (
                <button type="button" className="lm-btn-secondary lm-btn-sm" onClick={onClearHistory}>
                  <Trash2 size={13} />
                  <span>Clear</span>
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
                        <span>{h.category}</span>
                        {pct > 2 && (
                          <div className="lm-ep-prog">
                            <div style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      <span className="lm-btn-primary lm-btn-sm">
                        <Play size={12} fill="currentColor" />
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="lm-empty-state">
                <History size={32} />
                <h3>No watch history yet</h3>
                <button type="button" className="lm-btn-primary lm-btn-sm" onClick={() => onTabChange('discover')}>
                  Start Watching
                </button>
              </div>
            )}
          </section>
        )}

        {siteConfig.footerText?.trim() && (
          <footer className="lm-footer lm-footer-mob">{siteConfig.footerText}</footer>
        )}
      </main>

      <nav className="mob-bottom-nav" aria-label="Mobile navigation">
        <button
          type="button"
          className={activeTab === 'discover' ? 'is-active' : ''}
          onClick={() => onTabChange('discover')}
        >
          <Compass size={19} />
          <span>Discover</span>
        </button>
        <button
          type="button"
          className={activeTab === 'watch' ? 'is-active' : ''}
          onClick={() => onTabChange('watch')}
        >
          <Tv size={19} />
          <span>Watch</span>
        </button>
        <button
          type="button"
          className={activeTab === 'mylist' ? 'is-active' : ''}
          onClick={() => onTabChange('mylist')}
        >
          <Bookmark size={19} />
          <span>My List</span>
        </button>
        <button
          type="button"
          className={activeTab === 'history' ? 'is-active' : ''}
          onClick={() => onTabChange('history')}
        >
          <History size={19} />
          <span>History</span>
        </button>
      </nav>
    </div>
  );
}
