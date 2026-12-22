import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Gauge,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Repeat,
} from 'lucide-react';
import type { MediaItem, R2QuotaStatus } from '../../shared/catalog';
import type { VisualPreset } from '../data/preferences';
import { applyAudioPreset, type AudioPreset } from '../utils/audioEnhancer';

interface CinemaPlayerProps {
  item: MediaItem;
  streamBaseUrl?: string;
  prevEpisode?: MediaItem | null;
  nextEpisode?: MediaItem | null;
  autoPlayNext?: boolean;
  playRequestNonce: number;
  requestedStartAt: number;
  isMobileLayout: boolean;
  onToggleAutoPlayNext?: () => void;
  onSelectEpisode?: (ep: MediaItem) => void;
  onProgressUpdate: (slug: string, currentTime: number, duration: number) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

const VISUAL_LABELS: Record<VisualPreset, string> = {
  natural: 'Natural',
  crisp: 'Crisp HD',
  vivid: 'Vivid',
  comfort: 'Eye Comfort',
};

const AUDIO_LABELS: Record<AudioPreset, string> = {
  off: 'Standard',
  studio: 'Studio Boost',
  dialogue: 'Clear Voice',
  bass: 'Cinema Bass',
};

function formatCountdown(secondsLeft: number): string {
  const s = Math.max(0, Math.floor(secondsLeft));
  const days = Math.floor(s / 86400);
  const hrs = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d : ${pad(hrs)}h : ${pad(mins)}m : ${pad(secs)}s`;
  return `${pad(hrs)}h : ${pad(mins)}m : ${pad(secs)}s`;
}

function formatResetDateTime(iso: string): { local: string; utc: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { local: iso, utc: iso };
  const local = d.toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const utc = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
    d.getUTCMinutes()
  ).padStart(2, '0')} UTC`;
  return { local, utc };
}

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
  streamBaseUrl = '',
  prevEpisode = null,
  nextEpisode = null,
  autoPlayNext = true,
  playRequestNonce,
  requestedStartAt,
  isMobileLayout,
  onToggleAutoPlayNext,
  onSelectEpisode,
  onProgressUpdate,
}: CinemaPlayerProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const resumePositionRef = useRef<number>(0);

  const [hasActivated, setHasActivated] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [volume, setVolume] = useState(0.95);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [visualPreset, setVisualPreset] = useState<VisualPreset>('crisp');
  const [audioPreset, setAudioPreset] = useState<AudioPreset>('studio');
  const [lowDataMode, setLowDataMode] = useState<boolean>(() => {
    const conn = (navigator as unknown as { connection?: { effectiveType?: string; saveData?: boolean } })
      .connection;
    return Boolean(conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === '3g');
  });
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [retryStatus, setRetryStatus] = useState<string | null>(null);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [quotaBlock, setQuotaBlock] = useState<R2QuotaStatus | null>(null);
  const [quotaSecondsLeft, setQuotaSecondsLeft] = useState<number>(0);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<{ pct: number; sec: number } | null>(null);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);

  const normalizedStreamBase = streamBaseUrl.trim().replace(/\/+$/, '');
  const mediaSrc =
    item.directUrl || `${normalizedStreamBase}/api/v/${encodeURIComponent(item.slug)}`;
  const fullStreamUrl =
    typeof window !== 'undefined' ? new URL(mediaSrc, window.location.origin).toString() : mediaSrc;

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

  const checkQuotaExceeded = useCallback(async (): Promise<boolean> => {
    if (item.directUrl) return false;
    try {
      const res = await fetch(`${normalizedStreamBase}/api/quota`, { cache: 'no-store' });
      if (!res.ok) return false;
      const status = (await res.json()) as R2QuotaStatus;
      if (status && status.blocked) {
        setQuotaBlock(status);
        const resetMs = new Date(status.resetAt).getTime();
        const left = Number.isFinite(resetMs)
          ? Math.max(0, Math.ceil((resetMs - Date.now()) / 1000))
          : Math.max(0, Number(status.retryAfterSeconds) || 0);
        setQuotaSecondsLeft(left);
        setStreamError(null);
        setRetryStatus(null);
        return true;
      }
      setQuotaBlock(null);
      setQuotaSecondsLeft(0);
    } catch {
      // Ignore quota probe errors and fall back to standard stream error UI
    }
    return false;
  }, [item.directUrl, normalizedStreamBase]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);
    setStreamError(null);
    setQuotaBlock(null);
    setQuotaSecondsLeft(0);
    setRetryStatus(null);
    setHasActivated(false);
    setNextCountdown(null);
    resumePositionRef.current = 0;
  }, [item.slug]);

  useEffect(() => {
    if (!quotaBlock) return;
    const tick = () => {
      const resetMs = new Date(quotaBlock.resetAt).getTime();
      if (Number.isFinite(resetMs)) {
        setQuotaSecondsLeft(Math.max(0, Math.ceil((resetMs - Date.now()) / 1000)));
      } else {
        setQuotaSecondsLeft((prev) => Math.max(0, prev - 1));
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [quotaBlock]);

  useEffect(() => {
    if (nextCountdown === null || !nextEpisode || !onSelectEpisode) return;
    if (nextCountdown <= 0) {
      setNextCountdown(null);
      onSelectEpisode(nextEpisode);
      return;
    }
    const t = window.setTimeout(() => setNextCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(t);
  }, [nextCountdown, nextEpisode, onSelectEpisode]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (hasActivated && videoRef.current && streamError) {
        setStreamError(null);
        setRetryStatus('Connection restored — resuming...');
        const el = videoRef.current;
        const targetTime = resumePositionRef.current;
        el.load();
        const onCanPlay = () => {
          if (targetTime > 0) el.currentTime = targetTime;
          el.play().catch(() => {});
          setRetryStatus(null);
          el.removeEventListener('canplay', onCanPlay);
        };
        el.addEventListener('canplay', onCanPlay);
      }
    };
    const onOffline = () => {
      setIsOnline(false);
      setRetryStatus('Offline — waiting to auto-resume');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [hasActivated, streamError]);

  useEffect(() => {
    if (playRequestNonce === 0) return;
    setHasActivated(true);
    setStreamError(null);
    setRetryStatus(null);

    const timer = window.setTimeout(() => {
      const el = videoRef.current;
      if (!el) return;

      applyAudioPreset(el, audioPreset);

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
    }, 25);

    return () => window.clearTimeout(timer);
  }, [playRequestNonce, requestedStartAt, audioPreset]);

  useEffect(() => {
    if (videoRef.current && hasActivated) {
      applyAudioPreset(videoRef.current, audioPreset);
    }
  }, [audioPreset, hasActivated]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    if (!hasActivated) {
      setHasActivated(true);
      window.setTimeout(() => {
        const el = videoRef.current;
        if (!el) return;
        applyAudioPreset(el, audioPreset);
        el.play().catch(() => {});
      }, 25);
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    applyAudioPreset(el, audioPreset);
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
    scheduleHide();
  }, [audioPreset, hasActivated, scheduleHide]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = videoRef.current;
      if (!el || !hasActivated) return;
      const next = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta));
      el.currentTime = next;
      setCurrentTime(next);
      resumePositionRef.current = next;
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
      // Ignore PiP error
    }
  }, []);

  const cycleSpeed = useCallback(() => {
    const el = videoRef.current;
    const next = SPEED_OPTIONS[(SPEED_OPTIONS.indexOf(playbackRate) + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
    if (el) el.playbackRate = next;
  }, [playbackRate]);

  const cycleVisualPreset = useCallback(() => {
    const keys: VisualPreset[] = ['natural', 'crisp', 'vivid', 'comfort'];
    setVisualPreset((prev) => keys[(keys.indexOf(prev) + 1) % keys.length]);
  }, []);

  const cycleAudioPreset = useCallback(() => {
    const keys: AudioPreset[] = ['studio', 'dialogue', 'bass', 'off'];
    setAudioPreset((prev) => keys[(keys.indexOf(prev) + 1) % keys.length]);
  }, []);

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
    resumePositionRef.current = target;
    scheduleHide();
  }

  function handleTrackHover(e: MouseEvent<HTMLDivElement>) {
    const track = trackRef.current;
    if (!track || !duration) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverPreview({ pct: ratio * 100, sec: ratio * duration });
  }

  async function handleCopyStreamUrl() {
    try {
      await navigator.clipboard.writeText(fullStreamUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard error
    }
  }

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="lm-player-wrapper">
      {/* Inline SVG Sharpening Matrix for Crisp HD Mode */}
      <svg className="lm-svg-defs" aria-hidden="true">
        <defs>
          <filter id="lm-crisp-sharpen">
            <feConvolveMatrix
              order="3"
              kernelMatrix="0 -0.35 0 -0.35 2.4 -0.35 0 -0.35 0"
              preserveAlpha="true"
            />
          </filter>
        </defs>
      </svg>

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
          preload={lowDataMode ? 'none' : 'metadata'}
          crossOrigin="anonymous"
          playsInline
          className={`lm-video lm-visual-${visualPreset}`}
          onClick={togglePlay}
          onDoubleClick={() => void toggleFullscreen()}
          onPlay={() => {
            setIsPlaying(true);
            setStreamError(null);
            setRetryStatus(null);
            scheduleHide();
          }}
          onPause={() => {
            setIsPlaying(false);
            setShowControls(true);
          }}
          onWaiting={() => {
            setIsBuffering(true);
            if (lowDataMode) {
              setRetryStatus('Optimizing buffer for slow network...');
            }
          }}
          onStalled={() => {
            setIsBuffering(true);
            setRetryStatus('Network dip detected — stabilizing stream...');
          }}
          onCanPlay={() => {
            setIsBuffering(false);
            setRetryStatus(null);
          }}
          onPlaying={() => {
            setIsBuffering(false);
            setRetryStatus(null);
          }}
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
            resumePositionRef.current = el.currentTime;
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
            if (autoPlayNext && nextEpisode && onSelectEpisode) {
              setNextCountdown(5);
            }
          }}
          onError={() => {
            const el = videoRef.current;
            const mediaErr = el?.error?.code;
            setIsBuffering(false);
            setIsPlaying(false);

            void (async () => {
              // Browser <video> hides HTTP 429 JSON, so check Worker quota endpoint first
              const isBlocked = await checkQuotaExceeded();
              if (isBlocked) return;

              // Network error (code 2) auto-retries once smoothly
              if (mediaErr === 2 && retryTimerRef.current === null && navigator.onLine) {
                setRetryStatus('Reconnecting stream...');
                retryTimerRef.current = window.setTimeout(() => {
                  retryTimerRef.current = null;
                  if (!videoRef.current) return;
                  const saved = resumePositionRef.current;
                  videoRef.current.load();
                  if (saved > 0) videoRef.current.currentTime = saved;
                  videoRef.current.play().catch(() => {});
                }, 1600);
                return;
              }

              setStreamError(
                mediaErr === 4 || mediaErr === 3
                  ? 'This HD codec cannot be decoded in the current browser tab. Tap Retry, switch to Chrome / Edge, or open the stream in VLC.'
                  : 'Connection interrupted. Check your signal and tap retry to resume from where you left off.'
              );
            })();
          }}
        />

        {(retryStatus || !isOnline) && !streamError && !quotaBlock && (
          <div className="lm-network-toast">
            {isOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            <span>{retryStatus || 'Offline — waiting to resume'}</span>
          </div>
        )}

        {!streamError && !quotaBlock && (isBuffering || !isPlaying) && (
          <button
            type="button"
            className="lm-center-play"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isBuffering ? (
              <Loader2 size={30} className="lm-spin" />
            ) : (
              <Play size={30} fill="currentColor" style={{ marginLeft: 3 }} />
            )}
          </button>
        )}

        {nextCountdown !== null && nextEpisode && (
          <div className="lm-player-error">
            <p style={{ fontWeight: 700, color: '#fff' }}>
              Next Episode in {nextCountdown}s: {nextEpisode.title}
            </p>
            <div className="lm-error-btns">
              <button
                type="button"
                className="lm-btn-primary"
                onClick={() => {
                  setNextCountdown(null);
                  onSelectEpisode?.(nextEpisode);
                }}
              >
                Play Now
              </button>
              <button
                type="button"
                className="lm-btn-secondary"
                onClick={() => setNextCountdown(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {quotaBlock && (() => {
          const resetFmt = formatResetDateTime(quotaBlock.resetAt);
          return (
            <div className="lm-quota-overlay" role="alert">
              <div className="lm-quota-card">
                <div className="lm-quota-pill">MONTHLY LIMIT REACHED</div>
                <h3>Sorry, Request Limit Completed</h3>
                <p>
                  {quotaBlock.message ||
                    `This month's R2 video request limit (${quotaBlock.limit.toLocaleString()}) has been completed. Please come back and try after:`}
                </p>

                <div className="lm-quota-countdown">
                  {quotaSecondsLeft > 0 ? formatCountdown(quotaSecondsLeft) : '00h : 00m : 00s'}
                </div>

                <div className="lm-quota-reset">
                  <span>Try after:</span> <strong>{resetFmt.local}</strong>
                  <small>({resetFmt.utc})</small>
                </div>

                <div className="lm-quota-bar-wrap">
                  <div className="lm-quota-bar-fill" style={{ width: `${Math.min(100, quotaBlock.percentUsed || 100)}%` }} />
                </div>
                <div className="lm-quota-meta">
                  {quotaBlock.used.toLocaleString()} / {quotaBlock.limit.toLocaleString()} requests used ({quotaBlock.month})
                </div>

                <div className="lm-error-btns" style={{ justifyContent: 'center', marginTop: 12 }}>
                  <button
                    type="button"
                    className="lm-btn-primary"
                    onClick={() => {
                      void (async () => {
                        const stillBlocked = await checkQuotaExceeded();
                        if (!stillBlocked && videoRef.current) {
                          videoRef.current.load();
                          videoRef.current.play().catch(() => {});
                        }
                      })();
                    }}
                  >
                    {quotaSecondsLeft <= 0 ? 'Play Now' : 'Recheck Status'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {streamError && !quotaBlock && (
          <div className="lm-player-error">
            <AlertCircle size={30} />
            <p>{streamError}</p>
            <div className="lm-error-btns">
              <button
                type="button"
                className="lm-btn-primary"
                onClick={() => {
                  setStreamError(null);
                  setHasActivated(true);
                  const saved = resumePositionRef.current;
                  window.setTimeout(() => {
                    const el = videoRef.current;
                    if (!el) return;
                    el.load();
                    if (saved > 0) el.currentTime = saved;
                    el.play().catch(() => {});
                  }, 30);
                }}
              >
                Retry Stream
              </button>
              <a href={`vlc://${fullStreamUrl}`} className="lm-btn-secondary">
                <ExternalLink size={15} />
                <span>Open in VLC</span>
              </a>
              <button type="button" className="lm-btn-secondary" onClick={() => void handleCopyStreamUrl()}>
                {copiedUrl ? <Check size={15} /> : <Copy size={15} />}
                <span>{copiedUrl ? 'Copied' : 'Copy Link'}</span>
              </button>
            </div>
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
                {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>

              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={() => seekBy(-10)}
                aria-label="Back 10 seconds"
              >
                <RotateCcw size={16} />
              </button>

              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={() => seekBy(10)}
                aria-label="Forward 10 seconds"
              >
                <RotateCw size={16} />
              </button>

              {prevEpisode && onSelectEpisode && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={() => onSelectEpisode(prevEpisode)}
                  title="Previous Episode"
                >
                  <SkipBack size={16} />
                </button>
              )}

              {nextEpisode && onSelectEpisode && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={() => onSelectEpisode(nextEpisode)}
                  title="Next Episode"
                >
                  <SkipForward size={16} />
                </button>
              )}

              <div className="lm-volume-wrap">
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
                </button>
                {!isMobileLayout && (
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
                )}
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

              {!isMobileLayout && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={() => void togglePiP()}
                  aria-label="Picture in Picture"
                >
                  <PictureInPicture2 size={17} />
                </button>
              )}

              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              >
                {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Studio Audio + Picture Clarity + Low-Speed Controls Bar */}
      <div className="lm-enhance-bar">
        <button type="button" className="lm-enhance-chip" onClick={cycleVisualPreset}>
          <Sparkles size={14} className="lm-chip-icon-blue" />
          <span>Picture: <strong>{VISUAL_LABELS[visualPreset]}</strong></span>
        </button>

        <button type="button" className="lm-enhance-chip" onClick={cycleAudioPreset}>
          <Volume2 size={14} className="lm-chip-icon-green" />
          <span>Sound: <strong>{AUDIO_LABELS[audioPreset]}</strong></span>
        </button>

        <button
          type="button"
          className={`lm-enhance-chip ${lowDataMode ? 'is-active' : ''}`}
          onClick={() => setLowDataMode((v) => !v)}
        >
          <Wifi size={14} className="lm-chip-icon-amber" />
          <span>Network: <strong>{lowDataMode ? 'Low-Speed Shield' : 'Smooth Auto'}</strong></span>
        </button>

        {onToggleAutoPlayNext && (nextEpisode || prevEpisode) && (
          <button
            type="button"
            className={`lm-enhance-chip ${autoPlayNext ? 'is-active' : ''}`}
            onClick={onToggleAutoPlayNext}
          >
            <Repeat size={14} className="lm-chip-icon-blue" />
            <span>Auto-Next: <strong>{autoPlayNext ? 'ON' : 'OFF'}</strong></span>
          </button>
        )}
      </div>
    </div>
  );
}
