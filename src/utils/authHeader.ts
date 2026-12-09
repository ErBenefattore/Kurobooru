import type {
  BoardAuthMap,
  PostTagsResponse,
  SiteCredentials,
} from '../types/post';

export function hasAnyCredentials(creds?: SiteCredentials): boolean {
  if (!creds) return false;
  return Boolean(
    creds.username?.trim() ||
      creds.userId?.trim() ||
      creds.apiKey?.trim() ||
      creds.authToken?.trim()
  );
}

export function encodeBoardAuthHeader(siteAuth?: BoardAuthMap): string | null {
  if (!siteAuth) return null;
  const cleaned: BoardAuthMap = {};
  for (const [site, creds] of Object.entries(siteAuth)) {
    if (!hasAnyCredentials(creds)) continue;
    cleaned[site as keyof BoardAuthMap] = {
      username: creds?.username?.trim() || undefined,
      userId: creds?.userId?.trim() || undefined,
      apiKey: creds?.apiKey?.trim() || undefined,
      authToken: creds?.authToken?.trim() || undefined,
    };
  }
  if (Object.keys(cleaned).length === 0) return null;

  try {
    const json = JSON.stringify(cleaned);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  } catch {
    return null;
  }
}

export function buildAuthHeaders(
  siteAuth?: BoardAuthMap
): Record<string, string> {
  const encoded = encodeBoardAuthHeader(siteAuth);
  return encoded ? { 'X-Board-Auth': encoded } : {};
}

export function toShardedProxyUrl(
  url: string | null | undefined,
  lane: 'api' | 'image' | 'video' | 'warm',
  shardKey?: string
): string {
  if (!url) return '';
  if (typeof window === 'undefined') return url;
  const proxyPorts = (
    window as {
      __KUROBOORU_PROXY_PORTS__?: {
        api?: number[];
        image?: number[];
        video?: number[];
        warm?: number[];
      };
    }
  ).__KUROBOORU_PROXY_PORTS__;
  const ports =
    lane === 'warm'
      ? proxyPorts?.warm?.length
        ? proxyPorts.warm
        : proxyPorts?.api
      : proxyPorts?.[lane];
  if (!ports || ports.length === 0) return url;
  if (!url.startsWith('/')) return url;

  const key = shardKey || url;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const port = ports[(hash >>> 0) % ports.length];
  return `http://127.0.0.1:${port}${url}`;
}

export function toShardedImageProxyUrl(url?: string | null): string {
  if (!url) return '';
  return url.startsWith('/api/image?') || url.startsWith('/api/local-media?')
    ? toShardedProxyUrl(url, 'image')
    : url;
}

export function toShardedVideoProxyUrl(url?: string | null): string {
  if (!url) return '';
  return url.startsWith('/api/video?') || url.startsWith('/api/local-media?')
    ? toShardedProxyUrl(url, 'video')
    : url;
}

export function toShardedApiProxyUrl(
  pathAndQuery: string,
  shardKey?: string
): string {
  return toShardedProxyUrl(pathAndQuery, 'api', shardKey);
}

export function toShardedWarmProxyUrl(
  pathAndQuery: string,
  shardKey?: string
): string {
  return toShardedProxyUrl(pathAndQuery, 'warm', shardKey);
}

/**
 * Extracts a direct CDN URL for boards that permit no-referrer hotlinking (Danbooru cdn.donmai.us
 * and TBIB tbib.org), letting the browser/WebView load images over native HTTP/2 & HTTP/3 without
 * consuming localhost proxy sockets. Automatically falls back to /api/image on error.
 */
export function resolveDirectCdnImageUrl(proxyUrl?: string | null): string | null {
  if (!proxyUrl || typeof window === 'undefined') return null;
  if (!proxyUrl.startsWith('/api/image?')) return null;

  try {
    const parsed = new URL(proxyUrl, window.location.origin);
    const source = (parsed.searchParams.get('source') || '').toLowerCase();
    const rawUrl = parsed.searchParams.get('url');
    if (!rawUrl) return null;
    const target = new URL(rawUrl);
    const host = target.hostname.toLowerCase();
    if (
      target.protocol === 'https:' &&
      ((source === 'danbooru' && host === 'cdn.donmai.us') ||
        (source === 'tbib' && host === 'tbib.org'))
    ) {
      return rawUrl;
    }
  } catch {
    // Fall back to proxy URL
  }
  return null;
}

// Ref-counted guard: while an active video is cold-loading its first frame, pause
// pumping new background image prefetches and video warmups so playback gets 100% bandwidth.
let activeVideoColdLoads = 0;

