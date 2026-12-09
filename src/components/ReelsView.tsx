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
import { prefetchImageUrl, warmVideoStream } from '../utils/authHeader';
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
  onRecordView,
  onExitReels,
}: ReelsViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [heartBurstIndex, setHeartBurstIndex] = useState<number | null>(null);
  const lastTapRef = useRef<number>(0);

  // Clamp activeIndex if posts shrink
  useEffect(() => {
    if (posts.length > 0 && activeIndex >= posts.length) {
      setActiveIndex(posts.length - 1);
    }
  }, [posts.length, activeIndex]);

  // Lock background page scroll while in Reels
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.KurobooruNative?.setScrollbarsVisible?.(false);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.KurobooruNative?.setScrollbarsVisible?.(true);
    };
  }, []);

  // Track active snapped reel via IntersectionObserver
  useEffect(() => {
    const root = containerRef.current;
    if (!root || posts.length === 0 || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = Number((entry.target as HTMLElement).dataset.reelIdx);
            if (Number.isFinite(idx)) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        }
        if (bestIdx >= 0 && bestRatio >= 0.55) {
          setActiveIndex(bestIdx);
        }
      },
      { root, threshold: [0.55, 0.8] }
    );

    for (const el of slideRefs.current) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [posts]);

  // Pre-warm next 2 reels, trigger pagination near end, and record view history
  useEffect(() => {
    const current = posts[activeIndex];
    if (current) {
      if (onRecordView) onRecordView(current);
      if (tagsOpen && !current.tagsLoaded && onHydratePostTags) {
        onHydratePostTags(current);
      }
    }

    for (const offset of [1, 2]) {
      const next = posts[activeIndex + offset];
      if (!next) continue;
      if (next.mediaType === 'video' && next.videoUrl) {
        warmVideoStream(next.videoUrl, offset === 1, defaultVideoQuality);
      } else {
        prefetchImageUrl(next.fullUrl || next.previewUrl);
      }
    }

    if (
      hasMore &&
      !isLoadingMore &&
      onLoadMore &&
      posts.length > 0 &&
      activeIndex >= posts.length - 3
    ) {
      onLoadMore();
    }
  }, [
    activeIndex,
    posts,
    defaultVideoQuality,
    hasMore,
    isLoadingMore,
    onLoadMore,
    onRecordView,
    tagsOpen,
    onHydratePostTags,
  ]);

  const scrollToSlide = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(posts.length - 1, idx));
      slideRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth' });
    },
    [posts.length]
  );

  // Keyboard shortcuts (Escape, ArrowUp/Down)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (tagsOpen) {
          setTagsOpen(false);
        } else {
          onExitReels();
        }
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

  const activePost = posts[activeIndex] || null;
  const activeCollections = activePost && getPostCollectionIds
    ? getPostCollectionIds(activePost.uid)
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Reels vertical discovery feed"
      className="fixed inset-0 z-40 flex flex-col bg-black text-white"
    >
      {/* Top floating bar */}
      <div className="pointer-events-none absolute top-0 right-0 left-0 z-30 flex items-center justify-between px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('tap');
            onExitReels();
          }}
          className="pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-3.5 text-xs font-semibold text-white backdrop-blur-md hover:bg-black/75"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Exit Reels</span>
        </button>

        <span className="pointer-events-none rounded-full border border-white/15 bg-black/55 px-3 py-1 font-mono text-[11px] font-medium text-white/90 backdrop-blur-md tabular-nums">
          {posts.length > 0 ? `${activeIndex + 1} / ${posts.length}` : '0'}
        </span>
      </div>

      {/* Vertical snap feed */}
      <div
        ref={containerRef}
        className="h-full w-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain scroll-smooth"
        style={{ scrollbarWidth: 'none' }}
      >
        {posts.map((post, idx) => {
          const isCurrent = idx === activeIndex;
          const isNear = Math.abs(idx - activeIndex) <= 2;
          const isFav = favouriteIds.has(post.uid);
          const isDownloaded = downloadedIds.has(post.uid);

          return (
            <div
              key={post.uid}
              data-reel-idx={idx}
              ref={(el) => {
                slideRefs.current[idx] = el;
              }}
              className="relative flex h-[100dvh] w-full shrink-0 snap-start snap-always items-center justify-center overflow-hidden bg-black"
              onClick={() => {
                if (tagsOpen) {
                  setTagsOpen(false);
                  return;
                }
                const now = Date.now();
                if (now - lastTapRef.current < 280) {
                  lastTapRef.current = 0;
                  if (!isFav) {
                    onToggleFavourite(post);
                  }
                  triggerHaptic('confirm');
                  setHeartBurstIndex(idx);
                  window.setTimeout(() => {
                    setHeartBurstIndex((cur) => (cur === idx ? null : cur));
                  }, 650);
                } else {
                  lastTapRef.current = now;
                }
              }}
            >
              {/* Media stage — render only active ±2 slides to keep RAM & decoders lean */}
              {isNear ? (
                post.mediaType === 'video' && post.videoUrl ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex h-full w-full items-center justify-center"
                  >
                    {isCurrent ? (
                      <VideoPlayer
                        src={post.videoUrl}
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
                        loadingMinHeightClass=""
                        containerClassName="bg-black"
                        className="h-full w-full object-contain"
                      />
                    )}
                  </div>
                ) : (
                  <ResilientImage
                    src={post.fullUrl || post.previewUrl}
                    fallbackSrc={post.previewUrl}
                    placeholderSrc={post.previewUrl}
                    alt={post.title}
                    aspectRatio={
                      post.width && post.height ? post.width / post.height : null
                    }
                    immediate={isCurrent}
                    priority={isCurrent}
                    loadingMinHeightClass=""
                    containerClassName="bg-transparent"
                    className="max-h-[100dvh] max-w-full object-contain select-none"
                  />
                )
              ) : (
                <div className="h-full w-full bg-black" />
              )}

              {/* Double-tap heart burst */}
              {heartBurstIndex === idx && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                  <Heart className="h-24 w-24 animate-ping fill-rose-500 text-rose-500 opacity-90" />
                </div>
              )}

              {/* Bottom gradient scrim */}
              <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-44 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />

              {/* Bottom-left metadata overlay */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-18 bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-3 z-20 max-w-lg space-y-1.5 sm:left-5"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-md">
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
                      className="rounded-full bg-md-primary-container/85 px-2.5 py-0.5 text-[11px] font-semibold text-md-on-primary-container backdrop-blur-md hover:bg-md-primary-container"
                    >
                      @{post.author}
                    </button>
                  )}
                  {typeof post.score === 'number' && (
                    <span className="rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10px] text-white/80">
                      ★ {post.score}
                    </span>
                  )}
                </div>

                {post.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {post.tags.slice(0, 4).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={(e) =>
                          onTagClick(tag, e.currentTarget.getBoundingClientRect())
                        }
                        className="rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10px] text-white/85 backdrop-blur-sm hover:bg-white/20"
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Right-side TikTok action rail */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-3 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-20 flex flex-col items-center gap-3.5 sm:right-5"
              >
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    onToggleFavourite(post);
                  }}
                  aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
                  className="flex flex-col items-center gap-1"
                >
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                      isFav
                        ? 'bg-rose-500/30 text-rose-400'
                        : 'bg-black/55 text-white hover:bg-black/75'
                    }`}
                  >
                    <Heart
                      className={`h-5 w-5 ${isFav ? 'fill-current' : ''}`}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="text-[10px] font-medium text-white/85">
                    {isFav ? 'Saved' : 'Fav'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    onToggleDownload(post);
                  }}
                  aria-label={isDownloaded ? 'Delete download' : 'Download media'}
                  className="flex flex-col items-center gap-1"
                >
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                      isDownloaded
                        ? 'bg-md-primary-container text-md-on-primary-container'
                        : 'bg-black/55 text-white hover:bg-black/75'
                    }`}
                  >
                    {isDownloaded ? (
                      <Check className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Download className="h-5 w-5" aria-hidden="true" />
                    )}
                  </span>
                  <span className="text-[10px] font-medium text-white/85">
                    {isDownloaded ? 'Saved' : 'Save'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    setTagsOpen(true);
                    if (!post.tagsLoaded && onHydratePostTags) {
                      onHydratePostTags(post);
                    }
                  }}
                  aria-label="Open tags and info"
                  className="flex flex-col items-center gap-1"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-black/75">
                    <Tag className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="text-[10px] font-medium text-white/85">
                    Tags
                  </span>
                </button>

                {post.poolIds && post.poolIds.length > 0 && onOpenPoolReader && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('tap');
                      onOpenPoolReader(post.source, post.poolIds![0], post.id);
                    }}
                    aria-label="Open comic pool reader"
                    className="flex flex-col items-center gap-1"
                  >
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-md-primary-container/85 text-md-on-primary-container backdrop-blur-md">
                      <BookOpen className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="text-[10px] font-medium text-white/85">
                      Pool
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    void sharePostMedia(post);
                  }}
                  aria-label="Share post"
                  className="flex flex-col items-center gap-1"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-black/75">
                    <Share2 className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="text-[10px] font-medium text-white/85">
                    Share
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    onOpenLightbox(idx);
                  }}
                  aria-label="Open in zoomable viewer"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white/80 backdrop-blur-md hover:bg-black/75 hover:text-white"
                >
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}

        {isLoadingMore && (
          <div className="flex h-32 items-center justify-center gap-2 text-xs text-white/75">
            <Loader2 className="h-4 w-4 animate-spin text-md-primary" aria-hidden="true" />
            <span>Loading more reels…</span>
          </div>
        )}
      </div>

      {/* Bottom Tag & Info Sheet for Active Reel */}
      {tagsOpen && activePost && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/50"
          onClick={() => setTagsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[72dvh] w-full overflow-y-auto rounded-t-[28px] border-t border-md-outline-variant/60 bg-md-surface-container px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-md-on-surface shadow-2xl"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-md-outline-variant" />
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
                <span className="text-[11px] text-md-on-surface-variant">
                  Also on:
                </span>
                {activePost.mirrors.map((m) => (
                  <a
                    key={`${m.source}:${m.id}`}
                    href={m.postUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-full border border-md-outline-variant/60 bg-md-surface-high px-2.5 py-0.5 text-[11px] font-medium text-md-primary hover:bg-md-surface-highest"
                  >
                    {SOURCE_SHORT[m.source]} #{m.id}
                  </a>
                ))}
              </div>
            )}

            {collections.filter((c) => !c.smartQuery).length > 0 &&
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
              onTagClick={(tag, rect) => {
                onTagClick(tag, rect);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
