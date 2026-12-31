import { useCallback, useEffect, useRef, useState, type MouseEvent, type TouchEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Gauge,
  HelpCircle,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Scan,
  Share2,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { MediaItem, R2QuotaStatus } from '../../shared/catalog';
import { formatClock, type VisualPreset } from '../data/preferences';
import { applyAudioPreset, type AudioPreset } from '../utils/audioEnhancer';

interface CinemaPlayerProps {
  item: MediaItem;
  streamBaseUrl?: string;
  offlineBlobUrl?: string | null;
  prevEpisode?: MediaItem | null;
  nextEpisode?: MediaItem | null;
  autoPlayNext?: boolean;
  theaterMode?: boolean;
  playRequestNonce: number;
  requestedStartAt: number;
  isMobileLayout: boolean;
  onBack?: () => void;
  onToggleTheaterMode?: () => void;
  onToggleAutoPlayNext?: () => void;
  onSelectEpisode?: (ep: MediaItem) => void;
  onProgressUpdate: (slug: string, currentTime: number, duration: number) => void;
  onShare?: (item: MediaItem, currentTime: number) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

const VISUAL_LABELS: Record<VisualPreset, string> = {
  natural: 'Natural',
  crisp: 'Crisp HD',
  ultra4k: 'Ultra 4K',
  vivid: 'Vivid',
  comfort: 'Eye Comfort',
};

const VISUAL_FILTERS: Record<VisualPreset, string> = {
  natural: 'none',
  crisp: 'contrast(1.06) saturate(1.06) brightness(1.02)',
  ultra4k: 'url(#lumina-uhd-sharpen) contrast(1.1) saturate(1.14) brightness(1.03)',
  vivid: 'contrast(1.12) saturate(1.22) brightness(1.04)',
  comfort: 'sepia(0.14) contrast(0.96) brightness(0.94)',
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

interface HtmlAudioTrackLike {
  language?: string;
  label?: string;
  enabled: boolean;
}

interface HtmlVideoWithAudioTracks extends HTMLVideoElement {
  audioTracks?: ArrayLike<HtmlAudioTrackLike>;
}

function enforceTamilAndNoCaptions(el: HTMLVideoElement | null): void {
  if (!el) return;
  // Always keep subtitles / captions (CC) turned off
  const textTracks = el.textTracks;
  if (textTracks) {
    for (let i = 0; i < textTracks.length; i++) {
      try {
        textTracks[i].mode = 'disabled';
      } catch {
        // Ignore read-only track errors
      }
    }
  }
  // When browser exposes multiple audio tracks, lock onto Tamil automatically
  const audioTracks = (el as HtmlVideoWithAudioTracks).audioTracks;
  if (audioTracks && audioTracks.length > 1) {
    let tamilIndex = -1;
    for (let i = 0; i < audioTracks.length; i++) {
      const tr = audioTracks[i];
      const lang = (tr.language || '').trim().toLowerCase();
      const label = (tr.label || '').trim().toLowerCase();
      if (
        lang === 'ta' ||
        lang === 'tam' ||
        lang.startsWith('ta-') ||
        lang.includes('tamil') ||
        label.includes('tamil') ||
        label.includes('தமிழ்') ||
        /\btam\b/.test(label)
      ) {
        tamilIndex = i;
        break;
      }
    }
    if (tamilIndex >= 0) {
      for (let i = 0; i < audioTracks.length; i++) {
        try {
          audioTracks[i].enabled = i === tamilIndex;
        } catch {
          // Ignore immutable track errors
        }
      }
    }
  }
}

export function CinemaPlayer({
  item,
  streamBaseUrl = '',
  offlineBlobUrl = null,
  prevEpisode = null,
  nextEpisode = null,
  autoPlayNext = true,
  theaterMode = false,
  playRequestNonce,
  requestedStartAt,
  isMobileLayout,
  onBack,
  onToggleTheaterMode,
  onToggleAutoPlayNext,
  onSelectEpisode,
  onProgressUpdate,
  onShare,
}: CinemaPlayerProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const resumePositionRef = useRef<number>(0);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);
  const audioPresetRef = useRef<AudioPreset>('studio');

  const [hasActivated, setHasActivated] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [volume, setVolume] = useState(0.95);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [visualPreset, setVisualPreset] = useState<VisualPreset>('ultra4k');
  const [audioPreset, setAudioPreset] = useState<AudioPreset>('studio');
  const [videoFit, setVideoFit] = useState<'contain' | 'cover'>('contain');
  const [lowDataMode, setLowDataMode] = useState<boolean>(() => {
    const conn = (
      navigator as unknown as { connection?: { effectiveType?: string; saveData?: boolean } }
    ).connection;
    return Boolean(conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === '3g');
  });
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [retryStatus, setRetryStatus] = useState<string | null>(null);
  const [hudMessage, setHudMessage] = useState<string | null>(null);
  const [seekRipple, setSeekRipple] = useState<'left' | 'right' | null>(null);
  const [showControls, setShowControls] = useState(true);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [rotatedLandscape, setRotatedLandscape] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [quotaBlock, setQuotaBlock] = useState<R2QuotaStatus | null>(null);
  const [quotaSecondsLeft, setQuotaSecondsLeft] = useState<number>(0);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<{ pct: number; sec: number } | null>(null);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);

  audioPresetRef.current = audioPreset;

  const normalizedStreamBase = streamBaseUrl.trim().replace(/\/+$/, '');
  const isHlsStream = Boolean(!offlineBlobUrl && !item.directUrl && item.streamType === 'hls');
  const mediaSrc =
    offlineBlobUrl ||
    item.directUrl ||
    (isHlsStream
      ? `${normalizedStreamBase}/api/hls/${encodeURIComponent(item.slug)}/index.m3u8`
      : `${normalizedStreamBase}/api/v/${encodeURIComponent(item.slug)}`);
  const fullStreamUrl = offlineBlobUrl
    ? ''
    : typeof window !== 'undefined'
    ? new URL(mediaSrc, window.location.origin).toString()
    : mediaSrc;

  const hlsRef = useRef<{ startLoad: () => void; recoverMediaError: () => void; destroy: () => void } | null>(null);
  const hlsAutoPlayRef = useRef(false);

  // Bundled lazy-loaded hls.js (same-origin, never blocked by ISP/CDN!) with Safari native HLS fallback
  useEffect(() => {
    if (!hasActivated || !isHlsStream) return;
    const video = videoRef.current;
    if (!video) return;

    let destroyed = false;
    setIsBuffering(true);
    setStreamError('');

    void (async () => {
      try {
        const mod = await import('hls.js');
        const Hls = mod.default;
        if (destroyed) return;

        if (!Hls || !Hls.isSupported()) {
          // iOS Safari native HLS fallback
          if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = mediaSrc;
            if (hlsAutoPlayRef.current) {
              hlsAutoPlayRef.current = false;
              video.play().catch(() => {});
            }
          } else {
            setIsBuffering(false);
            setStreamError('HLS playback is not supported in this browser. Try Chrome, Edge, or Safari.');
          }
          return;
        }

        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startFragPrefetch: true,
          backBufferLength: 30,
          maxBufferLength: 120,
          maxMaxBufferLength: 240,
          maxBufferHole: 0.8,
          nudgeOffset: 0.25,
          nudgeMaxRetry: 10,
          highBufferWatchdogPeriod: 2,
          fragLoadingTimeOut: 30000,
          fragLoadingMaxRetry: 8,
          fragLoadingRetryDelay: 500,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 4,
        });
        hlsRef.current = hls;
        hls.loadSource(mediaSrc);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (destroyed) return;
          setIsBuffering(false);
          const start = requestedStartAt > 0 && Number.isFinite(requestedStartAt) ? requestedStartAt : 0;
          if (start > 0) {
            try {
              video.currentTime = start;
              resumePositionRef.current = start;
            } catch {
              // Ignore seek before buffer ready
            }
          }
          if (hlsAutoPlayRef.current) {
            hlsAutoPlayRef.current = false;
            video.play().catch(() => {});
          }
        });

        let mediaRecoveries = 0;
        let networkRecoveries = 0;
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (destroyed || !data?.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 4) {
            networkRecoveries += 1;
            setRetryStatus(`Reconnecting HLS (${networkRecoveries}/4)...`);
            window.setTimeout(() => {
              if (!destroyed && hlsRef.current === hls) hls.startLoad();
            }, Math.min(4000, networkRecoveries * 900));
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 3) {
            mediaRecoveries += 1;
            hls.recoverMediaError();
            return;
          }
          setIsBuffering(false);
          setIsPlaying(false);
          setRetryStatus('');
          const detail = String(data.details || '').toLowerCase();
          const codecHint =
            data.type === Hls.ErrorTypes.MEDIA_ERROR || detail.includes('codec') || detail.includes('bufferappend')
              ? 'This HLS video uses a codec (like HEVC/EAC3) that this browser cannot decode. Re-convert it in PC HLS Pipeline (now auto-transcodes to H.264 + AAC) or open in VLC / Android APK.'
              : `HLS stream error (${data.details || data.type || 'network'}). Tap Retry or check /architecture.html.`;
          setStreamError(codecHint);
        });
      } catch {
        if (destroyed) return;
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = mediaSrc;
        } else {
          setIsBuffering(false);
          setStreamError('Could not initialize HLS player. Please refresh and try again.');
        }
      }
    })();

    return () => {
      destroyed = true;
      const h = hlsRef.current;
      hlsRef.current = null;
      try {
        h?.destroy();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [hasActivated, isHlsStream, mediaSrc, requestedStartAt]);

  const showHud = useCallback((msg: string) => {
    setHudMessage(msg);
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = window.setTimeout(() => {
      setHudMessage(null);
      hudTimerRef.current = null;
    }, 1100);
  }, []);

  const scheduleHide = useCallback(() => {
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

  const checkQuotaExceeded = useCallback(async (): Promise<boolean> => {
    if (offlineBlobUrl || item.directUrl) return false;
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
      // Ignore quota probe errors
    }
    return false;
  }, [item.directUrl, normalizedStreamBase, offlineBlobUrl]);

  // Reset per-video transient state cleanly
  useEffect(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);
    setStreamError(null);
    setQuotaBlock(null);
    setQuotaSecondsLeft(0);
    setRetryStatus(null);
    setHasActivated(false);
    setNextCountdown(null);
    setShowControls(true);
    resumePositionRef.current = 0;
  }, [item.slug]);

  // Live countdown ticker when monthly R2 quota is reached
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

  // Up-next episode countdown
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

  // Online / Offline recovery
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

  // Play request effect — intentionally does NOT depend on audioPreset so changing sound never re-seeks!
  useEffect(() => {
    if (playRequestNonce === 0) return;
    setHasActivated(true);
    setStreamError(null);
    setRetryStatus(null);

    const timer = window.setTimeout(() => {
      const el = videoRef.current;
      if (!el) return;

      applyAudioPreset(el, audioPresetRef.current);

      const seekAndPlay = () => {
        if (requestedStartAt > 0 && Number.isFinite(requestedStartAt)) {
          try {
            el.currentTime = requestedStartAt;
            resumePositionRef.current = requestedStartAt;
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
    }, 30);

    return () => window.clearTimeout(timer);
  }, [playRequestNonce, requestedStartAt]);

  // Live audio preset switching without interrupting playback
  useEffect(() => {
    if (videoRef.current && hasActivated) {
      applyAudioPreset(videoRef.current, audioPreset);
    }
  }, [audioPreset, hasActivated]);

  const unlockOrientation = useCallback(() => {
    try {
      const orient = screen.orientation as ScreenOrientation & { unlock?: () => void };
      orient?.unlock?.();
    } catch {
      // Ignore unsupported orientation unlock
    }
  }, []);

  const lockLandscape = useCallback(() => {
    try {
      const orient = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orient?.lock) {
        void orient.lock('landscape').catch(() => {});
      }
    } catch {
      // Ignore unsupported orientation lock
    }
  }, []);

  // Fullscreen listeners (standard + webkit + iOS video native fullscreen)
  useEffect(() => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
    };
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
      setIsFullscreen(active);
      if (active) {
        if (isMobileLayout) lockLandscape();
      } else {
        unlockOrientation();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);

    const videoEl = videoRef.current;
    const onIosEnter = () => setIsFullscreen(true);
    const onIosExit = () => {
      setIsFullscreen(false);
      unlockOrientation();
    };
    videoEl?.addEventListener('webkitbeginfullscreen', onIosEnter);
    videoEl?.addEventListener('webkitendfullscreen', onIosExit);

    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      videoEl?.removeEventListener('webkitbeginfullscreen', onIosEnter);
      videoEl?.removeEventListener('webkitendfullscreen', onIosExit);
    };
  }, [isMobileLayout, item.slug, lockLandscape, unlockOrientation]);

  // Lock page scroll during CSS pseudo-fullscreen fallback
  useEffect(() => {
    if (!pseudoFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      unlockOrientation();
    };
  }, [pseudoFullscreen, unlockOrientation]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    };
  }, []);

  const togglePlay = useCallback(() => {
    if (!hasActivated) {
      if (isHlsStream) {
        hlsAutoPlayRef.current = true;
      }
      setHasActivated(true);
      if (isHlsStream) {
        // hls.js handles manifest load, seek, and play() inside MANIFEST_PARSED
        return;
      }
      window.setTimeout(() => {
        const el = videoRef.current;
        if (!el) return;
        applyAudioPreset(el, audioPresetRef.current);
        const start = requestedStartAt > 0 && Number.isFinite(requestedStartAt) ? requestedStartAt : 0;
        const begin = () => {
          if (start > 0) {
            try {
              el.currentTime = start;
              resumePositionRef.current = start;
            } catch {
              // Ignore seek before ready
            }
          }
          el.play().catch(() => {});
        };
        if (el.readyState >= 1) begin();
        else {
          const onMeta = () => {
            begin();
            el.removeEventListener('loadedmetadata', onMeta);
          };
          el.addEventListener('loadedmetadata', onMeta);
        }
      }, 30);
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    applyAudioPreset(el, audioPresetRef.current);
    if (el.paused) {
      el.play().catch(() => {});
      showHud('Playing');
    } else {
      el.pause();
      showHud('Paused');
    }
    scheduleHide();
  }, [hasActivated, requestedStartAt, scheduleHide, showHud]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = videoRef.current;
      if (!el || !hasActivated) return;
      const next = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta));
      el.currentTime = next;
      setCurrentTime(next);
      resumePositionRef.current = next;
      setSeekRipple(delta < 0 ? 'left' : 'right');
      window.setTimeout(() => setSeekRipple(null), 450);
      showHud(`${delta > 0 ? '+' : ''}${delta}s • ${formatClock(next)}`);
      scheduleHide();
    },
    [hasActivated, scheduleHide, showHud]
  );

  const changeVolume = useCallback(
    (nextVol: number) => {
      const clamped = Math.max(0, Math.min(1, Number(nextVol.toFixed(2))));
      setVolume(clamped);
      setIsMuted(clamped === 0);
      if (videoRef.current) {
        videoRef.current.volume = clamped;
        videoRef.current.muted = clamped === 0;
      }
      showHud(clamped === 0 ? 'Muted' : `Volume ${Math.round(clamped * 100)}%`);
    },
    [showHud]
  );

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
    showHud(el.muted ? 'Muted' : `Volume ${Math.round(volume * 100)}%`);
  }, [showHud, volume]);

  const toggleFullscreen = useCallback(async () => {
    const frame = frameRef.current as (HTMLDivElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    }) | null;
    const videoEl = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitExitFullscreen?: () => void;
    }) | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };

    if (!frame) return;

    // Exit active fullscreen (native or CSS fallback)
    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      setIsFullscreen(false);
      unlockOrientation();
      showHud('Exited fullscreen');
      return;
    }

    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      } catch {
        // Ignore exit error
      }
      setIsFullscreen(false);
      unlockOrientation();
      return;
    }

    // 1. Try standard Fullscreen API on container (Android Chrome, Edge, Desktop)
    if (frame.requestFullscreen) {
      try {
        await frame.requestFullscreen();
        setIsFullscreen(true);
        if (isMobileLayout) lockLandscape();
        return;
      } catch {
        // Fall through to webkit / iOS / CSS fallback
      }
    }

    // 2. Try webkitRequestFullscreen on container
    if (frame.webkitRequestFullscreen) {
      try {
        await frame.webkitRequestFullscreen();
        setIsFullscreen(true);
        if (isMobileLayout) lockLandscape();
        return;
      } catch {
        // Fall through to iOS native video fullscreen
      }
    }

    // 3. iOS Safari native video fullscreen (requires video element)
    if (videoEl?.webkitEnterFullscreen) {
      try {
        if (!hasActivated) setHasActivated(true);
        videoEl.webkitEnterFullscreen();
        return;
      } catch {
        // Fall through to CSS viewport fullscreen
      }
    }

    // 4. Guaranteed CSS viewport fullscreen fallback (works in ALL PWAs / WebViews!)
    setPseudoFullscreen(true);
    setIsFullscreen(true);
    if (isMobileLayout) lockLandscape();
    showHud('Fullscreen');
  }, [hasActivated, isMobileLayout, lockLandscape, pseudoFullscreen, showHud, unlockOrientation]);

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
    showHud(`Speed ${next}x`);
  }, [playbackRate, showHud]);

  const cycleVisualPreset = useCallback(() => {
    const keys: VisualPreset[] = ['ultra4k', 'crisp', 'vivid', 'natural', 'comfort'];
    setVisualPreset((prev) => {
      const next = keys[(keys.indexOf(prev) + 1) % keys.length];
      showHud(`Picture: ${VISUAL_LABELS[next]}`);
      return next;
    });
  }, [showHud]);

  const cycleAudioPreset = useCallback(() => {
    const keys: AudioPreset[] = ['studio', 'dialogue', 'bass', 'off'];
    setAudioPreset((prev) => {
      const next = keys[(keys.indexOf(prev) + 1) % keys.length];
      showHud(`Sound: ${AUDIO_LABELS[next]}`);
      return next;
    });
  }, [showHud]);

  const toggleVideoFit = useCallback(() => {
    setVideoFit((prev) => {
      const next = prev === 'contain' ? 'cover' : 'contain';
      showHud(next === 'cover' ? 'Zoom to Fill' : 'Fit Screen');
      return next;
    });
  }, [showHud]);

  // Native MediaSession API for lock-screen / keyboard media controls
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: item.title,
        artist: item.subtitle || item.category,
        album: 'LUMINA Cinema',
        artwork: item.poster ? [{ src: item.poster, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
      navigator.mediaSession.setActionHandler('seekbackward', () => seekBy(-10));
      navigator.mediaSession.setActionHandler('seekforward', () => seekBy(10));
      navigator.mediaSession.setActionHandler(
        'previoustrack',
        prevEpisode && onSelectEpisode ? () => onSelectEpisode(prevEpisode) : null
      );
      navigator.mediaSession.setActionHandler(
        'nexttrack',
        nextEpisode && onSelectEpisode ? () => onSelectEpisode(nextEpisode) : null
      );
    } catch {
      // Ignore MediaSession errors on unsupported browsers
    }
  }, [item, prevEpisode, nextEpisode, onSelectEpisode, seekBy, togglePlay]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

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
          if (hasActivated) {
            e.preventDefault();
            seekBy(-10);
          }
          break;
        case 'l':
        case 'arrowright':
          if (hasActivated) {
            e.preventDefault();
            seekBy(10);
          }
          break;
        case 'arrowup':
          if (hasActivated) {
            e.preventDefault();
            changeVolume(volume + 0.1);
          }
          break;
        case 'arrowdown':
          if (hasActivated) {
            e.preventDefault();
            changeVolume(volume - 0.1);
          }
          break;
        case 'm':
          if (hasActivated) {
            e.preventDefault();
            toggleMute();
          }
          break;
        case 'f':
          if (hasActivated) {
            e.preventDefault();
            void toggleFullscreen();
          }
          break;
        case 't':
          if (onToggleTheaterMode && !isMobileLayout) {
            e.preventDefault();
            onToggleTheaterMode();
          }
          break;
        case 'n':
          if (nextEpisode && onSelectEpisode) {
            e.preventDefault();
            onSelectEpisode(nextEpisode);
          }
          break;
        case 'p':
          if (prevEpisode && onSelectEpisode) {
            e.preventDefault();
            onSelectEpisode(prevEpisode);
          }
          break;
        case '?':
          setShowShortcuts((v) => !v);
          break;
        case 'escape':
          setShowShortcuts(false);
          if (pseudoFullscreen) {
            setPseudoFullscreen(false);
            setIsFullscreen(false);
            unlockOrientation();
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    changeVolume,
    hasActivated,
    isMobileLayout,
    nextEpisode,
    onSelectEpisode,
    onToggleTheaterMode,
    prevEpisode,
    pseudoFullscreen,
    seekBy,
    toggleFullscreen,
    toggleMute,
    togglePlay,
    unlockOrientation,
    volume,
  ]);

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

  function handleSurfaceTouchEnd(e: TouchEvent<HTMLVideoElement>) {
    if (!hasActivated || !e.changedTouches.length) return;
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const x = e.changedTouches[0].clientX - rect.left;
    const side: 'left' | 'right' = x < rect.width * 0.45 ? 'left' : 'right';
    const now = Date.now();
    if (lastTapRef.current && lastTapRef.current.side === side && now - lastTapRef.current.time < 300) {
      seekBy(side === 'left' ? -10 : 10);
      lastTapRef.current = null;
    } else {
      lastTapRef.current = { time: now, side };
    }
  }

  async function handleCopyStreamUrl() {
    try {
      await navigator.clipboard.writeText(fullStreamUrl);
      setCopiedUrl(true);
      showHud('Stream URL copied');
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Fallback ignored
    }
  }

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="lm-player-shell">
      {/* Hidden GPU SVG unsharp-mask filter for crisp 4K-like clarity on low-bitrate 240p/480p video */}
      <svg
        width="0"
        height="0"
        aria-hidden="true"
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}
      >
        <defs>
          <filter id="lumina-uhd-sharpen" colorInterpolationFilters="sRGB">
            <feConvolveMatrix
              order="3"
              preserveAlpha="true"
              divisor="1"
              kernelMatrix="0 -0.45 0 -0.45 2.8 -0.45 0 -0.45 0"
            />
          </filter>
        </defs>
      </svg>
      <div
        ref={frameRef}
        className={`lm-player-frame ${isFullscreen ? 'is-fullscreen' : ''} ${
          pseudoFullscreen ? 'is-pseudo-fullscreen' : ''
        } ${rotatedLandscape && isFullscreen ? 'is-rotated' : ''} ${
          !showControls && isPlaying ? 'hide-cursor' : ''
        }`}
        onMouseMove={scheduleHide}
        onMouseLeave={() => {
          if (isPlaying) setShowControls(false);
          setHoverPreview(null);
        }}
      >
        <video
          ref={videoRef}
          key={item.slug}
          className="lm-video"
          src={hasActivated && !isHlsStream ? mediaSrc : undefined}
          poster={item.banner || item.poster}
          playsInline
          controlsList="nodownload"
          onContextMenu={(e) => e.preventDefault()}
          preload={hasActivated ? (lowDataMode ? 'metadata' : 'auto') : 'none'}
          crossOrigin={!offlineBlobUrl && item.directUrl ? 'anonymous' : undefined}
          style={{
            filter: VISUAL_FILTERS[visualPreset],
            objectFit: videoFit,
          }}
          onClick={togglePlay}
          onDoubleClick={isMobileLayout ? undefined : () => void toggleFullscreen()}
          onTouchEnd={handleSurfaceTouchEnd}
          onPlay={(e) => {
            setIsPlaying(true);
            setIsBuffering(false);
            enforceTamilAndNoCaptions(e.currentTarget);
            scheduleHide();
          }}
          onPause={(e) => {
            setIsPlaying(false);
            setShowControls(true);
            const el = e.currentTarget;
            if (el.duration > 0) onProgressUpdate(item.slug, el.currentTime, el.duration);
          }}
          onWaiting={() => setIsBuffering(true)}
          onPlaying={() => setIsBuffering(false)}
          onCanPlay={(e) => {
            setIsBuffering(false);
            enforceTamilAndNoCaptions(e.currentTarget);
          }}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            setDuration(el.duration || 0);
            el.volume = volume;
            el.muted = isMuted;
            el.playbackRate = playbackRate;
            enforceTamilAndNoCaptions(el);
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            setCurrentTime(el.currentTime);
            resumePositionRef.current = el.currentTime;
            if (el.duration && el.buffered.length > 0) {
              let end = el.currentTime;
              for (let i = 0; i < el.buffered.length; i++) {
                if (el.buffered.start(i) <= el.currentTime && el.buffered.end(i) >= el.currentTime) {
                  end = el.buffered.end(i);
                  break;
                }
              }
              setBufferedPercent(Math.min(100, (end / el.duration) * 100));
            }
            const now = Date.now();
            if (now - lastSavedAtRef.current > 2000 && el.duration > 0) {
              lastSavedAtRef.current = now;
              onProgressUpdate(item.slug, el.currentTime, el.duration);
            }
          }}
          onEnded={(e) => {
            setIsPlaying(false);
            setShowControls(true);
            const el = e.currentTarget;
            if (el.duration > 0) onProgressUpdate(item.slug, el.duration, el.duration);
            if (autoPlayNext && nextEpisode && onSelectEpisode) {
              setNextCountdown(5);
            }
          }}
          onError={() => {
            const el = videoRef.current;
            const failedSlug = item.slug;
            const mediaErr = el?.error?.code;
            setIsBuffering(false);
            setIsPlaying(false);

            void (async () => {
              const isBlocked = await checkQuotaExceeded();
              // Ignore stale async result if user already switched videos
              if (videoRef.current !== el || item.slug !== failedSlug) return;
              if (isBlocked) return;

              const retryKey = `__luminaRetryCount_${failedSlug}`;
              const win = window as unknown as Record<string, number>;
              const prevRetries = Number(win[retryKey] || 0);
              if (mediaErr === 2 && retryTimerRef.current === null && navigator.onLine && prevRetries < 4) {
                win[retryKey] = prevRetries + 1;
                const delayMs = Math.min(8000, 1500 * Math.pow(1.6, prevRetries));
                setRetryStatus(`Reconnecting stream (${prevRetries + 1}/4)...`);
                retryTimerRef.current = window.setTimeout(() => {
                  retryTimerRef.current = null;
                  const vid = videoRef.current;
                  if (!vid || vid !== el) return;
                  if (hlsRef.current) {
                    hlsRef.current.startLoad();
                    vid.play().catch(() => {});
                    return;
                  }
                  const saved = resumePositionRef.current;
                  if (saved > 0) {
                    const restorePos = () => {
                      vid.currentTime = saved;
                      vid.play().catch(() => {});
                    };
                    vid.addEventListener('loadedmetadata', restorePos, { once: true });
                  }
                  vid.load();
                  if (saved <= 0) vid.play().catch(() => {});
                }, delayMs);
                return;
              }
              win[retryKey] = 0;

              setStreamError(
                mediaErr === 4 || mediaErr === 3
                  ? 'This HD codec cannot be decoded in this browser tab. Tap Retry, try Chrome / Edge, or open the stream in VLC.'
                  : 'Connection interrupted. Check your signal and tap Retry to resume from where you left off.'
              );
            })();
          }}
        />

        {/* Double-tap seek ripples */}
        {seekRipple === 'left' && (
          <div className="lm-seek-ripple is-left">
            <RotateCcw size={22} />
            <span>-10s</span>
          </div>
        )}
        {seekRipple === 'right' && (
          <div className="lm-seek-ripple is-right">
            <RotateCw size={22} />
            <span>+10s</span>
          </div>
        )}

        {/* HUD Toast */}
        {hudMessage && !quotaBlock && !streamError && (
          <div className="lm-hud-toast">{hudMessage}</div>
        )}

        {/* Network Toast */}
        {(retryStatus || !isOnline) && !streamError && !quotaBlock && (
          <div className="lm-network-toast">
            {isOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            <span>{retryStatus || 'Offline — waiting to resume'}</span>
          </div>
        )}

        {/* Center Play / Buffering Trigger */}
        {!streamError && !quotaBlock && (isBuffering || !isPlaying) && (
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

        {/* Top Player Title Bar (visible on hover / paused) */}
        {!quotaBlock && !streamError && (
          <div className={`lm-player-top ${showControls || !isPlaying ? 'is-visible' : ''}`}>
            <div className="lm-player-top-left">
              {isMobileLayout && onBack && !isFullscreen && (
                <button
                  type="button"
                  className="lm-ctrl-btn lm-top-back-btn"
                  aria-label="Back"
                  onClick={onBack}
                >
                  <ArrowLeft size={18} />
                </button>
              )}
              <div className="lm-player-top-info">
                <strong>
                  {offlineBlobUrl && <span className="lm-offline-tag">OFFLINE</span>}
                  {item.title}
                </strong>
                <span>{item.quality} • {item.category}</span>
              </div>
            </div>
            <div className="lm-player-top-actions">
              {isMobileLayout && isFullscreen && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  title="Rotate Landscape"
                  aria-label="Rotate screen"
                  onClick={() => {
                    const doc = document as Document & {
                      webkitFullscreenElement?: Element | null;
                      webkitExitFullscreen?: () => Promise<void> | void;
                    };
                    if (document.fullscreenElement || doc.webkitFullscreenElement) {
                      const exitFn = document.exitFullscreen
                        ? document.exitFullscreen.bind(document)
                        : doc.webkitExitFullscreen?.bind(doc);
                      void Promise.resolve(exitFn?.()).catch(() => {}).finally(() => {
                        setPseudoFullscreen(true);
                        setIsFullscreen(true);
                        setRotatedLandscape((v) => !v);
                      });
                      return;
                    }
                    if (!pseudoFullscreen) {
                      setPseudoFullscreen(true);
                      setIsFullscreen(true);
                    }
                    setRotatedLandscape((v) => !v);
                  }}
                >
                  <Smartphone size={17} />
                </button>
              )}
              {isMobileLayout && (
                <button
                  type="button"
                  className="lm-ctrl-btn lm-top-fs-btn"
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  onClick={() => {
                    if (isFullscreen) setRotatedLandscape(false);
                    void toggleFullscreen();
                  }}
                >
                  {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                </button>
              )}
              {onShare && !isFullscreen && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  title="Share link with timestamp"
                  aria-label="Share"
                  onClick={() => onShare(item, currentTime)}
                >
                  <Share2 size={16} />
                </button>
              )}
              {!isMobileLayout && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                  onClick={() => setShowShortcuts((v) => !v)}
                >
                  <HelpCircle size={16} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Non-blocking Up Next Countdown Card */}
        {nextCountdown !== null && nextEpisode && !quotaBlock && !streamError && (
          <div className="lm-upnext-toast" role="status">
            <img src={nextEpisode.poster} alt={nextEpisode.title} />
            <div className="lm-upnext-toast-body">
              <span className="lm-upnext-kicker">Up Next in {nextCountdown}s</span>
              <strong>{nextEpisode.title}</strong>
              <div className="lm-upnext-toast-btns">
                <button
                  type="button"
                  className="lm-btn-primary lm-btn-sm"
                  onClick={() => {
                    setNextCountdown(null);
                    onSelectEpisode?.(nextEpisode);
                  }}
                >
                  Play Now
                </button>
                <button
                  type="button"
                  className="lm-btn-glass lm-btn-sm"
                  onClick={() => setNextCountdown(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Keyboard Shortcuts Overlay */}
        {showShortcuts && (
          <div className="lm-shortcuts-overlay" onClick={() => setShowShortcuts(false)}>
            <div className="lm-shortcuts-card" onClick={(e) => e.stopPropagation()}>
              <div className="lm-shortcuts-head">
                <h3>Keyboard Shortcuts</h3>
                <button type="button" className="lm-icon-btn" onClick={() => setShowShortcuts(false)} aria-label="Close">
                  <X size={16} />
                </button>
              </div>
              <div className="lm-shortcuts-grid">
                <div><kbd>Space</kbd> / <kbd>K</kbd> <span>Play / Pause</span></div>
                <div><kbd>J</kbd> / <kbd>←</kbd> <span>Back 10s</span></div>
                <div><kbd>L</kbd> / <kbd>→</kbd> <span>Forward 10s</span></div>
                <div><kbd>↑</kbd> / <kbd>↓</kbd> <span>Volume ±10%</span></div>
                <div><kbd>M</kbd> <span>Mute / Unmute</span></div>
                <div><kbd>F</kbd> <span>Fullscreen</span></div>
                <div><kbd>T</kbd> <span>Theater Mode</span></div>
                <div><kbd>N</kbd> / <kbd>P</kbd> <span>Next / Prev Episode</span></div>
              </div>
            </div>
          </div>
        )}

        {/* Monthly R2 Quota Completed Overlay */}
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
                  <div
                    className="lm-quota-bar-fill"
                    style={{ width: `${Math.min(100, quotaBlock.percentUsed || 100)}%` }}
                  />
                </div>
                <div className="lm-quota-meta">
                  {quotaBlock.used.toLocaleString()} / {quotaBlock.limit.toLocaleString()} requests used ({quotaBlock.month})
                </div>

                <div className="lm-error-btns" style={{ justifyContent: 'center', marginTop: 14 }}>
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

        {/* Stream Error Overlay */}
        {streamError && !quotaBlock && (
          <div className="lm-player-error">
            <AlertCircle size={32} />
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
                  }, 40);
                }}
              >
                Retry
              </button>
              {!isMobileLayout && (
                <>
                  <button
                    type="button"
                    className="lm-btn-glass"
                    onClick={() => void handleCopyStreamUrl()}
                  >
                    {copiedUrl ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedUrl ? 'Copied' : 'Copy Stream URL'}</span>
                  </button>
                  <a
                    href={fullStreamUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lm-btn-glass"
                  >
                    <ExternalLink size={14} />
                    <span>Open External</span>
                  </a>
                </>
              )}
            </div>
          </div>
        )}

        {/* Controls Bar */}
        <div className={`lm-controls-layer ${showControls || !isPlaying ? 'is-visible' : ''}`}>
          <div
            ref={trackRef}
            className="lm-progress-track"
            onClick={handleTrackClick}
            onMouseMove={handleTrackHover}
            onMouseLeave={() => setHoverPreview(null)}
            onKeyDown={(e) => {
              const vid = videoRef.current;
              if (!vid || !duration) return;
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                vid.currentTime = Math.min(duration, vid.currentTime + 10);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                vid.currentTime = Math.max(0, vid.currentTime - 10);
              } else if (e.key === 'Home') {
                e.preventDefault();
                vid.currentTime = 0;
              } else if (e.key === 'End') {
                e.preventDefault();
                vid.currentTime = duration;
              }
            }}
            role="slider"
            aria-label="Seek timeline"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(currentTime)}
            tabIndex={0}
          >
            <div className="lm-progress-buffered" style={{ width: `${bufferedPercent}%` }} />
            <div className="lm-progress-played" style={{ width: `${playedPct}%` }} />
            <div className="lm-progress-knob" style={{ left: `${playedPct}%` }} />
            {hoverPreview && (
              <div className="lm-progress-tooltip" style={{ left: `${hoverPreview.pct}%` }}>
                {formatClock(hoverPreview.sec)}
              </div>
            )}
          </div>

          <div className="lm-controls-row">
            <div className="lm-controls-group">
              {prevEpisode && onSelectEpisode && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  title={`Previous: ${prevEpisode.title}`}
                  aria-label="Previous episode"
                  onClick={() => onSelectEpisode(prevEpisode)}
                >
                  <SkipBack size={17} />
                </button>
              )}

              <button
                type="button"
                className="lm-ctrl-btn"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>

              {nextEpisode && onSelectEpisode && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  title={`Next: ${nextEpisode.title}`}
                  aria-label="Next episode"
                  onClick={() => onSelectEpisode(nextEpisode)}
                >
                  <SkipForward size={17} />
                </button>
              )}

              {!isMobileLayout && (
                <>
                  <button type="button" className="lm-ctrl-btn" onClick={() => seekBy(-10)} aria-label="Back 10 seconds">
                    <RotateCcw size={16} />
                  </button>
                  <button type="button" className="lm-ctrl-btn" onClick={() => seekBy(10)} aria-label="Forward 10 seconds">
                    <RotateCw size={16} />
                  </button>

                  <div className="lm-volume-wrap">
                    <button
                      type="button"
                      className="lm-ctrl-btn"
                      onClick={toggleMute}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                    >
                      {isMuted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => changeVolume(Number(e.target.value))}
                      className="lm-volume-slider"
                      aria-label="Volume"
                    />
                  </div>
                </>
              )}

              <span className="lm-time">
                {formatClock(currentTime)}
                <span className="lm-time-muted"> / {formatClock(duration)}</span>
              </span>
            </div>

            <div className="lm-controls-group">
              <button
                type="button"
                className="lm-speed-pill"
                onClick={cycleSpeed}
                title="Playback speed"
                aria-label="Playback speed"
              >
                <Gauge size={13} />
                <span>{playbackRate}x</span>
              </button>

              {!isMobileLayout && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={toggleVideoFit}
                  title={videoFit === 'contain' ? 'Zoom to fill' : 'Fit to screen'}
                  aria-label="Toggle video fit"
                >
                  <Scan size={16} />
                </button>
              )}

              {!isMobileLayout && onToggleTheaterMode && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={onToggleTheaterMode}
                  title={theaterMode ? 'Exit theater mode (T)' : 'Theater mode (T)'}
                  aria-label="Toggle theater mode"
                >
                  {theaterMode ? <PanelRightOpen size={17} /> : <PanelRightClose size={17} />}
                </button>
              )}

              {!isMobileLayout && (
                <button
                  type="button"
                  className="lm-ctrl-btn"
                  onClick={() => void togglePiP()}
                  title="Picture in Picture"
                  aria-label="Picture in Picture"
                >
                  <PictureInPicture2 size={17} />
                </button>
              )}

              <button
                type="button"
                className={`lm-ctrl-btn lm-fs-btn ${isFullscreen ? 'is-active' : ''}`}
                onClick={() => {
                  if (isFullscreen) setRotatedLandscape(false);
                  void toggleFullscreen();
                }}
                title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              >
                {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Clean Single-Row Scrollable Enhancement Bar */}
      <div className="lm-enhance-bar">
        <button type="button" className="lm-enhance-chip" onClick={cycleVisualPreset}>
          <Sparkles size={13} className="lm-chip-icon-accent" />
          <span>{VISUAL_LABELS[visualPreset]}</span>
        </button>

        <button type="button" className="lm-enhance-chip" onClick={cycleAudioPreset}>
          <Volume2 size={13} className="lm-chip-icon-green" />
          <span>{AUDIO_LABELS[audioPreset]}</span>
        </button>

        {isMobileLayout && (
          <button type="button" className="lm-enhance-chip" onClick={toggleVideoFit}>
            <Scan size={13} className="lm-chip-icon-muted" />
            <span>{videoFit === 'cover' ? 'Zoomed' : 'Fit'}</span>
          </button>
        )}

        <button
          type="button"
          className={`lm-enhance-chip ${lowDataMode ? 'is-active' : ''}`}
          onClick={() => {
            setLowDataMode((v) => {
              showHud(!v ? 'Low-Data ON' : 'Smooth Auto');
              return !v;
            });
          }}
        >
          <Wifi size={13} className="lm-chip-icon-amber" />
          <span>{lowDataMode ? 'Low-Data' : 'Smooth'}</span>
        </button>

        {onToggleAutoPlayNext && (nextEpisode || prevEpisode) && (
          <button
            type="button"
            className={`lm-enhance-chip ${autoPlayNext ? 'is-active' : ''}`}
            onClick={() => {
              onToggleAutoPlayNext();
              showHud(autoPlayNext ? 'Auto-Next OFF' : 'Auto-Next ON');
            }}
          >
            <Repeat size={13} className="lm-chip-icon-accent" />
            <span>Auto-Next {autoPlayNext ? 'ON' : 'OFF'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
