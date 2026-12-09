import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  ExternalLink,
  Heart,
  Loader2,
  Rows3,
  X,
} from 'lucide-react';
import type {
  BoardAuthMap,
  BoardPost,
  BoardSource,
  PoolDetailsResponse,
  PostFamilyResponse,
  VideoQualityPreference,
} from '../types/post';
import { buildAuthHeaders, prefetchImageUrl } from '../utils/authHeader';
import { triggerHaptic } from '../utils/haptics';
import { loadPoolProgress, savePoolProgress } from '../utils/userData';
import { ResilientImage } from './ResilientImage';
import { VideoPlayer } from './VideoPlayer';

export type PoolReaderTarget =
  | {
      kind: 'pool';
      source: BoardSource;
      poolId: string;
      initialPostId?: string;
    }
  | {
      kind: 'family';
      source: BoardSource;
      rootId: string;
      title?: string;
      initialPosts?: BoardPost[];
      initialPostId?: string;
    };

interface PoolReaderModalProps {
  target: PoolReaderTarget | null;
  siteAuth?: BoardAuthMap;
  favouriteIds: Set<string>;
  downloadedIds: Set<string>;
  defaultVideoQuality?: VideoQualityPreference;
  onToggleFavourite: (post: BoardPost) => void;
  onToggleDownload: (post: BoardPost) => void;
  onRecordView?: (post: BoardPost) => void;
  onClose: () => void;
}

type ReaderLayout = 'vertical' | 'paged';