export function beginActiveVideoLoad(): () => void {
  activeVideoColdLoads++;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeVideoColdLoads = Math.max(0, activeVideoColdLoads - 1);
    if (activeVideoColdLoads === 0) {
      pumpVideoWarmQueue();
      pumpImagePrefetchQueue();
    }
  };
}

// Client-side image prefetcher (deduplicated, concurrency-limited, low-priority)
const prefetchedUrls = new Set<string>();
const decodedImageRing: HTMLImageElement[] = [];
const MAX_PREFETCHED = 500;
const MAX_DECODED_RING = 48;
const MAX_CONCURRENT_IMAGE_PREFETCH = 6;
let activeImagePrefetches = 0;
const imagePrefetchQueue: string[] = [];

function pumpImagePrefetchQueue(): void {
  if (activeVideoColdLoads > 0) return;
  while (
    activeImagePrefetches < MAX_CONCURRENT_IMAGE_PREFETCH &&
    imagePrefetchQueue.length > 0
  ) {
    // FIFO for upcoming scroll order so the nearest cards finish decoding first
    const nextUrl = imagePrefetchQueue.shift();
    if (!nextUrl) continue;
    activeImagePrefetches++;
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if ('fetchPriority' in img) {
      (img as HTMLImageElement & { fetchPriority: string }).fetchPriority = 'low';
    }
    const finish = () => {
      activeImagePrefetches = Math.max(0, activeImagePrefetches - 1);
      pumpImagePrefetchQueue();
    };
    img.onload = () => {
      // Hold a short-lived reference so WebView keeps decoded bitmap warm until scrolled into view
      decodedImageRing.push(img);
      if (decodedImageRing.length > MAX_DECODED_RING) {
        decodedImageRing.shift();
      }
      finish();
    };
    img.onerror = finish;
    img.src = nextUrl;
  }
}

export function prefetchImageUrl(url?: string | null): void {
  if (!url || typeof window === 'undefined') return;
  const targetUrl = resolveDirectCdnImageUrl(url) || toShardedImageProxyUrl(url);
  if (prefetchedUrls.has(targetUrl)) return;
  if (prefetchedUrls.size >= MAX_PREFETCHED) {
    const first = prefetchedUrls.values().next().value;
    if (first) prefetchedUrls.delete(first);
  }
  prefetchedUrls.add(targetUrl);
  if (imagePrefetchQueue.length >= 60) {
    imagePrefetchQueue.shift();
  }
  imagePrefetchQueue.push(targetUrl);
  pumpImagePrefetchQueue();
}

/**
 * Prefetches preview thumbnails (and warms the first 2 videos) for freshly loaded
 * or speculatively prefetched pages so scrolling into upcoming cards is seamless.
 */
export function prefetchPostsMedia(
  posts: Array<{
    mediaType: 'image' | 'video';
    previewUrl: string;
    thumbUrl: string;
    videoUrl: string | null;
    previewVideoUrl?: string | null;
    source: string;
  }>,
  videoQuality = 'max',
  maxImages = 24,
  preferThumb = false
): void {
  if (typeof window === 'undefined' || posts.length === 0) return;
  let imgCount = 0;
  let vidCount = 0;
  for (const post of posts) {
    if (imgCount < maxImages) {
      const target =
        preferThumb && post.mediaType !== 'video'
          ? post.thumbUrl || post.previewUrl
          : post.previewUrl || post.thumbUrl;
      if (target) {
        prefetchImageUrl(target);
        imgCount++;
      }
    }
    if (vidCount < 2 && post.mediaType === 'video') {
      const vUrl = post.previewVideoUrl || post.videoUrl;
      if (vUrl) {
        const q = post.source === 'rule34video' ? '360p' : videoQuality;
        warmVideoStream(vUrl, false, q);
        vidCount++;
      }
    }
    if (imgCount >= maxImages && vidCount >= 2) break;
  }
}

// Concurrency-limited video pre-warmer for redirects, initial bytes, and available tags.
const warmedVideoUrls = new Set<string>();
const MAX_WARMED_VIDEOS = 140;
const MAX_CONCURRENT_VIDEO_WARMS = 2;
let activeVideoWarms = 0;
const videoWarmQueue: string[] = [];
const activeWarmControllers = new Map<string, AbortController>();
const postTagsListeners = new Set<(data: PostTagsResponse) => void>();

/**
 * Cancels queued image prefetches and in-flight/queued video warms when starting a new search
 * or switching boards so localhost proxy sockets are immediately free for /api/posts.
 */
export function cancelPendingVideoWarms(): void {
  imagePrefetchQueue.length = 0;
  for (const scopedUrl of videoWarmQueue) warmedVideoUrls.delete(scopedUrl);
  videoWarmQueue.length = 0;
  for (const [scopedUrl, controller] of activeWarmControllers.entries()) {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors
    }
    warmedVideoUrls.delete(scopedUrl);
  }
  activeWarmControllers.clear();
}

