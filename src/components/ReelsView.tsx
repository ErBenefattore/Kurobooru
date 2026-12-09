import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Download,
  ExternalLink,
  Heart,
  Loader2,
  Maximize2,
  Share2,
  Tag,
  X,
} from 'lucide-react';
import type {
  BoardPost,
  BoardSource,
  FavouriteCollection,
  VideoQualityPreference,
} from '../types/post';
import {
  prefetchImageUrl,
  warmVideoStream,
  withVideoQuality,
} from '../utils/authHeader';
import { triggerHaptic } from '../utils/haptics';
import { sharePostMedia } from '../utils/userData';
import { CategorizedTagList } from './CategorizedTagList';
import { ResilientImage } from './ResilientImage';
import { VideoPlayer } from './VideoPlayer';

interface ReelsViewProps {
  posts: BoardPost[];
  favouriteIds: Set<string>;
  downloadedIds: Set<string>;
  defaultVideoQuality?: VideoQualityPreference;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  highlightedTags?: ReadonlySet<string>;
  collections?: FavouriteCollection[];
  getPostCollectionIds?: (uid: string) => string[];
  onTogglePostCollection?: (uid: string, collectionId: string) => void;
  onLoadMore?: () => void;
  onToggleFavourite: (post: BoardPost) => void;
  onToggleDownload: (post: BoardPost) => void;
  onTagClick: (tag: string, rect: DOMRect) => void;
  onHydratePostTags?: (post: BoardPost) => void;
  onQuickSearch: (query: string, targetSource?: BoardSource) => void;
  onOpenLightbox: (index: number) => void;
  onOpenPoolReader?: (source: BoardSource, poolId: string, postId?: string) => void;
  onPostImageFailed?: (uid: string) => void;
  onRecordView?: (post: BoardPost) => void;
  onExitReels: () => void;
}

const SOURCE_SHORT: Record<BoardSource, string> = {
  danbooru: 'Danbooru',
  paheal: 'Paheal',
  rule34: 'Rule34',
  gelbooru: 'Gelbooru',
  tbib: 'TBIB',
  allthefallen: 'ATFBooru',
  rule34video: 'R34Video',
};

