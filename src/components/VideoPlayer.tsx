import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertCircle,
  Check,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  VideoQualitiesResponse,
  VideoQualityOption,
  VideoQualityPreference,
} from '../types/post';
import {
  beginActiveVideoLoad,
  resolveDirectCdnImageUrl,
  toShardedApiProxyUrl,
  toShardedImageProxyUrl,
  toShardedVideoProxyUrl,
  withVideoQuality,
} from '../utils/authHeader';
import { triggerHaptic } from '../utils/haptics';
import { calculateSeekTime } from '../utils/tagQuery';

// Strictly load and play only ONE inline video at a time to protect mobile bandwidth and decoders
const MAX_CONCURRENT_INLINE_VIDEOS = 1;

// Shared inline audio state: enabling audio on one autoplaying video keeps audio ON for the next one
let sharedInlineAudioEnabled = false;
const inlineAudioListeners = new Set<(enabled: boolean) => void>();

function setSharedInlineAudioEnabled(enabled: boolean): void {
  if (sharedInlineAudioEnabled === enabled) return;
  sharedInlineAudioEnabled = enabled;
  for (const listener of inlineAudioListeners) {
    listener(enabled);
  }
}

function isDesktopHoverPlaybackMode(): boolean {
  if (typeof window === 'undefined') return false;
  // Android WebView app always uses mobile viewport-focus autoplay
  if ((window as { __KUROBOORU_ANDROID__?: boolean }).__KUROBOORU_ANDROID__) {
    return false;
  }
  try {
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch {
    return false;
  }
}

interface InlineSlotEntry {
  id: number;
  getElement: () => HTMLDivElement | null;
  hasStream: boolean;
  isHovered: boolean;
  isVisible: boolean;
  pausedByOverlay: boolean;
  warm: () => void;
  notify: (allowed: boolean) => void;
}

let nextInlineId = 1;
let currentActiveInlineId: number | null = null;
let preferredTouchInlineId: number | null = null;
const inlineSlots = new Map<number, InlineSlotEntry>();
let reconcileTimer: number | null = null;
let scrollListenersInstalled = false;

function onGlobalViewportChange(): void {
  if (isDesktopHoverPlaybackMode()) return;
  preferredTouchInlineId = null;
  scheduleReconcileInlineSlots(false, 45);
}

function syncGlobalScrollListeners(): void {
  if (typeof window === 'undefined') return;
  if (inlineSlots.size > 0 && !scrollListenersInstalled) {
    scrollListenersInstalled = true;
    window.addEventListener('scroll', onGlobalViewportChange, { passive: true });
    window.addEventListener('resize', onGlobalViewportChange, { passive: true });
  } else if (inlineSlots.size === 0 && scrollListenersInstalled) {
    scrollListenersInstalled = false;
    window.removeEventListener('scroll', onGlobalViewportChange);
    window.removeEventListener('resize', onGlobalViewportChange);
  }
}

function reconcileInlineSlotsNow(): void {
  if (reconcileTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(reconcileTimer);
    reconcileTimer = null;
  }

  const desktopHover = isDesktopHoverPlaybackMode();
  const vh = typeof window !== 'undefined' ? window.innerHeight || 800 : 800;
  const sweetSpotY = vh * 0.42;

  let winnerId: number | null = null;
  let winnerScore = 0;

  for (const entry of inlineSlots.values()) {
    if (!entry.hasStream || entry.pausedByOverlay) continue;

    if (desktopHover) {
      // PC / Desktop: only play the single video currently hovered by the cursor
      if (entry.isHovered) {
        const score = entry.id === currentActiveInlineId ? 2 : 1.5;
        if (score > winnerScore) {
          winnerScore = score;
          winnerId = entry.id;
        }
      }
      continue;
    }

    // Mobile / Touch: choose the single best-centered visible video with hysteresis
    if (!entry.isVisible) continue;
    const el = entry.getElement();
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) continue;

    const visibleTop = Math.max(0, rect.top);
    const visibleBottom = Math.min(vh, rect.bottom);
    const visibleHeight = Math.max(0, visibleBottom - visibleTop);
    const visibleRatio = visibleHeight / rect.height;

    if (visibleRatio < 0.4 && visibleHeight < vh * 0.45) {
      continue;
    }

    const cardCenterY = rect.top + rect.height / 2;
    const distanceRatio = Math.abs(cardCenterY - sweetSpotY) / (vh * 0.65);
    const centerScore = Math.max(0, 1 - distanceRatio);
    const hysteresisBonus = entry.id === currentActiveInlineId ? 0.22 : 0;
    const touchBoost = entry.id === preferredTouchInlineId ? 0.6 : 0;
    const score = centerScore + visibleRatio * 0.45 + hysteresisBonus + touchBoost;

    if (score > winnerScore) {
      winnerScore = score;
      winnerId = entry.id;
    }
  }

  const prevWinnerId = currentActiveInlineId;
  currentActiveInlineId = winnerId;

  // Deactivate previous winner first so decoders/sockets release before the new one mounts
  for (const entry of inlineSlots.values()) {
    if (entry.id !== winnerId) {
      entry.notify(false);
    }
  }

  if (winnerId !== null) {
    const winner = inlineSlots.get(winnerId);
    if (winner) {
      winner.notify(true);
    }
  }
}

function scheduleReconcileInlineSlots(immediate = false, delayMs = 150): void {
  if (immediate || typeof window === 'undefined') {
    reconcileInlineSlotsNow();
    return;
  }
  if (reconcileTimer !== null) {
    window.clearTimeout(reconcileTimer);
  }
  reconcileTimer = window.setTimeout(() => {
    reconcileTimer = null;
    reconcileInlineSlotsNow();
  }, delayMs);
}

interface InlineScrollVideoProps {
  src?: string | null;
  audioSrc?: string | null;
  poster?: string;
  fallbackPoster?: string;
  title: string;
  aspectRatio?: number | null;
  pausedByOverlay?: boolean;
  priority?: boolean;
  onWarmVideo?: (urgent?: boolean) => void;
  onWarmFullscreenVideo?: () => void;
  onOpenFullscreen: () => void;
  className?: string;
  maxHeightClass?: string;
}

