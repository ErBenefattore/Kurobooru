import type {
  AppSettings,
  BoardPost,
  BoardSource,
  DownloadedPostEntry,
  FavouriteCollection,
  HistoryEntry,
  NativeDownloadedFileInfo,
  SavedSearch,
  SourceFilter,
  TagSubscription,
} from '../types/post';
import type { FavouritePost } from './favourites';
import { resolveDirectCdnImageUrl } from './authHeader';

export const APP_VERSION = '1.5.2';

const SAVED_SEARCHES_KEY = 'kurobooru_saved_searches_v1';
const RECENT_SEARCHES_KEY = 'kurobooru_recent_searches_v1';
const COLLECTIONS_KEY = 'kurobooru_collections_v1';
const SUBSCRIPTIONS_KEY = 'kurobooru_subscriptions_v1';
const DOWNLOADED_KEY = 'kurobooru_downloaded_v1';
const DOWNLOADED_POSTS_KEY = 'kurobooru_downloaded_posts_v1';
const HISTORY_KEY = 'kurobooru_history_v1';
const POOL_PROGRESS_KEY = 'kurobooru_pool_progress_v1';

const MAX_SAVED_SEARCHES = 60;
const MAX_RECENT_SEARCHES = 20;
const MAX_COLLECTIONS = 60;
const MAX_SUBSCRIPTIONS = 80;
const MAX_DOWNLOADED = 5000;
export const MAX_HISTORY = 350;

export function loadSavedSearches(): SavedSearch[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedSearch =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.query === 'string' &&
          typeof item.source === 'string'
      )
      .slice(0, MAX_SAVED_SEARCHES);
  } catch {
    return [];
  }
}

