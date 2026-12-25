import { useEffect, useRef, useState, type TouchEvent } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Clock,
  Compass,
  Download,
  Film,
  HardDrive,
  History,
  Info,
  Moon,
  Play,
  RotateCcw,
  Search,
  Share2,
  Shuffle,
  Sparkles,
  Sun,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { formatBytes } from '../data/offlineStore';
import {
  formatClock,
  getProgressPercent,
  isResumableProgress,
} from '../data/preferences';
import { CinemaPlayer } from './CinemaPlayer';
import type { SharedViewProps } from './DesktopView';
import { PosterCard } from './PosterCard';
import { LoadMoreBar } from './LoadMoreBar';

function getUniqueChips(values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function MobileView(props: SharedViewProps) {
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
    offlineVideos,
    activeOfflineBlobUrl,
    activeDownloadable,
    activeDownloadProgress,
    onStartDownload,
    onCancelDownload,
    onDeleteOffline,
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
    totalCatalogItems,
    hasMorePages,
    loadingMore,
    onLoadMore,
  } = props;

  const [selectedSeason, setSelectedSeason] = useState<number>(activeItem.season || 1);
  const [savedMode, setSavedMode] = useState<'list' | 'downloads'>('list');
  const [heroIdx, setHeroIdx] = useState(0);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeItem.season) setSelectedSeason(activeItem.season);
  }, [activeItem.slug, activeItem.season]);

  useEffect(() => {
    if (activeTab !== 'discover' || featuredShows.length <= 1) return;
    const t = window.setInterval(() => {
      setHeroIdx((i) => (i + 1) % featuredShows.length);
    }, 6000);
    return () => window.clearInterval(t);
  }, [activeTab, featuredShows.length]);

  const brandName = siteConfig.brandName || 'LUMINA';
  const logoUrl = siteConfig.logoUrl || '/logo.jpg';
  const exploreHeading = siteConfig.exploreHeading || 'Explore';
  const showAnnouncement = Boolean(
    siteConfig.announcementEnabled && siteConfig.announcementText?.trim()
  );

  const safeHeroIdx = featuredShows.length > 0 ? heroIdx % featuredShows.length : 0;
  const heroShow = featuredShows[safeHeroIdx];
  const resumeEntry = watchProgress[activeItem.slug];
  const canResume =
    siteConfig.resumePlaybackEnabled !== false && isResumableProgress(resumeEntry);
  const activeSaved = activeShow ? watchlistIds.has(activeShow.id) : false;
  const showMiniPlayer = activeTab !== 'watch' && Boolean(activeItem) && history.length > 0;
  const isItemDownloaded = offlineVideos.some((v) => v.slug === activeItem.slug);
  const isDownloadingThis = activeDownloadProgress?.slug === activeItem.slug;
  const totalOfflineBytes = offlineVideos.reduce((acc, v) => acc + (v.totalBytes || 0), 0);

  const cleanChips = getUniqueChips([
    activeItem.badge,
    activeItem.quality,
    activeItem.year,
    activeItem.durationLabel && activeItem.durationLabel.toLowerCase() !== 'hd stream'
      ? activeItem.durationLabel
      : undefined,
  ]);
  const cleanDescription =
    activeItem.description &&
    activeItem.description.trim().toLowerCase() !== `${activeItem.title.toLowerCase()} in lumina cinema.`
      ? activeItem.description
      : '';

  function onHeroTouchStart(e: TouchEvent<HTMLElement>) {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  }

  function onHeroTouchEnd(e: TouchEvent<HTMLElement>) {
    if (touchStartXRef.current === null || featuredShows.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const diff = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(diff) < 40) return;
    if (diff < 0) setHeroIdx((i) => (i + 1) % featuredShows.length);
    else setHeroIdx((i) => (i - 1 + featuredShows.length) % featuredShows.length);
  }

  const showMobileShelves = activeCategory === 'All' && !activeTag && !searchQuery.trim();

  return (
    <div className="mob-app">
      {activeTab !== 'watch' && (
        <header className="mob-topbar">
          <button
            type="button"
            className="mob-brand-btn"
            onClick={() => {
              onCategoryChange('All');
              onTagChange(null);
              onTabChange('discover');
            }}
          >
            <img src={logoUrl} alt={brandName} className="mob-app-logo" />
            <strong>{brandName}</strong>
          </button>

          <div className="mob-topbar-actions">
            <button type="button" className="mob-round-btn" onClick={onOpenSearch} aria-label="Search">
              <Search size={17} />
            </button>
            <button type="button" className="mob-round-btn" onClick={onReshuffle} aria-label="Shuffle">
              <Shuffle size={16} />
            </button>
            <button type="button" className="mob-round-btn" onClick={onToggleTheme} aria-label="Toggle theme">
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </header>
      )}

      <main className={`mob-content ${showMiniPlayer ? 'has-mini' : ''} ${activeTab === 'watch' ? 'is-watch' : ''}`}>
        {showAnnouncement && activeTab !== 'watch' && (
          <div className={`lm-announce mob-announce lm-announce-${siteConfig.announcementColor || 'blue'}`}>
            {siteConfig.announcementText}
          </div>
        )}

        {/* MOBILE DISCOVER */}
        {activeTab === 'discover' && (
          <div className="mob-stack">
            {loading ? (
              <div className="lm-skel-hero mob-hero-skel" />
            ) : (
              heroShow && (
                <section
                  className="mob-hero"
                  aria-label={heroTitle}
                  onTouchStart={onHeroTouchStart}
                  onTouchEnd={onHeroTouchEnd}
                >
                  <img
                    key={heroShow.id}
                    src={heroShow.poster || heroShow.banner}
                    alt={heroShow.title}
                    className="mob-hero-img"
                  />
                  <div className="mob-hero-scrim" />

                  <div className="mob-hero-body">
                    <div className="mob-hero-pill">
                      <Sparkles size={11} />
                      <span>{heroShow.primaryItem.heroBadge || heroTitle}</span>
                    </div>

                    <h1 className="mob-hero-title">{heroShow.title}</h1>
                    <p className="mob-hero-meta">
                      {[
                        heroShow.category,
                        heroShow.primaryItem.year,
                        heroShow.isSeries
                          ? `${Object.keys(heroShow.seasons).length} Seasons`
                          : heroShow.primaryItem.quality,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>

                    <div className="mob-hero-actions">
                      <button
                        type="button"
                        className="lm-btn-primary lm-btn-shimmer mob-hero-play"
                        onClick={() => onPlayShow(heroShow, true)}
                      >
                        <Play size={16} fill="currentColor" />
                        <span>{heroShow.isSeries ? 'Watch Series' : 'Play Now'}</span>
                      </button>

                      <button
                        type="button"
                        className={`mob-hero-icon ${watchlistIds.has(heroShow.id) ? 'is-saved' : ''}`}
                        aria-label="My List"
                        onClick={() => onToggleBookmark(heroShow)}
                      >
                        {watchlistIds.has(heroShow.id) ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
                      </button>

                      <button
                        type="button"
                        className="mob-hero-icon"
                        aria-label="Details"
                        onClick={() => onOpenInfo(heroShow)}
                      >
                        <Info size={18} />
                      </button>
                    </div>

                    {featuredShows.length > 1 && (
                      <div className="mob-hero-dots" role="tablist">
                        {featuredShows.map((s, idx) => (
                          <button
                            key={s.id}
                            type="button"
                            role="tab"
                            aria-selected={idx === safeHeroIdx}
                            aria-label={`Featured ${idx + 1}`}
                            className={`mob-dot ${idx === safeHeroIdx ? 'is-active' : ''}`}
                            onClick={() => setHeroIdx(idx)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              )
            )}

            <div className="mob-cat-rail" role="tablist" aria-label="Categories">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === cat}
                  className={`mob-cat-chip ${activeCategory === cat ? 'is-active' : ''}`}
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
              <div className="mob-filter-banner">
                <span>
                  {searchQuery.trim() ? `"${searchQuery}"` : ''}
                  {activeTag ? ` #${activeTag}` : ''} • {filteredShows.length} results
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

            {continueWatching.length > 0 && (
              <section className="mob-section">
                <div className="mob-sec-head">
                  <h2>Continue Watching</h2>
                  <span>{continueWatching.length}</span>
                </div>
                <div className="mob-h-rail is-wide">
                  {continueWatching.map(({ show, item, entry }) => {
                    const pct = getProgressPercent(entry);
                    return (
                      <div key={item.slug} className="mob-cw-card">
                        <div
                          className="mob-cw-thumb"
                          role="button"
                          tabIndex={0}
                          onClick={() => onStartPlayback(item.slug, entry.currentTime)}
                        >
                          <img src={item.banner || item.poster} alt={item.title} loading="lazy" />
                          <div className="lm-card-scrim" />
                          <button
                            type="button"
                            className="mob-cw-x"
                            aria-label="Remove"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveContinue(item.slug);
                            }}
                          >
                            <X size={12} />
                          </button>
                          <span className="mob-cw-play">
                            <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                          </span>
                          <div className="lm-card-progress">
                            <div className="lm-card-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                        <strong className="mob-cw-title">
                          {show.isSeries ? item.title : show.title}
                        </strong>
                        <span className="mob-cw-sub">
                          {formatClock(Math.max(0, entry.duration - entry.currentTime))} left
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {!loading &&
              showMobileShelves &&
              categories
                .filter((c) => c !== 'All')
                .map((cat) => {
                  const catShows = shows.filter((s) => s.category === cat);
                  if (catShows.length < 2) return null;
                  return (
                    <section key={cat} className="mob-section">
                      <div className="mob-sec-head">
                        <h2>{cat}</h2>
                        <button
                          type="button"
                          className="lm-link-btn"
                          onClick={() => onCategoryChange(cat)}
                        >
                          See all
                        </button>
                      </div>
                      <div className="mob-h-rail">
                        {catShows.slice(0, 12).map((show) => (
                          <PosterCard
                            key={`mshelf_${cat}_${show.id}`}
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

            <section className="mob-section">
              <div className="mob-sec-head">
                <h2>{activeCategory === 'All' ? exploreHeading : activeCategory}</h2>
                <span>
                  {typeof totalCatalogItems === 'number' && totalCatalogItems > filteredShows.length && !searchQuery && !activeTag
                    ? totalCatalogItems.toLocaleString()
                    : filteredShows.length}
                </span>
              </div>
              {loading ? (
                <div className="mob-grid">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="lm-skel-card" />
                  ))}
                </div>
              ) : filteredShows.length > 0 ? (
                <>
                  <div className="mob-grid">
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

        {/* MOBILE WATCH — Clean, Decluttered, Edge-to-Edge */}
        {activeTab === 'watch' && (
          <div className="mob-stack mob-watch-stack">
            <div className="mob-player-bleed">
              <CinemaPlayer
                item={activeItem}
                streamBaseUrl={streamBaseUrl}
                offlineBlobUrl={activeOfflineBlobUrl}
                prevEpisode={prevEpisode}
                nextEpisode={nextEpisode}
                autoPlayNext={autoPlayNext}
                playRequestNonce={playRequestNonce}
                requestedStartAt={requestedStartAt}
                isMobileLayout={true}
                onBack={() => onTabChange('discover')}
                onToggleAutoPlayNext={onToggleAutoPlayNext}
                onSelectEpisode={(ep) =>
                  onStartPlayback(ep.slug, 0, ep.slug === prevEpisode?.slug ? 'prev' : 'next')
                }
                onProgressUpdate={onProgressUpdate}
                onShare={onShare}
              />
            </div>

            <section className="mob-watch-info">
              <h1 className="mob-watch-title">{activeItem.title}</h1>
              <div className="mob-meta-line">
                {cleanChips.map((chip, idx) => (
                  <span key={`${chip}-${idx}`} className={idx === 0 ? 'is-pill' : ''}>
                    {chip}
                  </span>
                ))}
              </div>
              {activeItem.subtitle && <p className="mob-watch-sub">{activeItem.subtitle}</p>}

              <div className="mob-watch-btns">
                <button
                  type="button"
                  className="lm-btn-primary lm-btn-shimmer mob-flex-1"
                  onClick={() =>
                    onStartPlayback(activeItem.slug, canResume ? resumeEntry.currentTime : 0)
                  }
                >
                  {canResume ? <RotateCcw size={15} /> : <Play size={16} fill="currentColor" />}
                  <span>{canResume ? `Resume ${formatClock(resumeEntry.currentTime)}` : 'Play'}</span>
                </button>

                {/* Mobile-only In-App Download (R2 & Google Drive ONLY, hidden for YouTube!) */}
                {activeDownloadable && (
                  <button
                    type="button"
                    className={`lm-icon-btn mob-dl-btn ${isItemDownloaded ? 'is-saved' : ''} ${
                      isDownloadingThis ? 'is-loading' : ''
                    }`}
                    aria-label={
                      isItemDownloaded
                        ? 'Downloaded offline in app'
                        : isDownloadingThis
                        ? 'Cancel download'
                        : 'Download for offline viewing inside app'
                    }
                    title={isItemDownloaded ? 'Saved Offline (In-App)' : 'Download In-App'}
                    onClick={() => {
                      if (isItemDownloaded) {
                        setSavedMode('downloads');
                        onTabChange('mylist');
                      } else if (isDownloadingThis) {
                        onCancelDownload();
                      } else {
                        onStartDownload(activeItem);
                      }
                    }}
                  >
                    {isItemDownloaded ? (
                      <Check size={17} />
                    ) : isDownloadingThis ? (
                      <span className="mob-dl-pct">{activeDownloadProgress?.percent ?? 0}%</span>
                    ) : (
                      <Download size={17} />
                    )}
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

              {isDownloadingThis && (
                <div className="mob-dl-bar">
                  <div className="mob-dl-bar-fill" style={{ width: `${activeDownloadProgress?.percent ?? 0}%` }} />
                </div>
              )}

              {cleanDescription && <p className="mob-watch-desc">{cleanDescription}</p>}
            </section>

            {activeShow?.isSeries ? (
              <section className="lm-panel mob-panel">
                <div className="lm-panel-head">
                  <h3>Episodes</h3>
                  <span>{activeShow.episodes.length} Ep</span>
                </div>
                <div className="mob-season-scroll">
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
                        S{sNum}
                      </button>
                    ))}
                </div>
                <div className="mob-ep-grid">
                  {(activeShow.seasons[selectedSeason] || activeShow.episodes).map((ep, idx) => {
                    const num = ep.episode ?? idx + 1;
                    const isCurr = ep.slug === activeItem.slug;
                    const pct = getProgressPercent(watchProgress[ep.slug]);
                    return (
                      <button
                        key={ep.slug}
                        type="button"
                        className={`lm-ep-btn ${isCurr ? 'is-active' : ''}`}
                        onClick={() => onStartPlayback(ep.slug, 0)}
                      >
                        <span>{String(num).padStart(2, '0')}</span>
                        {pct > 2 && <i className="lm-ep-bar" style={{ width: `${pct}%` }} />}
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : (
              activeItem.chapters.length > 0 && (
                <section className="lm-panel mob-panel">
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
                </section>
              )
            )}

            {recommendedNext.length > 0 && (
              <section className="lm-panel mob-panel">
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

        {/* MOBILE SAVED — Segmented: My List | Offline Downloads (In-App Only) */}
        {activeTab === 'mylist' && (
          <section className="mob-section">
            <div className="mob-seg-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={savedMode === 'list'}
                className={savedMode === 'list' ? 'is-active' : ''}
                onClick={() => setSavedMode('list')}
              >
                My List ({watchlistShows.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={savedMode === 'downloads'}
                className={savedMode === 'downloads' ? 'is-active' : ''}
                onClick={() => setSavedMode('downloads')}
              >
                Downloads ({offlineVideos.length})
              </button>
            </div>

            {savedMode === 'list' ? (
              watchlistShows.length > 0 ? (
                <div className="mob-grid">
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
                  <p>Tap the bookmark button on any poster to save it here.</p>
                  <button type="button" className="lm-btn-primary lm-btn-sm" onClick={() => onTabChange('discover')}>
                    Discover
                  </button>
                </div>
              )
            ) : (
              <div className="mob-dl-wrap">
                <div className="mob-dl-storage">
                  <HardDrive size={14} />
                  <span>In-App Offline Vault • {formatBytes(totalOfflineBytes)} used</span>
                </div>
                {offlineVideos.length > 0 ? (
                  <div className="lm-history-list">
                    {offlineVideos.map((v) => (
                      <div key={v.slug} className="lm-history-row mob-dl-row">
                        <img src={v.poster} alt={v.title} loading="lazy" />
                        <div
                          className="lm-history-meta"
                          role="button"
                          tabIndex={0}
                          onClick={() => onStartPlayback(v.slug, 0)}
                        >
                          <strong>{v.title}</strong>
                          <span>{formatBytes(v.totalBytes)} • Offline Ready</span>
                        </div>
                        <button
                          type="button"
                          className="lm-btn-primary lm-btn-sm"
                          onClick={() => onStartPlayback(v.slug, 0)}
                          aria-label={`Play ${v.title} offline`}
                        >
                          <Play size={12} fill="currentColor" />
                        </button>
                        <button
                          type="button"
                          className="lm-icon-btn"
                          onClick={() => onDeleteOffline(v.slug)}
                          aria-label={`Delete ${v.title}`}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="lm-empty-state">
                    <Download size={32} />
                    <h3>No offline downloads</h3>
                    <p>R2 &amp; Google Drive videos can be saved here to watch offline inside LUMINA only.</p>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* MOBILE HISTORY */}
        {activeTab === 'history' && (
          <section className="mob-section">
            <div className="mob-sec-head">
              <h2>Watch History</h2>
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

      {showMiniPlayer && (
        <button
          type="button"
          className="mob-mini-player"
          onClick={() => onTabChange('watch')}
          aria-label={`Return to ${activeItem.title}`}
        >
          <img src={activeItem.poster} alt="" />
          <div className="mob-mini-meta">
            <strong>{activeItem.title}</strong>
            <span>{canResume ? `Resume ${formatClock(resumeEntry.currentTime)}` : activeItem.category}</span>
          </div>
          <span className="mob-eq" aria-hidden="true">
            <i /><i /><i />
          </span>
          <span className="mob-mini-play">
            <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
          </span>
        </button>
      )}

      <nav className="mob-dock" aria-label="Mobile navigation">
        <button
          type="button"
          className={activeTab === 'discover' ? 'is-active' : ''}
          onClick={() => onTabChange('discover')}
        >
          <Compass size={20} />
          <span>Home</span>
        </button>
        <button
          type="button"
          className={activeTab === 'watch' ? 'is-active' : ''}
          onClick={() => onTabChange('watch')}
        >
          <Tv size={20} />
          <span>Watch</span>
        </button>
        <button
          type="button"
          className={activeTab === 'mylist' ? 'is-active' : ''}
          onClick={() => onTabChange('mylist')}
        >
          <Bookmark size={20} />
          <span>Saved</span>
        </button>
        <button
          type="button"
          className={activeTab === 'history' ? 'is-active' : ''}
          onClick={() => onTabChange('history')}
        >
          <History size={20} />
          <span>History</span>
        </button>
      </nav>
    </div>
  );
}