export function InlineScrollVideo({
  src,
  audioSrc,
  poster,
  fallbackPoster,
  title,
  aspectRatio = null,
  pausedByOverlay = false,
  priority = false,
  onWarmVideo,
  onWarmFullscreenVideo,
  onOpenFullscreen,
  className = '',
  maxHeightClass = 'max-h-[76vh]',
}: InlineScrollVideoProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const posterImgRef = useRef<HTMLImageElement | null>(null);
  const slotIdRef = useRef<number>(nextInlineId++);
  const hoverLeaveTimerRef = useRef<number | null>(null);
  const onWarmVideoRef = useRef(onWarmVideo);
  onWarmVideoRef.current = onWarmVideo;
  const onWarmFullscreenVideoRef = useRef(onWarmFullscreenVideo);
  onWarmFullscreenVideoRef.current = onWarmFullscreenVideo;

  const posterCandidates = useMemo(() => {
    const list: string[] = [];
    const pushUnique = (u?: string | null) => {
      if (u && !list.includes(u)) list.push(u);
    };
    pushUnique(resolveDirectCdnImageUrl(poster));
    pushUnique(toShardedImageProxyUrl(poster));
    pushUnique(resolveDirectCdnImageUrl(fallbackPoster));
    pushUnique(toShardedImageProxyUrl(fallbackPoster));
    return list;
  }, [poster, fallbackPoster]);

  const fastThumbSrc = useMemo(
    () =>
      fallbackPoster
        ? resolveDirectCdnImageUrl(fallbackPoster) ||
          toShardedImageProxyUrl(fallbackPoster)
        : '',
    [fallbackPoster]
  );

  const [isVisible, setIsVisible] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isSlotActive, setIsSlotActive] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(sharedInlineAudioEnabled);
  const [activeSrc, setActiveSrc] = useState<string | null>(() =>
    sharedInlineAudioEnabled && audioSrc ? audioSrc : src || null
  );
  const [hasError, setHasError] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [posterIdx, setPosterIdx] = useState(0);
  const [posterLoaded, setPosterLoaded] = useState(false);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [audioIconVisible, setAudioIconVisible] = useState(false);
  const audioFadeTimerRef = useRef<number | null>(null);

  const isMuted = !audioEnabled;
  const posterSrc = posterCandidates[posterIdx] || '';
  const hasInlineStream = Boolean(activeSrc);

  const revealAudioIconTemporarily = useCallback(() => {
    setAudioIconVisible(true);
    if (audioFadeTimerRef.current !== null) {
      window.clearTimeout(audioFadeTimerRef.current);
    }
    audioFadeTimerRef.current = window.setTimeout(() => {
      audioFadeTimerRef.current = null;
      setAudioIconVisible(false);
    }, 1600);
  }, []);

  // Sync with shared inline audio state so unmuting one video keeps audio ON for the next autoplaying video
  useEffect(() => {
    const onAudioChange = (enabled: boolean) => {
      setAudioEnabled(enabled);
    };
    inlineAudioListeners.add(onAudioChange);
    setAudioEnabled(sharedInlineAudioEnabled);
    return () => {
      inlineAudioListeners.delete(onAudioChange);
    };
  }, []);

  useEffect(() => {
    const preferred = audioEnabled && audioSrc ? audioSrc : src || null;
    setActiveSrc(preferred);
    setHasError(false);
    setVideoReady(false);
  }, [src, audioSrc, audioEnabled]);

  useEffect(() => {
    setPosterIdx(0);
    const img = posterImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setPosterLoaded(true);
    } else {
      setPosterLoaded(false);
    }
    setThumbLoaded(false);
  }, [poster, fallbackPoster]);

  useEffect(() => {
    const node = wrapperRef.current;
    if (!node) return;
    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsVisible(Boolean(entry && entry.isIntersecting));
      },
      { threshold: [0, 0.25, 0.45, 0.7] }
    );
    // Lightweight server-side head-chunk + tag pre-warm as cards approach viewport (no <video> mounted!)
    const warmObserver = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          onWarmVideoRef.current?.(false);
          warmObserver.disconnect();
        }
      },
      { rootMargin: '600px 0px', threshold: 0.01 }
    );
    visibilityObserver.observe(node);
    warmObserver.observe(node);
    return () => {
      visibilityObserver.disconnect();
      warmObserver.disconnect();
    };
  }, []);

  useEffect(() => {
    const id = slotIdRef.current;
    if (!hasInlineStream) {
      setIsSlotActive(false);
      inlineSlots.delete(id);
      syncGlobalScrollListeners();
      return;
    }

    inlineSlots.set(id, {
      id,
      getElement: () => wrapperRef.current,
      hasStream: hasInlineStream,
      isHovered,
      isVisible,
      pausedByOverlay,
      warm: () => onWarmVideoRef.current?.(true),
      notify: setIsSlotActive,
    });
    syncGlobalScrollListeners();
    const shouldReconcileNow =
      isHovered ||
      pausedByOverlay ||
      (isVisible && currentActiveInlineId === null);
    scheduleReconcileInlineSlots(shouldReconcileNow, 50);

    return () => {
      if (hoverLeaveTimerRef.current !== null) {
        window.clearTimeout(hoverLeaveTimerRef.current);
        hoverLeaveTimerRef.current = null;
      }
      inlineSlots.delete(id);
      if (currentActiveInlineId === id) {
        currentActiveInlineId = null;
      }
      if (preferredTouchInlineId === id) {
        preferredTouchInlineId = null;
      }
      syncGlobalScrollListeners();
      scheduleReconcileInlineSlots(true);
    };
  }, [hasInlineStream, isVisible, isHovered, pausedByOverlay]);

  const shouldStream =
    hasInlineStream && isSlotActive && !pausedByOverlay && !hasError;

  // Release hardware MediaCodec decoder and abort HTTP byte stream cleanly on deactivation, src switch, or unmount.
  // Must capture `video` while mounted — reading `videoRef.current` after shouldStream becomes false sees null!
  useEffect(() => {
    if (!shouldStream) {
      setVideoReady(false);
      return;
    }
    const video = videoRef.current;
    return () => {
      if (video) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [shouldStream, activeSrc]);

  // Pause background video warmups / image prefetches while this active inline video is cold-loading
  useEffect(() => {
    if (!shouldStream || videoReady) return;
    return beginActiveVideoLoad();
  }, [shouldStream, videoReady, activeSrc]);

  // Show inline audio icon when this video starts streaming, then fade it out after ~1.6s of watching
  useEffect(() => {
    if (!shouldStream) {
      if (audioFadeTimerRef.current !== null) {
        window.clearTimeout(audioFadeTimerRef.current);
        audioFadeTimerRef.current = null;
      }
      setAudioIconVisible(false);
      return;
    }
    revealAudioIconTemporarily();
    return () => {
      if (audioFadeTimerRef.current !== null) {
        window.clearTimeout(audioFadeTimerRef.current);
        audioFadeTimerRef.current = null;
      }
    };
  }, [shouldStream, audioEnabled, revealAudioIconTemporarily]);

  const retriedStallRef = useRef(false);

  useEffect(() => {
    retriedStallRef.current = false;
    if (!shouldStream) return;
    const video = videoRef.current;
    if (!video) return;
    video.muted = isMuted;
    if (!isMuted) {
      video.volume = 0.85;
    }
    video.play().catch(() => {
      // Fallback to muted playback if browser autoplay policy rejects unmuted start
      if (!video.muted) {
        video.muted = true;
        video.play().catch(() => undefined);
      }
    });
  }, [shouldStream, isMuted, activeSrc]);

  // Recover automatically once only if an inline preview makes zero progress (no metadata or buffered bytes)
  useEffect(() => {
    if (!shouldStream || videoReady) return;
    const timer = window.setTimeout(() => {
      const video = videoRef.current;
      if (!video || retriedStallRef.current) return;
      if (video.readyState === 0 && video.buffered.length === 0) {
        retriedStallRef.current = true;
        video.load();
        video.muted = isMuted;
        if (!isMuted) video.volume = 0.85;
        video.play().catch(() => {
          video.muted = true;
          video.play().catch(() => undefined);
        });
      }
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [shouldStream, videoReady, activeSrc, isMuted]);

  // Once the active inline video is playing smoothly, pre-warm its fullscreen stream in the background
  useEffect(() => {
    if (!shouldStream || !videoReady) return;
    onWarmFullscreenVideoRef.current?.();
  }, [shouldStream, videoReady, activeSrc]);

  const handleToggleAudio = () => {
    const nextAudioEnabled = !audioEnabled;
    preferredTouchInlineId = slotIdRef.current;
    setSharedInlineAudioEnabled(nextAudioEnabled);
    revealAudioIconTemporarily();
    scheduleReconcileInlineSlots(true);
    const video = videoRef.current;
    if (video) {
      video.muted = !nextAudioEnabled;
      if (nextAudioEnabled) {
        video.volume = 0.85;
        video.play().catch(() => undefined);
      }
    }
  };

  const ratioStyle =
    aspectRatio && aspectRatio > 0.25 && aspectRatio < 4
      ? { aspectRatio: `${aspectRatio}` }
      : { aspectRatio: '16 / 9' };

  return (
    <div
      ref={wrapperRef}
      data-testid="inline-scroll-video"
      data-streaming={shouldStream ? 'true' : 'false'}
      data-video-ready={shouldStream && videoReady ? 'true' : 'false'}
      data-audio-enabled={audioEnabled ? 'true' : 'false'}
      onMouseEnter={() => {
        if (hoverLeaveTimerRef.current !== null) {
          window.clearTimeout(hoverLeaveTimerRef.current);
          hoverLeaveTimerRef.current = null;
        }
        setIsHovered(true);
      }}
      onMouseMove={() => {
        if (shouldStream && !audioIconVisible) {
          revealAudioIconTemporarily();
        }
      }}
      onPointerDown={() => {
        onWarmFullscreenVideo?.();
      }}
      onTouchStart={() => {
        preferredTouchInlineId = slotIdRef.current;
        if (shouldStream) {
          revealAudioIconTemporarily();
        }
        scheduleReconcileInlineSlots(true);
      }}
      onMouseLeave={() => {
        if (hoverLeaveTimerRef.current !== null) {
          window.clearTimeout(hoverLeaveTimerRef.current);
        }
        hoverLeaveTimerRef.current = window.setTimeout(() => {
          hoverLeaveTimerRef.current = null;
          setIsHovered(false);
        }, 120);
      }}
      style={ratioStyle}
      className={`group/scrollvid relative w-full overflow-hidden bg-md-surface-lowest ${className}`}
    >
      {/* Skeleton only until either the fast 4KB thumb or HD poster paints */}
      {!posterLoaded && !thumbLoaded && (
        <span aria-hidden="true" className="m3-skeleton absolute inset-0 block" />
      )}
      {/* Instant lightweight thumb backdrop so cards never show blank dark boxes */}
      {fastThumbSrc && fastThumbSrc !== posterSrc && !posterLoaded && (
        <img
          src={fastThumbSrc}
          alt=""
          aria-hidden="true"
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setThumbLoaded(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {/* Crisp High-Res Poster Backdrop (never trapped at opacity-0 when cached) */}
      {posterSrc && (
        <img
          ref={posterImgRef}
          src={posterSrc}
          alt={title}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setPosterLoaded(true)}
          onError={() => {
            if (posterIdx + 1 < posterCandidates.length) {
              setPosterIdx((i) => i + 1);
            } else {
              setPosterLoaded(true);
            }
          }}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
            posterLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {shouldStream && activeSrc ? (
        <video
          key={activeSrc}
          ref={videoRef}
          src={toShardedVideoProxyUrl(activeSrc)}
          autoPlay
          muted={isMuted}
          loop
          playsInline
          preload="auto"
          onClick={onOpenFullscreen}
          onLoadedData={(e) => {
            setVideoReady(true);
            const v = e.currentTarget;
            v.muted = isMuted;
            if (v.paused) {
              v.play().catch(() => undefined);
            }
          }}
          onCanPlay={(e) => {
            setVideoReady(true);
            const v = e.currentTarget;
            v.muted = isMuted;
            if (v.paused) {
              v.play().catch(() => undefined);
            }
          }}
          onPlaying={() => setVideoReady(true)}
          onTimeUpdate={(e) => {
            if (!videoReady && e.currentTarget.currentTime > 0) {
              setVideoReady(true);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenFullscreen();
            }
          }}
          tabIndex={0}
          role="button"
          aria-label={`Open fullscreen video: ${title}`}
          onError={() => {
            if (audioSrc && activeSrc !== audioSrc) {
              setActiveSrc(audioSrc);
            } else {
              setHasError(true);
            }
          }}
          className={`relative z-10 block h-full w-full cursor-pointer object-cover transition-opacity duration-300 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-md-primary ${maxHeightClass} ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : (
        <button
          type="button"
          onClick={onOpenFullscreen}
          aria-label={`Play fullscreen video: ${title}`}
          className="relative z-10 block h-full w-full cursor-pointer bg-transparent transition-colors hover:bg-black/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-md-primary"
        />
      )}

      {/* Subtle video badge when poster is showing */}
      {(!shouldStream || !videoReady) && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-2 left-2 z-20 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white/95 backdrop-blur-md"
        >
          <Play className="h-2.5 w-2.5 fill-current" />
          <span>VIDEO</span>
        </span>
      )}

      {/* Inline audio toggle: only shown on the actively playing video, fading out after ~1.6s of watching */}
      {shouldStream && !hasError && (
        <button
          type="button"
          data-testid="inline-video-mute-toggle"
          onClick={(e) => {
            e.stopPropagation();
            handleToggleAudio();
          }}
          onMouseEnter={revealAudioIconTemporarily}
          onFocus={revealAudioIconTemporarily}
          aria-label={
            isMuted ? `Enable audio for ${title}` : `Mute audio for ${title}`
          }
          aria-pressed={!isMuted}
          className={`absolute right-2 bottom-2 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition-opacity duration-500 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-md-primary ${
            audioIconVisible
              ? 'opacity-100'
              : 'opacity-0 hover:opacity-100'
          } ${
            isMuted
              ? 'bg-black/55 text-white/85 hover:bg-black/75'
              : 'bg-md-primary text-md-on-primary shadow-md'
          }`}
        >
          {isMuted ? (
            <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}

interface VideoPlayerProps {
  src: string;
  poster?: string;
  fallbackPoster?: string;
  title: string;
  autoPlay?: boolean;
  defaultQuality?: VideoQualityPreference;
  showMobileRotate?: boolean;
  isLandscape?: boolean;
  onToggleLandscape?: () => void;
  className?: string;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface ContentBounds {
  contentW: number;
  contentH: number;
}

const detectedVideoBoundsCache = new Map<string, ContentBounds | null>();

function cacheDetectedBounds(key: string, bounds: ContentBounds | null): void {
  if (detectedVideoBoundsCache.size >= 150) {
    const first = detectedVideoBoundsCache.keys().next().value;
    if (first) detectedVideoBoundsCache.delete(first);
  }
  detectedVideoBoundsCache.set(key, bounds);
}

/**
 * Samples a video or poster image frame on a tiny 160x90 canvas to detect
 * symmetric baked-in black pillarbox or letterbox bars.
 */
function detectBlackBarContentBounds(
  source: HTMLVideoElement | HTMLImageElement
): { status: 'tainted' | 'dark' | 'ok'; bounds: ContentBounds | null } {
  const sw =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (sw < 16 || sh < 16) {
    return { status: 'dark', bounds: null };
  }
  if (source instanceof HTMLVideoElement && source.readyState < 2) {
    return { status: 'dark', bounds: null };
  }
  if (source instanceof HTMLImageElement && !source.complete) {
    return { status: 'dark', bounds: null };
  }
  const w = 160;
  const h = 90;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { status: 'tainted', bounds: null };

  let data: Uint8ClampedArray;
  try {
    ctx.drawImage(source, 0, 0, w, h);
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return { status: 'tainted', bounds: null };
  }

  const isColBlack = (x: number) => {
    let blackCount = 0;
    for (let y = 0; y < h; y++) {
      const idx = (y * w + x) * 4;
      const maxC = Math.max(data[idx], data[idx + 1], data[idx + 2]);
      if (maxC <= 18) blackCount++;
    }
    return blackCount >= h * 0.96;
  };

  const isRowBlack = (y: number) => {
    let blackCount = 0;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const maxC = Math.max(data[idx], data[idx + 1], data[idx + 2]);
      if (maxC <= 18) blackCount++;
    }
    return blackCount >= w * 0.96;
  };

  let left = 0;
  while (left < w && isColBlack(left)) left++;
  let right = w - 1;
  while (right > left && isColBlack(right)) right--;
  let top = 0;
  while (top < h && isRowBlack(top)) top++;
  let bottom = h - 1;
  while (bottom > top && isRowBlack(bottom)) bottom--;

  if (right <= left + 4 || bottom <= top + 4) {
    return { status: 'dark', bounds: null };
  }

  let brightPixels = 0;
  const boxPixels = (right - left + 1) * (bottom - top + 1);
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const idx = (y * w + x) * 4;
      if (Math.max(data[idx], data[idx + 1], data[idx + 2]) > 28) {
        brightPixels++;
      }
    }
  }
  if (brightPixels < boxPixels * 0.15) {
    return { status: 'dark', bounds: null };
  }

  const leftFrac = left / w;
  const rightFrac = (w - 1 - right) / w;
  const topFrac = top / h;
  const bottomFrac = (h - 1 - bottom) / h;

  const hasPillarbox =
    leftFrac >= 0.06 &&
    rightFrac >= 0.06 &&
    Math.abs(leftFrac - rightFrac) <= 0.08;
  const hasLetterbox =
    topFrac >= 0.06 &&
    bottomFrac >= 0.06 &&
    Math.abs(topFrac - bottomFrac) <= 0.08;

  const contentW = hasPillarbox ? (right - left + 1) / w : 1;
  const contentH = hasLetterbox ? (bottom - top + 1) / h : 1;

  if (contentW >= 0.88 && contentH >= 0.88) {
    return { status: 'ok', bounds: null };
  }
  return { status: 'ok', bounds: { contentW, contentH } };
}

export function VideoPlayer({
  src,
  poster,
  fallbackPoster,
  title,
  autoPlay = true,
  defaultQuality = 'max',
  showMobileRotate = false,
  isLandscape = false,
  onToggleLandscape,
  className = '',
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const posterImgRef = useRef<HTMLImageElement | null>(null);
  const qualityMenuRef = useRef<HTMLDivElement | null>(null);
  const seekFeedbackTimerRef = useRef<number | null>(null);
  const hideControlsTimerRef = useRef<number | null>(null);
  const hideRotateTimerRef = useRef<number | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const pendingResumeRef = useRef<{ time: number; shouldPlay: boolean } | null>(
    null
  );
  const seekBurstRef = useRef<{
    side: 'left' | 'right';
    total: number;
    expiresAt: number;
  } | null>(null);
  const lastDoubleClickSeekAtRef = useRef<number>(0);
  const rotateHoveredRef = useRef(false);

  const [isFastForwarding, setIsFastForwarding] = useState(false);
  const isFastForwardingRef = useRef(false);
  const holdSpeedTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const [selectedQuality, setSelectedQuality] = useState<string>(defaultQuality);
  const [contentBounds, setContentBounds] = useState<ContentBounds | null>(
    () => detectedVideoBoundsCache.get(src) ?? null
  );
  const [autoScale, setAutoScale] = useState<number>(1);
  const barDetectDoneRef = useRef(detectedVideoBoundsCache.has(src));
  const barDetectTimersRef = useRef<number[]>([]);
  const [availableQualities, setAvailableQualities] = useState<
    VideoQualityOption[]
  >([]);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);

  const effectiveSrc = useMemo(
    () => toShardedVideoProxyUrl(withVideoQuality(src, selectedQuality)),
    [src, selectedQuality]
  );

  const [isPlaying, setIsPlaying] = useState(false);
  const [hasReadyFrame, setHasReadyFrame] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [seekToast, setSeekToast] = useState<{
    label: string;
    side: 'left' | 'right' | 'center';
  } | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [rotateVisible, setRotateVisible] = useState(true);
  const posterCandidates = useMemo(() => {
    const list: string[] = [];
    const pushUnique = (u?: string | null) => {
      if (u && !list.includes(u)) list.push(u);
    };
    pushUnique(resolveDirectCdnImageUrl(poster));
    pushUnique(toShardedImageProxyUrl(poster));
    pushUnique(resolveDirectCdnImageUrl(fallbackPoster));
    pushUnique(toShardedImageProxyUrl(fallbackPoster));
    return list;
  }, [poster, fallbackPoster]);
  const [posterIdx, setPosterIdx] = useState(0);
  const posterSrc = posterCandidates[posterIdx] || '';

  const scheduleRotateFade = useCallback((force = false) => {
    setRotateVisible(true);
    if (hideRotateTimerRef.current) {
      window.clearTimeout(hideRotateTimerRef.current);
    }
    hideRotateTimerRef.current = window.setTimeout(() => {
      if (rotateHoveredRef.current) return;
      if (force || (videoRef.current && !videoRef.current.paused)) {
        setRotateVisible(false);
      }
    }, 850);
  }, []);

  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    scheduleRotateFade(true);
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 1800);
  }, [scheduleRotateFade]);

  useEffect(() => {
    if (clickTimerRef.current) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    if (holdSpeedTimerRef.current !== null) {
      window.clearTimeout(holdSpeedTimerRef.current);
      holdSpeedTimerRef.current = null;
    }
    holdStartRef.current = null;
    isFastForwardingRef.current = false;
    setIsFastForwarding(false);
    seekBurstRef.current = null;
    pendingResumeRef.current = null;
    setSelectedQuality(defaultQuality);
    setAvailableQualities([]);
    setQualityMenuOpen(false);
    setIsPlaying(false);
    setHasReadyFrame(false);
    setHasError(false);
    setCurrentTime(0);
    setDuration(0);
    setSeekToast(null);
    setControlsVisible(true);
    setRotateVisible(true);
    setPosterIdx(0);
  }, [src, autoPlay, defaultQuality, poster, fallbackPoster]);

  // Fetch available stream resolutions for the quality selector (only Rule34Video has multi-resolution streams)
  useEffect(() => {
    if (!src.startsWith('/api/video?') || !src.includes('source=rule34video')) {
      setAvailableQualities([{ id: 'original', label: 'Original', height: 0 }]);
      return;
    }
    const controller = new AbortController();
    const qualitiesPath = src.replace(/^\/api\/video\?/, '/api/video-qualities?');
    fetch(toShardedApiProxyUrl(qualitiesPath, src), { signal: controller.signal })
      .then((r) => (r.ok ? (r.json() as Promise<VideoQualitiesResponse>) : null))
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data?.qualities)) {
          setAvailableQualities(data.qualities);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [src]);

  useEffect(() => {
    if (!qualityMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        qualityMenuRef.current &&
        !qualityMenuRef.current.contains(e.target as Node)
      ) {
        setQualityMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [qualityMenuOpen]);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current) {
        window.clearTimeout(clickTimerRef.current);
      }
      if (seekFeedbackTimerRef.current) {
        window.clearTimeout(seekFeedbackTimerRef.current);
      }
      if (hideControlsTimerRef.current) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
      if (hideRotateTimerRef.current) {
        window.clearTimeout(hideRotateTimerRef.current);
      }
      if (holdSpeedTimerRef.current !== null) {
        window.clearTimeout(holdSpeedTimerRef.current);
      }
    };
  }, []);

  const flashSeekToast = useCallback(
    (label: string, side: 'left' | 'right' | 'center' = 'center') => {
      setSeekToast({ label, side });
      if (seekFeedbackTimerRef.current) {
        window.clearTimeout(seekFeedbackTimerRef.current);
      }
      seekFeedbackTimerRef.current = window.setTimeout(() => {
        setSeekToast(null);
      }, 650);
    },
    []
  );

  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  const startPlayback = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volumeRef.current;
    video.muted = isMutedRef.current;
    try {
      await video.play();
    } catch {
      video.muted = true;
      setIsMuted(true);
      try {
        await video.play();
      } catch {
        // User can tap Play directly
      }
    }
  }, []);

  // Immediately abort HTTP stream and release Android hardware MediaCodec decoder on unmount or source/quality switch
  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (video) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [effectiveSrc]);

  // Pause background warmups / image prefetches while fullscreen video is cold-loading its first frame
  useEffect(() => {
    if (hasReadyFrame || hasError) return;
    return beginActiveVideoLoad();
  }, [hasReadyFrame, hasError, effectiveSrc]);

  useEffect(() => {
    if (autoPlay) {
      void startPlayback();
    }
  }, [autoPlay, effectiveSrc, startPlayback]);

  const handleTogglePlay = useCallback(async () => {
    bumpControls();
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      await startPlayback();
    } else {
      video.pause();
    }
  }, [startPlayback, bumpControls]);

  const handleSeekBy = useCallback(
    (
      deltaSeconds: number,
      toastOverride?: { label: string; side: 'left' | 'right' | 'center' }
    ) => {
      bumpControls();
      const video = videoRef.current;
      if (!video) return;
      const target = calculateSeekTime(
        video.currentTime,
        deltaSeconds,
        Number.isFinite(video.duration) ? video.duration : duration
      );
      video.currentTime = target;
      setCurrentTime(target);
      flashSeekToast(
        toastOverride?.label ??
          (deltaSeconds > 0 ? `+${deltaSeconds}s` : `${deltaSeconds}s`),
        toastOverride?.side ?? 'center'
      );
    },
    [duration, flashSeekToast, bumpControls]
  );

  const getVideoClickSide = useCallback(
    (e: ReactMouseEvent<HTMLElement>): 'left' | 'right' => {
      const rect = (
        containerRef.current || e.currentTarget
      ).getBoundingClientRect();
      if (showMobileRotate && isLandscape) {
        const relY = (e.clientY - rect.top) / Math.max(rect.height, 1);
        return relY < 0.5 ? 'left' : 'right';
      }
      const relX = (e.clientX - rect.left) / Math.max(rect.width, 1);
      return relX < 0.5 ? 'left' : 'right';
    },
    [showMobileRotate, isLandscape]
  );

  const performDoubleClickSeek = useCallback(
    (side: 'left' | 'right') => {
      const now = Date.now();
      const delta = side === 'left' ? -10 : 10;
      const prevBurst = seekBurstRef.current;
      const nextTotal =
        prevBurst && prevBurst.side === side && prevBurst.expiresAt > now
          ? prevBurst.total + delta
          : delta;
      seekBurstRef.current = {
        side,
        total: nextTotal,
        expiresAt: now + 650,
      };
      lastDoubleClickSeekAtRef.current = now;
      triggerHaptic('tap');
      handleSeekBy(delta, {
        label: nextTotal > 0 ? `+${nextTotal}s` : `${nextTotal}s`,
        side,
      });
    },
    [handleSeekBy]
  );

  const handleVideoSurfaceClick = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      const now = Date.now();
      const side = getVideoClickSide(e);
      const burst = seekBurstRef.current;

      // Rapid follow-up clicks on the same side accumulate +/-10s without toggling play/pause
      if (burst && burst.side === side && burst.expiresAt > now) {
        if (clickTimerRef.current) {
          window.clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        performDoubleClickSeek(side);
        return;
      }

      // Second click within the double-click window seeks +/-10s and cancels play/pause toggle
      if (clickTimerRef.current) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
        performDoubleClickSeek(side);
        return;
      }

      seekBurstRef.current = null;
      clickTimerRef.current = window.setTimeout(() => {
        clickTimerRef.current = null;
        void handleTogglePlay();
      }, 220);
    },
    [getVideoClickSide, performDoubleClickSeek, handleTogglePlay]
  );

  const handleVideoSurfaceDoubleClick = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      e.preventDefault();
      if (clickTimerRef.current) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      // Handle synthetic dblclick events that didn't go through two separate click events
      if (Date.now() - lastDoubleClickSeekAtRef.current > 200) {
        performDoubleClickSeek(getVideoClickSide(e));
      }
    },
    [getVideoClickSide, performDoubleClickSeek]
  );

  const handleScrub = (e: ChangeEvent<HTMLInputElement>) => {
    bumpControls();
    const video = videoRef.current;
    const next = Number.parseFloat(e.target.value);
    if (!video || !Number.isFinite(next)) return;
    video.currentTime = next;
    setCurrentTime(next);
  };

  const handleToggleMute = useCallback(() => {
    bumpControls();
    const video = videoRef.current;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (video) {
      video.muted = nextMuted;
      if (!nextMuted && video.volume === 0) {
        video.volume = 0.75;
        setVolume(0.75);
      }
    }
  }, [isMuted, bumpControls]);

  const handleVolumeChange = (e: ChangeEvent<HTMLInputElement>) => {
    bumpControls();
    const nextVol = Number.parseFloat(e.target.value);
    if (!Number.isFinite(nextVol)) return;
    setVolume(nextVol);
    const muted = nextVol === 0;
    setIsMuted(muted);
    if (videoRef.current) {
      videoRef.current.volume = nextVol;
      videoRef.current.muted = muted;
    }
  };

  const handleNativeFullscreen = () => {
    const container = containerRef.current;
    if (!container) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined);
    } else {
      container.requestFullscreen?.().catch(() => undefined);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      handleTogglePlay();
    } else if (e.key.toLowerCase() === 'j') {
      e.preventDefault();
      handleSeekBy(-10);
    } else if (e.key.toLowerCase() === 'l') {
      e.preventDefault();
      handleSeekBy(10);
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      handleToggleMute();
    }
  };

  const handleSelectQuality = useCallback(
    (nextQuality: string) => {
      setQualityMenuOpen(false);
      bumpControls();
      if (nextQuality === selectedQuality) return;
      const video = videoRef.current;
      pendingResumeRef.current = {
        time: video ? video.currentTime : currentTime,
        shouldPlay: video ? !video.paused : isPlaying,
      };
      setHasError(false);
      setSelectedQuality(nextQuality);
    },
    [selectedQuality, currentTime, isPlaying, bumpControls]
  );

  const showOverlayBar =
    !hasError && (!isPlaying || controlsVisible || qualityMenuOpen);
  const maxQualityOption = availableQualities[0] || null;
  const activeQualityLabel =
    selectedQuality === 'max'
      ? maxQualityOption && maxQualityOption.height > 0
        ? maxQualityOption.label.replace(/\s*4K$/i, '')
        : 'Max'
      : availableQualities.find((q) => q.id === selectedQuality)?.label.replace(/\s*4K$/i, '') ||
        selectedQuality;

  useEffect(() => {
    const cached = detectedVideoBoundsCache.get(src) ?? null;
    setContentBounds(cached);
    setAutoScale(1);
    barDetectDoneRef.current = detectedVideoBoundsCache.has(src);
    for (const t of barDetectTimersRef.current) window.clearTimeout(t);
    barDetectTimersRef.current = [];
  }, [src]);

  useEffect(() => {
    const computeScale = () => {
      const container = containerRef.current;
      const video = videoRef.current;
      const posterImg = posterImgRef.current;
      if (!container || !contentBounds) {
        setAutoScale(1);
        return;
      }
      const rect = container.getBoundingClientRect();
      const W = isLandscape ? rect.height : rect.width;
      const H = isLandscape ? rect.width : rect.height;
      if (W <= 0 || H <= 0) {
        setAutoScale(1);
        return;
      }
      const videoRatio =
        video && video.videoWidth > 0 && video.videoHeight > 0
          ? video.videoWidth / video.videoHeight
          : posterImg && posterImg.naturalWidth > 0 && posterImg.naturalHeight > 0
            ? posterImg.naturalWidth / posterImg.naturalHeight
            : 16 / 9;
      let w0: number;
      let h0: number;
      if (W / H > videoRatio) {
        h0 = H;
        w0 = H * videoRatio;
      } else {
        w0 = W;
        h0 = W / videoRatio;
      }
      const cw = w0 * contentBounds.contentW;
      const ch = h0 * contentBounds.contentH;
      if (cw <= 0 || ch <= 0) {
        setAutoScale(1);
        return;
      }
      const next = Math.min(3.5, Math.max(1, Math.min(W / cw, H / ch)));
      setAutoScale(next);
    };

    computeScale();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', computeScale);
      return () => window.removeEventListener('resize', computeScale);
    }
    const ro = new ResizeObserver(computeScale);
    ro.observe(container);
    return () => ro.disconnect();
  }, [contentBounds, isLandscape]);

  const tryDetectBlackBars = (
    preferredSource?: HTMLVideoElement | HTMLImageElement | null
  ) => {
    if (barDetectDoneRef.current) return;
    const source = preferredSource ?? videoRef.current;
    if (!source) return;
    const res = detectBlackBarContentBounds(source);
    if (res.status === 'ok') {
      barDetectDoneRef.current = true;
      cacheDetectedBounds(src, res.bounds);
      setContentBounds(res.bounds);
      for (const t of barDetectTimersRef.current) window.clearTimeout(t);
      barDetectTimersRef.current = [];
    } else if (res.status === 'tainted') {
      // If poster was tainted, still allow video element to try; only stop if video itself is tainted
      if (source instanceof HTMLVideoElement) {
        barDetectDoneRef.current = true;
        cacheDetectedBounds(src, null);
        setContentBounds(null);
      }
    } else if (source instanceof HTMLVideoElement && barDetectTimersRef.current.length === 0) {
      barDetectTimersRef.current = [
        window.setTimeout(() => tryDetectBlackBars(videoRef.current), 900),
        window.setTimeout(() => tryDetectBlackBars(videoRef.current), 2200),
      ];
    }
  };

  useEffect(() => {
    if (barDetectDoneRef.current) return;
    const img = posterImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      tryDetectBlackBars(img);
    }
  }, [src]);

  const clearHoldSpeed = () => {
    if (holdSpeedTimerRef.current !== null) {
      window.clearTimeout(holdSpeedTimerRef.current);
      holdSpeedTimerRef.current = null;
    }
    holdStartRef.current = null;
    if (isFastForwardingRef.current) {
      isFastForwardingRef.current = false;
      setIsFastForwarding(false);
      if (videoRef.current) {
        videoRef.current.playbackRate = 1.0;
      }
      suppressClickUntilRef.current = Date.now() + 320;
    }
  };

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
      onContextMenu={(e) => e.preventDefault()}
      onMouseLeave={() => {
        if (isPlaying) {
          setControlsVisible(false);
          setRotateVisible(false);
        }
      }}
      data-testid="video-player"
      data-fast-forwarding={isFastForwarding ? 'true' : 'false'}
      aria-label={`Video player: ${title}`}
      className={`group/vid relative flex items-center justify-center overflow-hidden bg-black focus-visible:outline-2 focus-visible:outline-md-primary ${className}`}
    >
      {hasError ? (
        <div className="flex min-h-[300px] w-full flex-col items-center justify-center gap-2.5 p-6 text-center text-md-on-surface-variant">
          <AlertCircle className="h-5 w-5 text-md-error" aria-hidden="true" />
          <p className="text-xs font-medium text-md-on-surface">
            Video stream unavailable
          </p>
          <button
            type="button"
            onClick={() => {
              setHasError(false);
              setHasReadyFrame(false);
              videoRef.current?.load();
              startPlayback();
            }}
            className="mt-1 rounded-full bg-md-primary-container px-4 py-1.5 text-xs font-medium text-md-on-primary-container hover:bg-md-primary-container-hover"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Crisp HD Poster Backdrop (stays sharp, never blurred, while stream buffers) */}
          {posterSrc && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 z-0 overflow-hidden transition-opacity duration-300 ${
                hasReadyFrame ? 'opacity-0' : 'opacity-100'
              }`}
            >
              <img
                ref={posterImgRef}
                src={posterSrc}
                alt=""
                crossOrigin={
                  posterSrc.startsWith('http://127.0.0.1:')
                    ? 'anonymous'
                    : undefined
                }
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  tryDetectBlackBars(e.currentTarget);
                }}
                onError={() => {
                  if (posterIdx + 1 < posterCandidates.length) {
                    setPosterIdx((i) => i + 1);
                  }
                }}
                style={
                  autoScale > 1.02
                    ? { transform: `scale(${autoScale.toFixed(3)})` }
                    : undefined
                }
                className="h-full w-full object-contain brightness-90"
              />
            </div>
          )}

          <div
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => {
              if (Date.now() < suppressClickUntilRef.current) {
                e.stopPropagation();
                return;
              }
              handleVideoSurfaceClick(e);
            }}
            onDoubleClick={handleVideoSurfaceDoubleClick}
            onPointerDown={(e) => {
              if (!e.isPrimary || isFastForwardingRef.current) return;
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              holdStartRef.current = { x: e.clientX, y: e.clientY };
              if (holdSpeedTimerRef.current !== null) {
                window.clearTimeout(holdSpeedTimerRef.current);
              }
              holdSpeedTimerRef.current = window.setTimeout(() => {
                holdSpeedTimerRef.current = null;
                const v = videoRef.current;
                if (!v || isFastForwardingRef.current) return;
                isFastForwardingRef.current = true;
                v.playbackRate = 2.0;
                setIsFastForwarding(true);
                triggerHaptic('tap');
              }, 260);
            }}
            onPointerMove={(e) => {
              if (!e.isPrimary) return;
              const start = holdStartRef.current;
              if (!start || isFastForwardingRef.current) return;
              if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 14) {
                if (holdSpeedTimerRef.current !== null) {
                  window.clearTimeout(holdSpeedTimerRef.current);
                  holdSpeedTimerRef.current = null;
                }
                holdStartRef.current = null;
              }
            }}
            onPointerUp={(e) => {
              if (!e.isPrimary) return;
              clearHoldSpeed();
            }}
            onPointerCancel={(e) => {
              if (!e.isPrimary) return;
              clearHoldSpeed();
            }}
            onPointerLeave={(e) => {
              if (!e.isPrimary) return;
              clearHoldSpeed();
            }}
            className="relative z-10 flex h-full w-full cursor-pointer items-center justify-center overflow-hidden select-none [-webkit-touch-callout:none]"
          >
            {isFastForwarding && (
              <div className="pointer-events-none absolute top-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-white/15 bg-black/75 px-3 py-1 font-mono text-xs font-semibold text-md-primary shadow-lg backdrop-blur-md">
                2× ▶▶
              </div>
            )}
            <video
              ref={videoRef}
              src={effectiveSrc}
              crossOrigin={
                effectiveSrc.startsWith('http://127.0.0.1:')
                  ? 'anonymous'
                  : undefined
              }
              autoPlay={autoPlay}
              loop
              playsInline
              preload="auto"
              onPlay={() => {
                setIsPlaying(true);
                bumpControls();
              }}
              onPause={() => {
                setIsPlaying(false);
                setControlsVisible(true);
                scheduleRotateFade(false);
              }}
              onLoadedData={() => {
                setHasReadyFrame(true);
                tryDetectBlackBars();
              }}
              onCanPlay={() => {
                setHasReadyFrame(true);
              }}
              onPlaying={() => {
                setHasReadyFrame(true);
                tryDetectBlackBars();
              }}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                const dur = Number.isFinite(v.duration) ? v.duration : 0;
                setDuration(dur);
                v.volume = volume;
                v.muted = isMuted;
                const pending = pendingResumeRef.current;
                if (pending) {
                  pendingResumeRef.current = null;
                  if (pending.time > 0) {
                    const clamped =
                      dur > 0 ? Math.min(pending.time, Math.max(0, dur - 0.25)) : pending.time;
                    v.currentTime = clamped;
                    setCurrentTime(clamped);
                  }
                  if (pending.shouldPlay) {
                    void startPlayback();
                  }
                }
              }}
              onTimeUpdate={(e) => {
                const ct = e.currentTarget.currentTime;
                setCurrentTime(ct);
                if (!hasReadyFrame && ct > 0) {
                  setHasReadyFrame(true);
                }
              }}
              onError={() => {
                setHasError(true);
              }}
              style={
                autoScale > 1.02
                  ? { transform: `scale(${autoScale.toFixed(3)})` }
                  : undefined
              }
              className={`pointer-events-none mx-auto block h-full w-full object-contain transition-opacity duration-300 ${
                hasReadyFrame ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>

          {/* Mobile-only 2-state Vertical/Horizontal screen rotate button (tiny & fast-fading) */}
          {showMobileRotate && onToggleLandscape && (
            <button
              type="button"
              data-testid="video-rotate-button"
              onMouseEnter={() => {
                rotateHoveredRef.current = true;
                if (hideRotateTimerRef.current) {
                  window.clearTimeout(hideRotateTimerRef.current);
                }
                setRotateVisible(true);
              }}
              onMouseLeave={() => {
                rotateHoveredRef.current = false;
                scheduleRotateFade(true);
              }}
              onClick={(e) => {
                e.stopPropagation();
                onToggleLandscape();
                scheduleRotateFade(true);
              }}
              aria-label={
                isLandscape
                  ? 'Switch to vertical screen'
                  : 'Switch to horizontal screen'
              }
              aria-pressed={isLandscape}
              title={isLandscape ? 'Vertical view' : 'Horizontal view'}
              className={`absolute top-2.5 right-2.5 z-30 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white/85 backdrop-blur-md hover:bg-black/75 hover:text-white focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-md-primary transition-opacity duration-300 ${
                rotateVisible ? 'opacity-85' : 'opacity-0'
              }`}
            >
              <Smartphone
                className={`h-3.5 w-3.5 transition-transform duration-200 ${
                  isLandscape ? 'rotate-0' : 'rotate-90'
                }`}
                aria-hidden="true"
              />
            </button>
          )}

          {seekToast && (
            <div
              data-testid="video-seek-toast"
              aria-live="polite"
              className={`pointer-events-none absolute top-1/2 z-20 inline-flex -translate-y-1/2 items-center gap-1.5 rounded-full bg-black/80 px-3.5 py-1.5 font-mono text-xs font-semibold tabular-nums text-white shadow-lg backdrop-blur-md ${
                seekToast.side === 'left'
                  ? 'left-[20%] -translate-x-1/2'
                  : seekToast.side === 'right'
                    ? 'right-[20%] translate-x-1/2'
                    : 'left-1/2 -translate-x-1/2'
              }`}
            >
              {seekToast.side === 'left' && (
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{seekToast.label}</span>
              {seekToast.side === 'right' && (
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </div>
          )}

          {/* Minimal auto-hiding translucent overlay bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3.5 pt-8 pb-2.5 transition-opacity duration-200 ${
              showOverlayBar
                ? 'opacity-100'
                : 'pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100'
            }`}
          >
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={Math.min(currentTime, duration > 0 ? duration : 100)}
              disabled={duration <= 0}
              onChange={handleScrub}
              aria-label="Seek video timeline"
              className="mb-1.5 h-1 w-full cursor-pointer accent-md-primary disabled:cursor-not-allowed disabled:opacity-40"
            />

            <div className="flex items-center justify-between gap-2 text-white">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSeekBy(-10)}
                  aria-label="Seek backward 10 seconds"
                  className="inline-flex h-8 items-center gap-0.5 rounded-full px-2 text-[11px] font-medium text-white/90 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono tabular-nums">10</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSeekBy(10)}
                  aria-label="Seek forward 10 seconds"
                  className="inline-flex h-8 items-center gap-0.5 rounded-full px-2 text-[11px] font-medium text-white/90 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                >
                  <span className="font-mono tabular-nums">10</span>
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <span className="ml-1.5 font-mono text-[11px] tabular-nums text-white/80">
                  {formatTime(currentTime)}
                  <span className="mx-1 opacity-50">/</span>
                  {formatTime(duration)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <div className="group/vol flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                    aria-pressed={isMuted}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="h-4 w-4 text-md-error" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={handleVolumeChange}
                    aria-label="Audio volume"
                    className="h-1 w-0 cursor-pointer accent-md-primary opacity-0 transition-all duration-150 group-hover/vol:w-14 group-hover/vol:opacity-100 focus:w-14 focus:opacity-100"
                  />
                </div>

                {/* Video Quality Selector (defaults to Max) */}
                <div ref={qualityMenuRef} className="relative">
                  <button
                    type="button"
                    data-testid="video-quality-button"
                    aria-haspopup="menu"
                    aria-expanded={qualityMenuOpen}
                    aria-label={`Video quality: ${
                      selectedQuality === 'max'
                        ? `Max${maxQualityOption ? ` (${maxQualityOption.label})` : ''}`
                        : activeQualityLabel
                    }`}
                    onClick={() => {
                      bumpControls();
                      setQualityMenuOpen((open) => !open);
                    }}
                    className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                      qualityMenuOpen
                        ? 'bg-md-primary-container text-md-on-primary-container'
                        : 'text-white/90 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="font-mono tabular-nums">{activeQualityLabel}</span>
                    {selectedQuality === 'max' && maxQualityOption && maxQualityOption.height > 0 && (
                      <span className="hidden rounded bg-md-primary/25 px-1 text-[9px] font-bold tracking-wider text-md-primary sm:inline">
                        MAX
                      </span>
                    )}
                  </button>

                  {qualityMenuOpen && (
                    <div
                      role="menu"
                      data-testid="video-quality-menu"
                      aria-label="Select video quality"
                      className="absolute right-0 bottom-full mb-2 min-w-[168px] overflow-hidden rounded-2xl border border-white/15 bg-[#0e1510]/95 p-1.5 text-xs text-white shadow-[0_16px_44px_rgba(0,0,0,0.85)] backdrop-blur-xl"
                    >
                      <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-white/55 uppercase">
                        Video Quality
                      </div>

                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={selectedQuality === 'max'}
                        onClick={() => handleSelectQuality('max')}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                          selectedQuality === 'max'
                            ? 'bg-md-primary-container/85 font-semibold text-md-on-primary-container'
                            : 'text-white/90 hover:bg-white/10'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span>Max</span>
                          {maxQualityOption && (
                            <span className="font-mono text-[10px] opacity-75">
                              {maxQualityOption.label}
                            </span>
                          )}
                        </span>
                        {selectedQuality === 'max' && (
                          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                      </button>

                      {availableQualities.filter((q) => q.height > 0).length > 0 && (
                        <div className="my-1 h-px bg-white/10" />
                      )}

                      {availableQualities
                        .filter((q) => q.height > 0)
                        .map((opt) => {
                          const isSelected = selectedQuality === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isSelected}
                              onClick={() => handleSelectQuality(opt.id)}
                              className={`flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-1.5 text-left font-mono transition-colors ${
                                isSelected
                                  ? 'bg-md-primary-container/85 font-semibold text-md-on-primary-container'
                                  : 'text-white/85 hover:bg-white/10'
                              }`}
                            >
                              <span>{opt.label}</span>
                              {isSelected && (
                                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              )}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleNativeFullscreen}
                  aria-label="Toggle browser fullscreen"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                >
                  <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