export function ReelsView({
  posts,
  favouriteIds,
  downloadedIds,
  defaultVideoQuality = 'max',
  hasMore = false,
  isLoadingMore = false,
  highlightedTags,
  collections = [],
  getPostCollectionIds,
  onTogglePostCollection,
  onLoadMore,
  onToggleFavourite,
  onToggleDownload,
  onTagClick,
  onHydratePostTags,
  onQuickSearch,
  onOpenLightbox,
  onOpenPoolReader,
  onPostImageFailed,
  onRecordView,
  onExitReels,
}: ReelsViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const tapTimerRef = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [heartBurstIndex, setHeartBurstIndex] = useState<number | null>(null);

  // Clamp activeIndex if posts shrink
  useEffect(() => {
    if (posts.length > 0 && activeIndex >= posts.length) {
      setActiveIndex(posts.length - 1);
    }
  }, [posts.length, activeIndex]);

  // Body scroll lock & native scrollbar visibility are centrally managed by App.tsx;
  // clean up local RAF/tap timers on unmount.
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    };
  }, []);

  // Lightweight RAF scroll listener (no IntersectionObserver churn)
  const handleScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const el = containerRef.current;
      if (!el || el.clientHeight <= 0) return;
      const idx = Math.max(
        0,
        Math.min(posts.length - 1, Math.round(el.scrollTop / el.clientHeight))
      );
      setActiveIndex((prev) => (prev === idx ? prev : idx));
    });
  }, [posts.length]);

  const activePost = posts[activeIndex] || null;
  const activePostUid = activePost?.uid ?? null;

  // Record view once per unique slide
  useEffect(() => {
    if (activePost && onRecordView) {
      onRecordView(activePost);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePostUid]);

  // Proactively hydrate tag categories for active & upcoming slides before user opens tag drawer
  useEffect(() => {
    if (!onHydratePostTags) return;
    if (activePost && activePost.tagsLoaded === false) {
      onHydratePostTags(activePost);
    }
    const nextPost = posts[activeIndex + 1];
    if (nextPost && nextPost.tagsLoaded === false) {
      const timer = window.setTimeout(() => {
        onHydratePostTags(nextPost);
      }, 220);
      return () => window.clearTimeout(timer);
    }
  }, [activePost, activeIndex, posts, onHydratePostTags]);

  // Aggressive lookahead: preload next 5 fast previews + warm next 2 videos immediately
  useEffect(() => {
    for (let offset = 1; offset <= 5; offset++) {
      const next = posts[activeIndex + offset];
      if (!next) break;
      prefetchImageUrl(next.previewUrl || next.thumbUrl);
      if (offset <= 2 && next.mediaType === 'video') {
        const fastSrc =
          next.previewVideoUrl ||
          (next.videoUrl
            ? withVideoQuality(
                next.videoUrl,
                next.source === 'rule34video' ? '720p' : defaultVideoQuality
              )
            : null);
        if (fastSrc) {
          warmVideoStream(fastSrc, offset === 1, 'max');
        }
      }
    }

    if (
      hasMore &&
      !isLoadingMore &&
      onLoadMore &&
      posts.length > 0 &&
      activeIndex >= posts.length - 5
    ) {
      onLoadMore();
    }
  }, [activeIndex, posts, defaultVideoQuality, hasMore, isLoadingMore, onLoadMore]);

  const scrollToSlide = useCallback(
    (idx: number) => {
      const el = containerRef.current;
      if (!el || posts.length === 0) return;
      const clamped = Math.max(0, Math.min(posts.length - 1, idx));
      el.scrollTo({ top: clamped * el.clientHeight, behavior: 'smooth' });
    },
    [posts.length]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (tagsOpen) setTagsOpen(false);
        else onExitReels();
      } else if (!tagsOpen && e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToSlide(activeIndex + 1);
      } else if (!tagsOpen && e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToSlide(activeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tagsOpen, activeIndex, scrollToSlide, onExitReels]);

  const activeCollections =
    activePost && getPostCollectionIds ? getPostCollectionIds(activePost.uid) : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Reels vertical discovery feed"
      className="fixed inset-0 z-40 flex flex-col bg-black text-white"
    >
      {/* Minimal top-left Exit button only (no counter) */}
      <div
        className={`pointer-events-none absolute top-0 left-0 z-30 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] transition-opacity duration-200 sm:p-4 ${
          hudVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            triggerHaptic('tap');
            onExitReels();
          }}
          aria-label="Exit Reels"
          className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full bg-black/35 px-3 text-xs font-medium text-white/90 backdrop-blur-md hover:bg-black/60"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back</span>
        </button>
      </div>

      {/* Vertical snap feed — zero scrollbar, native momentum */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="kuro-hide-scrollbar h-full w-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain"
      >
        {posts.map((post, idx) => {
          const isCurrent = idx === activeIndex;
          const isNear = Math.abs(idx - activeIndex) <= 2;
          const isFav = favouriteIds.has(post.uid);
          const isDownloaded = downloadedIds.has(post.uid);
          const fastVideoSrc =
            post.previewVideoUrl ||
            (post.videoUrl
              ? withVideoQuality(
                  post.videoUrl,
                  post.source === 'rule34video' ? '720p' : defaultVideoQuality
                )
              : null);

          return (
            <div
              key={post.uid}
              className="relative flex h-[100dvh] w-full shrink-0 snap-start snap-always items-center justify-center overflow-hidden bg-black"
              onClick={() => {
                if (tagsOpen) {
                  setTagsOpen(false);
                  return;
                }
                const now = Date.now();
                if (now - lastTapRef.current < 260) {
                  lastTapRef.current = 0;
                  if (tapTimerRef.current !== null) {
                    window.clearTimeout(tapTimerRef.current);
                    tapTimerRef.current = null;
                  }
                  if (!isFav) onToggleFavourite(post);
                  triggerHaptic('confirm');
                  setHeartBurstIndex(idx);
                  window.setTimeout(() => {
                    setHeartBurstIndex((cur) => (cur === idx ? null : cur));
                  }, 600);
                } else {
                  lastTapRef.current = now;
                  tapTimerRef.current = window.setTimeout(() => {
                    tapTimerRef.current = null;
                    setHudVisible((v) => !v);
                  }, 260);
                }
              }}
            >
              {isNear ? (
                post.mediaType === 'video' && fastVideoSrc ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex h-full w-full items-center justify-center"
                  >
                    {isCurrent ? (
                      <VideoPlayer
                        src={fastVideoSrc}
                        poster={post.previewUrl}
                        fallbackPoster={post.thumbUrl}
                        title={post.title}
                        defaultQuality={defaultVideoQuality}
                        autoPlay
                        className="h-full w-full"
                      />
                    ) : (
                      <ResilientImage
                        src={post.previewUrl}
                        fallbackSrc={post.thumbUrl}
                        alt={post.title}
                        immediate
                        loadingMinHeightClass=""
                        containerClassName="bg-black"
                        className="max-h-[100dvh] max-w-full object-contain"
                      />
                    )}
                  </div>
                ) : (
                  <ResilientImage
                    src={post.previewUrl}
                    fallbackSrc={post.thumbUrl}
                    alt={post.title}
                    aspectRatio={
                      post.width && post.height ? post.width / post.height : null
                    }
                    immediate
                    priority={isCurrent}
                    loadingMinHeightClass=""
                    containerClassName="bg-transparent"
                    className="max-h-[100dvh] max-w-full object-contain select-none"
                    onPermanentError={
                      onPostImageFailed
                        ? () => onPostImageFailed(post.uid)
                        : undefined
                    }
                    hideOnPermanentError={Boolean(onPostImageFailed)}
                  />
                )
              ) : (
                <div className="h-full w-full bg-black" />
              )}

              {heartBurstIndex === idx && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                  <Heart className="h-20 w-20 animate-ping fill-rose-500 text-rose-500 opacity-90" />
                </div>
              )}

              {/* Ultra-compact non-intrusive bottom-left pill */}
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute bottom-[max(0.85rem,env(safe-area-inset-bottom))] left-2.5 z-20 flex max-w-[70%] items-center gap-1.5 transition-opacity duration-200 sm:left-4 ${
                  hudVisible ? 'opacity-90' : 'pointer-events-none opacity-0'
                }`}
              >
                <span className="shrink-0 rounded-full bg-black/35 px-2 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur-sm">
                  {SOURCE_SHORT[post.source]}
                </span>
                {post.author && (
                  <button
                    type="button"
                    onClick={() => {
                      onExitReels();
                      onQuickSearch(
                        post.categorizedTags?.artists?.[0] ||
                          post.author!.trim().replace(/\s+/g, '_')
                      );
                    }}
                    className="truncate rounded-full bg-black/35 px-2.5 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-sm hover:bg-black/60"
                  >
                    @{post.author}
                  </button>
                )}
              </div>

              {/* Minimal translucent right-edge icon rail (no labels, compact, unobtrusive) */}
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute right-2 bottom-[max(0.85rem,env(safe-area-inset-bottom))] z-20 flex flex-col items-center gap-2 transition-opacity duration-200 sm:right-3.5 ${
                  hudVisible ? 'opacity-90' : 'pointer-events-none opacity-0'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    onToggleFavourite(post);
                  }}
                  aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
                  className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-sm transition-transform active:scale-90 ${
                    isFav
                      ? 'bg-rose-500/35 text-rose-400'
                      : 'bg-black/30 text-white/85 hover:bg-black/55'
                  }`}
                >
                  <Heart
                    className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    onToggleDownload(post);
                  }}
                  aria-label={isDownloaded ? 'Delete download' : 'Download media'}
                  className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-sm transition-transform active:scale-90 ${
                    isDownloaded
                      ? 'bg-md-primary-container/80 text-md-on-primary-container'
                      : 'bg-black/30 text-white/85 hover:bg-black/55'
                  }`}
                >
                  {isDownloaded ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    setTagsOpen(true);
                  }}
                  aria-label="Open tags and info"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/30 text-white/85 backdrop-blur-sm hover:bg-black/55"
                >
                  <Tag className="h-4 w-4" aria-hidden="true" />
                </button>

                {post.poolIds && post.poolIds.length > 0 && onOpenPoolReader && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('tap');
                      onOpenPoolReader(post.source, post.poolIds![0], post.id);
                    }}
                    aria-label="Open comic pool reader"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-md-primary-container/75 text-md-on-primary-container backdrop-blur-sm"
                  >
                    <BookOpen className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    void sharePostMedia(post);
                  }}
                  aria-label="Share post"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/30 text-white/85 backdrop-blur-sm hover:bg-black/55"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    onOpenLightbox(idx);
                  }}
                  aria-label="Open full viewer"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-black/30 text-white/75 backdrop-blur-sm hover:bg-black/55 hover:text-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}

        {isLoadingMore && (
          <div className="flex h-28 items-center justify-center gap-2 text-xs text-white/70">
            <Loader2 className="h-4 w-4 animate-spin text-md-primary" aria-hidden="true" />
            <span>Loading more…</span>
          </div>
        )}
      </div>

      {/* Bottom Tag & Info Sheet */}
      {tagsOpen && activePost && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/50"
          onClick={() => setTagsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[70dvh] w-full overflow-y-auto rounded-t-[24px] border-t border-md-outline-variant/60 bg-md-surface-container px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-md-on-surface shadow-2xl"
          >
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-md-outline-variant" />
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-md-on-surface">
                  {activePost.title}
                </h3>
                <p className="text-xs text-md-on-surface-variant">
                  {SOURCE_SHORT[activePost.source]} #{activePost.id}
                  {activePost.width && activePost.height
                    ? ` · ${activePost.width}×${activePost.height}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <a
                  href={activePost.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-md-surface-high text-md-on-surface-variant hover:text-md-on-surface"
                  aria-label="Open original post"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => setTagsOpen(false)}
                  aria-label="Close tags sheet"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-md-surface-high text-md-on-surface-variant hover:text-md-on-surface"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {activePost.mirrors && activePost.mirrors.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-md-on-surface-variant">Also on:</span>
                {activePost.mirrors.map((m) => (
                  <a
                    key={`${m.source}:${m.id}`}
                    href={m.postUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-full border border-md-outline-variant/60 bg-md-surface-high px-2.5 py-0.5 text-[11px] font-medium text-md-primary"
                  >
                    {SOURCE_SHORT[m.source]} #{m.id}
                  </a>
                ))}
              </div>
            )}

            {collections.some((c) => !c.smartQuery) &&
              favouriteIds.has(activePost.uid) &&
              onTogglePostCollection && (
                <div className="mb-3 flex flex-wrap items-center gap-1.5">
                  {collections
                    .filter((c) => !c.smartQuery)
                    .map((col) => {
                      const inCol = activeCollections.includes(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => onTogglePostCollection(activePost.uid, col.id)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            inCol
                              ? 'bg-md-primary-container text-md-on-primary-container'
                              : 'bg-md-surface-high text-md-on-surface-variant hover:text-md-on-surface'
                          }`}
                        >
                          {inCol ? '✓ ' : '+ '}
                          {col.name}
                        </button>
                      );
                    })}
                </div>
              )}

            <CategorizedTagList
              post={activePost}
              isLoading={activePost.tagsLoaded === false}
              compact
              highlightedTags={highlightedTags}
              onTagClick={onTagClick}
            />
          </div>
        </div>
      )}
    </div>
  );
}