export function PoolReaderModal({
  target,
  siteAuth,
  favouriteIds,
  downloadedIds,
  defaultVideoQuality = 'max',
  onToggleFavourite,
  onToggleDownload,
  onRecordView,
  onClose,
}: PoolReaderModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pages, setPages] = useState<BoardPost[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<ReaderLayout>('vertical');
  const [rtl, setRtl] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);

  const verticalScrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastSwipeAtRef = useRef<number>(0);

  const progressKey = target
    ? target.kind === 'pool'
      ? `pool:${target.source}:${target.poolId}`
      : `family:${target.source}:${target.rootId}`
    : '';

  // Load pool or family pages
  useEffect(() => {
    if (!target) {
      setPages([]);
      setError(null);
      return;
    }

    let cancelled = false;
    setError(null);
    setHudVisible(true);

    const resolveStartPage = (loaded: BoardPost[]) => {
      if (loaded.length === 0) return 0;
      if (target.initialPostId) {
        const idx = loaded.findIndex((p) => p.id === target.initialPostId);
        if (idx >= 0) return idx;
      }
      const saved = loadPoolProgress(progressKey);
      return Math.min(saved, loaded.length - 1);
    };

    if (target.kind === 'family' && target.initialPosts && target.initialPosts.length > 0) {
      setTitle(target.title || `Series #${target.rootId}`);
      setDescription('');
      setPages(target.initialPosts);
      setCurrentPage(resolveStartPage(target.initialPosts));
      setLoading(false);
      return;
    }

    setLoading(true);
    setPages([]);
    setTitle(
      target.kind === 'pool'
        ? `Pool #${target.poolId}`
        : target.title || `Series #${target.rootId}`
    );
    setDescription('');

    const controller = new AbortController();

    void (async () => {
      try {
        if (target.kind === 'pool') {
          const res = await fetch(
            `/api/pool?source=${encodeURIComponent(target.source)}&poolId=${encodeURIComponent(target.poolId)}`,
            {
              headers: buildAuthHeaders(siteAuth),
              signal: controller.signal,
            }
          );
          if (!res.ok) throw new Error('Unable to load pool');
          const data = (await res.json()) as PoolDetailsResponse;
          if (!cancelled) {
            setTitle(data.name || `Pool #${target.poolId}`);
            setDescription(data.description || '');
            setPages(data.posts || []);
            setCurrentPage(resolveStartPage(data.posts || []));
          }
        } else {
          const res = await fetch(
            `/api/post-family?source=${encodeURIComponent(target.source)}&id=${encodeURIComponent(target.rootId)}&parentId=${encodeURIComponent(target.rootId)}`,
            {
              headers: buildAuthHeaders(siteAuth),
              signal: controller.signal,
            }
          );
          if (!res.ok) throw new Error('Unable to load related pages');
          const data = (await res.json()) as PostFamilyResponse;
          if (!cancelled) {
            setTitle(target.title || `Series #${target.rootId}`);
            setPages(data.posts || []);
            setCurrentPage(resolveStartPage(data.posts || []));
          }
        }
      } catch (err) {
        if (!cancelled && !controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Failed to load reader');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [target, siteAuth, progressKey]);

  // Persist reading progress & record history
  useEffect(() => {
    if (!target || pages.length === 0) return;
    if (progressKey) {
      savePoolProgress(progressKey, currentPage);
    }
    const active = pages[currentPage];
    if (active && onRecordView) {
      onRecordView(active);
    }
    // Prefetch next 2 pages
    for (let offset = 1; offset <= 2; offset++) {
      const next = pages[currentPage + offset];
      if (next && next.mediaType !== 'video') {
        prefetchImageUrl(next.fullUrl || next.previewUrl);
      }
    }
  }, [target, pages, currentPage, progressKey, onRecordView]);

  // Body scroll lock & native scrollbar visibility are centrally managed by App.tsx
  // so nested overlays (Lightbox + PoolReader) can never corrupt overflow state.

  // Scroll to current page when switching into vertical mode or opening at saved page
  useEffect(() => {
    if (!target || layout !== 'vertical' || pages.length === 0) return;
    const node = pageRefs.current[currentPage];
    if (node && currentPage > 0) {
      window.requestAnimationFrame(() => {
        node.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    }
    // Only snap on layout switch / initial pages load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, pages.length]);

  // Track visible page in vertical webtoon mode
  useEffect(() => {
    if (!target || layout !== 'vertical' || pages.length === 0) return;
    const container = verticalScrollRef.current;
    if (!container || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = Number((entry.target as HTMLElement).dataset.pageIdx);
            if (Number.isFinite(idx)) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        }
        if (bestIdx >= 0) {
          setCurrentPage(bestIdx);
        }
      },
      { root: container, threshold: [0.25, 0.5, 0.75] }
    );

    for (const el of pageRefs.current) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [target, layout, pages]);

  const goToPage = useCallback(
    (nextIdx: number) => {
      if (pages.length === 0) return;
      const clamped = Math.max(0, Math.min(pages.length - 1, nextIdx));
      setCurrentPage(clamped);
      if (layout === 'vertical') {
        pageRefs.current[clamped]?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }
    },
    [pages.length, layout]
  );

  // Keyboard navigation (capture phase so Escape closes PoolReader before Lightbox underneath)
  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      } else if (layout === 'paged') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopImmediatePropagation();
          goToPage(rtl ? currentPage - 1 : currentPage + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopImmediatePropagation();
          goToPage(rtl ? currentPage + 1 : currentPage - 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [target, layout, rtl, currentPage, goToPage, onClose]);

  if (!target) return null;

  const activePost = pages[currentPage] || null;
  const isFav = activePost ? favouriteIds.has(activePost.uid) : false;
  const isDownloaded = activePost ? downloadedIds.has(activePost.uid) : false;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Comic Reader'}
      className="fixed inset-0 z-[65] flex flex-col bg-black text-md-on-surface"
    >
      {/* Top Reader Bar */}
      <div
        className={`z-20 flex items-center justify-between gap-2 border-b border-white/10 bg-black/88 px-3 py-2.5 backdrop-blur-md transition-transform duration-200 sm:px-5 ${
          hudVisible ? 'translate-y-0' : '-translate-y-full pointer-events-none'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('tap');
              onClose();
            }}
            aria-label="Close reader"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-md-primary" aria-hidden="true" />
              <h2 className="truncate text-sm font-semibold text-white">
                {title}
              </h2>
            </div>
            <p className="text-[11px] text-white/65">
              {pages.length > 0
                ? `Page ${currentPage + 1} of ${pages.length} · ${target.source}`
                : loading
                  ? 'Loading pages…'
                  : target.source}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Layout switcher */}
          <div className="inline-flex overflow-hidden rounded-full border border-white/15 bg-white/10">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                setLayout('vertical');
              }}
              aria-pressed={layout === 'vertical'}
              className={`inline-flex h-8 items-center gap-1 px-2.5 text-[11px] font-medium transition-colors ${
                layout === 'vertical'
                  ? 'bg-md-primary text-md-on-primary'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Webtoon</span>
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                setLayout('paged');
              }}
              aria-pressed={layout === 'paged'}
              className={`inline-flex h-8 items-center gap-1 px-2.5 text-[11px] font-medium transition-colors ${
                layout === 'paged'
                  ? 'bg-md-primary text-md-on-primary'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Pages</span>
            </button>
          </div>

          {layout === 'paged' && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                setRtl((r) => !r);
              }}
              title={rtl ? 'Right-to-left (Manga)' : 'Left-to-right'}
              className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                rtl
                  ? 'border-md-primary/70 bg-md-primary-container text-md-on-primary-container'
                  : 'border-white/15 bg-white/10 text-white/80 hover:text-white'
              }`}
            >
              <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
              <span>{rtl ? 'RTL' : 'LTR'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Reader Body */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {loading && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-white/75">
            <Loader2 className="h-7 w-7 animate-spin text-md-primary" aria-hidden="true" />
            <span>Loading {target.kind === 'pool' ? `pool #${target.poolId}` : 'comic pages'}…</span>
          </div>
        )}

        {!loading && error && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm text-md-error">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-white/15 px-5 py-2 text-xs font-semibold text-white hover:bg-white/25"
            >
              Close Reader
            </button>
          </div>
        )}

        {!loading && !error && pages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm text-white/75">
              No viewable pages found in this {target.kind === 'pool' ? 'pool' : 'series'}.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-white/15 px-5 py-2 text-xs font-semibold text-white hover:bg-white/25"
            >
              Close Reader
            </button>
          </div>
        )}

        {/* Vertical Webtoon Continuous Scroll */}
        {!loading && !error && pages.length > 0 && layout === 'vertical' && (
          <div
            ref={verticalScrollRef}
            onClick={() => setHudVisible((v) => !v)}
            className="h-full w-full overflow-y-auto overscroll-y-contain pb-24 pt-2"
          >
            {description && (
              <div className="mx-auto mb-3 max-w-2xl px-4">
                <p className="rounded-2xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs leading-relaxed text-white/75">
                  {description}
                </p>
              </div>
            )}
            <div className="mx-auto flex max-w-[960px] flex-col items-center gap-1.5">
              {pages.map((p, idx) => (
                <div
                  key={p.uid}
                  data-page-idx={idx}
                  ref={(el) => {
                    pageRefs.current[idx] = el;
                  }}
                  className="relative w-full bg-black"
                >
                  {p.mediaType === 'video' && p.videoUrl ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mx-auto w-full max-w-[900px]"
                    >
                      <VideoPlayer
                        src={p.videoUrl}
                        poster={p.previewUrl}
                        fallbackPoster={p.thumbUrl}
                        title={p.title}
                        defaultQuality={defaultVideoQuality}
                        className="h-auto w-full rounded-[16px]"
                      />
                    </div>
                  ) : (
                    <ResilientImage
                      src={p.fullUrl || p.previewUrl}
                      fallbackSrc={p.previewUrl}
                      placeholderSrc={p.previewUrl}
                      alt={`${title} — Page ${idx + 1}`}
                      aspectRatio={p.width && p.height ? p.width / p.height : null}
                      immediate={Math.abs(idx - currentPage) <= 2}
                      loadingMinHeightClass="min-h-[240px]"
                      containerClassName="bg-black"
                      className="mx-auto block h-auto w-full object-contain"
                    />
                  )}
                  <span className="pointer-events-none absolute right-2 bottom-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] text-white/80">
                    {idx + 1} / {pages.length}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Horizontal Page-by-Page Comic / Manga Mode */}
        {!loading && !error && pages.length > 0 && layout === 'paged' && activePost && (
          <div
            onTouchStart={(e) => {
              if (e.touches.length === 1) {
                touchStartRef.current = {
                  x: e.touches[0].clientX,
                  y: e.touches[0].clientY,
                };
              }
            }}
            onTouchEnd={(e) => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              if (!start || e.changedTouches.length !== 1) return;
              const dx = e.changedTouches[0].clientX - start.x;
              const dy = e.changedTouches[0].clientY - start.y;
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                lastSwipeAtRef.current = Date.now();
                // Right-to-left (dx < 0) advances to the post on the right in LTR mode
                const forward = rtl ? dx > 0 : dx < 0;
                triggerHaptic('tap');
                goToPage(forward ? currentPage + 1 : currentPage - 1);
              }
            }}
            onTouchCancel={() => {
              touchStartRef.current = null;
            }}
            onClick={(e) => {
              if (Date.now() - lastSwipeAtRef.current < 380) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = (e.clientX - rect.left) / rect.width;
              if (relX < 0.25) {
                goToPage(rtl ? currentPage + 1 : currentPage - 1);
              } else if (relX > 0.75) {
                goToPage(rtl ? currentPage - 1 : currentPage + 1);
              } else {
                setHudVisible((v) => !v);
              }
            }}
            className="relative flex h-full w-full items-center justify-center px-2 py-2"
          >
            {activePost.mediaType === 'video' && activePost.videoUrl ? (
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-full items-center justify-center"
              >
                <VideoPlayer
                  src={activePost.videoUrl}
                  poster={activePost.previewUrl}
                  fallbackPoster={activePost.thumbUrl}
                  title={activePost.title}
                  defaultQuality={defaultVideoQuality}
                  autoPlay
                  className="h-full w-full"
                />
              </div>
            ) : (
              <ResilientImage
                key={activePost.uid}
                src={activePost.fullUrl || activePost.previewUrl}
                fallbackSrc={activePost.previewUrl}
                placeholderSrc={activePost.previewUrl}
                alt={`${title} — Page ${currentPage + 1}`}
                aspectRatio={
                  activePost.width && activePost.height
                    ? activePost.width / activePost.height
                    : null
                }
                immediate
                priority
                loadingMinHeightClass=""
                containerClassName="bg-transparent"
                className="max-h-full max-w-full object-contain select-none"
              />
            )}

            {/* Desktop prev/next arrows */}
            {currentPage > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goToPage(currentPage - 1);
                }}
                aria-label="Previous page"
                className={`hidden sm:flex absolute top-1/2 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/85 ${
                  rtl ? 'right-4' : 'left-4'
                }`}
              >
                {rtl ? (
                  <ChevronRight className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
            )}
            {currentPage < pages.length - 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goToPage(currentPage + 1);
                }}
                aria-label="Next page"
                className={`hidden sm:flex absolute top-1/2 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/85 ${
                  rtl ? 'left-4' : 'right-4'
                }`}
              >
                {rtl ? (
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom Scrubber & Quick Actions Bar */}
      {pages.length > 0 && activePost && (
        <div
          className={`z-20 border-t border-white/10 bg-black/90 px-4 py-2.5 backdrop-blur-md transition-transform duration-200 pb-[max(0.65rem,env(safe-area-inset-bottom))] ${
            hudVisible ? 'translate-y-0' : 'translate-y-full pointer-events-none'
          }`}
        >
          <div className="mx-auto flex max-w-[960px] items-center gap-3">
            <span className="shrink-0 font-mono text-xs font-semibold text-white tabular-nums">
              {currentPage + 1} / {pages.length}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, pages.length - 1)}
              value={currentPage}
              onChange={(e) => goToPage(Number(e.target.value))}
              aria-label="Jump to comic page"
              className="h-1.5 min-w-0 flex-1 cursor-pointer accent-md-primary"
            />
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('tap');
                  onToggleFavourite(activePost);
                }}
                aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
                className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                  isFav
                    ? 'bg-rose-500/25 text-rose-400'
                    : 'bg-white/10 text-white/85 hover:bg-white/20'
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
                  onToggleDownload(activePost);
                }}
                aria-label={isDownloaded ? 'Remove downloaded page' : 'Save page'}
                className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                  isDownloaded
                    ? 'bg-md-primary-container text-md-on-primary-container'
                    : 'bg-white/10 text-white/85 hover:bg-white/20'
                }`}
              >
                {isDownloaded ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <a
                href={activePost.postUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open original post"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/85 hover:bg-white/20"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
