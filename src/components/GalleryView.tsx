import { memo, useEffect, useMemo, useState } from 'react';
import { ChevronDown, GitBranch, Heart, Layers, Tag } from 'lucide-react';
import type {
  BoardPost,
  BoardSource,
  MobileGridColumns,
  VideoQualityPreference,
} from '../types/post';
import {
  prefetchImageUrl,
  warmVideoStream,
  withVideoQuality,
} from '../utils/authHeader';
import { CategorizedTagList } from './CategorizedTagList';
import { ResilientImage } from './ResilientImage';
import { InlineScrollVideo } from './VideoPlayer';

interface GalleryViewProps {
  posts: BoardPost[];
  expandedTagPosts: Set<string>;
  loadingTagPosts: Set<string>;
  favouriteIds: Set<string>;
  onToggleFavourite: (post: BoardPost) => void;
  onTogglePostTags: (post: BoardPost) => void;
  onTagClick: (tag: string, rect: DOMRect) => void;
  onOpenLightbox: (index: number) => void;
  pausedByOverlay?: boolean;
  fullSizeImages?: boolean;
  autoplayGifs?: boolean;
  videoQuality?: VideoQualityPreference;
  highlightedTags?: ReadonlySet<string>;
  mobileColumns?: MobileGridColumns;
  onQuickSearch?: (query: string, targetSource?: BoardSource) => void;
  onOpenPoolReader?: (source: BoardSource, poolId: string, postId?: string) => void;
  onPostImageFailed?: (uid: string) => void;
  onPrefetchTags?: (post: BoardPost) => void;
}

const SOURCE_LABEL: Record<BoardSource, string> = {
  danbooru: 'Danbooru',
  paheal: 'Paheal',
  rule34: 'Rule34',
  gelbooru: 'Gelbooru',
  tbib: 'TBIB',
  allthefallen: 'ATFBooru',
  rule34video: 'R34Video',
};

function getColumnCount(width: number, mobileColumns: MobileGridColumns = 1): number {
  if (width >= 1360) return 5;
  if (width >= 1060) return 4;
  if (width >= 900) return 3;
  if (width >= 768) return 2;
  return mobileColumns;
}

