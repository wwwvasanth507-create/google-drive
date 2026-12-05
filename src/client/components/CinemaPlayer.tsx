import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Gauge,
  Loader2,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CatalogVideo, DriveVideoMeta } from '../../shared/drive';

interface CinemaPlayerProps {
  video: CatalogVideo;
  liveMeta: DriveVideoMeta | null;
  playRequestNonce: number;
  requestedStartAt: number;
  shouldAutoPlay: boolean;
  onProgressUpdate: (videoId: string, currentTime: number, duration: number) => void;
}

type StreamMode = 'direct' | 'embed';

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function CinemaPlayer({
  video,
  liveMeta,
  playRequestNonce,
  requestedStartAt,
  shouldAutoPlay,
  onProgressUpdate,
}: CinemaPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);

  const [mode, setMode] = useState<StreamMode>('direct');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [theaterWide, setTheaterWide] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [hoverTime, setHoverTime] = useState<{ xPercent: number; seconds: number } | null>(null);

  const streamSrc = `/api/stream/${encodeURIComponent(video.id)}`;
  const embedSrc = `https://drive.google.com/file/d/${encodeURIComponent(video.id)}/preview`;
  const posterSrc = `/api/thumb/${encodeURIComponent(video.id)}`;

  const scheduleControlsHide = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    setShowControls(true);
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setShowControls(false);
      }
    }, 2800);
  }, []);

  useEffect(() => {
    setStreamError(null);
    setMode('direct');
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);
    setIsPlaying(false);
  }, [video.id]);

  // Handle explicit play requests (Hero Play button, Chapter click, Library click)
  useEffect(() => {
    if (playRequestNonce === 0) return;
    setMode('direct');
    setStreamError(null);

    const el = videoRef.current;
    if (!el) return;

    const applySeekAndPlay = () => {
      if (requestedStartAt > 0 && Number.isFinite(requestedStartAt)) {
        try {
          el.currentTime = requestedStartAt;
        } catch {
          // Ignore until metadata loads
        }
      }
      if (shouldAutoPlay) {
        el.play().catch(() => {
          // Autoplay blocked by browser policy; user can click play
        });
      }
    };

    if (el.readyState >= 1) {
      applySeekAndPlay();
    } else {
      const onLoadedMeta = () => {
        applySeekAndPlay();
        el.removeEventListener('loadedmetadata', onLoadedMeta);
      };
      el.addEventListener('loadedmetadata', onLoadedMeta);
      return () => el.removeEventListener('loadedmetadata', onLoadedMeta);
    }
  }, [playRequestNonce, requestedStartAt, shouldAutoPlay]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el || mode !== 'direct') return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
    scheduleControlsHide();
  }, [mode, scheduleControlsHide]);

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      const el = videoRef.current;
      if (!el || mode !== 'direct') return;
      const next = Math.max(0, Math.min(el.duration || 0, el.currentTime + deltaSeconds));
      el.currentTime = next;
      setCurrentTime(next);
      scheduleControlsHide();
    },
    [mode, scheduleControlsHide]
  );

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current;
    if (!container) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await container.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const el = videoRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await el.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP errors
    }
  }, []);

  const cyclePlaybackRate = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    const idx = PLAYBACK_RATES.indexOf(playbackRate);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    el.playbackRate = next;
    setPlaybackRate(next);
  }, [playbackRate]);

  // Keyboard shortcuts when player is active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (mode !== 'direct') return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          if (document.activeElement === document.body || containerRef.current?.contains(document.activeElement)) {
            e.preventDefault();
            togglePlay();
          }
          break;
        case 'j':
        case 'arrowleft':
          if (containerRef.current?.contains(document.activeElement) || isPlaying) {
            e.preventDefault();
            seekBy(-10);
          }
          break;
        case 'l':
        case 'arrowright':
          if (containerRef.current?.contains(document.activeElement) || isPlaying) {
            e.preventDefault();
            seekBy(10);
          }
          break;
        case 'm':
          if (containerRef.current?.contains(document.activeElement) || isPlaying) {
            e.preventDefault();
            toggleMute();
          }
          break;
        case 'f':
          if (containerRef.current?.contains(document.activeElement) || isPlaying) {
            e.preventDefault();
            void toggleFullscreen();
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPlaying, mode, seekBy, toggleFullscreen, toggleMute, togglePlay]);

  function handleProgressClick(e: MouseEvent<HTMLDivElement>) {
    const bar = progressBarRef.current;
    const el = videoRef.current;
    if (!bar || !el || !duration) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetTime = ratio * duration;
    el.currentTime = targetTime;
    setCurrentTime(targetTime);
    scheduleControlsHide();
  }

  function handleProgressMove(e: MouseEvent<HTMLDivElement>) {
    const bar = progressBarRef.current;
    if (!bar || !duration) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverTime({
      xPercent: ratio * 100,
      seconds: ratio * duration,
    });
  }

  const playedPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <section
      id="player-stage"
      className={`cd-player-section ${theaterWide ? 'is-wide' : ''}`}
    >
      <div className="cd-player-header">
        <div className="cd-player-meta">
          <span className="cd-live-dot" />
          <div>
            <div className="cd-player-eyebrow">
              NOW STREAMING • {liveMeta?.mimeType?.toUpperCase() || 'VIDEO/MP4'} •{' '}
              {liveMeta?.sizeFormatted || video.sizeFormatted || 'CLOUDFLARE EDGE'}
            </div>
            <h2 className="cd-player-heading">{video.title}</h2>
          </div>
        </div>

        <div className="cd-player-mode-switch">
          <button
            type="button"
            className={`cd-mode-btn ${mode === 'direct' ? 'is-active' : ''}`}
            onClick={() => {
              setStreamError(null);
              setMode('direct');
            }}
          >
            <Radio size={14} />
            <span>Direct Stream</span>
          </button>
          <button
            type="button"
            className={`cd-mode-btn ${mode === 'embed' ? 'is-active' : ''}`}
            onClick={() => setMode('embed')}
          >
            <MonitorPlay size={14} />
            <span>Drive Embed</span>
          </button>
          <a
            href={video.driveUrl}
            target="_blank"
            rel="noreferrer"
            className="cd-mode-btn"
            title="Open original file in Google Drive"
          >
            <ExternalLink size={14} />
            <span className="cd-hide-sm">Original</span>
          </a>
        </div>
      </div>

      <div
        ref={containerRef}
        className={`cd-player-frame ${showControls || !isPlaying ? 'controls-visible' : 'controls-hidden'}`}
        onMouseMove={scheduleControlsHide}
        onMouseLeave={() => {
          if (isPlaying) setShowControls(false);
        }}
        tabIndex={0}
      >
        {mode === 'direct' ? (
          <>
            <video
              ref={videoRef}
              key={video.id}
              src={streamSrc}
              poster={posterSrc}
              playsInline
              preload="metadata"
              className="cd-video-el"
              onClick={togglePlay}
              onDoubleClick={() => void toggleFullscreen()}
              onPlay={() => {
                setIsPlaying(true);
                setStreamError(null);
                scheduleControlsHide();
              }}
              onPause={() => {
                setIsPlaying(false);
                setShowControls(true);
              }}
              onWaiting={() => setIsBuffering(true)}
              onCanPlay={() => setIsBuffering(false)}
              onPlaying={() => setIsBuffering(false)}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                setDuration(el.duration || 0);
                el.volume = volume;
                el.muted = isMuted;
                el.playbackRate = playbackRate;
              }}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                setCurrentTime(el.currentTime);
                if (el.duration && el.buffered.length > 0) {
                  const end = el.buffered.end(el.buffered.length - 1);
                  setBufferedPercent(Math.min(100, (end / el.duration) * 100));
                }
                const now = Date.now();
                if (now - lastSavedAtRef.current > 2000 && el.duration > 0) {
                  lastSavedAtRef.current = now;
                  onProgressUpdate(video.id, el.currentTime, el.duration);
                }
              }}
              onEnded={() => {
                setIsPlaying(false);
                setShowControls(true);
              }}
              onError={() => {
                setIsBuffering(false);
                setIsPlaying(false);
                setStreamError(
                  'Direct Worker stream could not decode or access this file. Make sure the Google Drive file is shared as "Anyone with the link" — or switch to Drive Embed.'
                );
              }}
            />

            {/* Center Play Button / Buffering Indicator */}
            {!streamError && (isBuffering || !isPlaying) && (
              <button
                type="button"
                className="cd-center-play"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause video' : 'Play video'}
              >
                {isBuffering ? (
                  <Loader2 size={34} className="cd-spin" />
                ) : (
                  <Play size={34} fill="currentColor" style={{ marginLeft: 3 }} />
                )}
              </button>
            )}

            {/* Error Fallback Overlay */}
            {streamError && (
              <div className="cd-player-error">
                <AlertTriangle size={34} className="cd-error-icon" />
                <h3>Direct Stream Unavailable</h3>
                <p>{streamError}</p>
                <div className="cd-error-actions">
                  <button
                    type="button"
                    className="cd-btn-primary"
                    onClick={() => setMode('embed')}
                  >
                    <MonitorPlay size={17} />
                    <span>Switch to Drive Embed</span>
                  </button>
                  <button
                    type="button"
                    className="cd-btn-secondary"
                    onClick={() => {
                      setStreamError(null);
                      videoRef.current?.load();
                    }}
                  >
                    Retry Direct
                  </button>
                </div>
              </div>
            )}

            {/* Custom Netflix-style Bottom Controls */}
            <div className="cd-controls-overlay">
              <div
                ref={progressBarRef}
                className="cd-progress-wrap"
                onClick={handleProgressClick}
                onMouseMove={handleProgressMove}
                onMouseLeave={() => setHoverTime(null)}
                role="slider"
                aria-label="Seek timeline"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(currentTime)}
              >
                {hoverTime && (
                  <div
                    className="cd-hover-time"
                    style={{ left: `${hoverTime.xPercent}%` }}
                  >
                    {formatTime(hoverTime.seconds)}
                  </div>
                )}
                <div className="cd-progress-track">
                  <div
                    className="cd-progress-buffered"
                    style={{ width: `${bufferedPercent}%` }}
                  />
                  <div
                    className="cd-progress-played"
                    style={{ width: `${playedPercent}%` }}
                  >
                    <span className="cd-progress-thumb" />
                  </div>
                </div>
              </div>

              <div className="cd-controls-bar">
                <div className="cd-controls-left">
                  <button
                    type="button"
                    className="cd-icon-btn"
                    onClick={togglePlay}
                    title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                  >
                    {isPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                  </button>

                  <button
                    type="button"
                    className="cd-icon-btn"
                    onClick={() => seekBy(-10)}
                    title="Rewind 10s (J)"
                  >
                    <RotateCcw size={18} />
                  </button>

                  <button
                    type="button"
                    className="cd-icon-btn"
                    onClick={() => seekBy(10)}
                    title="Forward 10s (L)"
                  >
                    <RotateCw size={18} />
                  </button>

                  <div className="cd-volume-group">
                    <button
                      type="button"
                      className="cd-icon-btn"
                      onClick={toggleMute}
                      title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
                    >
                      {isMuted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setVolume(val);
                        setIsMuted(val === 0);
                        if (videoRef.current) {
                          videoRef.current.volume = val;
                          videoRef.current.muted = val === 0;
                        }
                      }}
                      className="cd-volume-slider"
                      aria-label="Volume"
                    />
                  </div>

                  <span className="cd-timecode">
                    {formatTime(currentTime)} <span className="cd-timecode-sep">/</span>{' '}
                    {formatTime(duration)}
                  </span>
                </div>

                <div className="cd-controls-right">
                  <button
                    type="button"
                    className="cd-speed-btn"
                    onClick={cyclePlaybackRate}
                    title="Playback speed"
                  >
                    <Gauge size={14} />
                    <span>{playbackRate}x</span>
                  </button>

                  <button
                    type="button"
                    className="cd-icon-btn cd-hide-sm"
                    onClick={() => setTheaterWide((w) => !w)}
                    title={theaterWide ? 'Standard width' : 'Theater width'}
                  >
                    <MonitorPlay size={18} />
                  </button>

                  <button
                    type="button"
                    className="cd-icon-btn cd-hide-sm"
                    onClick={() => void togglePiP()}
                    title="Picture in Picture"
                  >
                    <PictureInPicture2 size={18} />
                  </button>

                  <button
                    type="button"
                    className="cd-icon-btn"
                    onClick={() => void toggleFullscreen()}
                    title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
                  >
                    {isFullscreen ? <Minimize2 size={19} /> : <Maximize2 size={19} />}
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <iframe
            src={embedSrc}
            title={video.title}
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            className="cd-embed-iframe"
          />
        )}
      </div>
    </section>
  );
}