export function onWarmedPostTags(
  listener: (data: PostTagsResponse) => void
): () => void {
  postTagsListeners.add(listener);
  return () => {
    postTagsListeners.delete(listener);
  };
}

async function handleWarmResponse(res: Response): Promise<boolean> {
  if (!res.ok) return false;
  const data = (await res.json()) as { ready?: boolean; postTags?: PostTagsResponse } | null;
  if (data?.postTags?.tags.length) {
    for (const listener of postTagsListeners) listener(data.postTags);
  }
  return data?.ready === true;
}

function runWarmFetch(
  scopedUrl: string,
  warmUrl: string,
  priority: 'high' | 'low'
): void {
  activeVideoWarms++;
  const controller = new AbortController();
  activeWarmControllers.set(scopedUrl, controller);
  fetch(toShardedWarmProxyUrl(warmUrl, scopedUrl), {
    priority,
    signal: controller.signal,
  } as RequestInit)
    .then(handleWarmResponse)
    .catch(() => false)
    .then((ready) => {
      if (!ready && activeWarmControllers.get(scopedUrl) === controller) {
        warmedVideoUrls.delete(scopedUrl);
      }
    })
    .finally(() => {
      if (activeWarmControllers.get(scopedUrl) === controller) {
        activeWarmControllers.delete(scopedUrl);
      }
      activeVideoWarms = Math.max(0, activeVideoWarms - 1);
      pumpVideoWarmQueue();
    });
}

function pumpVideoWarmQueue(): void {
  if (activeVideoColdLoads > 0) return;
  while (
    activeVideoWarms < MAX_CONCURRENT_VIDEO_WARMS &&
    videoWarmQueue.length > 0
  ) {
    // LIFO so videos near the user's current scroll position warm first instead of stale cards far above
    const scopedUrl = videoWarmQueue.pop();
    if (!scopedUrl) continue;
    const warmUrl = scopedUrl.replace(/^\/api\/video\?/, '/api/video-warm?');
    runWarmFetch(scopedUrl, warmUrl, 'low');
  }
}

export function withVideoQuality(
  videoProxyUrl?: string | null,
  quality = 'max'
): string {
  if (!videoProxyUrl) return '';
  if (!videoProxyUrl.startsWith('/api/video?')) return videoProxyUrl;
  const norm = (quality || 'max').trim().toLowerCase();
  const queryStart = videoProxyUrl.indexOf('?');
  const params = new URLSearchParams(videoProxyUrl.slice(queryStart + 1));
  if (!norm || norm === 'max') {
    params.delete('quality');
  } else {
    params.set('quality', norm);
  }
  return `/api/video?${params.toString()}`;
}

export function warmVideoStream(
  videoProxyUrl?: string | null,
  urgent = false,
  quality = 'max'
): void {
  if (!videoProxyUrl || typeof window === 'undefined') return;
  if (!videoProxyUrl.startsWith('/api/video?')) return;
  const scopedUrl = withVideoQuality(videoProxyUrl, quality);
  const warmUrl = scopedUrl.replace(/^\/api\/video\?/, '/api/video-warm?');

  if (warmedVideoUrls.has(scopedUrl)) {
    if (urgent) {
      const queuedIdx = videoWarmQueue.indexOf(scopedUrl);
      if (queuedIdx >= 0) {
        videoWarmQueue.splice(queuedIdx, 1);
        if (activeVideoColdLoads === 0 && activeVideoWarms < MAX_CONCURRENT_VIDEO_WARMS + 1) {
          runWarmFetch(scopedUrl, warmUrl, 'high');
        } else {
          videoWarmQueue.push(scopedUrl);
        }
      }
    }
    return;
  }

  if (warmedVideoUrls.size >= MAX_WARMED_VIDEOS) {
    const first = warmedVideoUrls.values().next().value;
    if (first) warmedVideoUrls.delete(first);
  }
  warmedVideoUrls.add(scopedUrl);

  if (urgent && activeVideoColdLoads === 0 && activeVideoWarms < MAX_CONCURRENT_VIDEO_WARMS + 1) {
    runWarmFetch(scopedUrl, warmUrl, 'high');
    return;
  }

  if (videoWarmQueue.length >= 12) {
    // Evict the oldest (scrolled-past) entry from the front
    const evicted = videoWarmQueue.shift();
    if (evicted) warmedVideoUrls.delete(evicted);
  }
  // Push onto the top of the LIFO stack so the newest/urgent item warms next
  videoWarmQueue.push(scopedUrl);
  pumpVideoWarmQueue();
}

