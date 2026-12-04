import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  BoardPost,
  BoardSource,
  VideoQualityPreference,
} from '../types/post';
import { prefetchImageUrl, warmVideoStream } from '../utils/authHeader';
import { triggerHaptic } from '../utils/haptics';
import { ResilientImage } from './ResilientImage';
import { VideoPlayer } from './VideoPlayer';

interface LightboxModalProps {
  posts: BoardPost[];
  activeIndex: number | null;
  favouriteIds: Set<string>;
  defaultVideoQuality?: VideoQualityPreference;
  onToggleFavourite: (post: BoardPost) => void;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
}

const SOURCE_LABEL: Record<BoardSource, string> = {
  danbooru: 'danbooru.donmai.us',
  paheal: 'rule34.paheal.net',
  rule34: 'rule34.xxx',
  gelbooru: 'gelbooru.com',
  tbib: 'tbib.org',
  allthefallen: 'booru.allthefallen.moe',
  rule34video: 'rule34video.com',
};

function detectMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(max-width: 768px)').matches ||
    window.matchMedia('(pointer: coarse)').matches
  );
}

export function LightboxModal({
  posts,
  activeIndex,
  favouriteIds,
  defaultVideoQuality = 'max',
  onToggleFavourite,
  onClose,
  onNavigate,
}: LightboxModalProps) {
  const [zoomed, setZoomed] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(detectMobileViewport);
  const [isMobileLandscape, setIsMobileLandscape] = useState(false);
  const [desktopArrowsVisible, setDesktopArrowsVisible] = useState(false);

  const arrowHideTimerRef = useRef<number | null>(null);
  const arrowHoveredRef = useRef(false);
  const touchStartRef = useRef<{
    x: number;
    y: number;
    time: number;
  } | null>(null);
  const lastSwipeAtRef = useRef<number>(0);

  const bumpDesktopArrows = useCallback(() => {
    setDesktopArrowsVisible(true);
    if (arrowHideTimerRef.current) {
      window.clearTimeout(arrowHideTimerRef.current);
    }
    arrowHideTimerRef.current = window.setTimeout(() => {
      if (!arrowHoveredRef.current) {
        setDesktopArrowsVisible(false);
      }
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (arrowHideTimerRef.current) {
        window.clearTimeout(arrowHideTimerRef.current);
      }
    };
  }, []);

  const post =
    activeIndex !== null && activeIndex >= 0 && activeIndex < posts.length
      ? posts[activeIndex]
      : null;

  useEffect(() => {
    const update = () => setIsMobile(detectMobileViewport());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    setZoomed(false);
    arrowHoveredRef.current = false;
    if (!post || post.mediaType !== 'video') {
      setIsMobileLandscape(false);
    }
  }, [activeIndex, post]);

  // Prefetch adjacent full-resolution images & warm current/adjacent video streams
  useEffect(() => {
    if (activeIndex === null) return;
    const current = posts[activeIndex];
    if (current?.mediaType === 'video' && current.videoUrl) {
      warmVideoStream(current.videoUrl, true, defaultVideoQuality);
    }
    const neighbors = [activeIndex + 1, activeIndex + 2, activeIndex - 1];
    for (const idx of neighbors) {
      const neighbor = posts[idx];
      if (!neighbor) continue;
      if (neighbor.mediaType === 'image') {
        prefetchImageUrl(neighbor.fullUrl);
      } else {
        prefetchImageUrl(neighbor.previewUrl);
        warmVideoStream(
          neighbor.videoUrl,
          idx === activeIndex + 1,
          defaultVideoQuality
        );
      }
    }
  }, [activeIndex, posts, defaultVideoQuality]);

  useEffect(() => {
    if (activeIndex === null) {
      setIsMobileLandscape(false);
      try {
        (screen.orientation as { unlock?: () => void })?.unlock?.();
      } catch {
        // Ignore unsupported browsers
      }
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
        onNavigate(activeIndex - 1);
      } else if (e.key === 'ArrowRight' && activeIndex < posts.length - 1) {
        onNavigate(activeIndex + 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeIndex, posts.length, onClose, onNavigate]);

  const handleToggleMobileLandscape = () => {
    setIsMobileLandscape((prev) => {
      const next = !prev;
      try {
        const orient = screen.orientation as {
          lock?: (o: string) => Promise<void>;
          unlock?: () => void;
        };
        if (next) {
          orient?.lock?.('landscape')?.catch(() => undefined);
        } else {
          orient?.unlock?.();
        }
      } catch {
        // CSS full-viewport rotation handles browsers without Screen Orientation Lock
      }
      return next;
    });
  };

  if (!post || activeIndex === null) return null;

  const hasPrev = activeIndex > 0;
  const hasNext = activeIndex < posts.length - 1;
  const isVideo = post.mediaType === 'video' && Boolean(post.videoUrl);
  const rotatedLandscape = isMobile && isVideo && isMobileLandscape;

  const handleImageTap = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (Date.now() - lastSwipeAtRef.current < 350) return;
    if (zoomed) {
      setZoomed(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relativeX = (e.clientX - rect.left) / Math.max(rect.width, 1);
    if (relativeX < 0.5) {
      if (hasPrev) {
        triggerHaptic('swipe');
        onNavigate(activeIndex - 1);
      }
    } else {
      if (hasNext) {
        triggerHaptic('swipe');
        onNavigate(activeIndex + 1);
      }
    }
  };

  const shouldIgnoreSwipeTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    if (target.closest('input, select, textarea, a')) return true;
    if (
      target.closest(
        '[data-testid="viewer-bottom-controls"], [data-testid="video-quality-menu"], [data-testid="video-rotate-button"]'
      )
    ) {
      return true;
    }
    // Ignore touches starting on interactive video control buttons, while allowing swipes on the video itself
    const btn = target.closest('button');
    if (btn && btn.closest('[data-testid="video-player"]')) {
      return true;
    }
    return false;
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (zoomed || e.touches.length !== 1 || shouldIgnoreSwipeTarget(e.target)) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
    };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || zoomed || e.changedTouches.length !== 1) return;

    const touch = e.changedTouches[0];
    const rawDx = touch.clientX - start.x;
    const rawDy = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;

    // When mobile video shell is CSS-rotated 90deg clockwise, visual horizontal swipe maps to screen Y
    const dx = rotatedLandscape ? rawDy : rawDx;
    const dy = rotatedLandscape ? rawDx : rawDy;

    if (
      elapsed < 800 &&
      Math.abs(dx) >= 52 &&
      Math.abs(dx) > Math.abs(dy) * 1.35
    ) {
      lastSwipeAtRef.current = Date.now();
      if (dx < 0 && hasNext) {
        triggerHaptic('swipe');
        onNavigate(activeIndex + 1);
      } else if (dx > 0 && hasPrev) {
        triggerHaptic('swipe');
        onNavigate(activeIndex - 1);
      }
    }
  };

  const handleTouchCancel = () => {
    touchStartRef.current = null;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="lightbox-dialog"
      data-orientation={rotatedLandscape ? 'landscape' : 'portrait'}
      aria-label={`Post viewer: ${post.title}`}
      onClick={onClose}
      onMouseMove={
        !isMobile
          ? (e) => {
              const onArrow =
                e.target instanceof Element &&
                Boolean(
                  e.target.closest(
                    '[data-testid="lightbox-prev-button"], [data-testid="lightbox-next-button"]'
                  )
                );
              arrowHoveredRef.current = onArrow;
              bumpDesktopArrows();
            }
          : undefined
      }
      onMouseLeave={() => {
        arrowHoveredRef.current = false;
        setDesktopArrowsVisible(false);
      }}
      className="m3-overlay-in fixed inset-0 z-40 flex items-center justify-center bg-[#030604]/90 backdrop-blur-md"
    >
      {/* Entire Fullscreen Viewport + Controls Shell (rotates 90deg together on mobile landscape) */}
      <div
        data-testid="lightbox-screen-shell"
        onClick={onClose}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        style={
          rotatedLandscape
            ? {
                width: '100dvh',
                height: '100dvw',
                transform: 'rotate(90deg)',
              }
            : undefined
        }
        className={`relative flex items-center justify-center transition-transform duration-300 ${
          rotatedLandscape
            ? 'shrink-0 px-3 pt-2 pb-14'
            : isVideo
              ? 'h-full w-full px-1 pt-1 pb-12 sm:px-2 sm:pt-2 sm:pb-14'
              : 'h-full w-full px-2 pt-2 pb-16 sm:px-4 sm:pt-3 sm:pb-18'
        }`}
      >
        <div
          key={post.uid}
          onClick={(e) => e.stopPropagation()}
          className={`m3-stage-in relative flex items-center justify-center ${
            rotatedLandscape
              ? 'h-full w-full'
              : isVideo
                ? 'max-h-[94dvh] max-w-[98vw]'
                : zoomed
                  ? 'max-h-[90vh] max-w-[96vw] overflow-auto rounded-[20px]'
                  : 'max-h-[90vh] max-w-[96vw]'
          }`}
        >
          {isVideo && post.videoUrl ? (
            <VideoPlayer
              src={post.videoUrl}
              poster={post.previewUrl}
              fallbackPoster={post.thumbUrl}
              title={post.title}
              autoPlay
              defaultQuality={defaultVideoQuality}
              showMobileRotate={isMobile}
              isLandscape={isMobileLandscape}
              onToggleLandscape={handleToggleMobileLandscape}
              aspectRatio={post.width && post.height ? post.width / post.height : null}
              fitViewport={!rotatedLandscape}
              className={
                rotatedLandscape
                  ? 'h-full w-full rounded-[16px] shadow-[0_28px_90px_rgba(0,0,0,0.88)] ring-1 ring-white/10'
                  : 'h-[92dvh] w-[98vw] rounded-[20px] shadow-[0_28px_90px_rgba(0,0,0,0.88)] ring-1 ring-white/10'
              }
            />
          ) : (
            <div
              data-testid="foreground-image-stage"
              onClick={handleImageTap}
              title={
                zoomed
                  ? 'Tap to fit image'
                  : 'Tap left side for previous, right side for next, or tap outside to close'
              }
              className={`relative overflow-hidden rounded-[20px] shadow-[0_28px_90px_rgba(0,0,0,0.88)] ring-1 ring-white/10 select-none ${
                zoomed ? 'cursor-zoom-out' : 'cursor-pointer'
              }`}
            >
              <ResilientImage
                src={post.fullUrl}
                fallbackSrc={post.previewUrl}
                placeholderSrc={post.previewUrl}
                alt={post.title}
                immediate
                priority
                loadingMinHeightClass=""
                containerClassName="bg-transparent"
                className={
                  zoomed
                    ? 'block h-auto w-auto max-w-none'
                    : 'block max-h-[88vh] max-w-[95vw] object-contain'
                }
              />

              {!zoomed && (
                <>
                  {hasPrev && (
                    <button
                      type="button"
                      aria-label="Previous post"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (Date.now() - lastSwipeAtRef.current < 350) return;
                        onNavigate(activeIndex - 1);
                      }}
                      className="absolute inset-y-0 left-0 w-1/2 cursor-w-resize bg-transparent focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-md-primary"
                    />
                  )}
                  {hasNext && (
                    <button
                      type="button"
                      aria-label="Next post"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (Date.now() - lastSwipeAtRef.current < 350) return;
                        onNavigate(activeIndex + 1);
                      }}
                      className="absolute inset-y-0 right-0 w-1/2 cursor-e-resize bg-transparent focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-md-primary"
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Minimal Auto-Hiding Desktop Side Navigation Arrows (hidden on mobile to keep viewport clean) */}
        {!isMobile && hasPrev && (
          <button
            type="button"
            data-testid="lightbox-prev-button"
            aria-label="Previous post"
            onMouseEnter={() => {
              arrowHoveredRef.current = true;
              setDesktopArrowsVisible(true);
            }}
            onMouseLeave={() => {
              arrowHoveredRef.current = false;
              bumpDesktopArrows();
            }}
            onClick={(e) => {
              e.stopPropagation();
              onNavigate(activeIndex - 1);
            }}
            className={`fixed top-1/2 left-4 z-50 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/45 text-white/85 shadow-lg backdrop-blur-md transition-all duration-200 hover:scale-105 hover:bg-black/75 hover:text-white focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-md-primary sm:inline-flex ${
              desktopArrowsVisible
                ? 'opacity-80'
                : 'pointer-events-none opacity-0'
            }`}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        {!isMobile && hasNext && (
          <button
            type="button"
            data-testid="lightbox-next-button"
            aria-label="Next post"
            onMouseEnter={() => {
              arrowHoveredRef.current = true;
              setDesktopArrowsVisible(true);
            }}
            onMouseLeave={() => {
              arrowHoveredRef.current = false;
              bumpDesktopArrows();
            }}
            onClick={(e) => {
              e.stopPropagation();
              onNavigate(activeIndex + 1);
            }}
            className={`fixed top-1/2 right-4 z-50 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/45 text-white/85 shadow-lg backdrop-blur-md transition-all duration-200 hover:scale-105 hover:bg-black/75 hover:text-white focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-md-primary sm:inline-flex ${
              desktopArrowsVisible
                ? 'opacity-80'
                : 'pointer-events-none opacity-0'
            }`}
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        {/* Compact Material 3 Bottom Control Dock (rotates inside shell with the video screen) */}
        <div
          data-testid="viewer-bottom-controls"
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1 rounded-full border border-md-outline-variant/45 bg-md-surface-container/86 p-1 text-xs text-md-on-surface shadow-[0_14px_40px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:bottom-4 sm:gap-1.5 sm:px-2"
        >
          <div className="flex min-w-0 items-center gap-1.5 pr-1 pl-2 text-md-on-surface-variant sm:pl-2.5">
            <span className="max-w-[110px] truncate font-semibold text-md-on-surface sm:max-w-none">
              {SOURCE_LABEL[post.source]}
            </span>
          </div>

          <span
            aria-hidden="true"
            className="h-4 w-px shrink-0 bg-md-outline-variant/60"
          />

          <button
            type="button"
            data-testid="lightbox-favourite-button"
            aria-pressed={favouriteIds.has(post.uid)}
            onClick={() => onToggleFavourite(post)}
            aria-label={
              favouriteIds.has(post.uid)
                ? 'Remove from favourites'
                : 'Save to favourites'
            }
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
              favouriteIds.has(post.uid)
                ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                : 'text-md-on-surface hover:bg-md-surface-high'
            }`}
          >
            <Heart
              className={`h-3.5 w-3.5 ${
                favouriteIds.has(post.uid) ? 'fill-rose-400 text-rose-400' : ''
              }`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">
              {favouriteIds.has(post.uid) ? 'Saved' : 'Save'}
            </span>
          </button>

          {!isVideo && (
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              aria-label={zoomed ? 'Fit image to screen' : 'Zoom image'}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-md-on-surface hover:bg-md-surface-high focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
            >
              {zoomed ? (
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{zoomed ? 'Fit' : 'Zoom'}</span>
            </button>
          )}

          <a
            href={post.postUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open original post in new tab"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-md-on-surface hover:bg-md-surface-high hover:text-md-primary focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Original</span>
          </a>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-md-surface-high text-md-on-surface hover:bg-md-primary-container hover:text-md-on-primary-container focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
