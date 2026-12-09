import { memo } from 'react';
import {
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  GitBranch,
  Heart,
  Layers,
  Maximize2,
  Tag,
} from 'lucide-react';
import type {
  BoardPost,
  BoardSource,
  VideoQualityPreference,
} from '../types/post';
import {
  prefetchImageUrl,
  warmVideoStream,
  withVideoQuality,
} from '../utils/authHeader';
import { downloadPostMedia } from '../utils/userData';
import { CategorizedTagList } from './CategorizedTagList';
import { ResilientImage } from './ResilientImage';
import { InlineScrollVideo } from './VideoPlayer';

interface FeedViewProps {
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
  onQuickSearch?: (query: string, targetSource?: BoardSource) => void;
  onOpenPoolReader?: (source: BoardSource, poolId: string, postId?: string) => void;
  downloadedIds?: Set<string>;
  onToggleDownload?: (post: BoardPost) => void;
  onPostImageFailed?: (uid: string) => void;
  onPrefetchTags?: (post: BoardPost) => void;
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

export const FeedView = memo(function FeedView({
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
  onQuickSearch,
  onOpenPoolReader,
  downloadedIds,
  onToggleDownload,
  onPostImageFailed,
  onPrefetchTags,
}: FeedViewProps) {
  return (
    <div
      data-testid="feed-list"
      className="mx-auto flex max-w-[740px] flex-col gap-4 px-2.5 py-4 sm:gap-5 sm:px-6 sm:py-6"
    >
      {posts.map((post, index) => {
        const isExpanded = expandedTagPosts.has(post.uid);
        const isTagsLoading = loadingTagPosts.has(post.uid);
        const isFav = favouriteIds.has(post.uid);
        const ratio =
          post.width && post.height ? post.width / post.height : null;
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
          : fullSizeImages
            ? post.fullUrl
            : post.previewUrl;
        const imagePlaceholder = pauseGif
          ? undefined
          : fullSizeImages
            ? post.previewUrl
            : post.source === 'paheal'
              ? post.thumbUrl
              : undefined;

        return (
          <article
            key={post.uid}
            data-post-uid={post.uid}
            className="overflow-hidden rounded-[20px] border border-md-outline-variant/45 bg-md-surface-low shadow-sm sm:rounded-[24px]"
          >
            {/* Card Header */}
            <header className="flex items-center justify-between gap-2 px-3.5 py-3 sm:gap-3 sm:px-5 sm:py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-md-on-surface-variant sm:gap-x-2 sm:text-xs">
                  <span className="font-semibold text-md-on-surface">
                    {SOURCE_LABEL[post.source]}
                  </span>
                  <span aria-hidden="true" className="text-md-outline">
                    ·
                  </span>
                  <span className="font-mono tabular-nums">#{post.id}</span>
                  {post.author && (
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
                          className="max-w-[140px] truncate text-left hover:text-md-primary hover:underline sm:max-w-none"
                        >
                          {post.author}
                        </button>
                      ) : (
                        <span className="max-w-[140px] truncate sm:max-w-none">
                          {post.author}
                        </span>
                      )}
                    </>
                  )}
                  {post.width && post.height && (
                    <>
                      <span
                        aria-hidden="true"
                        className="hidden text-md-outline sm:inline"
                      >
                        ·
                      </span>
                      <span className="hidden font-mono tabular-nums sm:inline">
                        {post.width}×{post.height}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="font-display mt-1 truncate text-sm font-semibold text-md-on-surface sm:text-base">
                  {post.title}
                </h2>
              </div>

              <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                <button
                  type="button"
                  data-testid="card-favourite-button"
                  aria-pressed={isFav}
                  onClick={() => onToggleFavourite(post)}
                  aria-label={
                    isFav
                      ? `Remove ${post.title} from favourites`
                      : `Save ${post.title} to favourites`
                  }
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                    isFav
                      ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30'
                      : 'text-md-on-surface-variant hover:bg-md-surface-high hover:text-rose-300'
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
                    if (onToggleDownload) {
                      onToggleDownload(post);
                    } else {
                      void downloadPostMedia(post);
                    }
                  }}
                  aria-pressed={Boolean(downloadedIds?.has(post.uid))}
                  aria-label={
                    downloadedIds?.has(post.uid)
                      ? `Remove downloaded ${post.title}`
                      : `Download ${post.title}`
                  }
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                    downloadedIds?.has(post.uid)
                      ? 'bg-md-primary-container text-md-on-primary-container'
                      : 'text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-primary'
                  }`}
                >
                  {downloadedIds?.has(post.uid) ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLightbox(index)}
                  aria-label={`Open full view for ${post.title}`}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                >
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                </button>
                <a
                  href={post.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open original post on ${SOURCE_LABEL[post.source]}`}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-primary focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            </header>

            {/* Media Area */}
            <div className="bg-md-surface-lowest">
              {post.mediaType === 'video' && post.videoUrl ? (
                <InlineScrollVideo
                  src={inlineVideoSrc}
                  audioSrc={inlineVideoSrc}
                  poster={post.previewUrl}
                  fallbackPoster={post.thumbUrl}
                  title={post.title}
                  aspectRatio={ratio}
                  priority={index < 4}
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
                  priority={index < 4}
                  containerClassName="w-full"
                  className="mx-auto block max-h-[78vh] w-auto max-w-full object-contain"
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
                  imageAriaLabel={`View full-resolution artwork: ${post.title}`}
                  buttonClassName="group relative block w-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-md-primary"
                  overlay={
                    pauseGif ? (
                      <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-black/65 px-2.5 py-0.5 font-mono text-xs font-semibold text-white backdrop-blur-md">
                        GIF
                      </span>
                    ) : undefined
                  }
                />
              )}
            </div>

            {/* Footer Action Bar */}
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-3 sm:px-5 sm:py-3">
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={`tags-drawer-${post.uid}`}
                onClick={() => onTogglePostTags(post)}
                className={`inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-md-primary sm:px-4 ${
                  isExpanded
                    ? 'bg-md-primary-container text-md-on-primary-container'
                    : 'bg-md-surface-high text-md-on-surface hover:bg-md-surface-highest'
                }`}
              >
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="font-mono tabular-nums">
                  {post.tags.length > 0
                    ? `Tags (${post.tags.length})`
                    : post.tagsLoaded === false
                      ? 'Load tags'
                      : 'Tags (0)'}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    isExpanded ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <div className="flex items-center gap-2 text-xs text-md-on-surface-variant">
                {post.poolIds && post.poolIds.length > 0 && (onOpenPoolReader || onQuickSearch) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenPoolReader) {
                        onOpenPoolReader(post.source, post.poolIds![0], post.id);
                      } else if (onQuickSearch) {
                        onQuickSearch(`pool:${post.poolIds![0]}`, post.source);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-md-surface-high px-2.5 py-0.5 text-[11px] font-medium text-md-primary hover:bg-md-surface-highest"
                  >
                    <Layers className="h-3 w-3" aria-hidden="true" />
                    <span>Pool #{post.poolIds[0]}</span>
                  </button>
                )}
                {(post.parentId || post.hasChildren) && onQuickSearch && (
                  <button
                    type="button"
                    onClick={() =>
                      onQuickSearch(`parent:${post.parentId || post.id}`, post.source)
                    }
                    className="inline-flex items-center gap-1 rounded-full bg-md-surface-high px-2.5 py-0.5 text-[11px] font-medium text-md-on-surface-variant hover:bg-md-surface-highest"
                  >
                    <GitBranch className="h-3 w-3" aria-hidden="true" />
                    <span>Related</span>
                  </button>
                )}
                {post.rating && <span>{post.rating}</span>}
                {post.score !== null && (
                  <>
                    {post.rating && (
                      <span aria-hidden="true" className="text-md-outline">
                        ·
                      </span>
                    )}
                    <span className="font-mono tabular-nums">
                      Score {post.score}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Expandable Categorized Tag Drawer */}
            {isExpanded && (
              <div
                id={`tags-drawer-${post.uid}`}
                className="border-t border-md-outline-variant/40 bg-md-surface-container px-3.5 py-3.5 sm:px-5 sm:py-4"
              >
                <CategorizedTagList
                  post={post}
                  isLoading={isTagsLoading}
                  highlightedTags={highlightedTags}
                  onTagClick={onTagClick}
                />
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
});
