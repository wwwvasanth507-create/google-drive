import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  AlertCircle,
  Gauge,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MediaItem } from '../../shared/catalog';

interface CinemaPlayerProps {
  item: MediaItem;
  playRequestNonce: number;
  requestedStartAt: number;
  onProgressUpdate: (slug: string, currentTime: number, duration: number) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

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
  item,
  playRequestNonce,
  requestedStartAt,
  onProgressUpdate,
}: CinemaPlayerProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);

  const [hasActivated, setHasActivated] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [volume, setVolume] = useState(0.95);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [hoverPreview, setHoverPreview] = useState<{ pct: number; sec: number } | null>(null);

  const mediaSrc = `/api/v/${encodeURIComponent(item.slug)}`;

  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    setShowControls(true);
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setShowControls(false);
      }
    }, 2600);
  }, []);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);
    setStreamError(null);
    setHasActivated(false);
  }, [item.slug]);

  useEffect(() => {
    if (playRequestNonce === 0) return;
    setHasActivated(true);
    setStreamError(null);

    const timer = window.setTimeout(() => {
      const el = videoRef.current;
      if (!el) return;

      const seekAndPlay = () => {
        if (requestedStartAt > 0 && Number.isFinite(requestedStartAt)) {
          try {
            el.currentTime = requestedStartAt;
          } catch {
            // Wait for metadata
          }
        }
        el.play().catch(() => {});
      };

      if (el.readyState >= 1) {
        seekAndPlay();
      } else {
        const onMeta = () => {
          seekAndPlay();
          el.removeEventListener('loadedmetadata', onMeta);
        };
        el.addEventListener('loadedmetadata', onMeta);
      }
    }, 20);

    return () => window.clearTimeout(timer);
  }, [playRequestNonce, requestedStartAt]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    if (!hasActivated) {
      setHasActivated(true);
      window.setTimeout(() => {
        videoRef.current?.play().catch(() => {});
      }, 20);
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
    scheduleHide();
  }, [hasActivated, scheduleHide]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = videoRef.current;
      if (!el || !hasActivated) return;
      const next = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta));
      el.currentTime = next;
      setCurrentTime(next);
      scheduleHide();
    },
    [hasActivated, scheduleHide]
  );

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const frame = frameRef.current;
    if (!frame) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await frame.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial on restricted mobile webviews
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
      // Ignore PiP failure
    }
  }, []);

  const cycleSpeed = useCallback(() => {
    const el = videoRef.current;
    const next = SPEED_OPTIONS[(SPEED_OPTIONS.indexOf(playbackRate) + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
    if (el) el.playbackRate = next;
  }, [playbackRate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          if (
            document.activeElement === document.body ||
            frameRef.current?.contains(document.activeElement)
          ) {
            e.preventDefault();
            togglePlay();
          }
          break;
        case 'j':
        case 'arrowleft':
          if (isPlaying || frameRef.current?.contains(document.activeElement)) {
            e.preventDefault();
            seekBy(-10);
          }
          break;
        case 'l':
        case 'arrowright':
          if (isPlaying || frameRef.current?.contains(document.activeElement)) {
            e.preventDefault();
            seekBy(10);
          }
          break;
        case 'm':
          if (isPlaying) {
            e.preventDefault();
            toggleMute();
          }
          break;
        case 'f':
          if (isPlaying) {
            e.preventDefault();
            void toggleFullscreen();
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPlaying, seekBy, toggleFullscreen, toggleMute, togglePlay]);

  function handleTrackClick(e: MouseEvent<HTMLDivElement>) {
    const track = trackRef.current;
    const el = videoRef.current;
    if (!track || !el || !duration) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * duration;
    el.currentTime = target;
    setCurrentTime(target);
    scheduleHide();
  }

  function handleTrackHover(e: MouseEvent<HTMLDivElement>) {
    const track = trackRef.current;
    if (!track || !duration) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverPreview({ pct: ratio * 100, sec: ratio * duration });
  }

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <section id="player-stage" className="lm-player-section">
      <div className="lm-player-topline">
        <div className="lm-player-title-wrap">
          <span className="lm-status-dot" />
          <div>
            <span className="lm-player-kicker">
              {item.category} • {item.quality}
            </span>
            <h2 className="lm-player-title">{item.title}</h2>
          </div>
        </div>
        <span className="lm-player-duration-chip">{item.durationLabel}</span>
      </div>

      <div
        ref={frameRef}
        className={`lm-player-shell ${showControls || !isPlaying ? 'controls-on' : 'controls-off'}`}
        onMouseMove={scheduleHide}
        onTouchStart={scheduleHide}
        onMouseLeave={() => {
          if (isPlaying) setShowControls(false);
        }}
        tabIndex={0}
      >
        <video
          ref={videoRef}
          key={item.slug}
          src={hasActivated ? mediaSrc : undefined}
          poster={item.poster}
          preload="none"
          playsInline
          className="lm-video"
          onClick={togglePlay}
          onDoubleClick={() => void toggleFullscreen()}
          onPlay={() => {
            setIsPlaying(true);
            setStreamError(null);
            scheduleHide();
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
              onProgressUpdate(item.slug, el.currentTime, el.duration);
            }
          }}
          onEnded={() => {
            setIsPlaying(false);
            setShowControls(true);
          }}
          onError={() => {
            setIsBuffering(false);
            setIsPlaying(false);
            setStreamError('Playback hit a brief connection bump. Tap retry to continue.');
          }}
        />

        {!streamError && (isBuffering || !isPlaying) && (
          <button
            type="button"
            className="lm-center-play"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isBuffering ? (
              <Loader2 size={32} className="lm-spin" />
            ) : (
              <Play size={32} fill="currentColor" style={{ marginLeft: 3 }} />
            )}
          </button>
        )}

        {streamError && (
          <div className="lm-player-error">
            <AlertCircle size={32} />
            <p>{streamError}</p>
            <button
              type="button"
              className="lm-btn-prism"
              onClick={() => {
                setStreamError(null);
                setHasActivated(true);
                window.setTimeout(() => {
                  videoRef.current?.load();
                  videoRef.current?.play().catch(() => {});
                }, 20);
              }}
            >
              Retry Stream
            </button>
          </div>
        )}

        <div className="lm-controls">
          <div
            ref={trackRef}
            className="lm-track-hit"
            onClick={handleTrackClick}
            onMouseMove={handleTrackHover}
            onMouseLeave={() => setHoverPreview(null)}
            role="slider"
            aria-label="Seek video"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
          >
            {hoverPreview && (
              <div className="lm-hover-pill" style={{ left: `${hoverPreview.pct}%` }}>
                {formatTime(hoverPreview.sec)}
              </div>
            )}
            <div className="lm-track">
              <div className="lm-track-buffer" style={{ width: `${bufferedPercent}%` }} />
              <div className="lm-track-fill" style={{ width: `${playedPct}%` }}>
                <span className="lm-track-knob" />
              </div>
            </div>
          </div>

          <div className="lm-controls-row">
            <div className="lm-controls-group">
              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
              </button>

              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={() => seekBy(-10)}
                aria-label="Back 10 seconds"
              >
                <RotateCcw size={17} />
              </button>

              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={() => seekBy(10)}
                aria-label="Forward 10 seconds"
              >
                <RotateCw size={17} />
              </button>

              <div className="lm-volume-wrap">
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setVolume(next);
                    setIsMuted(next === 0);
                    if (videoRef.current) {
                      videoRef.current.volume = next;
                      videoRef.current.muted = next === 0;
                    }
                  }}
                  className="lm-volume-slider"
                  aria-label="Volume"
                />
              </div>

              <span className="lm-time">
                {formatTime(currentTime)}
                <span className="lm-time-muted"> / {formatTime(duration)}</span>
              </span>
            </div>

            <div className="lm-controls-group">
              <button
                type="button"
                className="lm-speed-pill"
                onClick={cycleSpeed}
                aria-label="Playback speed"
              >
                <Gauge size={13} />
                <span>{playbackRate}x</span>
              </button>

              <button
                type="button"
                className="lm-ctrl-btn lm-desktop-only"
                onClick={() => void togglePiP()}
                aria-label="Picture in Picture"
              >
                <PictureInPicture2 size={17} />
              </button>

              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              >
                {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
