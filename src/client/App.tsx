import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  extractDriveFileId,
  type CatalogVideo,
  type DriveVideoMeta,
} from '../shared/drive';
import { AddLinkModal } from './components/AddLinkModal';
import { CinemaPlayer } from './components/CinemaPlayer';
import { HeroSection } from './components/HeroSection';
import { Navbar } from './components/Navbar';
import { ChaptersRow, LibraryRow } from './components/VideoRow';
import {
  DEFAULT_DRIVE_ID,
  FEATURED_CATALOG,
  loadCustomLibrary,
  loadWatchProgress,
  saveCustomLibrary,
  saveWatchProgress,
  type WatchProgressEntry,
} from './data/featured';

export function App() {
  const [customVideos, setCustomVideos] = useState<CatalogVideo[]>(() => loadCustomLibrary());
  const [watchProgress, setWatchProgress] = useState<Record<string, WatchProgressEntry>>(() =>
    loadWatchProgress()
  );
  const [activeVideoId, setActiveVideoId] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const urlId = params.get('id') || (params.get('url') ? extractDriveFileId(params.get('url')!) : null);
    return urlId || DEFAULT_DRIVE_ID;
  });

  const [liveMeta, setLiveMeta] = useState<DriveVideoMeta | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  const [playRequestNonce, setPlayRequestNonce] = useState(0);
  const [requestedStartAt, setRequestedStartAt] = useState(0);
  const [shouldAutoPlay, setShouldAutoPlay] = useState(false);

  const allVideos = useMemo(() => {
    const merged = [...FEATURED_CATALOG];
    for (const item of customVideos) {
      if (!merged.some((existing) => existing.id === item.id)) {
        merged.push(item);
      }
    }
    return merged;
  }, [customVideos]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allVideos;
    return allVideos.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        (v.subtitle || '').toLowerCase().includes(q) ||
        v.id.toLowerCase().includes(q) ||
        v.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [allVideos, searchQuery]);

  const activeVideo = useMemo<CatalogVideo>(() => {
    const found = allVideos.find((v) => v.id === activeVideoId);
    if (found) return found;
    return {
      id: activeVideoId,
      title: liveMeta?.title || `Drive Stream (${activeVideoId.slice(0, 8)})`,
      description: 'Direct Google Drive video streamed via Cloudflare Workers edge proxy.',
      badge: 'DIRECT STREAM',
      tags: ['Google Drive', 'Edge Proxy'],
      sizeFormatted: liveMeta?.sizeFormatted,
      driveUrl: `https://drive.google.com/file/d/${activeVideoId}/view?usp=sharing`,
      isCustom: true,
    };
  }, [activeVideoId, allVideos, liveMeta]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 28);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLiveMeta(null);

    fetch(`/api/meta/${encodeURIComponent(activeVideoId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DriveVideoMeta | null) => {
        if (!cancelled && data) {
          setLiveMeta(data);
        }
      })
      .catch(() => {
        // Non-fatal metadata fetch failure
      });

    return () => {
      cancelled = true;
    };
  }, [activeVideoId]);

  const scrollToSection = useCallback((sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const triggerPlay = useCallback(
    (videoId: string, startAt = 0) => {
      setActiveVideoId(videoId);
      setRequestedStartAt(startAt);
      setShouldAutoPlay(true);
      setPlayRequestNonce((n) => n + 1);
      window.setTimeout(() => scrollToSection('player-stage'), 60);
    },
    [scrollToSection]
  );

  const addAndPlayDriveId = useCallback(
    async (driveId: string, customTitle?: string) => {
      const res = await fetch(`/api/meta/${encodeURIComponent(driveId)}`);
      if (!res.ok) {
        throw new Error('Could not read metadata for that Google Drive ID.');
      }
      const meta = (await res.json()) as DriveVideoMeta;

      const newVideo: CatalogVideo = {
        id: driveId,
        title: customTitle || meta.title,
        subtitle: meta.rawFilename !== meta.title ? meta.rawFilename : 'Google Drive Stream',
        description: meta.streamable
          ? `Direct ${meta.mimeType} stream (${meta.sizeFormatted}) served through Cloudflare Workers.`
          : 'Loaded from Google Drive. Use Drive Embed mode if direct access is restricted.',
        badge: meta.streamable ? 'CUSTOM STREAM' : 'DRIVE EMBED',
        tags: ['Custom Link', meta.mimeType.replace('video/', '').toUpperCase()],
        sizeFormatted: meta.sizeFormatted,
        driveUrl: meta.driveUrl,
        isCustom: true,
        addedAt: Date.now(),
      };

      setCustomVideos((prev) => {
        const withoutDup = prev.filter((item) => item.id !== driveId);
        const next = [newVideo, ...withoutDup];
        saveCustomLibrary(next);
        return next;
      });

      setLiveMeta(meta);
      triggerPlay(driveId, 0);
    },
    [triggerPlay]
  );

  const handleQuickPlayUrl = useCallback(
    async (rawUrl: string) => {
      const id = extractDriveFileId(rawUrl);
      if (!id) {
        throw new Error('Invalid Google Drive link or File ID.');
      }
      await addAndPlayDriveId(id);
    },
    [addAndPlayDriveId]
  );

  const handleRemoveCustom = useCallback(
    (videoId: string) => {
      setCustomVideos((prev) => {
        const next = prev.filter((item) => item.id !== videoId);
        saveCustomLibrary(next);
        return next;
      });
      if (activeVideoId === videoId) {
        setActiveVideoId(DEFAULT_DRIVE_ID);
      }
    },
    [activeVideoId]
  );

  const handleProgressUpdate = useCallback(
    (videoId: string, currentTime: number, duration: number) => {
      const next = saveWatchProgress(videoId, currentTime, duration);
      setWatchProgress(next);
    },
    []
  );

  const activeResumeTime = watchProgress[activeVideo.id]?.currentTime || null;

  return (
    <div className="cd-app">
      <Navbar
        scrolled={scrolled}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onOpenAddModal={() => setIsAddModalOpen(true)}
        onScrollToSection={scrollToSection}
      />

      <main className="cd-main">
        <HeroSection
          video={activeVideo}
          liveMeta={liveMeta}
          resumeTime={activeResumeTime}
          onPlayNow={(startAt = 0) => triggerPlay(activeVideo.id, startAt)}
          onQuickPlayUrl={handleQuickPlayUrl}
          onOpenAddModal={() => setIsAddModalOpen(true)}
        />

        <CinemaPlayer
          video={activeVideo}
          liveMeta={liveMeta}
          playRequestNonce={playRequestNonce}
          requestedStartAt={requestedStartAt}
          shouldAutoPlay={shouldAutoPlay}
          onProgressUpdate={handleProgressUpdate}
        />

        <ChaptersRow
          video={activeVideo}
          onSelectChapter={(seconds) => triggerPlay(activeVideo.id, seconds)}
        />

        <LibraryRow
          videos={filteredVideos}
          activeVideoId={activeVideo.id}
          watchProgress={watchProgress}
          onSelectVideo={(video, startAt = 0) => triggerPlay(video.id, startAt)}
          onRemoveCustom={handleRemoveCustom}
          onOpenAddModal={() => setIsAddModalOpen(true)}
        />
      </main>

      <footer className="cd-footer">
        <div className="cd-footer-inner">
          <div className="cd-footer-brand">
            <strong>
              CINE<span>DRIVE</span>
            </strong>
            <p>
              Modern Google Drive direct-streaming platform powered by Cloudflare Workers
              byte-range edge proxy.
            </p>
          </div>
          <div className="cd-footer-meta">
            <span>HTTP 206 Range Streaming</span>
            <span>•</span>
            <span>Zero Download Prompts</span>
            <span>•</span>
            <span>Cloudflare Workers + Static Assets</span>
          </div>
        </div>
      </footer>

      <AddLinkModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onAddAndPlay={addAndPlayDriveId}
      />
    </div>
  );
}

export default App;
