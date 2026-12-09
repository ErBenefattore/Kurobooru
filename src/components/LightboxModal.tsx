import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent,
} from 'react';
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FolderHeart,
  GitBranch,
  Heart,
  Layers,
  Rss,
  Share2,
  Tag,
  User,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  BoardAuthMap,
  BoardPost,
  BoardSource,
  FavouriteCollection,
  PostFamilyResponse,
  VideoQualityPreference,
} from '../types/post';
import {
  buildAuthHeaders,
  prefetchImageUrl,
  warmVideoStream,
} from '../utils/authHeader';
import { triggerHaptic } from '../utils/haptics';
import { downloadPostMedia, sharePostMedia } from '../utils/userData';
import { CategorizedTagList } from './CategorizedTagList';
import { ResilientImage } from './ResilientImage';
import { VideoPlayer } from './VideoPlayer';

interface LightboxModalProps {
  posts: BoardPost[];
  activeIndex: number | null;
  favouriteIds: Set<string>;
  defaultVideoQuality?: VideoQualityPreference;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onToggleFavourite: (post: BoardPost) => void;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  onTagClick?: (tag: string, rect: DOMRect) => void;
  onHydratePostTags?: (post: BoardPost) => void;
  onSearchQuery?: (query: string, targetSource?: BoardSource) => void;
  onOpenPoolReader?: (source: BoardSource, poolId: string, initialPostId?: string) => void;
  onOpenFamilyReader?: (
    source: BoardSource,
    rootId: string,
    familyPosts: BoardPost[],
    initialPostId?: string
  ) => void;
  onRecordView?: (post: BoardPost) => void;
  siteAuth?: BoardAuthMap;
  collections?: FavouriteCollection[];
  getPostCollectionIds?: (uid: string) => string[];
  postCollectionIds?: string[];
  onTogglePostCollection?: (uid: string, collectionId: string) => void;
  tagsDrawerOpen?: boolean;
  onTagsDrawerOpenChange?: (open: boolean) => void;
  highlightedTags?: ReadonlySet<string>;
  isArtistSubscribed?: boolean;
  onToggleSubscribeTag?: (tag: string) => void;
  isDownloaded?: boolean;
  downloadedIds?: Set<string>;
  onToggleDownload?: (post: BoardPost) => void;
  hideDownloadsFromGallery?: boolean;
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
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onToggleFavourite,
  onClose,
  onNavigate,
  onTagClick,
  onHydratePostTags,
  onSearchQuery,
  onOpenPoolReader,
  onOpenFamilyReader,
  onRecordView,
  siteAuth,
  collections = [],
  getPostCollectionIds,
  postCollectionIds = [],
  onTogglePostCollection,
  tagsDrawerOpen,
  onTagsDrawerOpenChange,
  highlightedTags,
  isArtistSubscribed = false,
  onToggleSubscribeTag,
  isDownloaded = false,
  downloadedIds,
  onToggleDownload,
  hideDownloadsFromGallery = false,
}: LightboxModalProps) {
  const [zoomed, setZoomed] = useState(false);
  const [localTagsOpen, setLocalTagsOpen] = useState(false);
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);
  const [familyPosts, setFamilyPosts] = useState<BoardPost[]>([]);
  const [familyRootId, setFamilyRootId] = useState<string | null>(null);
  const [variantOverride, setVariantOverride] = useState<BoardPost | null>(null);
  const [variantNavActive, setVariantNavActive] = useState(false);
  const familyCacheRef = useRef<Map<string, PostFamilyResponse>>(new Map());
  const tagsOpen = tagsDrawerOpen ?? localTagsOpen;
  const setTagsOpen = useCallback(
    (next: boolean) => {
      if (onTagsDrawerOpenChange) {
        onTagsDrawerOpenChange(next);
      } else {
        setLocalTagsOpen(next);
      }
    },
    [onTagsDrawerOpenChange]
  );

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const dismissDragYRef = useRef<number>(0);
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const tagsSheetRef = useRef<HTMLDivElement | null>(null);
  const sheetDragStartYRef = useRef<number | null>(null);
  const sheetDragYRef = useRef<number>(0);
  const zoomStateRef = useRef<{ scale: number; x: number; y: number }>({
    scale: 1,
    x: 0,
    y: 0,
  });
  const pinchRef = useRef<{
    startDist: number;
    startScale: number;
    startX: number;
    startY: number;
    midX: number;
    midY: number;
  } | null>(null);
  const panStartRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
  } | null>(null);
  const lastTapRef = useRef<number>(0);

  const applyZoomTransform = useCallback(
    (scale: number, x: number, y: number, animate: boolean) => {
      zoomStateRef.current = { scale, x, y };
      const el = imageStageRef.current;
      if (!el) return;
      el.style.transition = animate
        ? 'transform 220ms cubic-bezier(0.2, 0, 0, 1)'
        : 'none';
      el.style.transform =
        scale <= 1.001 && Math.abs(x) < 0.5 && Math.abs(y) < 0.5
          ? 'translate3d(0px, 0px, 0) scale(1)'
          : `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    },
    []
  );

  const clampPan = useCallback((x: number, y: number, scale: number) => {
    const el = imageStageRef.current;
    if (!el || scale <= 1.01) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const baseW = rect.width / Math.max(zoomStateRef.current.scale, 1);
    const baseH = rect.height / Math.max(zoomStateRef.current.scale, 1);
    const maxPanX = Math.max(0, (baseW * (scale - 1)) / 2 + 24);
    const maxPanY = Math.max(0, (baseH * (scale - 1)) / 2 + 24);
    return {
      x: Math.min(maxPanX, Math.max(-maxPanX, x)),
      y: Math.min(maxPanY, Math.max(-maxPanY, y)),
    };
  }, []);

  const setAnimatedZoom = useCallback(
    (nextScale: number, x = 0, y = 0) => {
      const clamped = clampPan(x, y, nextScale);
      applyZoomTransform(nextScale, clamped.x, clamped.y, true);
      setZoomed(nextScale > 1.02);
    },
    [applyZoomTransform, clampPan]
  );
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
  const wasFastForwardingTouchRef = useRef(false);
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

  const basePost =
    activeIndex !== null && activeIndex >= 0 && activeIndex < posts.length
      ? posts[activeIndex]
      : null;
  const post = variantOverride || basePost;

  useEffect(() => {
    setVariantOverride(null);
    setVariantNavActive(false);
  }, [activeIndex, basePost?.uid]);

  // Record browsing history once per unique viewed post UID
  const postUid = post?.uid ?? null;
  useEffect(() => {
    if (post && onRecordView) {
      onRecordView(post);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postUid]);

  // Fetch single-board Parent/Child Variant family whenever the base post has parent or children
  useEffect(() => {
    if (!basePost || (!basePost.parentId && !basePost.hasChildren)) {
      setFamilyPosts([]);
      setFamilyRootId(null);
      return;
    }

    const rootId = basePost.parentId || basePost.id;
    const cacheKey = `${basePost.source}:${rootId}`;
    const cached = familyCacheRef.current.get(cacheKey);
    if (cached) {
      setFamilyPosts(cached.posts);
      setFamilyRootId(cached.rootId);
      return;
    }

    let cancelled = false;
    setFamilyPosts([]);
    setFamilyRootId(rootId);
    const controller = new AbortController();

    void (async () => {
      try {
        const params = new URLSearchParams({
          source: basePost.source,
          id: basePost.id,
        });
        if (basePost.parentId) params.set('parentId', basePost.parentId);
        const res = await fetch(`/api/post-family?${params.toString()}`, {
          headers: buildAuthHeaders(siteAuth),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as PostFamilyResponse;
        if (!cancelled && Array.isArray(data.posts)) {
          // Ensure the currently open basePost is present in the strip
          const hasBase = data.posts.some((p) => p.uid === basePost.uid);
          const merged = hasBase ? data.posts : [basePost, ...data.posts];
          const enriched: PostFamilyResponse = {
            source: data.source,
            rootId: data.rootId,
            posts: merged,
          };
          if (familyCacheRef.current.size > 60) {
            const firstKey = familyCacheRef.current.keys().next().value;
            if (firstKey !== undefined) familyCacheRef.current.delete(firstKey);
          }
          familyCacheRef.current.set(cacheKey, enriched);
          setFamilyPosts(merged);
          setFamilyRootId(data.rootId);
        }
      } catch {
        // Ignore transient family lookup failures
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [basePost, siteAuth]);

  useEffect(() => {
    const update = () => setIsMobile(detectMobileViewport());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    applyZoomTransform(1, 0, 0, false);
    setZoomed(false);
    dismissDragYRef.current = 0;
    setDesktopArrowsVisible(false);
    setDownloadFeedback(null);
    arrowHoveredRef.current = false;
    if (!post || post.mediaType !== 'video') {
      setIsMobileLandscape(false);
    }
  }, [activeIndex, post, applyZoomTransform]);

  // Infinite pagination inside fullscreen when approaching the end of loaded posts
  useEffect(() => {
    if (
      activeIndex !== null &&
      hasMore &&
      !isLoadingMore &&
      onLoadMore &&
      activeIndex >= posts.length - 4
    ) {
      onLoadMore();
    }
  }, [activeIndex, posts.length, hasMore, isLoadingMore, onLoadMore]);

  // Proactively hydrate tag categories in the background as soon as a post opens in Lightbox
  // (plus immediate neighbors) so the tag drawer is already neatly categorized before it opens.
  useEffect(() => {
    if (activeIndex === null || !onHydratePostTags) return;
    if (post && post.tagsLoaded === false) {
      onHydratePostTags(post);
    }
    const timer = window.setTimeout(() => {
      const next = posts[activeIndex + 1];
      const prev = posts[activeIndex - 1];
      if (next && next.tagsLoaded === false) onHydratePostTags(next);
      if (prev && prev.tagsLoaded === false) onHydratePostTags(prev);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeIndex, post, posts, onHydratePostTags]);

  // Prefetch adjacent full-resolution images & warm immediate neighbor videos after a short settle delay
  // so rapid swiping or cold-loading the current video never competes for bandwidth.
  useEffect(() => {
    if (activeIndex === null) return;
    const timer = window.setTimeout(() => {
      const neighbors = [activeIndex + 1, activeIndex - 1];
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
    }, 450);
    return () => window.clearTimeout(timer);
  }, [activeIndex, posts, defaultVideoQuality]);

  const stepHorizontal = useCallback(
    (direction: 1 | -1): boolean => {
      if (activeIndex === null) return false;
      if (variantNavActive && familyPosts.length >= 2 && post) {
        const curIdx = familyPosts.findIndex((p) => p.uid === post.uid);
        const nextFamilyIdx = (curIdx >= 0 ? curIdx : 0) + direction;
        if (nextFamilyIdx >= 0 && nextFamilyIdx < familyPosts.length) {
          const nextVariant = familyPosts[nextFamilyIdx];
          setVariantOverride(nextVariant.uid === basePost?.uid ? null : nextVariant);
          return true;
        }
        setVariantNavActive(false);
      }
      if (direction > 0 && activeIndex < posts.length - 1) {
        onNavigate(activeIndex + 1);
        return true;
      }
      if (direction < 0 && activeIndex > 0) {
        onNavigate(activeIndex - 1);
        return true;
      }
      return false;
    },
    [activeIndex, variantNavActive, familyPosts, post, basePost?.uid, posts.length, onNavigate]
  );

  // Body scroll lock & native scrollbar visibility are centrally managed by App.tsx;
  // Lightbox only handles screen orientation unlock and keyboard navigation.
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

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft') {
        stepHorizontal(-1);
      } else if (e.key === 'ArrowRight') {
        stepHorizontal(1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeIndex, onClose, stepHorizontal]);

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
      setAnimatedZoom(1, 0, 0);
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
        '[data-testid="video-quality-menu"], [data-testid="video-rotate-button"]'
      )
    ) {
      return true;
    }
    const btn = target.closest('button');
    if (btn && btn.closest('[data-testid="video-player"]')) {
      return true;
    }
    return false;
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    wasFastForwardingTouchRef.current = Boolean(
      shellRef.current?.querySelector('[data-fast-forwarding="true"]')
    );
    if (shouldIgnoreSwipeTarget(e.target)) {
      touchStartRef.current = null;
      pinchRef.current = null;
      panStartRef.current = null;
      return;
    }
    if (e.touches.length === 2 && !isVideo && !tagsOpen) {
      if (dismissDragYRef.current !== 0) {
        dismissDragYRef.current = 0;
        if (shellRef.current) {
          shellRef.current.style.transition = 'none';
          shellRef.current.style.transform = '';
        }
        if (backdropRef.current) {
          backdropRef.current.style.opacity = '';
        }
      }
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      pinchRef.current = {
        startDist: dist,
        startScale: zoomStateRef.current.scale,
        startX: zoomStateRef.current.x,
        startY: zoomStateRef.current.y,
        midX: (t0.clientX + t1.clientX) / 2,
        midY: (t0.clientY + t1.clientY) / 2,
      };
      touchStartRef.current = null;
      panStartRef.current = null;
      return;
    }
    if (e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    if (zoomed && !isVideo && !tagsOpen) {
      panStartRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        panX: zoomStateRef.current.x,
        panY: zoomStateRef.current.y,
      };
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
    };
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (shellRef.current?.querySelector('[data-fast-forwarding="true"]')) {
      wasFastForwardingTouchRef.current = true;
      if (dismissDragYRef.current !== 0) {
        resetDismissDrag();
      }
      return;
    }
    if (e.touches.length === 2 && pinchRef.current && !isVideo && !tagsOpen) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      if (pinchRef.current.startDist > 0) {
        const nextScale = Math.min(
          4,
          Math.max(1, pinchRef.current.startScale * (dist / pinchRef.current.startDist))
        );
        const rawX = pinchRef.current.startX + (midX - pinchRef.current.midX);
        const rawY = pinchRef.current.startY + (midY - pinchRef.current.midY);
        const clamped = clampPan(rawX, rawY, nextScale);
        applyZoomTransform(nextScale, clamped.x, clamped.y, false);
      }
      return;
    }
    if (e.touches.length === 1 && panStartRef.current && zoomed && !isVideo && !tagsOpen) {
      const t = e.touches[0];
      const rawX = panStartRef.current.panX + (t.clientX - panStartRef.current.x);
      const rawY = panStartRef.current.panY + (t.clientY - panStartRef.current.y);
      const clamped = clampPan(rawX, rawY, zoomStateRef.current.scale);
      applyZoomTransform(zoomStateRef.current.scale, clamped.x, clamped.y, false);
      return;
    }
    if (e.touches.length === 1 && touchStartRef.current && !zoomed && !rotatedLandscape) {
      const t = e.touches[0];
      const dy = t.clientY - touchStartRef.current.y;
      const dx = t.clientX - touchStartRef.current.x;
      if (dy > 14 && Math.abs(dy) > Math.abs(dx) * 1.25) {
        const clamped = Math.min(260, dy);
        dismissDragYRef.current = clamped;
        if (tagsOpen) {
          if (tagsSheetRef.current) {
            tagsSheetRef.current.style.transition = 'none';
            tagsSheetRef.current.style.transform = `translate3d(0, ${clamped}px, 0)`;
          }
        } else {
          if (shellRef.current) {
            shellRef.current.style.transition = 'none';
            shellRef.current.style.transform = `translate3d(0, ${clamped}px, 0) scale(${Math.max(0.88, 1 - clamped / 1400)})`;
          }
          if (backdropRef.current) {
            backdropRef.current.style.opacity = String(Math.max(0.3, 1 - clamped / 340));
          }
        }
      } else if (dy <= 0 && dismissDragYRef.current !== 0) {
        dismissDragYRef.current = 0;
        if (tagsSheetRef.current) {
          tagsSheetRef.current.style.transform = '';
        }
        if (shellRef.current) {
          shellRef.current.style.transform = '';
        }
        if (backdropRef.current) {
          backdropRef.current.style.opacity = '';
        }
      }
    }
  };

  const resetDismissDrag = () => {
    dismissDragYRef.current = 0;
    if (tagsSheetRef.current) {
      tagsSheetRef.current.style.transition = 'transform 180ms cubic-bezier(0.2, 0, 0, 1)';
      tagsSheetRef.current.style.transform = '';
    }
    if (shellRef.current) {
      shellRef.current.style.transition = 'transform 180ms cubic-bezier(0.2, 0, 0, 1)';
      shellRef.current.style.transform = '';
    }
    if (backdropRef.current) {
      backdropRef.current.style.opacity = '';
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (
      wasFastForwardingTouchRef.current ||
      Boolean(shellRef.current?.querySelector('[data-fast-forwarding="true"]'))
    ) {
      wasFastForwardingTouchRef.current = false;
      touchStartRef.current = null;
      resetDismissDrag();
      return;
    }
    if (pinchRef.current) {
      pinchRef.current = null;
      if (zoomStateRef.current.scale < 1.08) {
        setAnimatedZoom(1, 0, 0);
      } else {
        setZoomed(true);
      }
      return;
    }
    if (panStartRef.current) {
      panStartRef.current = null;
      return;
    }

    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || zoomed || e.changedTouches.length !== 1) {
      resetDismissDrag();
      return;
    }

    const touch = e.changedTouches[0];
    const rawDx = touch.clientX - start.x;
    const rawDy = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;

    // Unified swipe-down: if tags are up, closes tags; if just media, closes fullscreen
    if (!rotatedLandscape && rawDy > 55 && Math.abs(rawDy) > Math.abs(rawDx) * 1.15) {
      if (tagsOpen) {
        resetDismissDrag();
        triggerHaptic('tap');
        setTagsOpen(false);
        return;
      }
      if (rawDy > 95) {
        resetDismissDrag();
        triggerHaptic('tap');
        onClose();
        return;
      }
    }
    resetDismissDrag();

    // Responsive swipe-up to open in-fullscreen tag sheet
    if (!rotatedLandscape && !tagsOpen && rawDy < -44 && Math.abs(rawDy) > Math.abs(rawDx) * 1.1) {
      triggerHaptic('tap');
      setTagsOpen(true);
      return;
    }

    if (tagsOpen) return;

    const dx = rotatedLandscape ? rawDy : rawDx;
    const dy = rotatedLandscape ? rawDx : rawDy;

    if (
      elapsed < 800 &&
      Math.abs(dx) >= 52 &&
      Math.abs(dx) > Math.abs(dy) * 1.35
    ) {
      lastSwipeAtRef.current = Date.now();
      // Right-to-left (dx < 0) always advances to the post on the right
      if (dx < 0) {
        if (stepHorizontal(1)) {
          triggerHaptic('swipe');
        }
      } else if (dx > 0) {
        if (stepHorizontal(-1)) {
          triggerHaptic('swipe');
        }
      }
    }
  };

  const handleTouchCancel = () => {
    wasFastForwardingTouchRef.current = false;
    touchStartRef.current = null;
    pinchRef.current = null;
    panStartRef.current = null;
    resetDismissDrag();
  };

  return (
    <div
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      data-testid="lightbox-dialog"
      data-orientation={rotatedLandscape ? 'landscape' : 'portrait'}
      aria-label={`Post viewer: ${post.title}`}
      onClick={() => {
        if (tagsOpen) {
          triggerHaptic('tap');
          setTagsOpen(false);
        } else {
          onClose();
        }
      }}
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
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#040705]/96"
    >
      {/* Entire Fullscreen Viewport + Controls Shell (rotates 90deg together on mobile landscape) */}
      <div
        ref={shellRef}
        data-testid="lightbox-screen-shell"
        onClick={() => {
        if (tagsOpen) {
          triggerHaptic('tap');
          setTagsOpen(false);
        } else {
          onClose();
        }
      }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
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
        className={`relative flex items-center justify-center ${
          rotatedLandscape
            ? 'shrink-0 px-3 pt-2 pb-14'
            : isVideo
              ? 'h-full w-full px-0 pt-0 pb-12 sm:px-3 sm:pt-2 sm:pb-14'
              : 'h-full w-full px-2 pt-2 pb-16 sm:px-4 sm:pt-3 sm:pb-18'
        }`}
      >
        <div
          key={post.uid}
          onClick={(e) => e.stopPropagation()}
          className={`relative flex items-center justify-center ${
            rotatedLandscape
              ? 'h-full w-full'
              : isVideo
                ? 'h-full w-full sm:max-h-[92dvh] sm:max-w-[98vw]'
                : 'max-h-[90vh] max-w-[96vw] overflow-visible'
          }`}
        >
          {isVideo && post.videoUrl ? (
            <div className="relative h-full w-full">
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
                className={
                  rotatedLandscape
                    ? 'h-full w-full rounded-[16px] shadow-[0_28px_90px_rgba(0,0,0,0.88)] ring-1 ring-white/10'
                    : 'h-full w-full rounded-none sm:h-[90dvh] sm:w-[min(96vw,1440px)] sm:rounded-[20px] shadow-[0_28px_90px_rgba(0,0,0,0.88)] sm:ring-1 sm:ring-white/10'
                }
              />
              {tagsOpen && (
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic('tap');
                    setTagsOpen(false);
                  }}
                  className="absolute inset-0 z-20 bg-transparent"
                  aria-hidden="true"
                />
              )}
            </div>
          ) : (
            <div
              ref={imageStageRef}
              data-testid="foreground-image-stage"
              onClick={(e) => {
                e.stopPropagation();
                if (tagsOpen) {
                  lastTapRef.current = 0;
                  triggerHaptic('tap');
                  setTagsOpen(false);
                  return;
                }
                const now = Date.now();
                if (now - lastTapRef.current < 320) {
                  lastTapRef.current = 0;
                  triggerHaptic('tap');
                  if (zoomed) {
                    setAnimatedZoom(1, 0, 0);
                  } else {
                    setAnimatedZoom(2.5, 0, 0);
                  }
                  return;
                }
                lastTapRef.current = now;
              }}
              title={
                zoomed
                  ? 'Double-tap to fit image'
                  : 'Double-tap to zoom, swipe left/right to navigate'
              }
              style={{
                transform: 'translate3d(0px, 0px, 0) scale(1)',
                transformOrigin: 'center center',
              }}
              className={`relative touch-none overflow-hidden rounded-[20px] shadow-[0_28px_90px_rgba(0,0,0,0.88)] ring-1 ring-white/10 select-none will-change-transform ${
                zoomed ? 'cursor-zoom-out' : 'cursor-pointer'
              }`}
            >
              <ResilientImage
                src={post.fullUrl}
                fallbackSrc={post.previewUrl}
                placeholderSrc={post.previewUrl}
                alt={post.title}
                aspectRatio={
                  post.width && post.height ? post.width / post.height : null
                }
                immediate
                priority
                loadingMinHeightClass=""
                containerClassName="bg-transparent"
                className="block max-h-[88vh] max-w-[95vw] object-contain"
              />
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

        {/* Parent / Child Variant Strip (strictly same-board family) */}
        {!tagsOpen && !zoomed && !rotatedLandscape && familyPosts.length >= 2 && (
          <div
            data-testid="variant-strip"
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            className="absolute bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+3.35rem)] left-1/2 z-50 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto rounded-2xl border border-md-outline-variant/45 bg-md-surface-container/88 px-2 py-1.5 shadow-[0_10px_32px_rgba(0,0,0,0.7)] backdrop-blur-xl sm:bottom-[4.5rem]"
            style={{ scrollbarWidth: 'none' }}
          >
            <span className="shrink-0 pl-1 text-[10px] font-semibold uppercase tracking-wider text-md-on-surface-variant">
              Variants
            </span>
            {familyPosts.map((variant, idx) => {
              const isSelected = variant.uid === post.uid;
              const isParent = variant.id === familyRootId;
              return (
                <button
                  key={variant.uid}
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    setVariantNavActive(true);
                    setVariantOverride(variant.uid === basePost?.uid ? null : variant);
                  }}
                  title={isParent ? `Parent #${variant.id}` : `Variant #${variant.id}`}
                  className={`relative h-10 w-10 shrink-0 overflow-hidden rounded-xl border-2 transition-all ${
                    isSelected
                      ? 'border-md-primary ring-2 ring-md-primary/40 scale-105'
                      : 'border-white/15 opacity-75 hover:opacity-100'
                  }`}
                >
                  <ResilientImage
                    src={variant.thumbUrl || variant.previewUrl}
                    fallbackSrc={variant.previewUrl}
                    alt={variant.title}
                    immediate
                    priority
                    loadingMinHeightClass=""
                    containerClassName="h-full w-full bg-md-surface-high"
                    className="h-full w-full object-cover"
                  />
                  <span className="pointer-events-none absolute right-0 bottom-0 left-0 bg-black/70 text-center font-mono text-[8px] font-bold text-white">
                    {isParent ? 'P' : `#${idx + 1}`}
                  </span>
                </button>
              );
            })}
            {onOpenFamilyReader && familyRootId && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('tap');
                  onOpenFamilyReader(
                    post.source,
                    familyRootId,
                    familyPosts,
                    post.id
                  );
                }}
                title="Read variants in Comic Reader"
                className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl bg-md-primary-container px-2.5 text-[11px] font-semibold text-md-on-primary-container hover:bg-md-primary-container-hover"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Read</span>
              </button>
            )}
          </div>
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
              onClick={() => {
                if (zoomed) {
                  setAnimatedZoom(1, 0, 0);
                } else {
                  setAnimatedZoom(2.5, 0, 0);
                }
              }}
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

          <button
            type="button"
            onClick={() => setTagsOpen(!tagsOpen)}
            aria-expanded={tagsOpen}
            aria-label="Toggle tags and info"
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
              tagsOpen
                ? 'bg-md-primary-container text-md-on-primary-container'
                : 'text-md-on-surface hover:bg-md-surface-high'
            }`}
          >
            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Tags</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onToggleDownload) {
                onToggleDownload(post);
              } else {
                void downloadPostMedia(post, hideDownloadsFromGallery);
              }
            }}
            aria-pressed={downloadedIds ? downloadedIds.has(post.uid) : isDownloaded}
            aria-label={
              (downloadedIds ? downloadedIds.has(post.uid) : isDownloaded)
                ? 'Remove downloaded media'
                : 'Save media to device'
            }
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
              (downloadedIds ? downloadedIds.has(post.uid) : isDownloaded)
                ? 'bg-md-primary-container text-md-on-primary-container'
                : 'text-md-on-surface hover:bg-md-surface-high hover:text-md-primary'
            }`}
          >
            {(downloadedIds ? downloadedIds.has(post.uid) : isDownloaded) ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {(downloadedIds ? downloadedIds.has(post.uid) : isDownloaded)
                ? 'Saved'
                : 'Save'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void sharePostMedia(post)}
            aria-label="Share post"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-md-on-surface hover:bg-md-surface-high hover:text-md-primary focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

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
            onClick={() => {
        if (tagsOpen) {
          triggerHaptic('tap');
          setTagsOpen(false);
        } else {
          onClose();
        }
      }}
            aria-label="Close viewer"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-md-surface-high text-md-on-surface hover:bg-md-primary-container hover:text-md-on-primary-container focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {/* In-Fullscreen Tag & Related Drawer (matches Feed/Gallery dropdown design) */}
        {tagsOpen && (
          <div
            ref={tagsSheetRef}
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => {
              e.stopPropagation();
              if (e.touches.length !== 1) return;
              if ((tagsSheetRef.current?.scrollTop ?? 0) <= 2) {
                sheetDragStartYRef.current = e.touches[0].clientY;
                sheetDragYRef.current = 0;
              } else {
                sheetDragStartYRef.current = null;
              }
            }}
            onTouchMove={(e) => {
              e.stopPropagation();
              const startY = sheetDragStartYRef.current;
              if (startY === null || e.touches.length !== 1) return;
              const dy = e.touches[0].clientY - startY;
              if (dy > 0) {
                sheetDragYRef.current = dy;
                if (tagsSheetRef.current) {
                  tagsSheetRef.current.style.transition = 'none';
                  tagsSheetRef.current.style.transform = `translate3d(0, ${dy}px, 0)`;
                }
              }
            }}
            onTouchEnd={(e) => {
              e.stopPropagation();
              const dy = sheetDragYRef.current;
              sheetDragStartYRef.current = null;
              sheetDragYRef.current = 0;
              if (tagsSheetRef.current) {
                tagsSheetRef.current.style.transition = 'transform 200ms cubic-bezier(0.2, 0, 0, 1)';
                tagsSheetRef.current.style.transform = '';
              }
              if (dy > 60) {
                triggerHaptic('tap');
                setTagsOpen(false);
              }
            }}
            onTouchCancel={(e) => {
              e.stopPropagation();
              sheetDragStartYRef.current = null;
              sheetDragYRef.current = 0;
              if (tagsSheetRef.current) {
                tagsSheetRef.current.style.transition = '';
                tagsSheetRef.current.style.transform = '';
              }
            }}
            className="fixed inset-x-0 bottom-0 z-[55] max-h-[68vh] overflow-y-auto rounded-t-[24px] border-t border-md-outline-variant/45 bg-md-surface-container px-3.5 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-18px_50px_rgba(0,0,0,0.85)] sm:mx-auto sm:max-w-[740px] sm:px-5"
          >
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-md-outline/50" />
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-md-on-surface-variant">
                  <span className="font-semibold text-md-on-surface">
                    {SOURCE_LABEL[post.source]}
                  </span>
                  {post.author && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{post.author}</span>
                    </>
                  )}
                </div>
                <h3 className="font-display truncate text-sm font-semibold text-md-on-surface">
                  {post.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTagsOpen(false)}
                aria-label="Close tags drawer"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-md-surface-high text-md-on-surface hover:bg-md-surface-highest"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              {(post.author || post.categorizedTags?.artists?.[0]) && onSearchQuery && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const artistTag =
                        post.categorizedTags?.artists?.[0] ||
                        post.author!.trim().replace(/\s+/g, '_');
                      setTagsOpen(false);
                      onClose();
                      onSearchQuery(artistTag);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
                  >
                    <User className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>More by {post.author || post.categorizedTags?.artists?.[0]}</span>
                  </button>
                  {onToggleSubscribeTag && (
                    <button
                      type="button"
                      onClick={() => {
                        const artistTag =
                          post.categorizedTags?.artists?.[0] ||
                          post.author!.trim().replace(/\s+/g, '_');
                        onToggleSubscribeTag(artistTag);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        isArtistSubscribed
                          ? 'bg-md-primary-container text-md-on-primary-container'
                          : 'bg-md-surface-high text-md-on-surface hover:bg-md-surface-highest'
                      }`}
                    >
                      <Rss className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isArtistSubscribed ? 'Following' : 'Follow'}</span>
                    </button>
                  )}
                </>
              )}
              {post.poolIds?.map((poolId) => (
                <button
                  key={poolId}
                  type="button"
                  onClick={() => {
                    setTagsOpen(false);
                    if (onOpenPoolReader) {
                      onOpenPoolReader(post.source, poolId, post.id);
                    } else if (onSearchQuery) {
                      onClose();
                      onSearchQuery(`pool:${poolId}`, post.source);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-md-primary-container/80 px-3 py-1 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Read Pool #{poolId}</span>
                </button>
              ))}
              {(post.parentId || post.hasChildren) && (
                <>
                  {onOpenFamilyReader && (
                    <button
                      type="button"
                      onClick={() => {
                        setTagsOpen(false);
                        onOpenFamilyReader(
                          post.source,
                          post.parentId || post.id,
                          familyPosts.length > 0 ? familyPosts : [post],
                          post.id
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-md-primary-container/70 px-3 py-1 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container"
                    >
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Read Related ({familyPosts.length || '…'})</span>
                    </button>
                  )}
                  {onSearchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setTagsOpen(false);
                        onClose();
                        onSearchQuery(`parent:${post.parentId || post.id}`, post.source);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-md-surface-high px-3 py-1 text-xs font-medium text-md-on-surface hover:bg-md-surface-highest"
                    >
                      <GitBranch className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                      <span>
                        {post.parentId
                          ? `Parent #${post.parentId} (${post.source})`
                          : `Related (${post.source})`}
                      </span>
                    </button>
                  )}
                </>
              )}
            </div>

            {post.mirrors && post.mirrors.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] text-md-on-surface-variant">
                  <Copy className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                  Also on:
                </span>
                {post.mirrors.map((m) => (
                  <a
                    key={`${m.source}:${m.id}`}
                    href={m.postUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-md-outline-variant/60 bg-md-surface-high px-2.5 py-0.5 text-[11px] font-medium text-md-primary hover:bg-md-surface-highest"
                  >
                    <span>{SOURCE_LABEL[m.source]}</span>
                    {m.width && m.height && (
                      <span className="font-mono text-[10px] text-md-on-surface-variant">
                        {m.width}×{m.height}
                      </span>
                    )}
                  </a>
                ))}
              </div>
            )}

            {favouriteIds.has(post.uid) &&
              collections.some((c) => !c.smartQuery) &&
              onTogglePostCollection && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] text-md-on-surface-variant">
                  <FolderHeart className="h-3.5 w-3.5 text-rose-300" aria-hidden="true" />
                  Collections:
                </span>
                {collections
                  .filter((c) => !c.smartQuery)
                  .map((col) => {
                    const active = (
                      getPostCollectionIds
                        ? getPostCollectionIds(post.uid)
                        : postCollectionIds
                    ).includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => onTogglePostCollection(post.uid, col.id)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-md-primary-container text-md-on-primary-container'
                          : 'bg-md-surface-high text-md-on-surface-variant hover:bg-md-surface-highest'
                      }`}
                    >
                      {col.name}
                    </button>
                  );
                })}
              </div>
            )}

            <CategorizedTagList
              post={post}
              isLoading={post.tagsLoaded === false}
              compact
              highlightedTags={highlightedTags}
              onTagClick={(tag, rect) => {
                if (onTagClick) {
                  onTagClick(tag, rect);
                } else if (onSearchQuery) {
                  setTagsOpen(false);
                  onClose();
                  onSearchQuery(tag);
                }
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