export const GalleryView = memo(function GalleryView({
  posts,
  expandedTagPosts,
  loadingTagPosts,
  favouriteIds,
  onToggleFavourite,
  onTogglePostTags,
  onTagClick,
  onOpenLightbox,
  pausedByOverlay = false,
  fullSizeImages = false,
  autoplayGifs = true,
  videoQuality = 'max',
  highlightedTags,
  mobileColumns = 1,
  onQuickSearch,
  onOpenPoolReader,
  onPostImageFailed,
  onPrefetchTags,
}: GalleryViewProps) {
  const [layoutState, setLayoutState] = useState<{
    columnCount: number;
    isCompactMobile: boolean;
  }>(() =>
    typeof window !== 'undefined'
      ? {
          columnCount: getColumnCount(window.innerWidth, mobileColumns),
          isCompactMobile: window.innerWidth < 768 && mobileColumns >= 2,
        }
      : { columnCount: 4, isCompactMobile: false }
  );
  const { columnCount, isCompactMobile } = layoutState;

  useEffect(() => {
    const handleResize = () => {
      setLayoutState({
        columnCount: getColumnCount(window.innerWidth, mobileColumns),
        isCompactMobile: window.innerWidth < 768 && mobileColumns >= 2,
      });
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [mobileColumns]);

  const columns = useMemo(() => {
    const cols: Array<Array<{ post: BoardPost; index: number }>> = Array.from(
      { length: columnCount },
      () => []
    );
    posts.forEach((post, index) => {
      cols[index % columnCount].push({ post, index });
    });
    return cols;
  }, [posts, columnCount]);

  return (
    <div
      data-testid="gallery-grid"
      className={`mx-auto flex max-w-[1440px] items-start ${
        isCompactMobile
          ? 'gap-2 px-2 py-3'
          : 'gap-3.5 px-3 py-4 sm:gap-4 sm:px-6 sm:py-6'
      }`}
    >
      {columns.map((col, colIdx) => (
        <div
          key={colIdx}
          className={`flex min-w-0 flex-1 flex-col ${
            isCompactMobile ? 'gap-2' : 'gap-3.5 sm:gap-4'
          }`}
        >
          {col.map(({ post, index }) => {
            const ratio =
              post.width && post.height ? post.width / post.height : null;
            const isExpanded = expandedTagPosts.has(post.uid);
            const isTagsLoading = loadingTagPosts.has(post.uid);
            const isFav = favouriteIds.has(post.uid);
            const inlineVideoQuality =
              post.source === 'rule34video' ? '360p' : videoQuality;
            const inlineVideoSrc =
              post.previewVideoUrl ||
              (post.videoUrl
                ? withVideoQuality(post.videoUrl, inlineVideoQuality)
                : null);
            const fullQualityVideoSrc = post.videoUrl
              ? withVideoQuality(post.videoUrl, videoQuality)
              : null;
            const pauseGif = Boolean(post.isAnimatedGif && !autoplayGifs);

            const imageSrc = pauseGif
              ? post.thumbUrl
              : isCompactMobile
                ? (columnCount >= 3 || post.source === 'paheal') && !post.isAnimatedGif
                  ? post.thumbUrl
                  : post.previewUrl
                : fullSizeImages
                  ? post.fullUrl
                  : post.previewUrl;
            // Only load a low-res placeholder when the primary image is heavy (full-size mode or raw Paheal file)
            const imagePlaceholder = pauseGif
              ? undefined
              : isCompactMobile
                ? post.source === 'paheal' && imageSrc !== post.thumbUrl
                  ? post.thumbUrl
                  : undefined
                : fullSizeImages
                  ? post.previewUrl
                  : post.source === 'paheal'
                    ? post.thumbUrl
                    : undefined;

            return (
              <article
                key={post.uid}
                data-post-uid={post.uid}
                className="group relative overflow-hidden rounded-[18px] border border-md-outline-variant/45 bg-md-surface-low shadow-sm transition-colors duration-150 hover:border-md-primary/50 sm:rounded-[20px]"
              >
                {post.mediaType === 'video' && post.videoUrl ? (
                  <InlineScrollVideo
                    src={inlineVideoSrc}
                    audioSrc={inlineVideoSrc}
                    poster={post.previewUrl}
                    fallbackPoster={post.thumbUrl}
                    title={post.title}
                    aspectRatio={ratio}
                    priority={index < 6}
                    pausedByOverlay={pausedByOverlay}
                    onWarmVideo={(urgent) => {
                      if (post.previewVideoUrl) {
                        warmVideoStream(post.previewVideoUrl, urgent, 'max');
                      } else {
                        warmVideoStream(post.videoUrl, urgent, inlineVideoQuality);
                      }
                    }}
                    onWarmFullscreenVideo={
                      post.videoUrl
                        ? () => warmVideoStream(post.videoUrl, true, videoQuality)
                        : undefined
                    }
                    onOpenFullscreen={() => onOpenLightbox(index)}
                  />
                ) : (
                  <ResilientImage
                    src={imageSrc}
                    fallbackSrc={post.thumbUrl}
                    placeholderSrc={imagePlaceholder}
                    alt={post.title}
                    aspectRatio={ratio}
                    priority={isCompactMobile ? index < columnCount * 5 : index < 8}
                    containerClassName="w-full"
                    className="block h-auto w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    onImageClick={() => onOpenLightbox(index)}
                    onPrefetch={() => {
                      if (post.fullUrl !== imageSrc) {
                        prefetchImageUrl(post.fullUrl);
                      }
                      if (post.tagsLoaded === false && onPrefetchTags) {
                        onPrefetchTags(post);
                      }
                    }}
                    onPermanentError={
                      onPostImageFailed
                        ? () => onPostImageFailed(post.uid)
                        : undefined
                    }
                    hideOnPermanentError={Boolean(onPostImageFailed)}
                    imageAriaLabel={`Open post from ${SOURCE_LABEL[post.source]}: ${post.title}`}
                    overlay={
                      pauseGif ? (
                        <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-md">
                          GIF
                        </span>
                      ) : undefined
                    }
                  />
                )}

                {/* Card Footer Bar with Favourite + Categorized Tag Dropdown Toggle */}
                <div
                  className={`flex items-center justify-between gap-1.5 border-t border-md-outline-variant/30 bg-md-surface-low ${
                    isCompactMobile ? 'px-2 py-1.5' : 'gap-2 px-3 py-2'
                  }`}
                >
                  {!(isCompactMobile && columnCount >= 3) && (
                    <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-md-on-surface-variant">
                      <span className="truncate font-medium text-md-on-surface">
                        {SOURCE_LABEL[post.source]}
                      </span>
                      {!isCompactMobile && post.author && (
                        <>
                          <span aria-hidden="true" className="text-md-outline">
                            ·
                          </span>
                          {onQuickSearch ? (
                            <button
                              type="button"
                              onClick={() =>
                                onQuickSearch(
                                  post.categorizedTags?.artists?.[0] ||
                                    post.author!.trim().replace(/\s+/g, '_')
                                )
                              }
                              title={`More by ${post.author}`}
                              className="truncate text-left hover:text-md-primary hover:underline"
                            >
                              {post.author}
                            </button>
                          ) : (
                            <span className="truncate">{post.author}</span>
                          )}
                        </>
                      )}
                      {!isCompactMobile && post.poolIds && post.poolIds.length > 0 && (onOpenPoolReader || onQuickSearch) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenPoolReader) {
                              onOpenPoolReader(post.source, post.poolIds![0], post.id);
                            } else if (onQuickSearch) {
                              onQuickSearch(`pool:${post.poolIds![0]}`, post.source);
                            }
                          }}
                          title={`Read Pool #${post.poolIds[0]}`}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-md-surface-high px-1.5 py-0.5 text-[10px] text-md-primary hover:bg-md-surface-highest"
                        >
                          <Layers className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>Pool</span>
                        </button>
                      )}
                      {!isCompactMobile && (post.parentId || post.hasChildren) && onQuickSearch && (
                        <button
                          type="button"
                          onClick={() =>
                            onQuickSearch(`parent:${post.parentId || post.id}`, post.source)
                          }
                          title="View related posts"
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-md-surface-high px-1.5 py-0.5 text-[10px] text-md-on-surface-variant hover:bg-md-surface-highest"
                        >
                          <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}

                  <div
                    className={`flex shrink-0 items-center gap-1 ${
                      isCompactMobile && columnCount >= 3 ? 'w-full justify-between' : ''
                    }`}
                  >
                    <button
                      type="button"
                      data-testid="card-favourite-button"
                      aria-pressed={isFav}
                      aria-label={
                        isFav
                          ? `Remove ${post.title} from favourites`
                          : `Save ${post.title} to favourites`
                      }
                      onClick={() => onToggleFavourite(post)}
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                        isFav
                          ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30'
                          : 'bg-md-surface-high text-md-on-surface-variant hover:bg-md-surface-highest hover:text-rose-300'
                      }`}
                    >
                      <Heart
                        className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>

                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={`gallery-tags-${post.uid}`}
                      aria-label={
                        isExpanded
                          ? `Hide tags for ${post.title}`
                          : `Show tags for ${post.title}`
                      }
                      onClick={() => onTogglePostTags(post)}
                      className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-md-primary sm:gap-1.5 sm:px-2.5 ${
                        isExpanded
                          ? 'bg-md-primary-container text-md-on-primary-container'
                          : 'bg-md-surface-high text-md-on-surface hover:bg-md-surface-highest'
                      }`}
                    >
                      <Tag className="h-3 w-3" aria-hidden="true" />
                      <span className="font-mono tabular-nums">
                        {post.tags.length > 0
                          ? post.tags.length
                          : post.tagsLoaded === false
                            ? 'Tags'
                            : '0'}
                      </span>
                      <ChevronDown
                        className={`h-3 w-3 transition-transform duration-200 ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </div>

                {/* Expandable Categorized Tag Dropdown Menu */}
                {isExpanded && (
                  <div
                    id={`gallery-tags-${post.uid}`}
                    data-testid="gallery-tags-dropdown"
                    className="border-t border-md-outline-variant/40 bg-md-surface-container px-2.5 py-2.5 sm:px-3 sm:py-3"
                  >
                    <CategorizedTagList
                      post={post}
                      isLoading={isTagsLoading}
                      compact
                      highlightedTags={highlightedTags}
                      onTagClick={onTagClick}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ))}
    </div>
  );
});