export function saveSavedSearches(items: SavedSearch[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SAVED_SEARCHES_KEY,
      JSON.stringify(items.slice(0, MAX_SAVED_SEARCHES))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function toggleSavedSearch(
  items: SavedSearch[],
  query: string,
  source: SourceFilter
): SavedSearch[] {
  const trimmed = query.trim();
  if (!trimmed) return items;
  const existing = items.find(
    (s) => s.query.toLowerCase() === trimmed.toLowerCase() && s.source === source
  );
  if (existing) {
    return items.filter((s) => s.id !== existing.id);
  }
  const entry: SavedSearch = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    query: trimmed,
    source,
    createdAt: Date.now(),
  };
  return [entry, ...items].slice(0, MAX_SAVED_SEARCHES);
}

export function loadRecentSearches(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

export function saveRecentSearches(items: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      RECENT_SEARCHES_KEY,
      JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function recordRecentSearch(items: string[], query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return items;
  const filtered = items.filter((q) => q.toLowerCase() !== trimmed.toLowerCase());
  return [trimmed, ...filtered].slice(0, MAX_RECENT_SEARCHES);
}

export function removeRecentSearch(items: string[], query: string): string[] {
  return items.filter((q) => q !== query);
}

export function loadCollections(): FavouriteCollection[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(COLLECTIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is FavouriteCollection =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.name === 'string'
      )
      .slice(0, MAX_COLLECTIONS);
  } catch {
    return [];
  }
}

export function saveCollections(items: FavouriteCollection[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      COLLECTIONS_KEY,
      JSON.stringify(items.slice(0, MAX_COLLECTIONS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function createCollection(
  items: FavouriteCollection[],
  name: string,
  smartQuery?: string,
  smartSource?: SourceFilter
): FavouriteCollection[] {
  const trimmed = name.trim().slice(0, 32);
  if (!trimmed) return items;
  if (items.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
    return items;
  }
  const cleanSmart = smartQuery?.trim();
  const entry: FavouriteCollection = {
    id: `col_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    createdAt: Date.now(),
    ...(cleanSmart
      ? {
          smartQuery: cleanSmart.slice(0, 160),
          smartSource: smartSource && smartSource !== 'all' ? smartSource : undefined,
        }
      : {}),
  };
  return [...items, entry].slice(0, MAX_COLLECTIONS);
}

export function deleteCollection(
  items: FavouriteCollection[],
  id: string
): FavouriteCollection[] {
  return items.filter((c) => c.id !== id);
}

export function loadSubscriptions(): TagSubscription[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SUBSCRIPTIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is TagSubscription =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.tag === 'string'
      )
      .slice(0, MAX_SUBSCRIPTIONS);
  } catch {
    return [];
  }
}

export function saveSubscriptions(items: TagSubscription[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SUBSCRIPTIONS_KEY,
      JSON.stringify(items.slice(0, MAX_SUBSCRIPTIONS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function toggleSubscription(
  items: TagSubscription[],
  rawTag: string
): TagSubscription[] {
  const trimmed = rawTag.trim();
  if (!trimmed) return items;
  const existing = items.find(
    (s) => s.tag.toLowerCase() === trimmed.toLowerCase()
  );
  if (existing) {
    return items.filter((s) => s.id !== existing.id);
  }
  const entry: TagSubscription = {
    id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tag: trimmed,
    createdAt: Date.now(),
  };
  return [entry, ...items].slice(0, MAX_SUBSCRIPTIONS);
}

export function removeSubscription(
  items: TagSubscription[],
  id: string
): TagSubscription[] {
  return items.filter((s) => s.id !== id);
}

// ── Browsing History & Seen Tracking ──

function compactPostForHistory(post: BoardPost): BoardPost {
  return {
    uid: post.uid,
    id: post.id,
    source: post.source,
    mediaType: post.mediaType,
    title: post.title,
    author: post.author,
    tags: Array.isArray(post.tags) ? post.tags.slice(0, 35) : [],
    categorizedTags: post.categorizedTags
      ? {
          artists: post.categorizedTags.artists.slice(0, 5),
          copyrights: post.categorizedTags.copyrights.slice(0, 5),
          characters: post.categorizedTags.characters.slice(0, 6),
          general: post.categorizedTags.general.slice(0, 18),
          meta: post.categorizedTags.meta.slice(0, 5),
        }
      : undefined,
    tagsLoaded: post.tagsLoaded,
    isAnimatedGif: post.isAnimatedGif,
    previewUrl: post.previewUrl,
    fullUrl: post.fullUrl,
    thumbUrl: post.thumbUrl,
    videoUrl: post.videoUrl,
    previewVideoUrl: post.previewVideoUrl,
    postUrl: post.postUrl,
    width: post.width,
    height: post.height,
    score: post.score,
    rating: post.rating,
    parentId: post.parentId,
    hasChildren: post.hasChildren,
    poolIds: post.poolIds,
    md5: post.md5,
  };
}

export function loadHistory(): HistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is HistoryEntry =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.viewedAt === 'number' &&
          Boolean(item.post) &&
          typeof item.post.uid === 'string' &&
          typeof item.post.source === 'string'
      )
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

export function saveHistory(entries: HistoryEntry[]): void {
  if (typeof window === 'undefined') return;
  const compacted = entries.slice(0, MAX_HISTORY).map((e) => ({
    viewedAt: e.viewedAt,
    post: compactPostForHistory(e.post),
  }));
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(compacted));
  } catch {
    // Trim gracefully if localStorage is tight
    let limit = Math.floor(compacted.length * 0.7);
    while (limit > 0) {
      try {
        window.localStorage.setItem(
          HISTORY_KEY,
          JSON.stringify(compacted.slice(0, limit))
        );
        return;
      } catch {
        limit = Math.floor(limit * 0.7);
      }
    }
  }
}

export function recordHistoryEntry(
  entries: HistoryEntry[],
  post: BoardPost,
  now = Date.now()
): HistoryEntry[] {
  const filtered = entries.filter((e) => e.post.uid !== post.uid);
  return [{ post: compactPostForHistory(post), viewedAt: now }, ...filtered].slice(
    0,
    MAX_HISTORY
  );
}

export function removeHistoryEntry(
  entries: HistoryEntry[],
  uid: string
): HistoryEntry[] {
  return entries.filter((e) => e.post.uid !== uid);
}

// ── Pool Reader Progress ──

export function loadPoolProgress(poolKey: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(POOL_PROGRESS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Record<string, number>;
    const val = parsed?.[poolKey];
    return typeof val === 'number' && val >= 0 ? Math.floor(val) : 0;
  } catch {
    return 0;
  }
}

export function savePoolProgress(poolKey: string, pageIndex: number): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(POOL_PROGRESS_KEY);
    const parsed: Record<string, number> = raw ? JSON.parse(raw) : {};
    parsed[poolKey] = Math.max(0, Math.floor(pageIndex));
    const entries = Object.entries(parsed).slice(-200);
    window.localStorage.setItem(
      POOL_PROGRESS_KEY,
      JSON.stringify(Object.fromEntries(entries))
    );
  } catch {
    // Ignore storage errors
  }
}

export interface KurobooruBackupPayload {
  version: number;
  exportedAt: string;
  settings?: Partial<AppSettings>;
  favourites?: FavouritePost[];
  collections?: FavouriteCollection[];
  savedSearches?: SavedSearch[];
  recentSearches?: string[];
  subscriptions?: TagSubscription[];
  history?: HistoryEntry[];
  downloadedPosts?: DownloadedPostEntry[];
}

export function buildBackupPayload(data: {
  settings: AppSettings;
  favourites: FavouritePost[];
  collections: FavouriteCollection[];
  savedSearches: SavedSearch[];
  recentSearches: string[];
  subscriptions?: TagSubscription[];
  history?: HistoryEntry[];
  downloadedPosts?: DownloadedPostEntry[];
}): KurobooruBackupPayload {
  return {
    version: 3,
    exportedAt: new Date().toISOString(),
    ...data,
  };
}

export function parseBackupPayload(rawJson: string): KurobooruBackupPayload | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    if (
      !('settings' in parsed) &&
      !('favourites' in parsed) &&
      !('collections' in parsed) &&
      !('savedSearches' in parsed) &&
      !('history' in parsed)
    ) {
      return null;
    }
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      exportedAt:
        typeof parsed.exportedAt === 'string'
          ? parsed.exportedAt
          : new Date().toISOString(),
      settings:
        parsed.settings && typeof parsed.settings === 'object'
          ? (parsed.settings as Partial<AppSettings>)
          : undefined,
      favourites: Array.isArray(parsed.favourites)
        ? (parsed.favourites as FavouritePost[])
        : undefined,
      collections: Array.isArray(parsed.collections)
        ? (parsed.collections as FavouriteCollection[])
        : undefined,
      savedSearches: Array.isArray(parsed.savedSearches)
        ? (parsed.savedSearches as SavedSearch[])
        : undefined,
      recentSearches: Array.isArray(parsed.recentSearches)
        ? (parsed.recentSearches as string[])
        : undefined,
      subscriptions: Array.isArray(parsed.subscriptions)
        ? (parsed.subscriptions as TagSubscription[])
        : undefined,
      history: Array.isArray(parsed.history)
        ? (parsed.history as HistoryEntry[])
        : undefined,
      downloadedPosts: Array.isArray(parsed.downloadedPosts)
        ? (parsed.downloadedPosts as DownloadedPostEntry[])
        : undefined,
    };
  } catch {
    return null;
  }
}

export function triggerJsonDownload(filename: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface GithubReleaseUpdate {
  version: string;
  title: string;
  notes: string;
  htmlUrl: string;
  apkUrl: string | null;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export async function checkLatestGithubRelease(
  currentVersion = APP_VERSION
): Promise<GithubReleaseUpdate | null> {
  try {
    const res = await fetch(
      'https://api.github.com/repos/ErBenefattore/Kurobooru/releases/latest',
      {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    const tag = (data.tag_name || '').trim();
    if (!tag || compareSemver(tag, currentVersion) <= 0) {
      return null;
    }
    const apkAsset = Array.isArray(data.assets)
      ? data.assets.find((a) => a.name?.toLowerCase().endsWith('.apk'))
      : undefined;
    return {
      version: tag,
      title: data.name || tag,
      notes: data.body || '',
      htmlUrl:
        data.html_url ||
        `https://github.com/ErBenefattore/Kurobooru/releases/tag/${tag}`,
      apkUrl: apkAsset?.browser_download_url || null,
    };
  } catch {
    return null;
  }
}

function buildCleanMediaFilename(post: BoardPost): string {
  const rawUrl = post.mediaType === 'video' ? post.videoUrl || post.fullUrl : post.fullUrl;
  let ext = post.mediaType === 'video' ? 'mp4' : 'jpg';
  try {
    const u = new URL(rawUrl, 'http://localhost');
    const inner = u.searchParams.get('url') || u.pathname;
    const m = inner.match(/\.([a-zA-Z0-9]{2,5})(?:$|\?)/);
    if (m) ext = m[1].toLowerCase();
  } catch {
    // Use default ext
  }
  const safeAuthor = (post.author || 'unknown')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return `${post.source}_${post.id}_${safeAuthor || 'art'}.${ext}`;
}

export function loadDownloadedMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DOWNLOADED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveDownloadedMap(map: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(map).slice(-MAX_DOWNLOADED);
    window.localStorage.setItem(
      DOWNLOADED_KEY,
      JSON.stringify(Object.fromEntries(entries))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function removeDownloadedPostMedia(filename: string): void {
  if (typeof window !== 'undefined' && window.KurobooruNative?.removeMedia) {
    window.KurobooruNative.removeMedia(filename);
  }
}

// ── In-App Offline Downloads Vault ──

const VALID_BOARD_SOURCES_SET = new Set<BoardSource>([
  'danbooru',
  'paheal',
  'rule34',
  'gelbooru',
  'tbib',
  'allthefallen',
  'rule34video',
]);

export function loadDownloadedPosts(): DownloadedPostEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DOWNLOADED_POSTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is DownloadedPostEntry =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.filename === 'string' &&
          typeof item.downloadedAt === 'number' &&
          Boolean(item.post) &&
          typeof item.post.uid === 'string' &&
          typeof item.post.source === 'string'
      )
      .slice(0, MAX_DOWNLOADED);
  } catch {
    return [];
  }
}

export function saveDownloadedPosts(entries: DownloadedPostEntry[]): void {
  if (typeof window === 'undefined') return;
  const compacted = entries.slice(0, MAX_DOWNLOADED).map((entry) => ({
    ...entry,
    post: compactPostForHistory(entry.post),
  }));
  try {
    window.localStorage.setItem(DOWNLOADED_POSTS_KEY, JSON.stringify(compacted));
  } catch {
    let limit = Math.floor(compacted.length * 0.8);
    while (limit > 0) {
      try {
        window.localStorage.setItem(
          DOWNLOADED_POSTS_KEY,
          JSON.stringify(compacted.slice(0, limit))
        );
        return;
      } catch {
        limit = Math.floor(limit * 0.75);
      }
    }
  }
}

export function recordDownloadedPost(
  entries: DownloadedPostEntry[],
  post: BoardPost,
  filename: string,
  opts?: { isPrivate?: boolean; sizeBytes?: number; now?: number }
): DownloadedPostEntry[] {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filtered = entries.filter(
    (e) => e.post.uid !== post.uid && e.filename !== safeName
  );
  const nextEntry: DownloadedPostEntry = {
    post: compactPostForHistory(post),
    filename: safeName,
    downloadedAt: opts?.now ?? Date.now(),
    sizeBytes: opts?.sizeBytes,
    isPrivate: opts?.isPrivate,
  };
  return [nextEntry, ...filtered].slice(0, MAX_DOWNLOADED);
}

export function removeDownloadedPostEntry(
  entries: DownloadedPostEntry[],
  uidOrFilename: string
): DownloadedPostEntry[] {
  return entries.filter(
    (e) => e.post.uid !== uidOrFilename && e.filename !== uidOrFilename
  );
}

export function listNativeDownloadedFiles(): NativeDownloadedFileInfo[] {
  if (
    typeof window === 'undefined' ||
    typeof window.KurobooruNative?.listDownloadedMediaJson !== 'function'
  ) {
    return [];
  }
  try {
    const raw = window.KurobooruNative.listDownloadedMediaJson();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is NativeDownloadedFileInfo =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.filename === 'string' &&
        item.filename.length > 0
    );
  } catch {
    return [];
  }
}

export function buildLocalMediaUrl(filename: string): string {
  return `/api/local-media?file=${encodeURIComponent(filename)}`;
}

function parseFilenameToFallbackPost(
  file: NativeDownloadedFileInfo,
  localUrl: string
): BoardPost {
  const baseName = file.filename.replace(/\.[^.]+$/, '');
  const parts = baseName.split('_');
  const rawSrc = (parts[0] || '').toLowerCase() as BoardSource;
  const source: BoardSource = VALID_BOARD_SOURCES_SET.has(rawSrc)
    ? rawSrc
    : 'danbooru';
  const id = parts[1] && /^\d+$/.test(parts[1]) ? parts[1] : baseName;
  const authorRaw = parts.length >= 3 ? parts.slice(2).join(' ') : null;
  const author =
    authorRaw && authorRaw !== 'art' && authorRaw !== 'unknown'
      ? authorRaw
      : null;
  const isVideo =
    file.mimeType.startsWith('video/') ||
    /\.(mp4|webm|m4v|mov)$/i.test(file.filename);
  const isGif =
    file.mimeType === 'image/gif' || /\.gif$/i.test(file.filename);

  return {
    uid: VALID_BOARD_SOURCES_SET.has(rawSrc) && /^\d+$/.test(id)
      ? `${source}:${id}`
      : `local:${file.filename}`,
    id,
    source,
    mediaType: isVideo ? 'video' : 'image',
    title: author ? `${author} #${id}` : file.filename,
    author,
    tags: author ? [author.replace(/\s+/g, '_')] : [],
    tagsLoaded: true,
    isAnimatedGif: isGif,
    previewUrl: isVideo ? '' : localUrl,
    fullUrl: localUrl,
    thumbUrl: isVideo ? '' : localUrl,
    videoUrl: isVideo ? localUrl : null,
    previewVideoUrl: isVideo ? localUrl : null,
    postUrl: localUrl,
    width: null,
    height: null,
    score: null,
    rating: null,
  };
}

export interface OfflineVaultPost extends BoardPost {
  vaultFilename: string;
  vaultDownloadedAt: number;
  vaultSizeBytes: number;
  vaultIsPrivate: boolean;
}

/**
 * Merges persisted downloaded post metadata with on-device scanned files (both public and .nomedia private)
 * and rewrites media URLs on Android to /api/local-media?file=... for 100% offline browsing and playback.
 */
export function buildOfflineVaultPosts(
  savedEntries: DownloadedPostEntry[],
  nativeFiles: NativeDownloadedFileInfo[],
  isAndroid: boolean
): OfflineVaultPost[] {
  const byFilename = new Map<string, DownloadedPostEntry>();
  for (const entry of savedEntries) {
    byFilename.set(entry.filename, entry);
  }

  const results: OfflineVaultPost[] = [];
  const usedFilenames = new Set<string>();

  if (isAndroid && nativeFiles.length > 0) {
    for (const nf of nativeFiles) {
      usedFilenames.add(nf.filename);
      const localUrl = buildLocalMediaUrl(nf.filename);
      const meta = byFilename.get(nf.filename);
      if (meta) {
        const isVideo =
          meta.post.mediaType === 'video' || nf.mimeType.startsWith('video/');
        results.push({
          ...meta.post,
          mediaType: isVideo ? 'video' : 'image',
          previewUrl: isVideo ? meta.post.previewUrl : localUrl,
          fullUrl: localUrl,
          thumbUrl: isVideo ? meta.post.thumbUrl : localUrl,
          videoUrl: isVideo ? localUrl : null,
          previewVideoUrl: isVideo ? localUrl : null,
          vaultFilename: nf.filename,
          vaultDownloadedAt: meta.downloadedAt || nf.modifiedAt,
          vaultSizeBytes: nf.sizeBytes || meta.sizeBytes || 0,
          vaultIsPrivate: nf.isPrivate,
        });
      } else {
        const fallback = parseFilenameToFallbackPost(nf, localUrl);
        results.push({
          ...fallback,
          vaultFilename: nf.filename,
          vaultDownloadedAt: nf.modifiedAt,
          vaultSizeBytes: nf.sizeBytes || 0,
          vaultIsPrivate: nf.isPrivate,
        });
      }
    }
  }

  // Include saved metadata entries (e.g. desktop/web browser or just-triggered download still writing)
  for (const entry of savedEntries) {
    if (usedFilenames.has(entry.filename)) continue;
    const localUrl = isAndroid ? buildLocalMediaUrl(entry.filename) : null;
    const isVideo = entry.post.mediaType === 'video';
    results.push({
      ...entry.post,
      previewUrl: localUrl && !isVideo ? localUrl : entry.post.previewUrl,
      fullUrl: localUrl || entry.post.fullUrl,
      thumbUrl: localUrl && !isVideo ? localUrl : entry.post.thumbUrl,
      videoUrl: isVideo ? localUrl || entry.post.videoUrl : null,
      previewVideoUrl: isVideo ? localUrl || entry.post.previewVideoUrl : null,
      vaultFilename: entry.filename,
      vaultDownloadedAt: entry.downloadedAt,
      vaultSizeBytes: entry.sizeBytes || 0,
      vaultIsPrivate: Boolean(entry.isPrivate),
    });
  }

  results.sort((a, b) => b.vaultDownloadedAt - a.vaultDownloadedAt);
  return results;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function downloadPostMedia(
  post: BoardPost,
  hideFromGallery = false
): Promise<string> {
  const filename = buildCleanMediaFilename(post);
  const rawMediaUrl =
    post.mediaType === 'video' ? post.videoUrl || post.fullUrl : post.fullUrl;
  const resolvedUrl = resolveDirectCdnImageUrl(rawMediaUrl) || rawMediaUrl;
  const mimeType =
    post.mediaType === 'video'
      ? 'video/mp4'
      : filename.endsWith('.png')
        ? 'image/png'
        : filename.endsWith('.gif')
          ? 'image/gif'
          : filename.endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg';

  if (typeof window !== 'undefined' && window.KurobooruNative?.saveMedia) {
    if (hideFromGallery && window.KurobooruNative.saveMediaPrivate) {
      window.KurobooruNative.saveMediaPrivate(rawMediaUrl, filename, mimeType);
    } else {
      window.KurobooruNative.saveMedia(rawMediaUrl, filename, mimeType);
    }
    return filename;
  }

  try {
    const a = document.createElement('a');
    a.href = resolvedUrl;
    a.download = filename;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    // Ignore anchor download errors
  }
  return filename;
}

export async function sharePostMedia(post: BoardPost): Promise<string> {
  if (typeof window !== 'undefined' && window.KurobooruNative?.shareLink) {
    window.KurobooruNative.shareLink(post.title, post.postUrl);
    return 'Opening share sheet…';
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: post.title, url: post.postUrl });
      return 'Shared';
    } catch {
      return 'Share cancelled';
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(post.postUrl);
      return 'Link copied';
    } catch {
      return 'Unable to copy link';
    }
  }
  return 'Share unavailable';
}
