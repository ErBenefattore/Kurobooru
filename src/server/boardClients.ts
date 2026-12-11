type FetchFn = typeof globalThis.fetch;
let upstreamFetchImpl: FetchFn = (input, init) => globalThis.fetch(input, init);

export function setUpstreamFetch(fn: FetchFn): void {
  upstreamFetchImpl = fn;
}

function upstreamFetch(
  input: Parameters<FetchFn>[0],
  init?: Parameters<FetchFn>[1]
): ReturnType<FetchFn> {
  return upstreamFetchImpl(input, init);
}

function readEnv(key: string): string {
  if (typeof process === 'undefined' || !process.env) return '';
  return process.env[key] || '';
}

function hashShortHex(input: string, len = 16): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  const hex =
    ((h1 >>> 0).toString(16).padStart(8, '0') +
      (h2 >>> 0).toString(16).padStart(8, '0'));
  return hex.slice(0, len);
}

function encodeBase64Utf8(str: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

import type {
  AuthStatusResponse,
  BoardAuthMap,
  BoardPost,
  BoardSource,
  CategorizedTags,
  LinkCheckResult,
  MediaFilter,
  PoolDetailsResponse,
  PostFamilyResponse,
  PostsResponse,
  PostTagsResponse,
  RatingFilterSettings,
  SiteCredentials,
  SortOrder,
  SourceFilter,
  SourceStatus,
  TagSuggestionsResponse,
  TagWikiResponse,
  VideoQualitiesResponse,
} from '../types/post';
import {
  ALL_RATINGS_ENABLED,
  filterAiPosts,
  filterPostsByExcludedTags,
  filterPostsByIncludedTags,
  filterPostsByRatings,
  interleavePosts,
  mergeAndSortTagSuggestions,
  mixBoardPostsOrganic,
  parseTagQuery,
  serializeRatingFilter,
} from '../utils/tagQuery';
import {
  categorizeTagsFromTypeMap,
  classifyFlatTags,
  cleanDanbooruWikiText,
  decomposeBooruQualifiedTag,
  deriveBooruHighResCandidates,
  deriveBooruVideoCandidates,
  extractRule34VideoQualities,
  isAllowedMediaUrl,
  matchesMediaFilter,
  mp4NeedsTailMoov,
  normalizeKeyPairCredentials,
  normalizeRule34VideoTagKey,
  parseAllTheFallenAutocompleteJson,
  parseAllTheFallenPostsJson,
  parseBooruTagTypesXmlToMap,
  parseDanbooruAutocompleteJson,
  parseDanbooruPostsJson,
  parseDanbooruTagTypesJson,
  parseGelbooruAutocompleteJson,
  parseGelbooruJson,
  parsePahealAutocompleteJson,
  parsePahealXml,
  parseRule34AutocompleteJson,
  parseRule34VideoAutocompleteJson,
  parseRule34VideoDetailTags,
  parseRule34VideoListHtml,
  parseRule34XxxJson,
  parseTbibAutocompleteJson,
  parseTbibTagListHtml,
  parseTbibTagsXml,
  parseTbibXml,
  pickQualityVariant,
  type ParsedVideoQuality,
  type RawTagSuggestion,
} from './urlSafety';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DANBOORU_UA = 'Kurobooru/1.0 (multi-board browser)';

export const REFERER_BY_SOURCE: Record<BoardSource, string> = {
  danbooru: 'https://danbooru.donmai.us/',
  paheal: 'https://rule34.paheal.net/',
  rule34: 'https://rule34.xxx/',
  gelbooru: 'https://gelbooru.com/',
  tbib: 'https://tbib.org/',
  allthefallen: 'https://booru.allthefallen.moe/',
  rule34video: 'https://rule34video.com/',
};

// ── Server + Client Credential Resolution (never logs or exposes secret values) ──

function getServerDanbooruCreds(): { username: string; apiKey: string } | null {
  const username = (
    readEnv('DANBOORU_USERNAME') ||
    readEnv('DANBOORU_LOGIN') ||
    ''
  ).trim();
  const apiKey = readEnv('DANBOORU_API_KEY').trim();
  return username && apiKey ? { username, apiKey } : null;
}

function getServerPahealCreds(): { username?: string; authToken?: string } | null {
  const username = readEnv('PAHEAL_USERNAME').trim() || undefined;
  const authToken = (
    readEnv('PAHEAL_AUTH_TOKEN') ||
    readEnv('PAHEAL_COOKIE') ||
    ''
  ).trim() || undefined;
  return username || authToken ? { username, authToken } : null;
}

function getServerRule34Creds(): { apiKey: string; userId: string } | null {
  const rawKey =
    readEnv('RULE34_API_KEY') ||
    readEnv('R34_API_KEY') ||
    readEnv('RULE34_KEY') ||
    readEnv('RULE34_CREDENTIALS') ||
    '';
  const rawUser =
    readEnv('RULE34_USER_ID') ||
    readEnv('R34_USER_ID') ||
    readEnv('RULE34_UID') ||
    readEnv('RULE34_USER') ||
    '';
  return normalizeKeyPairCredentials(rawKey, rawUser);
}

function getServerGelbooruCreds(): { apiKey: string; userId: string } | null {
  const rawKey =
    readEnv('GELBOORU_API_KEY') ||
    readEnv('GELBOORU_KEY') ||
    readEnv('GELBOORU_CREDENTIALS') ||
    '';
  const rawUser =
    readEnv('GELBOORU_USER_ID') ||
    readEnv('GELBOORU_UID') ||
    readEnv('GELBOORU_USER') ||
    '';
  return normalizeKeyPairCredentials(rawKey, rawUser);
}

function getServerTbibCreds(): {
  apiKey?: string;
  userId?: string;
  authToken?: string;
} | null {
  const pair = normalizeKeyPairCredentials(
    readEnv('TBIB_API_KEY') || readEnv('TBIB_KEY') || readEnv('TBIB_CREDENTIALS'),
    readEnv('TBIB_USER_ID') || readEnv('TBIB_UID') || readEnv('TBIB_USER')
  );
  const authToken = (
    readEnv('TBIB_COOKIE') ||
    readEnv('TBIB_AUTH_TOKEN') ||
    ''
  ).trim() || undefined;
  if (!pair && !authToken) return null;
  return { apiKey: pair?.apiKey, userId: pair?.userId, authToken };
}

function getServerAllTheFallenCreds(): {
  username?: string;
  apiKey?: string;
  authToken?: string;
} | null {
  const username = (
    readEnv('ATF_USERNAME') ||
    readEnv('ALLTHEFALLEN_USERNAME') ||
    readEnv('ATF_LOGIN') ||
    ''
  ).trim() || undefined;
  const apiKey = (
    readEnv('ATF_API_KEY') ||
    readEnv('ALLTHEFALLEN_API_KEY') ||
    ''
  ).trim() || undefined;
  const authToken = (
    readEnv('ATF_COOKIE') ||
    readEnv('ALLTHEFALLEN_COOKIE') ||
    readEnv('ATF_AUTH_TOKEN') ||
    ''
  ).trim() || undefined;
  return (username && apiKey) || authToken
    ? { username, apiKey, authToken }
    : null;
}

function getServerRule34VideoCreds(): { username?: string; authToken?: string } | null {
  const username = readEnv('RULE34VIDEO_USERNAME').trim() || undefined;
  const authToken = (
    readEnv('RULE34VIDEO_AUTH_TOKEN') ||
    readEnv('RULE34VIDEO_COOKIE') ||
    ''
  ).trim() || undefined;
  return username || authToken ? { username, authToken } : null;
}

export function getServerAuthStatus(): AuthStatusResponse {
  return {
    serverConfigured: {
      danbooru: Boolean(getServerDanbooruCreds()),
      paheal: Boolean(getServerPahealCreds()),
      rule34: Boolean(getServerRule34Creds()),
      gelbooru: Boolean(getServerGelbooruCreds()),
      tbib: Boolean(getServerTbibCreds()),
      allthefallen: Boolean(getServerAllTheFallenCreds()),
      rule34video: Boolean(getServerRule34VideoCreds()),
    },
  };
}

function resolveDanbooruAuth(
  client?: SiteCredentials
): { username: string; apiKey: string } | null {
  const cUser = client?.username?.trim() || client?.userId?.trim() || '';
  const cKey = client?.apiKey?.trim() || client?.authToken?.trim() || '';
  if (cUser && cKey) return { username: cUser, apiKey: cKey };
  return getServerDanbooruCreds();
}

function resolvePahealAuth(
  client?: SiteCredentials
): { username?: string; authToken?: string } | null {
  const cUser = client?.username?.trim() || client?.userId?.trim() || undefined;
  const cToken = client?.authToken?.trim() || client?.apiKey?.trim() || undefined;
  if (cUser || cToken) return { username: cUser, authToken: cToken };
  return getServerPahealCreds();
}

function resolveRule34Auth(
  client?: SiteCredentials
): { apiKey: string; userId: string } | null {
  const fromClient = normalizeKeyPairCredentials(
    client?.apiKey || client?.authToken,
    client?.userId || client?.username
  );
  if (fromClient) return fromClient;
  return getServerRule34Creds();
}

function resolveGelbooruAuth(
  client?: SiteCredentials
): { apiKey: string; userId: string } | null {
  const fromClient = normalizeKeyPairCredentials(
    client?.apiKey || client?.authToken,
    client?.userId || client?.username
  );
  if (fromClient) return fromClient;
  return getServerGelbooruCreds();
}

function resolveTbibAuth(client?: SiteCredentials): {
  apiKey?: string;
  userId?: string;
  authToken?: string;
} | null {
  const pair = normalizeKeyPairCredentials(
    client?.apiKey,
    client?.userId || client?.username
  );
  const authToken = client?.authToken?.trim() || undefined;
  if (pair || authToken) {
    return { apiKey: pair?.apiKey, userId: pair?.userId, authToken };
  }
  return getServerTbibCreds();
}

let lastKnownAtfCreds: {
  username?: string;
  apiKey?: string;
  authToken?: string;
} | null = null;

function resolveAllTheFallenAuth(client?: SiteCredentials): {
  username?: string;
  apiKey?: string;
  authToken?: string;
} | null {
  const username = client?.username?.trim() || client?.userId?.trim() || undefined;
  const apiKey = client?.apiKey?.trim() || undefined;
  const authToken = client?.authToken?.trim() || undefined;
  if ((username && apiKey) || authToken) {
    lastKnownAtfCreds = { username, apiKey, authToken };
    return lastKnownAtfCreds;
  }
  return getServerAllTheFallenCreds() || lastKnownAtfCreds;
}

function resolveRule34VideoAuth(
  client?: SiteCredentials
): { username?: string; authToken?: string } | null {
  const cUser = client?.username?.trim() || undefined;
  const cToken = client?.authToken?.trim() || client?.apiKey?.trim() || undefined;
  if (cUser || cToken) return { username: cUser, authToken: cToken };
  return getServerRule34VideoCreds();
}

function authFingerprint(auth?: BoardAuthMap): string {
  if (!auth) return 'anon';
  const keys = Object.keys(auth).sort();
  if (keys.length === 0) return 'anon';
  const hash = hashShortHex(JSON.stringify(auth), 12);
  return `auth:${hash}`;
}

function sanitizeCookieHeader(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/[\r\n]/g, '')
    .trim()
    .replace(/^cookie\s*:\s*/i, '')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.includes('=') ? cleaned : `shm_session=${cleaned}`;
}

// ── Caches (Resolved URLs, Posts, Tags, Post Detail Tags, Image Byte LRU) ──

const resolvedMediaCache = new Map<string, { url: string; expiresAt: number }>();
const MAX_RESOLVED_CACHE = 1500;
const RESOLVED_MEDIA_TTL_MS = 10 * 60 * 1000;

function getResolvedCache(key: string): string | undefined {
  const hit = resolvedMediaCache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    resolvedMediaCache.delete(key);
    return undefined;
  }
  return hit.url;
}

function setResolvedCache(key: string, url: string): void {
  if (resolvedMediaCache.size >= MAX_RESOLVED_CACHE) {
    const firstKey = resolvedMediaCache.keys().next().value;
    if (firstKey !== undefined) resolvedMediaCache.delete(firstKey);
  }
  resolvedMediaCache.set(key, {
    url,
    expiresAt: Date.now() + RESOLVED_MEDIA_TTL_MS,
  });
}

interface CachedPosts {
  expiresAt: number;
  data: PostsResponse;
}
const postsCache = new Map<string, CachedPosts>();
const POSTS_CACHE_TTL_MS = 180_000;
const MAX_POSTS_CACHE = 160;

interface CachedTags {
  expiresAt: number;
  data: TagSuggestionsResponse;
}
const tagsCache = new Map<string, CachedTags>();
const TAGS_CACHE_TTL_MS = 120_000;
const MAX_TAGS_CACHE = 300;

interface CachedPostTags {
  expiresAt: number;
  data: PostTagsResponse;
}
const postTagsCache = new Map<string, CachedPostTags>();
const POST_TAGS_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_POST_TAGS_CACHE = 600;

// Global tag-category cache (0=general, 1=artist, 3=copyright, 4=character, 5=meta)
const globalTagTypeCache = new Map<string, { type: number; expiresAt: number }>();
const TAG_TYPE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_TAG_TYPE_CACHE = 20_000;

function getGlobalTagType(tagLower: string): number | undefined {
  const hit = globalTagTypeCache.get(tagLower);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    globalTagTypeCache.delete(tagLower);
    return undefined;
  }
  return hit.type;
}

function setGlobalTagType(tagLower: string, type: number): void {
  if (!tagLower || !Number.isFinite(type)) return;
  if (globalTagTypeCache.size >= MAX_TAG_TYPE_CACHE) {
    const oldest = globalTagTypeCache.keys().next().value;
    if (oldest !== undefined) globalTagTypeCache.delete(oldest);
  }
  globalTagTypeCache.set(tagLower, {
    type,
    expiresAt: Date.now() + TAG_TYPE_CACHE_TTL_MS,
  });
}

const TAG_CATEGORY_TO_CODE: Record<string, number> = {
  general: 0,
  tag: 0,
  artist: 1,
  copyright: 3,
  character: 4,
  meta: 5,
  metadata: 5,
};

async function lookupTagTypesBatch(
  tags: string[],
  maxUncached = 400
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const uncached: string[] = [];
  const seen = new Set<string>();

  for (const raw of tags) {
    const key = raw.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const cached = getGlobalTagType(key);
    if (cached !== undefined) {
      result.set(key, cached);
    } else if (uncached.length < maxUncached) {
      uncached.push(key);
    }
  }

  if (uncached.length === 0) return result;

  // Danbooru tags.json supports up to 100 tags per comma-separated batch without auth
  const CHUNK_SIZE = 100;
  const chunks: string[][] = [];
  for (let i = 0; i < uncached.length; i += CHUNK_SIZE) {
    chunks.push(uncached.slice(i, i + CHUNK_SIZE));
  }

  const batchMaps = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = new URL('https://danbooru.donmai.us/tags.json');
        url.searchParams.set('limit', '100');
        url.searchParams.set('search[name_comma]', chunk.join(','));
        const res = await upstreamFetch(url.toString(), {
          headers: {
            'User-Agent': DANBOORU_UA,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) return new Map<string, number>();
        return parseDanbooruTagTypesJson(await res.json());
      } catch {
        return new Map<string, number>();
      }
    })
  );

  for (const map of batchMaps) {
    for (const [k, v] of map.entries()) {
      result.set(k, v);
      setGlobalTagType(k, v);
    }
  }

  return result;
}

async function lookupRemainingTagTypesForBooru(
  source: 'rule34' | 'gelbooru' | 'tbib',
  missingTags: string[],
  clientAuth?: BoardAuthMap
): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  const uniqueMissing = Array.from(
    new Set(missingTags.map((t) => t.trim().toLowerCase()).filter(Boolean))
  ).slice(0, 30);
  if (uniqueMissing.length === 0) return found;

  // 1. For Gelbooru, s=tag&q=index&names=... supports multi-tag batch lookup
  if (source === 'gelbooru') {
    try {
      const creds = resolveGelbooruAuth(clientAuth?.gelbooru);
      const url = new URL('https://gelbooru.com/index.php');
      url.searchParams.set('page', 'dapi');
      url.searchParams.set('s', 'tag');
      url.searchParams.set('q', 'index');
      url.searchParams.set('limit', '100');
      url.searchParams.set('names', uniqueMissing.join(' '));
      if (creds) {
        url.searchParams.set('api_key', creds.apiKey);
        url.searchParams.set('user_id', creds.userId);
      }
      const res = await upstreamFetch(url.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: REFERER_BY_SOURCE.gelbooru,
          Accept: 'application/xml,text/xml,*/*',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const xmlMap = parseBooruTagTypesXmlToMap(await res.text());
        for (const [k, v] of xmlMap.entries()) {
          if (uniqueMissing.includes(k)) {
            found.set(k, v);
            setGlobalTagType(k, v);
          }
        }
      }
    } catch {
      // Fall through to autocomplete2 fallback
    }
  }

  // 2. For Rule34.xxx (Gelbooru 0.2), s=tag&q=index requires singular `name=` per tag with creds
  if (source === 'rule34') {
    const creds = resolveRule34Auth(clientAuth?.rule34);
    if (creds) {
      const toQuery = uniqueMissing.slice(0, 12);
      const waveSize = 4;
      for (let i = 0; i < toQuery.length; i += waveSize) {
        const wave = toQuery.slice(i, i + waveSize);
        const waveMaps = await Promise.all(
          wave.map(async (tagName) => {
            try {
              const url = new URL('https://api.rule34.xxx/index.php');
              url.searchParams.set('page', 'dapi');
              url.searchParams.set('s', 'tag');
              url.searchParams.set('q', 'index');
              url.searchParams.set('name', tagName);
              url.searchParams.set('api_key', creds.apiKey);
              url.searchParams.set('user_id', creds.userId);

              const res = await upstreamFetch(url.toString(), {
                headers: {
                  'User-Agent': BROWSER_UA,
                  Referer: REFERER_BY_SOURCE.rule34,
                  Accept: 'application/xml,text/xml,*/*',
                },
                signal: AbortSignal.timeout(3500),
              });
              if (!res.ok) return new Map<string, number>();
              return parseBooruTagTypesXmlToMap(await res.text());
            } catch {
              return new Map<string, number>();
            }
          })
        );
        for (const m of waveMaps) {
          for (const [k, v] of m.entries()) {
            found.set(k, v);
            setGlobalTagType(k, v);
          }
        }
      }
    }
  }

  // 2b. For TBIB (Gelbooru 0.2), s=tag&q=index&name=... works without auth
  if (source === 'tbib') {
    const toQuery = uniqueMissing.slice(0, 12);
    const waveSize = 4;
    for (let i = 0; i < toQuery.length; i += waveSize) {
      const wave = toQuery.slice(i, i + waveSize);
      const waveMaps = await Promise.all(
        wave.map(async (tagName) => {
          try {
            const url = new URL('https://tbib.org/index.php');
            url.searchParams.set('page', 'dapi');
            url.searchParams.set('s', 'tag');
            url.searchParams.set('q', 'index');
            url.searchParams.set('name', tagName);

            const res = await upstreamFetch(url.toString(), {
              headers: {
                'User-Agent': BROWSER_UA,
                Referer: REFERER_BY_SOURCE.tbib,
                Accept: 'application/xml,text/xml,*/*',
              },
              signal: AbortSignal.timeout(3500),
            });
            if (!res.ok) return new Map<string, number>();
            return parseBooruTagTypesXmlToMap(await res.text());
          } catch {
            return new Map<string, number>();
          }
        })
      );
      for (const m of waveMaps) {
        for (const [k, v] of m.entries()) {
          found.set(k, v);
          setGlobalTagType(k, v);
        }
      }
    }
  }

  // 3. Fast un-authed Gelbooru autocomplete2 exact-match fallback for any tags still unmapped
  const stillMissing = uniqueMissing
    .filter((tag) => !found.has(tag))
    .slice(0, 12);
  if (stillMissing.length > 0) {
    const autoResults = await Promise.all(
      stillMissing.map(async (tagName) => {
        try {
          const items = await queryGelbooruAutocomplete(tagName);
          const exact = items.find(
            (item) => item.tag.toLowerCase() === tagName
          );
          if (exact?.category && exact.category in TAG_CATEGORY_TO_CODE) {
            return { tagName, code: TAG_CATEGORY_TO_CODE[exact.category] };
          }
          return null;
        } catch {
          return null;
        }
      })
    );
    for (const hit of autoResults) {
      if (hit) {
        found.set(hit.tagName, hit.code);
        setGlobalTagType(hit.tagName, hit.code);
      }
    }
  }

  return found;
}

/**
 * Non-blocking tag category enrichment: applies already-cached tag categories in <1ms
 * and warms uncached tags in the background so /api/posts never stalls waiting on Danbooru.
 */
let deferredTagWarmTimer: ReturnType<typeof setTimeout> | null = null;
const deferredTagWarmSet = new Set<string>();

function scheduleDeferredTagWarm(tags: string[]): void {
  for (const t of tags) {
    if (deferredTagWarmSet.size >= 200) break;
    deferredTagWarmSet.add(t);
  }
  if (deferredTagWarmTimer !== null || deferredTagWarmSet.size === 0) return;
  deferredTagWarmTimer = setTimeout(() => {
    deferredTagWarmTimer = null;
    const batch = Array.from(deferredTagWarmSet).slice(0, 200);
    deferredTagWarmSet.clear();
    if (batch.length > 0) {
      void lookupTagTypesBatch(batch, 200).catch(() => undefined);
    }
  }, 350);
}

function enrichBooruPostsTagCategoriesFast(posts: BoardPost[]): BoardPost[] {
  if (posts.length === 0) return posts;

  const cachedMap = new Map<string, number>();
  const uncachedTags: string[] = [];

  for (const post of posts) {
    for (const tag of post.tags) {
      const key = tag.trim().toLowerCase();
      if (!key) continue;
      if (cachedMap.has(key)) continue;
      const hit = getGlobalTagType(key);
      if (hit !== undefined) {
        cachedMap.set(key, hit);
      } else if (uncachedTags.length < 100) {
        uncachedTags.push(key);
      }
    }
  }

  // Defer background tag-type warmup so it never competes with initial post/image sockets
  if (uncachedTags.length > 0) {
    scheduleDeferredTagWarm(uncachedTags);
  }

  if (cachedMap.size === 0) return posts;

  return posts.map((post) => {
    const categorized = categorizeTagsFromTypeMap(post.tags, cachedMap);
    return {
      ...post,
      categorizedTags: categorized,
      author: categorized.artists[0]
        ? categorized.artists[0].replace(/_/g, ' ')
        : post.author,
    };
  });
}

interface CachedImageBytes {
  buffer: Buffer;
  contentType: string;
  etag: string;
  expiresAt: number;
}
const imageByteCache = new Map<string, CachedImageBytes>();
let imageByteCacheTotal = 0;
const MAX_IMAGE_BYTE_CACHE_TOTAL = 128 * 1024 * 1024; // 128 MB
const MAX_IMAGE_BYTE_CACHE_ENTRIES = 450;
const IMAGE_BYTE_CACHE_TTL_MS = 20 * 60 * 1000;
const LARGE_IMAGE_STREAM_THRESHOLD = 1024 * 1024; // Stream >1MB uncached images immediately
const inFlightImageFetches = new Map<
  string,
  Promise<{ buffer: Buffer; contentType: string; etag: string } | null>
>();

function getCachedImageBytes(
  key: string
): { buffer: Buffer; contentType: string; etag: string } | null {
  const hit = imageByteCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    imageByteCache.delete(key);
    imageByteCacheTotal = Math.max(0, imageByteCacheTotal - hit.buffer.length);
    return null;
  }
  // Refresh LRU order
  imageByteCache.delete(key);
  imageByteCache.set(key, hit);
  return { buffer: hit.buffer, contentType: hit.contentType, etag: hit.etag };
}

function setCachedImageBytes(
  key: string,
  buffer: Buffer,
  contentType: string,
  etag: string
): void {
  // Don't cache giant >6MB files in memory to preserve cache breadth
  if (buffer.length > 6 * 1024 * 1024) return;
  const existing = imageByteCache.get(key);
  if (existing) {
    imageByteCacheTotal = Math.max(
      0,
      imageByteCacheTotal - existing.buffer.length
    );
    imageByteCache.delete(key);
  }
  while (
    imageByteCache.size >= MAX_IMAGE_BYTE_CACHE_ENTRIES ||
    imageByteCacheTotal + buffer.length > MAX_IMAGE_BYTE_CACHE_TOTAL
  ) {
    const oldestKey = imageByteCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = imageByteCache.get(oldestKey);
    if (oldest) {
      imageByteCacheTotal = Math.max(
        0,
        imageByteCacheTotal - oldest.buffer.length
      );
    }
    imageByteCache.delete(oldestKey);
  }
  imageByteCache.set(key, {
    buffer,
    contentType,
    etag,
    expiresAt: Date.now() + IMAGE_BYTE_CACHE_TTL_MS,
  });
  imageByteCacheTotal += buffer.length;
}

// ── Rate Pacing for Rule34.xxx ──

let rule34Queue: Promise<void> = Promise.resolve();
let nextRule34At = 0;

function createAbortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function withRule34Pace<T>(
  minGapMs: number,
  fn: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) throw createAbortError();
  const prev = rule34Queue;
  let release!: () => void;
  const gate = new Promise<void>((res) => {
    release = res;
  });
  rule34Queue = prev.then(() => gate);

  try {
    await prev;
    if (signal?.aborted) throw createAbortError();
    const now = Date.now();
    if (nextRule34At > now) {
      await sleep(Math.min(nextRule34At - now, 2000), signal);
    }
    nextRule34At = Math.max(nextRule34At, Date.now() + minGapMs);
  } finally {
    // Release the dispatch gate before the network round-trip so slow/stalled requests never serialize newer searches
    release();
  }
  if (signal?.aborted) throw createAbortError();
  return fn();
}

let gelbooruQueue: Promise<void> = Promise.resolve();
let nextGelbooruAt = 0;

async function withGelbooruPace<T>(
  minGapMs: number,
  fn: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) throw createAbortError();
  const prev = gelbooruQueue;
  let release!: () => void;
  const gate = new Promise<void>((res) => {
    release = res;
  });
  gelbooruQueue = prev.then(() => gate);

  try {
    await prev;
    if (signal?.aborted) throw createAbortError();
    const now = Date.now();
    if (nextGelbooruAt > now) {
      await sleep(Math.min(nextGelbooruAt - now, 2000), signal);
    }
    nextGelbooruAt = Math.max(nextGelbooruAt, Date.now() + minGapMs);
  } finally {
    // Release the dispatch gate before the network round-trip so slow retries never block newer searches
    release();
  }
  if (signal?.aborted) throw createAbortError();
  return fn();
}

// ── Board Fetchers (with SortOrder + Auth) ──

function hasRatingMetaToken(tokens: Array<{ tag: string }>): boolean {
  return tokens.some((t) => /^rating:/i.test(t.tag));
}

function buildDanbooruRatingMeta(
  ratingFilter?: RatingFilterSettings
): string | null {
  if (!ratingFilter) return null;
  const codes: string[] = [];
  if (ratingFilter.general) codes.push('g');
  if (ratingFilter.sensitive) codes.push('s');
  if (ratingFilter.questionable) codes.push('q');
  if (ratingFilter.explicit) codes.push('e');
  if (codes.length === 0 || codes.length === 4) return null;
  return `rating:${codes.join(',')}`;
}

function buildGelbooruNativeRatingTokens(
  ratingFilter?: RatingFilterSettings
): string[] {
  if (!ratingFilter) return [];
  const { general, sensitive, questionable, explicit } = ratingFilter;
  if (general && sensitive && questionable && explicit) return [];
  if (explicit && !general && !sensitive && !questionable) return ['rating:explicit'];
  if (questionable && !general && !sensitive && !explicit) return ['rating:questionable'];
  if (sensitive && !general && !questionable && !explicit) return ['rating:sensitive'];
  if (general && !sensitive && !questionable && !explicit) return ['rating:general'];
  const tokens: string[] = [];
  if (!general) tokens.push('-rating:general');
  if (!sensitive) tokens.push('-rating:sensitive');
  if (!questionable) tokens.push('-rating:questionable');
  if (!explicit) tokens.push('-rating:explicit');
  return tokens;
}

function buildGelbooruRatingTokens(
  ratingFilter?: RatingFilterSettings
): string[] {
  if (!ratingFilter) return [];
  const { general, sensitive, questionable, explicit } = ratingFilter;
  if (general && sensitive && questionable && explicit) return [];
  // Rule34/TBIB primarily use safe, questionable, explicit
  const tokens: string[] = [];
  const onlyExplicit = explicit && !general && !sensitive && !questionable;
  const onlyQuestionable = questionable && !general && !sensitive && !explicit;
  const onlyGeneral = general && !sensitive && !questionable && !explicit;
  if (onlyExplicit) return ['rating:explicit'];
  if (onlyQuestionable) return ['rating:questionable'];
  if (onlyGeneral) return ['rating:safe'];
  if (!general && !sensitive) tokens.push('-rating:safe');
  if (!questionable) tokens.push('-rating:questionable');
  if (!explicit) tokens.push('-rating:explicit');
  return tokens;
}

const BROAD_BOORU_TAGS = new Set([
  '1girl',
  '1boy',
  'solo',
  '2girls',
  'multiple_girls',
  'breasts',
  'large_breasts',
  'medium_breasts',
  'small_breasts',
  'ass',
  'highres',
  'absurdres',
  'looking_at_viewer',
  'blush',
  'smile',
  'open_mouth',
  'long_hair',
  'short_hair',
  'animated',
  'video',
  'mp4',
  'webm',
  'gif',
  'animated_gif',
  'sound',
  'has_audio',
  'censored',
  'uncensored',
]);

function appendUniqueQueryTokens(
  queryParts: string[],
  existingTokens: Array<{ tag: string; excluded: boolean }>,
  additions: string[]
): void {
  const seen = new Set<string>();
  for (const t of existingTokens) {
    seen.add(t.tag.toLowerCase());
  }
  for (const p of queryParts) {
    seen.add(p.replace(/^-/, '').toLowerCase());
  }
  for (const item of additions) {
    const key = item.replace(/^-/, '').toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      queryParts.push(item);
    }
  }
}

function buildDanbooruMediaMeta(mediaFilter: MediaFilter): string | null {
  if (mediaFilter === 'video') return 'filetype:mp4,webm';
  if (mediaFilter === 'gif') return 'filetype:gif';
  if (mediaFilter === 'image') return '-filetype:mp4,webm,gif';
  return null;
}

function selectPrioritizedDanbooruTokens(
  includedTokens: Array<{ tag: string; excluded: boolean }>,
  count: number
): Array<{ tag: string; excluded: boolean }> {
  if (count <= 0) return [];
  if (includedTokens.length <= count) return includedTokens;

  const scored = includedTokens.map((tok, idx) => {
    const lower = tok.tag.toLowerCase();
    let priority = 10;
    if (/^.+_\([^()]+\)$/.test(lower)) priority += 30;
    if (!BROAD_BOORU_TAGS.has(lower)) priority += 20;
    if (lower.includes(':')) priority -= 15;
    // Slight preference for later/narrower tags when tied
    priority += idx * 0.1;
    return { tok, priority };
  });
  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, count).map((s) => s.tok);
}

function postMatchesDanbooruIncludedToken(
  post: BoardPost,
  reqLower: string,
  postTagSet: ReadonlySet<string>
): boolean {
  if (postTagSet.has(reqLower)) return true;
  if (reqLower === 'video' || reqLower === 'mp4' || reqLower === 'webm') {
    return post.mediaType === 'video';
  }
  if (reqLower === 'gif' || reqLower === 'animated_gif') {
    return Boolean(post.isAnimatedGif);
  }
  if (reqLower === 'animated') {
    return post.mediaType === 'video' || Boolean(post.isAnimatedGif);
  }
  if (reqLower.startsWith('pool:')) {
    const poolId = reqLower.slice(5);
    return Boolean(poolId && post.poolIds?.includes(poolId));
  }
  if (reqLower.startsWith('parent:')) {
    const parentId = reqLower.slice(7);
    return Boolean(parentId && (post.parentId === parentId || post.id === parentId));
  }
  if (
    reqLower.startsWith('rating:') ||
    reqLower.startsWith('order:') ||
    reqLower.startsWith('sort:') ||
    reqLower.startsWith('filetype:') ||
    reqLower.startsWith('file_ext:') ||
    reqLower.startsWith('status:')
  ) {
    return true;
  }
  return false;
}

function applyClientDanbooruSort(posts: BoardPost[], sort: SortOrder): BoardPost[] {
  if (posts.length <= 1) return posts;
  if (sort === 'score' || sort === 'popular' || sort === 'views') {
    return [...posts].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }
  if (sort === 'oldest') {
    return [...posts].sort((a, b) => Number(a.id) - Number(b.id));
  }
  return posts;
}

function mergeUniqueBoardPosts(lists: BoardPost[][], sort: SortOrder): BoardPost[] {
  const combined = interleavePosts(lists);
  if (combined.length <= 1) return combined;
  if (sort === 'recent') {
    return combined.sort((a, b) => Number(b.id) - Number(a.id));
  }
  if (sort === 'oldest') {
    return combined.sort((a, b) => Number(a.id) - Number(b.id));
  }
  if (sort === 'score' || sort === 'popular' || sort === 'views') {
    return combined.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }
  return combined;
}

async function fetchDanbooruPosts(
  rawTags: string,
  page: number,
  sort: SortOrder,
  clientCreds?: SiteCredentials,
  ratingFilter?: RatingFilterSettings,
  mediaFilter: MediaFilter = 'all',
  parentSignal?: AbortSignal
): Promise<BoardPost[]> {
  const tokens = parseTagQuery(rawTags);
  const auth = resolveDanbooruAuth(clientCreds);

  const maxServerTags = auth ? 6 : 2;
  const includedTokens = tokens.filter((t) => !t.excluded);
  const excludedTokens = tokens.filter((t) => t.excluded);

  let orderMeta: string | null = null;
  if (sort === 'score') orderMeta = 'order:score';
  else if (sort === 'popular' || sort === 'views') orderMeta = 'order:favcount';
  else if (sort === 'oldest') orderMeta = 'order:id_asc';
  else if (sort === 'random') orderMeta = 'order:random';

  const ratingMeta = !hasRatingMetaToken(tokens)
    ? buildDanbooruRatingMeta(ratingFilter)
    : null;
  const hasExplicitFiletype = tokens.some((t) =>
    /^(?:filetype|file_ext):/i.test(t.tag)
  );
  const mediaMeta = !hasExplicitFiletype
    ? buildDanbooruMediaMeta(mediaFilter)
    : null;
  const chosenIncluded = includedTokens.slice(0, maxServerTags);
  const serverQueryParts = chosenIncluded.map((t) => t.tag);
  // Danbooru treats rating and filetype as free metatags.
  const sentOrderMeta = Boolean(orderMeta && serverQueryParts.length < maxServerTags);
  if (sentOrderMeta && orderMeta) serverQueryParts.push(orderMeta);
  for (const t of excludedTokens) {
    if (serverQueryParts.length < maxServerTags) serverQueryParts.push(`-${t.tag}`);
  }
  if (mediaMeta) serverQueryParts.push(mediaMeta);
  if (ratingMeta) serverQueryParts.push(ratingMeta);

  const needsClientFiltering =
    chosenIncluded.length < includedTokens.length ||
    (mediaFilter !== 'all' && !mediaMeta) ||
    (!sentOrderMeta && Boolean(orderMeta));
  const fetchLimit = needsClientFiltering ? '100' : '30';

  const headers: Record<string, string> = {
    'User-Agent': DANBOORU_UA,
    Accept: 'application/json',
  };
  if (auth) {
    headers.Authorization = `Basic ${encodeBase64Utf8(
      `${auth.username}:${auth.apiKey}`
    )}`;
  }

  const runDanbooruQuery = async (
    queryParts: string[],
    limitStr: string
  ): Promise<BoardPost[]> => {
    const apiUrl = new URL('https://danbooru.donmai.us/posts.json');
    apiUrl.searchParams.set('limit', limitStr);
    apiUrl.searchParams.set('page', String(page));
    if (queryParts.length > 0) {
      apiUrl.searchParams.set('tags', queryParts.join(' '));
    }

    const { signal, cleanup } = createLinkedTimeoutSignal(9000, parentSignal);
    let res: Response;
    try {
      res = await upstreamFetch(apiUrl.toString(), {
        headers,
        signal,
      });
    } finally {
      cleanup();
    }

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        'danbooru.donmai.us rejected credentials — check your Danbooru username & API key in Settings → Accounts'
      );
    }
    if (!res.ok) {
      throw new Error(`danbooru.donmai.us returned HTTP ${res.status}`);
    }

    const json = await res.json();
    return parseDanbooruPostsJson(json);
  };

  const verifyPosts = (rawPosts: BoardPost[]): BoardPost[] => {
    let list = rawPosts.filter((p) => matchesMediaFilter(p, mediaFilter));
    const parentTok = includedTokens.find((t) => /^parent:\d+$/i.test(t.tag));
    if (parentTok) {
      const requiredParentId = parentTok.tag.slice(7);
      list = list.filter(
        (p) => p.id === requiredParentId || p.parentId === requiredParentId
      );
    }
    if (includedTokens.length > 0) {
      const chosenSet = new Set(chosenIncluded.map((t) => t.tag.toLowerCase()));
      const extraRequired = includedTokens
        .map((t) => t.tag.toLowerCase())
        .filter((req) => !chosenSet.has(req));
      if (extraRequired.length > 0) {
        list = list.filter((post) => {
          const postTagSet = new Set(post.tags.map((t) => t.toLowerCase()));
          return extraRequired.every((req) =>
            postMatchesDanbooruIncludedToken(post, req, postTagSet)
          );
        });
      }
    }
    list = filterPostsByRatings(filterPostsByExcludedTags(list, tokens), ratingFilter);
    if (!sentOrderMeta && orderMeta && sort !== 'random') {
      list = applyClientDanbooruSort(list, sort);
    }
    return list;
  };

  return verifyPosts(await runDanbooruQuery(serverQueryParts, fetchLimit));
}

async function fetchPahealPosts(
  rawTags: string,
  page: number,
  sort: SortOrder,
  clientCreds?: SiteCredentials,
  mediaFilter: MediaFilter = 'all',
  parentSignal?: AbortSignal
): Promise<BoardPost[]> {
  const tokens = parseTagQuery(rawTags);
  if (tokens.some((t) => !t.excluded && /^(?:parent|pool):/i.test(t.tag))) {
    return [];
  }
  const auth = resolvePahealAuth(clientCreds);
  const baseQueryParts = tokens.map((t) => (t.excluded ? `-${t.tag}` : t.tag));

  if (sort === 'score' || sort === 'popular' || sort === 'views') {
    baseQueryParts.push('order=score');
  } else if (sort === 'oldest') {
    baseQueryParts.push('order=id_asc');
  } else if (sort === 'random') {
    baseQueryParts.push('order=random');
  }

  const headers: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Accept: 'application/xml,text/xml,*/*',
    Referer: 'https://rule34.paheal.net/',
  };
  const cookie = sanitizeCookieHeader(auth?.authToken);
  if (cookie) {
    headers.Cookie = cookie;
  }

  const runPahealQuery = async (
    extraParts: string[],
    limit: number
  ): Promise<BoardPost[]> => {
    const queryParts = [...baseQueryParts];
    for (const extToken of extraParts) {
      if (
        !queryParts.some(
          (p) => p.toLowerCase() === extToken.toLowerCase() || /^ext=/i.test(p)
        )
      ) {
        queryParts.push(extToken);
      }
    }
    const apiUrl = new URL('https://rule34.paheal.net/api/danbooru/find_posts');
    apiUrl.searchParams.set('limit', String(limit));
    apiUrl.searchParams.set('page', String(page));
    if (queryParts.length > 0) {
      apiUrl.searchParams.set('tags', queryParts.join(' '));
    }

    const { signal, cleanup } = createLinkedTimeoutSignal(9500, parentSignal);
    let res: Response;
    try {
      res = await upstreamFetch(apiUrl.toString(), {
        headers,
        signal,
      });
    } finally {
      cleanup();
    }

    if (!res.ok) {
      throw new Error(`rule34.paheal.net returned HTTP ${res.status}`);
    }

    const xml = await res.text();
    return parsePahealXml(xml);
  };

  let posts: BoardPost[];
  if (mediaFilter === 'video') {
    const [mp4Posts, webmPosts] = await Promise.all([
      runPahealQuery(['ext=mp4'], 30),
      runPahealQuery(['ext=webm'], 20).catch(() => [] as BoardPost[]),
    ]);
    const combined = interleavePosts([mp4Posts, webmPosts]);
    if (sort === 'recent') {
      combined.sort((a, b) => Number(b.id) - Number(a.id));
    } else if (sort === 'oldest') {
      combined.sort((a, b) => Number(a.id) - Number(b.id));
    } else if (sort === 'score' || sort === 'popular' || sort === 'views') {
      combined.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    }
    posts = combined;
  } else if (mediaFilter === 'gif') {
    posts = await runPahealQuery(['ext=gif'], 40);
  } else if (mediaFilter === 'image') {
    posts = await runPahealQuery([], 50);
  } else {
    posts = await runPahealQuery([], 30);
  }

  return filterPostsByIncludedTags(
    filterPostsByExcludedTags(posts, tokens),
    tokens
  )
    .filter((p) => matchesMediaFilter(p, mediaFilter))
    .slice(0, 30);
}

async function fetchRule34Posts(
  rawTags: string,
  page: number,
  sort: SortOrder,
  clientCreds?: SiteCredentials,
  ratingFilter?: RatingFilterSettings,
  mediaFilter: MediaFilter = 'all',
  parentSignal?: AbortSignal
): Promise<BoardPost[]> {
  const creds = resolveRule34Auth(clientCreds);

  if (!creds) {
    const err = new Error(
      'rule34.xxx requires a User ID and API Key. Save them in Settings → Accounts or configure RULE34_API_KEY and RULE34_USER_ID in Secrets.'
    ) as Error & { authRequired?: boolean };
    err.authRequired = true;
    throw err;
  }

  const tokens = parseTagQuery(rawTags);
  const buildRule34Parts = (mediaTokens: string[]): string[] => {
    const queryParts = tokens.map((t) => (t.excluded ? `-${t.tag}` : t.tag));
    appendUniqueQueryTokens(queryParts, tokens, mediaTokens);
    if (!hasRatingMetaToken(tokens)) {
      queryParts.push(...buildGelbooruRatingTokens(ratingFilter));
    }
    if (sort === 'score' || sort === 'popular' || sort === 'views') {
      queryParts.push('sort:score:desc');
    } else if (sort === 'oldest') {
      queryParts.push('sort:id:asc');
    } else if (sort === 'random') {
      queryParts.push('sort:random');
    }
    return queryParts;
  };

  const runRule34Query = (queryParts: string[]): Promise<BoardPost[]> => {
    const apiUrl = new URL('https://api.rule34.xxx/index.php');
    apiUrl.searchParams.set('page', 'dapi');
    apiUrl.searchParams.set('s', 'post');
    apiUrl.searchParams.set('q', 'index');
    apiUrl.searchParams.set('json', '1');
    apiUrl.searchParams.set('limit', mediaFilter === 'all' ? '30' : '60');
    apiUrl.searchParams.set('pid', String(Math.max(0, page - 1)));
    apiUrl.searchParams.set('api_key', creds.apiKey);
    apiUrl.searchParams.set('user_id', creds.userId);
    if (queryParts.length > 0) {
      apiUrl.searchParams.set('tags', queryParts.join(' '));
    }

    return withRule34Pace(120, async () => {
      const { signal, cleanup } = createLinkedTimeoutSignal(9000, parentSignal);
      let res: Response;
      try {
        res = await upstreamFetch(apiUrl.toString(), {
          headers: {
            'User-Agent': BROWSER_UA,
            Referer: 'https://rule34.xxx/',
            Accept: 'application/json',
          },
          signal,
        });
      } finally {
        cleanup();
      }

      if (!res.ok) {
        throw new Error(`rule34.xxx API returned HTTP ${res.status}`);
      }

      const bodyText = (await res.text()).trim();
      if (!bodyText) {
        return [];
      }

      if (
        bodyText.toLowerCase().includes('missing authentication') ||
        bodyText.toLowerCase().includes('access denied')
      ) {
        const err = new Error(
          'rule34.xxx rejected your User ID / API Key — verify them in Settings → Accounts (you can paste the full &api_key=...&user_id=... string).'
        ) as Error & { authRequired?: boolean };
        err.authRequired = true;
        throw err;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(bodyText);
      } catch {
        throw new Error('rule34.xxx returned an unexpected response');
      }

      if (typeof parsedJson === 'string') {
        throw new Error(`rule34.xxx: ${parsedJson}`);
      }

      return parseRule34XxxJson(parsedJson);
    }, parentSignal);
  };

  const primaryMediaTokens =
    mediaFilter === 'video'
      ? ['video']
      : mediaFilter === 'gif'
        ? ['gif']
        : mediaFilter === 'image'
          ? ['-video', '-gif', '-animated_gif', '-webm', '-mp4']
          : [];

  const parentTok = tokens.find((t) => !t.excluded && /^parent:\d+$/i.test(t.tag));
  const requiredParentId = parentTok ? parentTok.tag.slice(7) : null;
  const filterRule34 = (rawPosts: BoardPost[]): BoardPost[] =>
    filterPostsByIncludedTags(filterPostsByExcludedTags(rawPosts, tokens), tokens)
      .filter((p) => matchesMediaFilter(p, mediaFilter))
      .filter(
        (p) =>
          !requiredParentId ||
          p.id === requiredParentId ||
          p.parentId === requiredParentId
      );

  const primaryPosts = filterRule34(
    await runRule34Query(buildRule34Parts(primaryMediaTokens))
  );

  let combined = primaryPosts;
  if (
    mediaFilter === 'gif' &&
    combined.length < 30 &&
    !tokens.some((t) => t.tag.toLowerCase() === 'animated_gif')
  ) {
    const secondaryRaw = await runRule34Query(
      buildRule34Parts(['animated_gif'])
    ).catch(() => [] as BoardPost[]);
    const secondaryPosts = filterRule34(secondaryRaw);
    if (secondaryPosts.length > 0) {
      combined = mergeUniqueBoardPosts([primaryPosts, secondaryPosts], sort);
    }
  }

  return enrichBooruPostsTagCategoriesFast(combined.slice(0, 30));
}

async function fetchGelbooruPosts(
  rawTags: string,
  page: number,
  sort: SortOrder,
  clientCreds?: SiteCredentials,
  ratingFilter?: RatingFilterSettings,
  mediaFilter: MediaFilter = 'all',
  parentSignal?: AbortSignal
): Promise<BoardPost[]> {
  const creds = resolveGelbooruAuth(clientCreds);

  const tokens = parseTagQuery(rawTags);
  const queryParts = tokens.map((t) => (t.excluded ? `-${t.tag}` : t.tag));

  if (mediaFilter === 'video') {
    queryParts.push('{ video ~ webm ~ mp4 }');
  } else if (mediaFilter === 'gif') {
    queryParts.push('{ animated_gif ~ gif }');
  } else if (mediaFilter === 'image') {
    appendUniqueQueryTokens(queryParts, tokens, [
      '-video',
      '-animated_gif',
      '-gif',
      '-webm',
      '-mp4',
    ]);
  }

  if (!hasRatingMetaToken(tokens)) {
    queryParts.push(...buildGelbooruNativeRatingTokens(ratingFilter));
  }

  if (sort === 'score' || sort === 'popular' || sort === 'views') {
    queryParts.push('sort:score:desc');
  } else if (sort === 'oldest') {
    queryParts.push('sort:id:asc');
  } else if (sort === 'random') {
    queryParts.push('sort:random');
  }

  const apiUrl = new URL('https://gelbooru.com/index.php');
  apiUrl.searchParams.set('page', 'dapi');
  apiUrl.searchParams.set('s', 'post');
  apiUrl.searchParams.set('q', 'index');
  apiUrl.searchParams.set('json', '1');
  apiUrl.searchParams.set('limit', mediaFilter === 'all' ? '30' : '60');
  apiUrl.searchParams.set('pid', String(Math.max(0, page - 1)));
  if (creds) {
    apiUrl.searchParams.set('api_key', creds.apiKey);
    apiUrl.searchParams.set('user_id', creds.userId);
  }
  if (queryParts.length > 0) {
    apiUrl.searchParams.set('tags', queryParts.join(' '));
  }

  return withGelbooruPace(80, async () => {
    let lastError: unknown = null;
    const timeouts = [5000, 6500];

    for (let attempt = 0; attempt < timeouts.length; attempt++) {
      if (parentSignal?.aborted) throw createAbortError();
      if (attempt > 0) {
        await sleep(350, parentSignal);
      }
      const { signal, cleanup } = createLinkedTimeoutSignal(
        timeouts[attempt],
        parentSignal
      );
      try {
        const res = await upstreamFetch(apiUrl.toString(), {
          headers: {
            'User-Agent': BROWSER_UA,
            Referer: 'https://gelbooru.com/',
            Accept: 'application/json',
          },
          signal,
        });

        if (res.status === 401 || res.status === 403) {
          const err = new Error(
            'gelbooru.com requires a User ID & API Key — add yours in Settings → Accounts.'
          ) as Error & { authRequired?: boolean };
          err.authRequired = true;
          throw err;
        }

        if (res.status === 429 || res.status >= 500) {
          lastError = new Error(`gelbooru.com API returned HTTP ${res.status}`);
          continue;
        }
        if (!res.ok) {
          throw new Error(`gelbooru.com API returned HTTP ${res.status}`);
        }

        const bodyText = (await res.text()).trim();
        if (!bodyText) return [];

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(bodyText);
        } catch {
          const lower = bodyText.toLowerCase();
          if (
            lower.includes('missing authentication') ||
            (lower.includes('api_key') && lower.includes('user_id'))
          ) {
            const err = new Error(
              'gelbooru.com requires a valid User ID & API Key — add yours in Settings → Accounts.'
            ) as Error & { authRequired?: boolean };
            err.authRequired = true;
            throw err;
          }
          // Transient HTML error page from Gelbooru/CDN -> retry once
          lastError = new Error('gelbooru.com returned an unexpected response');
          continue;
        }

        const posts = parseGelbooruJson(parsedJson);
        const parentTok = tokens.find((t) => !t.excluded && /^parent:\d+$/i.test(t.tag));
        const requiredParentId = parentTok ? parentTok.tag.slice(7) : null;
        const filtered = filterPostsByIncludedTags(
          filterPostsByExcludedTags(posts, tokens),
          tokens
        )
          .filter((p) => matchesMediaFilter(p, mediaFilter))
          .filter((p) => !requiredParentId || p.id === requiredParentId || p.parentId === requiredParentId);
        return enrichBooruPostsTagCategoriesFast(filtered);
      } catch (err) {
        if (parentSignal?.aborted) throw createAbortError();
        const typed = err as Error & { authRequired?: boolean };
        if (typed?.authRequired) throw err;
        lastError = err;
      } finally {
        cleanup();
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('gelbooru.com request timed out');
  }, parentSignal);
}

async function fetchTbibPosts(
  rawTags: string,
  page: number,
  sort: SortOrder,
  clientCreds?: SiteCredentials,
  ratingFilter?: RatingFilterSettings,
  mediaFilter: MediaFilter = 'all',
  parentSignal?: AbortSignal
): Promise<BoardPost[]> {
  const tokens = parseTagQuery(rawTags);
  const creds = resolveTbibAuth(clientCreds);

  const buildTbibParts = (mediaTokens: string[]): string[] => {
    const queryParts = tokens.map((t) => (t.excluded ? `-${t.tag}` : t.tag));
    appendUniqueQueryTokens(queryParts, tokens, mediaTokens);
    if (!hasRatingMetaToken(tokens)) {
      queryParts.push(...buildGelbooruRatingTokens(ratingFilter));
    }
    if (sort === 'score' || sort === 'popular' || sort === 'views') {
      queryParts.push('sort:score:desc');
    } else if (sort === 'oldest') {
      queryParts.push('sort:id:asc');
    } else if (sort === 'random') {
      queryParts.push('sort:random');
    }
    return queryParts;
  };

  const headers: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Referer: REFERER_BY_SOURCE.tbib,
    Accept: 'application/xml,text/xml,*/*',
  };
  const cookie = sanitizeCookieHeader(creds?.authToken);
  if (cookie) {
    headers.Cookie = cookie;
  }

  const runTbibQuery = async (queryParts: string[]): Promise<BoardPost[]> => {
    const apiUrl = new URL('https://tbib.org/index.php');
    apiUrl.searchParams.set('page', 'dapi');
    apiUrl.searchParams.set('s', 'post');
    apiUrl.searchParams.set('q', 'index');
    apiUrl.searchParams.set('limit', mediaFilter === 'all' ? '30' : '60');
    apiUrl.searchParams.set('pid', String(Math.max(0, page - 1)));
    if (creds?.apiKey && creds?.userId) {
      apiUrl.searchParams.set('api_key', creds.apiKey);
      apiUrl.searchParams.set('user_id', creds.userId);
    }
    if (queryParts.length > 0) {
      apiUrl.searchParams.set('tags', queryParts.join(' '));
    }

    let res: Response | null = null;
    let lastError: unknown = null;
    for (const timeoutMs of [5500, 7500]) {
      if (parentSignal?.aborted) throw createAbortError();
      const { signal, cleanup } = createLinkedTimeoutSignal(timeoutMs, parentSignal);
      try {
        const attempt = await upstreamFetch(apiUrl.toString(), {
          headers,
          signal,
        });
        res = attempt;
        break;
      } catch (err) {
        if (parentSignal?.aborted) throw createAbortError();
        lastError = err;
      } finally {
        cleanup();
      }
    }

    if (!res) {
      throw lastError instanceof Error
        ? lastError
        : new Error('tbib.org request timed out');
    }

    if (!res.ok) {
      throw new Error(`tbib.org API returned HTTP ${res.status}`);
    }

    const xml = (await res.text()).trim();
    if (!xml) return [];
    return parseTbibXml(xml);
  };

  const primaryMediaTokens =
    mediaFilter === 'video'
      ? ['video']
      : mediaFilter === 'gif'
        ? ['animated_gif']
        : mediaFilter === 'image'
          ? ['-video', '-webm', '-mp4', '-animated_gif', '-gif']
          : [];

  const parentTok = tokens.find((t) => !t.excluded && /^parent:\d+$/i.test(t.tag));
  const requiredParentId = parentTok ? parentTok.tag.slice(7) : null;
  const filterTbib = (rawPosts: BoardPost[]): BoardPost[] =>
    filterPostsByIncludedTags(filterPostsByExcludedTags(rawPosts, tokens), tokens)
      .filter((p) => matchesMediaFilter(p, mediaFilter))
      .filter(
        (p) =>
          !requiredParentId ||
          p.id === requiredParentId ||
          p.parentId === requiredParentId
      );

  const posts = await runTbibQuery(buildTbibParts(primaryMediaTokens));
  let filtered = filterTbib(posts);

  // Some TBIB uploads use `gif` instead of `animated_gif` (or `webm` instead of `video`)
  if (
    mediaFilter === 'gif' &&
    filtered.length < 30 &&
    !tokens.some((t) => t.tag.toLowerCase() === 'gif')
  ) {
    const fallbackPosts = await runTbibQuery(
      buildTbibParts(['gif'])
    ).catch(() => [] as BoardPost[]);
    const extra = filterTbib(fallbackPosts);
    if (extra.length > 0) {
      filtered = mergeUniqueBoardPosts([filtered, extra], sort);
    }
  } else if (
    mediaFilter === 'video' &&
    filtered.length < 30 &&
    !tokens.some((t) => t.tag.toLowerCase() === 'webm')
  ) {
    const fallbackPosts = await runTbibQuery(
      buildTbibParts(['webm'])
    ).catch(() => [] as BoardPost[]);
    const extra = filterTbib(fallbackPosts);
    if (extra.length > 0) {
      filtered = mergeUniqueBoardPosts([filtered, extra], sort);
    }
  }

  return enrichBooruPostsTagCategoriesFast(filtered.slice(0, 30));
}

async function fetchAllTheFallenPosts(
  rawTags: string,
  page: number,
  sort: SortOrder,
  clientCreds?: SiteCredentials,
  ratingFilter?: RatingFilterSettings,
  mediaFilter: MediaFilter = 'all',
  parentSignal?: AbortSignal
): Promise<BoardPost[]> {
  const tokens = parseTagQuery(rawTags);
  const auth = resolveAllTheFallenAuth(clientCreds);

  const maxServerTags = auth?.username && auth?.apiKey ? 6 : 2;
  const includedTokens = tokens.filter((t) => !t.excluded);
  const excludedTokens = tokens.filter((t) => t.excluded);

  let orderMeta: string | null = null;
  if (sort === 'score') orderMeta = 'order:score';
  else if (sort === 'popular' || sort === 'views') orderMeta = 'order:favcount';
  else if (sort === 'oldest') orderMeta = 'order:id_asc';
  else if (sort === 'random') orderMeta = 'order:random';

  const ratingMeta = !hasRatingMetaToken(tokens)
    ? buildDanbooruRatingMeta(ratingFilter)
    : null;
  const hasExplicitFiletype = tokens.some((t) =>
    /^(?:filetype|file_ext):/i.test(t.tag)
  );
  const mediaMeta = !hasExplicitFiletype
    ? buildDanbooruMediaMeta(mediaFilter)
    : null;
  const isRareMediaFilter = mediaFilter === 'video' || mediaFilter === 'gif';

  const serverQueryParts: string[] = [];
  let sentOrderMeta = false;
  let chosenIncluded: Array<{ tag: string; excluded: boolean }>;

  if (isRareMediaFilter && mediaMeta) {
    const availableForTags = Math.max(0, maxServerTags - 1);
    chosenIncluded = selectPrioritizedDanbooruTokens(
      includedTokens,
      availableForTags
    );
    for (const t of chosenIncluded) {
      serverQueryParts.push(t.tag);
    }
    serverQueryParts.push(mediaMeta);
    if (orderMeta && serverQueryParts.length < maxServerTags) {
      serverQueryParts.push(orderMeta);
      sentOrderMeta = true;
    }
    if (ratingMeta && serverQueryParts.length < maxServerTags) {
      serverQueryParts.push(ratingMeta);
    }
    for (const t of excludedTokens) {
      if (serverQueryParts.length < maxServerTags) {
        serverQueryParts.push(`-${t.tag}`);
      }
    }
  } else {
    const metaReserve =
      (orderMeta ? 1 : 0) + (ratingMeta ? 1 : 0) + (mediaMeta ? 1 : 0);
    const tagSlots =
      metaReserve > 0 && includedTokens.length < maxServerTags
        ? Math.max(1, maxServerTags - metaReserve)
        : maxServerTags;
    chosenIncluded = includedTokens.slice(0, tagSlots);
    for (const t of chosenIncluded) {
      serverQueryParts.push(t.tag);
    }
    if (mediaMeta && serverQueryParts.length < maxServerTags) {
      serverQueryParts.push(mediaMeta);
    }
    if (ratingMeta && serverQueryParts.length < maxServerTags) {
      serverQueryParts.push(ratingMeta);
    }
    if (orderMeta && serverQueryParts.length < maxServerTags) {
      serverQueryParts.push(orderMeta);
      sentOrderMeta = true;
    }
    for (const t of excludedTokens) {
      if (serverQueryParts.length < maxServerTags) {
        serverQueryParts.push(`-${t.tag}`);
      }
    }
  }

  const needsClientFiltering =
    chosenIncluded.length < includedTokens.length ||
    mediaFilter !== 'all' ||
    (!sentOrderMeta && Boolean(orderMeta));
  const fetchLimit = needsClientFiltering ? '100' : '30';

  const headers: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Referer: REFERER_BY_SOURCE.allthefallen,
    Accept: 'application/json',
  };
  if (auth?.username && auth?.apiKey) {
    headers.Authorization = `Basic ${encodeBase64Utf8(
      `${auth.username}:${auth.apiKey}`
    )}`;
  }
  const cookie = sanitizeCookieHeader(auth?.authToken);
  if (cookie) {
    headers.Cookie = cookie;
  }

  const runAtfQuery = async (
    queryParts: string[],
    limitStr: string
  ): Promise<BoardPost[]> => {
    const apiUrl = new URL('https://booru.allthefallen.moe/posts.json');
    apiUrl.searchParams.set('limit', limitStr);
    apiUrl.searchParams.set('page', String(page));
    if (queryParts.length > 0) {
      apiUrl.searchParams.set('tags', queryParts.join(' '));
    }
    if (auth?.username && auth?.apiKey) {
      apiUrl.searchParams.set('login', auth.username);
      apiUrl.searchParams.set('api_key', auth.apiKey);
    }

    const { signal, cleanup } = createLinkedTimeoutSignal(9500, parentSignal);
    let res: Response;
    try {
      res = await upstreamFetch(apiUrl.toString(), {
        headers,
        signal,
      });
    } finally {
      cleanup();
    }

    if (res.status === 401 || res.status === 403) {
      const err = new Error(
        'booru.allthefallen.moe rejected credentials or requires verification — check your Username, API Key, or verify in browser under Settings → Accounts.'
      ) as Error & { authRequired?: boolean };
      err.authRequired = true;
      throw err;
    }

    const bodyText = (await res.text()).trim();
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      !contentType.includes('application/json') &&
      (bodyText.startsWith('<!DOCTYPE') ||
        bodyText.startsWith('<html') ||
        bodyText.includes('Verification'))
    ) {
      const err = new Error(
        'booru.allthefallen.moe requires browser verification before API access — tap "Verify in browser" (or paste your Cookie) in Settings → Accounts.'
      ) as Error & { authRequired?: boolean };
      err.authRequired = true;
      throw err;
    }

    if (!res.ok) {
      throw new Error(`booru.allthefallen.moe returned HTTP ${res.status}`);
    }

    let json: unknown;
    try {
      json = JSON.parse(bodyText);
    } catch {
      throw new Error('booru.allthefallen.moe returned an unexpected response');
    }

    return parseAllTheFallenPostsJson(json);
  };

  const verifyPosts = (rawPosts: BoardPost[]): BoardPost[] => {
    let list = rawPosts.filter((p) => matchesMediaFilter(p, mediaFilter));
    const parentTok = includedTokens.find((t) => /^parent:\d+$/i.test(t.tag));
    if (parentTok) {
      const requiredParentId = parentTok.tag.slice(7);
      list = list.filter(
        (p) => p.id === requiredParentId || p.parentId === requiredParentId
      );
    }
    if (includedTokens.length > 0) {
      const chosenSet = new Set(chosenIncluded.map((t) => t.tag.toLowerCase()));
      const extraRequired = includedTokens
        .map((t) => t.tag.toLowerCase())
        .filter((req) => !chosenSet.has(req));
      if (extraRequired.length > 0) {
        list = list.filter((post) => {
          const postTagSet = new Set(post.tags.map((t) => t.toLowerCase()));
          return extraRequired.every((req) =>
            postMatchesDanbooruIncludedToken(post, req, postTagSet)
          );
        });
      }
    }
    list = filterPostsByRatings(filterPostsByExcludedTags(list, tokens), ratingFilter);
    if (!sentOrderMeta && orderMeta && sort !== 'random') {
      list = applyClientDanbooruSort(list, sort);
    }
    return list;
  };

  const primaryRaw = await runAtfQuery(serverQueryParts, fetchLimit);
  let verified = verifyPosts(primaryRaw);

  if (
    verified.length === 0 &&
    primaryRaw.length >= 40 &&
    isRareMediaFilter &&
    includedTokens.length >= 2 &&
    chosenIncluded.length < includedTokens.length
  ) {
    const fallbackTags = includedTokens.slice(0, maxServerTags).map((t) => t.tag);
    const fallbackRaw = await runAtfQuery(fallbackTags, '100');
    const fallbackSet = new Set(fallbackTags.map((t) => t.toLowerCase()));
    const remainingReq = includedTokens
      .map((t) => t.tag.toLowerCase())
      .filter((req) => !fallbackSet.has(req));
    verified = fallbackRaw.filter((post) => {
      if (!matchesMediaFilter(post, mediaFilter)) return false;
      if (remainingReq.length === 0) return true;
      const postTagSet = new Set(post.tags.map((t) => t.toLowerCase()));
      return remainingReq.every((req) =>
        postMatchesDanbooruIncludedToken(post, req, postTagSet)
      );
    });
    verified = filterPostsByRatings(
      filterPostsByExcludedTags(verified, tokens),
      ratingFilter
    );
    if (orderMeta && sort !== 'random') {
      verified = applyClientDanbooruSort(verified, sort);
    }
  }

  return verified.slice(0, 30);
}

// ── Rule34Video Real Tag / Category / Artist ID Resolution (Strict Exact Match) ──

const R34V_INHERENT_META_TAGS = new Set([
  'video',
]);

const r34vIdCache = new Map<
  string,
  { id: string; kind: 'tag' | 'category' | 'model'; tag: string; expiresAt: number }
>();
const MAX_R34V_ID_CACHE = 1000;

async function queryRule34VideoAutocompleteEndpoint(
  endpoint: 'tags_json.php' | 'categories_json.php' | 'models_json.php',
  kind: 'tag' | 'category' | 'model',
  term: string,
  parentSignal?: AbortSignal
): Promise<RawTagSuggestion[]> {
  if (parentSignal?.aborted) return [];
  const { signal, cleanup } = createLinkedTimeoutSignal(2600, parentSignal);
  try {
    const url = new URL(`https://rule34video.com/${endpoint}`);
    url.searchParams.set('q', term.replace(/_/g, ' '));
    url.searchParams.set('id', 'true');
    url.searchParams.set('advanced_search', 'true');

    const res = await upstreamFetch(url.toString(), {
      headers: {
        'User-Agent': BROWSER_UA,
        Referer: 'https://rule34video.com/',
        Accept: 'application/json,text/plain,*/*',
        'X-Requested-With': 'XMLHttpRequest',
      },
      signal,
    });
    if (!res.ok) return [];
    const json = await res.json();
    const parsed = parseRule34VideoAutocompleteJson(json, kind);
    for (const item of parsed) {
      if (item.r34vId) {
        const normKey = normalizeRule34VideoTagKey(item.tag);
        if (normKey) {
          if (r34vIdCache.size >= MAX_R34V_ID_CACHE) {
            const oldest = r34vIdCache.keys().next().value;
            if (oldest !== undefined) r34vIdCache.delete(oldest);
          }
          r34vIdCache.set(`${kind}:${normKey}`, {
            id: item.r34vId,
            kind,
            tag: normKey,
            expiresAt: Date.now() + 30 * 60 * 1000,
          });
        }
      }
    }
    return parsed;
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function resolveRule34VideoExactSingleId(
  rawTerm: string,
  parentSignal?: AbortSignal
): Promise<{ id: string; kind: 'tag' | 'category' | 'model'; tag: string } | null> {
  if (parentSignal?.aborted) throw createAbortError();
  const normKey = normalizeRule34VideoTagKey(rawTerm);
  if (!normKey) return null;

  for (const kind of ['model', 'category', 'tag'] as const) {
    const hit = r34vIdCache.get(`${kind}:${normKey}`);
    if (hit && hit.expiresAt > Date.now()) {
      return hit;
    }
  }

  const [tagsRes, catsRes, modelsRes] = await Promise.all([
    queryRule34VideoAutocompleteEndpoint('tags_json.php', 'tag', normKey, parentSignal),
    queryRule34VideoAutocompleteEndpoint(
      'categories_json.php',
      'category',
      normKey,
      parentSignal
    ),
    queryRule34VideoAutocompleteEndpoint('models_json.php', 'model', normKey, parentSignal),
  ]);

  const exactMatches = [...tagsRes, ...catsRes, ...modelsRes].filter(
    (item) =>
      Boolean(item.r34vId && item.r34vKind) &&
      normalizeRule34VideoTagKey(item.tag) === normKey
  );
  if (exactMatches.length === 0) {
    return null;
  }

  exactMatches.sort((a, b) => b.count - a.count);
  const winner = exactMatches[0];
  return winner?.r34vId && winner.r34vKind
    ? { id: winner.r34vId, kind: winner.r34vKind, tag: normKey }
    : null;
}

async function resolveRule34VideoTokenIds(
  rawTag: string,
  parentSignal?: AbortSignal
): Promise<
  | { status: 'inherent' }
  | {
      status: 'resolved';
      items: Array<{ id: string; kind: 'tag' | 'category' | 'model'; tag: string }>;
    }
  | { status: 'unmatched' }
> {
  const cleanLower = rawTag.trim().toLowerCase();
  if (!cleanLower) return { status: 'inherent' };
  if (R34V_INHERENT_META_TAGS.has(cleanLower)) {
    return { status: 'inherent' };
  }

  const direct = await resolveRule34VideoExactSingleId(rawTag, parentSignal);
  if (direct) {
    return { status: 'resolved', items: [direct] };
  }

  // Decompose booru-style `character_(series_or_artist)` into exact R34Video character + series/artist IDs
  const decomposed = decomposeBooruQualifiedTag(rawTag);
  if (decomposed) {
    const [baseHit, qualHit] = await Promise.all([
      resolveRule34VideoExactSingleId(decomposed.base, parentSignal),
      resolveRule34VideoExactSingleId(decomposed.qualifier, parentSignal),
    ]);
    if (baseHit && qualHit) {
      return { status: 'resolved', items: [baseHit, qualHit] };
    }
  }

  return { status: 'unmatched' };
}

function getRule34VideoSortParam(sort: SortOrder): string {
  if (sort === 'score') return 'rating';
  if (sort === 'popular' || sort === 'views') return 'video_viewed';
  if (sort === 'random') return 'pseudo_rand';
  return 'post_date';
}

async function fetchRule34VideoPosts(
  rawTags: string,
  page: number,
  sort: SortOrder,
  clientAuth?: BoardAuthMap,
  mediaFilter: MediaFilter = 'all',
  parentSignal?: AbortSignal
): Promise<{ posts: BoardPost[]; hasMore: boolean }> {
  if (parentSignal?.aborted) throw createAbortError();
  if (mediaFilter === 'image' || mediaFilter === 'gif') {
    return { posts: [], hasMore: false };
  }

  const tokens = parseTagQuery(rawTags);
  if (tokens.some((t) => !t.excluded && /^(?:parent|pool):/i.test(t.tag))) {
    return { posts: [], hasMore: false };
  }
  const auth = resolveRule34VideoAuth(clientAuth?.rule34video);
  const included = tokens.filter((t) => !t.excluded);
  const excluded = tokens.filter((t) => t.excluded);
  if (excluded.some((t) => R34V_INHERENT_META_TAGS.has(t.tag.toLowerCase()))) {
    return { posts: [], hasMore: false };
  }
  const sortParam = getRule34VideoSortParam(sort);

  let targetUrl: string;
  const resolvedOutcomes = await Promise.all(
    included.map((t) => resolveRule34VideoTokenIds(t.tag, parentSignal))
  );
  if (parentSignal?.aborted) throw createAbortError();

  // Never fall back to fuzzy substring tags or full-text OR searches that return videos missing searched tags
  if (resolvedOutcomes.some((o) => o.status === 'unmatched')) {
    return { posts: [], hasMore: false };
  }

  const tagIds = new Set<string>();
  const categoryIds = new Set<string>();
  const modelIds = new Set<string>();
  const requiredTags = new Set<string>();
  for (const outcome of resolvedOutcomes) {
    if (outcome.status !== 'resolved') continue;
    for (const hit of outcome.items) {
      requiredTags.add(hit.tag);
      if (hit.kind === 'tag') tagIds.add(hit.id);
      else if (hit.kind === 'category') categoryIds.add(hit.id);
      else modelIds.add(hit.id);
    }
  }

  if (tagIds.size === 0 && categoryIds.size === 0 && modelIds.size === 0) {
    const basePath =
      sort === 'score'
        ? 'top-rated'
        : sort === 'popular' || sort === 'views'
          ? 'most-popular'
          : 'latest-updates';
    targetUrl =
      page > 1
        ? `https://rule34video.com/${basePath}/${page}/`
        : `https://rule34video.com/${basePath}/`;
    if (sort === 'random') {
      targetUrl = `https://rule34video.com/search/?sort_by=pseudo_rand${
        page > 1 ? `&from_videos=${page}` : ''
      }`;
    }
  } else {
    const url = new URL('https://rule34video.com/search/');
    if (tagIds.size > 0) {
      url.searchParams.set('tag_ids', `all,${Array.from(tagIds).join(',')}`);
    }
    if (categoryIds.size > 0) {
      url.searchParams.set(
        'category_ids',
        `all,${Array.from(categoryIds).join(',')}`
      );
    }
    if (modelIds.size > 0) {
      const mList = Array.from(modelIds);
      url.searchParams.set(
        'model_ids',
        mList.length > 1 ? `all,${mList.join(',')}` : mList[0]
      );
    }
    url.searchParams.set('sort_by', sortParam);
    if (page > 1) {
      url.searchParams.set('from_videos', String(page));
    }
    targetUrl = url.toString();
  }

  const headers: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Accept: 'text/html,application/xhtml+xml,*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: 'https://rule34video.com/',
  };
  const cookie = sanitizeCookieHeader(auth?.authToken);
  if (cookie) {
    headers.Cookie = cookie;
  }

  const { signal: listSignal, cleanup: cleanupListSignal } =
    createLinkedTimeoutSignal(9500, parentSignal);
  let res: Response;
  try {
    res = await upstreamFetch(targetUrl, {
      headers,
      signal: listSignal,
    });
  } finally {
    cleanupListSignal();
  }

  if (res.status === 404) {
    return { posts: [], hasMore: false };
  }
  if (!res.ok) {
    throw new Error(`rule34video.com returned HTTP ${res.status}`);
  }

  const html = await res.text();
  const candidates = parseRule34VideoListHtml(html);
  const excludedTags = excluded.map((t) => normalizeRule34VideoTagKey(t.tag));
  const verifyTags = requiredTags.size > 0 || excludedTags.length > 0;
  const TARGET_POST_COUNT = 24;
  let posts: BoardPost[];

  if (!verifyTags) {
    const now = Date.now();
    posts = candidates.slice(0, TARGET_POST_COUNT).map((post) => {
      const cached = postTagsCache.get(post.uid);
      const detail = cached && cached.expiresAt > now ? cached.data : null;
      return detail
        ? {
            ...post,
            tags: detail.tags,
            categorizedTags: detail.categorizedTags,
            author: detail.author || post.author,
            tagsLoaded: true,
          }
        : post;
    });
  } else {
    // Sliding concurrency-8 worker pool with early stop at 24 verified matches and time budget
    // so tag verification never stalls behind sequential 6-item barriers over 60+ HTML pages.
    const toInspect = candidates.slice(0, 36);
    const verifiedSlots: Array<BoardPost | null> = new Array(toInspect.length).fill(null);
    const requiredList = Array.from(requiredTags);
    const verifyDeadline = Date.now() + 5500;
    let nextIdx = 0;
    let matchedCount = 0;

    const workerCount = Math.min(8, toInspect.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          if (parentSignal?.aborted) return;
          if (matchedCount >= TARGET_POST_COUNT) return;
          if (matchedCount > 0 && Date.now() > verifyDeadline) return;
          const idx = nextIdx++;
          if (idx >= toInspect.length) return;

          const post = toInspect[idx];
          const cached = postTagsCache.get(post.uid);
          const detail =
            cached && cached.expiresAt > Date.now()
              ? cached.data
              : await fetchAndCacheRule34VideoDetail(
                  post.postUrl,
                  post.id,
                  clientAuth,
                  parentSignal
                );
          if (parentSignal?.aborted) return;
          if (!detail?.tags.length) continue;

          const tags = new Set(detail.tags.map(normalizeRule34VideoTagKey));
          if (
            requiredList.some((tag) => !tags.has(tag)) ||
            excludedTags.some((tag) => tags.has(tag))
          ) {
            continue;
          }
          verifiedSlots[idx] = {
            ...post,
            tags: detail.tags,
            categorizedTags: detail.categorizedTags,
            author: detail.author || post.author,
            tagsLoaded: true,
          };
          matchedCount++;
        }
      })
    );
    if (parentSignal?.aborted) throw createAbortError();
    posts = verifiedSlots.filter((post): post is BoardPost => post !== null);
  }

  if (sort === 'oldest') {
    posts.reverse();
  }
  return { posts: posts.slice(0, TARGET_POST_COUNT), hasMore: candidates.length > 0 };
}

// ── Main Multi-Board Fetch ──

function applyBlockAiToResponse(
  response: PostsResponse,
  blockAi: boolean
): PostsResponse {
  if (!blockAi) return response;
  const filteredPosts = filterAiPosts(response.posts, true);
  const countBySource = new Map<BoardSource, number>();
  for (const post of filteredPosts) {
    countBySource.set(post.source, (countBySource.get(post.source) || 0) + 1);
  }
  return {
    ...response,
    posts: filteredPosts,
    sourceStatuses: response.sourceStatuses.map((st) => ({
      ...st,
      count: st.ok ? countBySource.get(st.source) || 0 : 0,
    })),
  };
}

export async function fetchBoardPosts(
  source: SourceFilter,
  rawTags: string,
  page: number,
  sort: SortOrder = 'recent',
  blockAi = false,
  clientAuth?: BoardAuthMap,
  ratingFilter: RatingFilterSettings = ALL_RATINGS_ENABLED,
  mediaFilter: MediaFilter = 'all',
  signal?: AbortSignal
): Promise<PostsResponse> {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (
    source === 'rule34video' &&
    (mediaFilter === 'image' || mediaFilter === 'gif')
  ) {
    return {
      posts: [],
      page,
      hasMore: false,
      sourceStatuses: [{ source: 'rule34video', ok: true, count: 0 }],
    };
  }

  const authKey = authFingerprint(clientAuth);
  const ratingsKey = serializeRatingFilter(ratingFilter);
  const cacheKey = `${source}|${rawTags.trim().toLowerCase()}|${page}|${sort}|${ratingsKey}|${mediaFilter}|${authKey}`;

  if (sort !== 'random') {
    const cached = postsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return applyBlockAiToResponse(cached.data, blockAi);
    }
  }

  const targetSources: BoardSource[] =
    source === 'all'
      ? (
          [
            'danbooru',
            'paheal',
            'rule34',
            'gelbooru',
            'tbib',
            'allthefallen',
            'rule34video',
          ] as BoardSource[]
        ).filter(
          (s) =>
            !(
              s === 'rule34video' &&
              (mediaFilter === 'image' || mediaFilter === 'gif')
            )
        )
      : [source];

  const results = await Promise.all(
    targetSources.map(
      async (
        src
      ): Promise<{
        source: BoardSource;
        posts: BoardPost[];
        hasMore?: boolean;
        error?: string;
        authRequired?: boolean;
      }> => {
        const boardTimeout =
          source === 'all'
            ? createLinkedTimeoutSignal(4800, signal)
            : { signal, cleanup: () => undefined };
        const boardSignal = boardTimeout.signal;
        try {
          let posts: BoardPost[];
          let hasMore = false;
          if (src === 'danbooru') {
            posts = await fetchDanbooruPosts(
              rawTags,
              page,
              sort,
              clientAuth?.danbooru,
              ratingFilter,
              mediaFilter,
              boardSignal
            );
          } else if (src === 'paheal') {
            posts = await fetchPahealPosts(
              rawTags,
              page,
              sort,
              clientAuth?.paheal,
              mediaFilter,
              boardSignal
            );
          } else if (src === 'gelbooru') {
            posts = await fetchGelbooruPosts(
              rawTags,
              page,
              sort,
              clientAuth?.gelbooru,
              ratingFilter,
              mediaFilter,
              boardSignal
            );
          } else if (src === 'tbib') {
            posts = await fetchTbibPosts(
              rawTags,
              page,
              sort,
              clientAuth?.tbib,
              ratingFilter,
              mediaFilter,
              boardSignal
            );
          } else if (src === 'allthefallen') {
            posts = await fetchAllTheFallenPosts(
              rawTags,
              page,
              sort,
              clientAuth?.allthefallen,
              ratingFilter,
              mediaFilter,
              boardSignal
            );
          } else if (src === 'rule34video') {
            ({ posts, hasMore } = await fetchRule34VideoPosts(
              rawTags,
              page,
              sort,
              clientAuth,
              mediaFilter,
              boardSignal
            ));
          } else {
            posts = await fetchRule34Posts(
              rawTags,
              page,
              sort,
              clientAuth?.rule34,
              ratingFilter,
              mediaFilter,
              boardSignal
            );
          }
          const mediaAndRatingFiltered = filterPostsByRatings(
            posts,
            ratingFilter
          ).filter((p) => matchesMediaFilter(p, mediaFilter));
          return {
            source: src,
            posts: mediaAndRatingFiltered,
            hasMore: ratingFilter.explicit && hasMore,
          };
        } catch (err) {
          if (signal?.aborted) throw createAbortError();
          const typed = err as Error & { authRequired?: boolean };
          const message =
            source === 'all' && boardSignal?.aborted
              ? `${src} timed out`
              : typed?.message || 'Upstream request failed';
          return {
            source: src,
            posts: [],
            error: message,
            authRequired: Boolean(typed?.authRequired),
          };
        } finally {
          boardTimeout.cleanup();
        }
      }
    )
  );

  const sourceStatuses: SourceStatus[] = results.map((r) => ({
    source: r.source,
    ok: !r.error,
    count: r.posts.length,
    error: r.error,
    authRequired: r.authRequired,
  }));

  let mergedPosts =
    source === 'all'
      ? mixBoardPostsOrganic(results.map((r) => r.posts))
      : results[0]?.posts || [];

  // For parent:<id> family searches on a single board, sort left-to-right (Parent first,
  // then children ascending by ID) so Lightbox swipe right-to-left matches the Variant Strip!
  const parentMatch = rawTags.trim().match(/^parent:(\d+)$/i);
  if (parentMatch && sort === 'recent' && mergedPosts.length >= 2) {
    const rootId = parentMatch[1];
    mergedPosts = [...mergedPosts].sort((a, b) => {
      if (a.id === rootId && b.id !== rootId) return -1;
      if (b.id === rootId && a.id !== rootId) return 1;
      return Number(a.id) - Number(b.id);
    });
  }

  const response: PostsResponse = {
    posts: mergedPosts,
    page,
    hasMore: page < 50 && (mergedPosts.length > 0 || results.some((r) => r.hasMore)),
    sourceStatuses,
  };

  const hasTransientFailure = sourceStatuses.some(
    (s) => !s.ok && !s.authRequired
  );
  if (sort !== 'random' && mergedPosts.length > 0 && !hasTransientFailure) {
    if (postsCache.size >= MAX_POSTS_CACHE) {
      const oldest = postsCache.keys().next().value;
      if (oldest !== undefined) postsCache.delete(oldest);
    }
    postsCache.set(cacheKey, {
      expiresAt: Date.now() + POSTS_CACHE_TTL_MS,
      data: response,
    });
  }

  return applyBlockAiToResponse(response, blockAi);
}

// ── Single-Fetch Rule34Video Detail Caching (caches ALL MP4 quality streams & exact site tags) ──

interface Rule34VideoDetailResult {
  mp4Url: string | null;
  qualities: ParsedVideoQuality[];
  tags: string[];
  categorizedTags: CategorizedTags;
  author: string | null;
}

const videoQualitiesCache = new Map<
  string,
  { qualities: ParsedVideoQuality[]; expiresAt: number }
>();
const MAX_VIDEO_QUALITIES_CACHE = 600;
const VIDEO_QUALITIES_TTL_MS = 15 * 60 * 1000;

function getCachedVideoQualities(
  postUrl: string
): ParsedVideoQuality[] | undefined {
  const hit = videoQualitiesCache.get(postUrl);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    videoQualitiesCache.delete(postUrl);
    return undefined;
  }
  return hit.qualities;
}

function setCachedVideoQualities(
  postUrl: string,
  qualities: ParsedVideoQuality[]
): void {
  if (qualities.length === 0) return;
  if (videoQualitiesCache.size >= MAX_VIDEO_QUALITIES_CACHE) {
    const oldest = videoQualitiesCache.keys().next().value;
    if (oldest !== undefined) videoQualitiesCache.delete(oldest);
  }
  videoQualitiesCache.set(postUrl, {
    qualities,
    expiresAt: Date.now() + VIDEO_QUALITIES_TTL_MS,
  });
}

const inFlightRule34VideoDetails = new Map<
  string,
  Promise<Rule34VideoDetailResult | null>
>();

async function fetchAndCacheRule34VideoDetail(
  postUrl: string,
  idHint?: string,
  clientAuth?: BoardAuthMap,
  parentSignal?: AbortSignal
): Promise<Rule34VideoDetailResult | null> {
  if (!isAllowedMediaUrl(postUrl, 'rule34video')) return null;
  if (parentSignal?.aborted) return null;

  const existingFlight = inFlightRule34VideoDetails.get(postUrl);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async (): Promise<Rule34VideoDetailResult | null> => {
    const { signal, cleanup } = createLinkedTimeoutSignal(4500, parentSignal);
    try {
      const auth = resolveRule34VideoAuth(clientAuth?.rule34video);
      const headers: Record<string, string> = {
        'User-Agent': BROWSER_UA,
        Referer: 'https://rule34video.com/',
        Accept: 'text/html,application/xhtml+xml,*/*',
      };
      const cookie = sanitizeCookieHeader(auth?.authToken);
      if (cookie) headers.Cookie = cookie;

      const res = await upstreamFetch(postUrl, {
        headers,
        signal,
      });
      if (!res.ok) return null;

      const html = await res.text();
      const qualities = extractRule34VideoQualities(html);
      const validMp4 = qualities[0]?.url || null;
      if (qualities.length > 0) {
        setCachedVideoQualities(postUrl, qualities);
      }
      if (validMp4) {
        setResolvedCache(`video:rule34video:${postUrl}`, validMp4);
      }

      const parsed = parseRule34VideoDetailTags(html);
      const idMatch = idHint || postUrl.match(/\/video\/(\d+)\//i)?.[1];
      if (idMatch && parsed.tags.length > 0) {
        const uid = `rule34video:${idMatch}`;
        if (postTagsCache.size >= MAX_POST_TAGS_CACHE) {
          const oldest = postTagsCache.keys().next().value;
          if (oldest !== undefined) postTagsCache.delete(oldest);
        }
        postTagsCache.set(uid, {
          expiresAt: Date.now() + POST_TAGS_CACHE_TTL_MS,
          data: {
            uid,
            tags: parsed.tags,
            categorizedTags: parsed.categorizedTags,
            author: parsed.author,
          },
        });
      }

      return {
        mp4Url: validMp4,
        qualities,
        tags: parsed.tags,
        categorizedTags: parsed.categorizedTags,
        author: parsed.author,
      };
    } catch {
      return null;
    } finally {
      cleanup();
    }
  })();

  inFlightRule34VideoDetails.set(postUrl, task);
  try {
    return await task;
  } finally {
    inFlightRule34VideoDetails.delete(postUrl);
  }
}

// ── On-Demand Post Categorized Tag Fetching (/api/post-tags) ──

export async function fetchPostCategorizedTags(
  source: BoardSource,
  id: string,
  postUrl: string,
  existingTags: string[],
  clientAuth?: BoardAuthMap
): Promise<PostTagsResponse> {
  const uid = `${source}:${id}`;
  const cached = postTagsCache.get(uid);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let result: PostTagsResponse = {
    uid,
    tags: existingTags,
    categorizedTags:
      source === 'paheal'
        ? {
            artists: [],
            copyrights: [],
            characters: [],
            general: existingTags,
            meta: [],
          }
        : classifyFlatTags(existingTags),
    author: null,
  };

  if (source === 'rule34video' && isAllowedMediaUrl(postUrl, 'rule34video')) {
    const detail = await fetchAndCacheRule34VideoDetail(
      postUrl,
      id,
      clientAuth
    );
    if (detail) {
      result = {
        uid,
        tags: detail.tags,
        categorizedTags: detail.categorizedTags,
        author: detail.author,
      };
    }
  } else if (
    (source === 'rule34' || source === 'gelbooru' || source === 'tbib') &&
    existingTags.length > 0
  ) {
    try {
      // Step 1: Fast batch lookup (global cache + Danbooru tags.json batch of 100)
      const typeMap = await lookupTagTypesBatch(existingTags, 200);

      // Step 2: Resolve any tags still missing (e.g. Rule34-specific artists / OCs)
      const missingTags = existingTags.filter(
        (tag) => !typeMap.has(tag.trim().toLowerCase())
      );
      if (missingTags.length > 0) {
        const extraMap = await lookupRemainingTagTypesForBooru(
          source,
          missingTags,
          clientAuth
        );
        for (const [k, v] of extraMap.entries()) {
          typeMap.set(k, v);
        }
      }

      const categorized = categorizeTagsFromTypeMap(existingTags, typeMap);
      result = {
        uid,
        tags: existingTags,
        categorizedTags: categorized,
        author: categorized.artists[0]
          ? categorized.artists[0].replace(/_/g, ' ')
          : null,
      };
    } catch {
      // Fallback to flat tags
    }
  }

  if (result.tags.length > 0) {
    if (postTagsCache.size >= MAX_POST_TAGS_CACHE) {
      const oldest = postTagsCache.keys().next().value;
      if (oldest !== undefined) postTagsCache.delete(oldest);
    }
    postTagsCache.set(uid, {
      expiresAt: Date.now() + POST_TAGS_CACHE_TTL_MS,
      data: result,
    });
  }

  return result;
}

// ── Fast Image Proxy (LRU Byte Cache + Streaming + In-Flight Deduplication + ETag) ──

function createLinkedTimeoutSignal(
  timeoutMs: number,
  parent?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) {
      controller.abort();
    } else {
      parent.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onParentAbort);
    },
  };
}

async function findFirstValidCandidate(
  candidates: string[],
  probe: (candidate: string, signal: AbortSignal) => Promise<boolean>
): Promise<string | null> {
  if (candidates.length === 0) return null;
  const controller = new AbortController();
  const outcomes: Array<boolean | undefined> = new Array(candidates.length);
  let settled = false;

  return new Promise<string | null>((resolve) => {
    const evaluate = () => {
      if (settled) return;
      for (let i = 0; i < candidates.length; i++) {
        if (outcomes[i] === true) {
          settled = true;
          controller.abort();
          resolve(candidates[i]);
          return;
        }
        if (outcomes[i] === undefined) {
          return;
        }
      }
      settled = true;
      resolve(null);
    };

    candidates.forEach((candidate, idx) => {
      probe(candidate, controller.signal)
        .then((ok) => {
          outcomes[idx] = ok;
          evaluate();
        })
        .catch(() => {
          outcomes[idx] = false;
          evaluate();
        });
    });
  });
}

async function safeFetchImage(
  url: string,
  source: BoardSource,
  externalSignal?: AbortSignal
): Promise<Response | null> {
  let currentUrl = url;
  const referer = REFERER_BY_SOURCE[source];

  for (let hop = 0; hop < 3; hop++) {
    if (!isAllowedMediaUrl(currentUrl, source)) {
      return null;
    }

    const { signal, cleanup } = createLinkedTimeoutSignal(10000, externalSignal);
    let res: Response;
    try {
      res = await upstreamFetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': source === 'danbooru' ? DANBOORU_UA : BROWSER_UA,
          Referer: referer,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
        signal,
      });
    } finally {
      cleanup();
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      res.body?.cancel?.().catch(() => undefined);
      if (!location) return null;
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return null;
      }
      continue;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && contentType.startsWith('image/')) {
      return res;
    }
    res.body?.cancel?.().catch(() => undefined);
    return null;
  }

  return null;
}

async function probeImageCandidate(
  url: string,
  source: BoardSource,
  parentSignal?: AbortSignal
): Promise<boolean> {
  if (!isAllowedMediaUrl(url, source)) return false;
  const { signal, cleanup } = createLinkedTimeoutSignal(3000, parentSignal);
  try {
    const res = await upstreamFetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      headers: {
        'User-Agent': source === 'danbooru' ? DANBOORU_UA : BROWSER_UA,
        Referer: REFERER_BY_SOURCE[source],
        Accept: 'image/*',
      },
      signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const contentLength = Number(res.headers.get('content-length') || '0');
    return (
      res.ok &&
      contentType.startsWith('image/') &&
      contentLength <= 20 * 1024 * 1024
    );
  } catch {
    return false;
  } finally {
    cleanup();
  }
}

function getImageCacheKey(
  rawUrl: string,
  source: BoardSource,
  mode: 'preview' | 'full' | 'thumb'
): string {
  const needsModeDerivation =
    (source === 'rule34' || source === 'gelbooru') &&
    rawUrl.includes('/thumbnails/') &&
    mode !== 'thumb';
  return needsModeDerivation ? `${source}:${mode}:${rawUrl}` : `${source}:${rawUrl}`;
}

async function resolveImageCandidates(
  rawUrl: string,
  source: BoardSource,
  mode: 'preview' | 'full' | 'thumb',
  cacheKey: string,
  fallbackUrl?: string
): Promise<string[]> {
  const cachedResolved = getResolvedCache(cacheKey);
  const candidates: string[] = [];

  if (cachedResolved) {
    candidates.push(cachedResolved);
  } else if (
    (source === 'rule34' || source === 'gelbooru') &&
    rawUrl.includes('/thumbnails/') &&
    mode !== 'thumb'
  ) {
    const derived = deriveBooruHighResCandidates(rawUrl, mode);
    const highResCandidates = derived.slice(0, -1);
    const winner = await findFirstValidCandidate(highResCandidates, (c, sig) =>
      probeImageCandidate(c, source, sig)
    );
    if (winner) {
      candidates.push(winner);
    }
    candidates.push(rawUrl);
  } else {
    candidates.push(rawUrl);
  }

  if (
    fallbackUrl &&
    isAllowedMediaUrl(fallbackUrl, source) &&
    !candidates.includes(fallbackUrl)
  ) {
    candidates.push(fallbackUrl);
  }

  return candidates;
}

export type ProxiedImageResult =
  | {
      kind: 'cached';
      buffer: Buffer;
      contentType: string;
      etag: string;
    }
  | {
      kind: 'stream';
      response: Response;
      contentType: string;
      contentLength: number | null;
    };

export async function openProxiedImage(
  rawUrl: string,
  source: BoardSource,
  mode: 'preview' | 'full' | 'thumb',
  fallbackUrl?: string,
  externalSignal?: AbortSignal
): Promise<ProxiedImageResult | null> {
  if (!isAllowedMediaUrl(rawUrl, source)) {
    return null;
  }

  const cacheKey = getImageCacheKey(rawUrl, source, mode);
  const cachedBytes = getCachedImageBytes(cacheKey);
  if (cachedBytes) {
    return { kind: 'cached', ...cachedBytes };
  }

  const existingFlight = inFlightImageFetches.get(cacheKey);
  if (existingFlight) {
    const hit = await existingFlight;
    return hit ? { kind: 'cached', ...hit } : null;
  }

  const candidates = await resolveImageCandidates(
    rawUrl,
    source,
    mode,
    cacheKey,
    fallbackUrl
  );

  for (const candidate of candidates) {
    try {
      const res = await safeFetchImage(candidate, source, externalSignal);
      if (!res) continue;

      const contentLength = Number(res.headers.get('content-length') || '0');
      if (contentLength > 20 * 1024 * 1024) {
        res.body?.cancel?.().catch(() => undefined);
        continue;
      }

      const contentType = res.headers.get('content-type') || 'image/jpeg';

      // Stream full-size or large (>1MB) uncached images directly to client for instant progressive paint
      if (
        res.body &&
        (contentLength > LARGE_IMAGE_STREAM_THRESHOLD ||
          (mode === 'full' && (contentLength === 0 || contentLength > 512 * 1024)))
      ) {
        setResolvedCache(cacheKey, candidate);
        return {
          kind: 'stream',
          response: res,
          contentType,
          contentLength: Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null,
        };
      }

      const bufferTask = (async () => {
        const arrayBuffer = await res.arrayBuffer();
        if (
          arrayBuffer.byteLength === 0 ||
          arrayBuffer.byteLength > 20 * 1024 * 1024
        ) {
          return null;
        }
        const buffer = (
          typeof Buffer !== 'undefined'
            ? Buffer.from(arrayBuffer)
            : new Uint8Array(arrayBuffer)
        ) as Buffer;
        const etag = `"${hashShortHex(`${candidate}:${buffer.length}`, 16)}"`;
        setResolvedCache(cacheKey, candidate);
        setCachedImageBytes(cacheKey, buffer, contentType, etag);
        return { buffer, contentType, etag };
      })();

      inFlightImageFetches.set(cacheKey, bufferTask);
      try {
        const loaded = await bufferTask;
        if (loaded) {
          return { kind: 'cached', ...loaded };
        }
      } finally {
        inFlightImageFetches.delete(cacheKey);
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

export async function fetchProxiedImage(
  rawUrl: string,
  source: BoardSource,
  mode: 'preview' | 'full' | 'thumb',
  fallbackUrl?: string
): Promise<{ buffer: Buffer; contentType: string; etag: string } | null> {
  if (!isAllowedMediaUrl(rawUrl, source)) {
    return null;
  }

  const cacheKey = getImageCacheKey(rawUrl, source, mode);
  const cachedBytes = getCachedImageBytes(cacheKey);
  if (cachedBytes) {
    return cachedBytes;
  }

  const existingFlight = inFlightImageFetches.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async () => {
    const candidates = await resolveImageCandidates(
      rawUrl,
      source,
      mode,
      cacheKey,
      fallbackUrl
    );

    for (const candidate of candidates) {
      try {
        const res = await safeFetchImage(candidate, source);
        if (!res) continue;

        const contentLength = Number(res.headers.get('content-length') || '0');
        if (contentLength > 20 * 1024 * 1024) {
          res.body?.cancel?.().catch(() => undefined);
          continue;
        }

        const arrayBuffer = await res.arrayBuffer();
        if (
          arrayBuffer.byteLength === 0 ||
          arrayBuffer.byteLength > 20 * 1024 * 1024
        ) {
          continue;
        }

        const buffer = (
          typeof Buffer !== 'undefined'
            ? Buffer.from(arrayBuffer)
            : new Uint8Array(arrayBuffer)
        ) as Buffer;
        const contentType = res.headers.get('content-type') || 'image/jpeg';
        const etag = `"${hashShortHex(`${candidate}:${buffer.length}`, 16)}"`;

        setResolvedCache(cacheKey, candidate);
        setCachedImageBytes(cacheKey, buffer, contentType, etag);
        return { buffer, contentType, etag };
      } catch {
        // Try next candidate
      }
    }

    return null;
  })();

  inFlightImageFetches.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightImageFetches.delete(cacheKey);
  }
}

// ── Strictly Site-Scoped Autocomplete ──

async function queryRule34Autocomplete(
  term: string,
  parentSignal?: AbortSignal
): Promise<RawTagSuggestion[]> {
  const { signal, cleanup } = createLinkedTimeoutSignal(1800, parentSignal);
  try {
    const res = await upstreamFetch(
      `https://api.rule34.xxx/autocomplete.php?q=${encodeURIComponent(term)}`,
      {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
        signal,
      }
    );
    return res.ok ? parseRule34AutocompleteJson(await res.json()) : [];
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function queryTbibAutocomplete(
  term: string,
  includeWildcard = true,
  parentSignal?: AbortSignal
): Promise<RawTagSuggestion[]> {
  const cleanTerm = term.trim().replace(/\s+/g, '_');
  if (!cleanTerm) return [];

  const headers = {
    'User-Agent': BROWSER_UA,
    Referer: REFERER_BY_SOURCE.tbib,
  };

  // 1. Fast prefix autocomplete (~190ms, sorted by count)
  const prefixTimeout = createLinkedTimeoutSignal(1500, parentSignal);
  const prefixTask = upstreamFetch(
    `https://tbib.org/autocomplete.php?q=${encodeURIComponent(cleanTerm)}`,
    {
      headers: { ...headers, Accept: 'application/json' },
      signal: prefixTimeout.signal,
    }
  )
    .then(async (res) =>
      res.ok ? parseTbibAutocompleteJson(await res.json()) : []
    )
    .catch(() => [] as RawTagSuggestion[])
    .finally(() => prefixTimeout.cleanup());

  if (!includeWildcard || cleanTerm.length < 2) {
    return prefixTask;
  }

  // 2. Full TBIB wildcard tag list sorted by highest post count (finds substring tags like `honkai:_star_rail` for `star_rail`)
  const wildcardListUrl = new URL('https://tbib.org/index.php');
  wildcardListUrl.searchParams.set('page', 'tags');
  wildcardListUrl.searchParams.set('s', 'list');
  wildcardListUrl.searchParams.set('tags', `*${cleanTerm}*`);
  wildcardListUrl.searchParams.set('sort', 'desc');
  wildcardListUrl.searchParams.set('order_by', 'index_count');

  const wildcardTimeout = createLinkedTimeoutSignal(1500, parentSignal);
  const wildcardTask = upstreamFetch(wildcardListUrl.toString(), {
    headers: { ...headers, Accept: 'text/html,*/*' },
    signal: wildcardTimeout.signal,
  })
    .then(async (res) =>
      res.ok ? parseTbibTagListHtml(await res.text()) : []
    )
    .catch(() => [] as RawTagSuggestion[])
    .finally(() => wildcardTimeout.cleanup());

  const [prefixHits, wildcardHits] = await Promise.all([
    prefixTask,
    wildcardTask,
  ]);
  const combined = [...prefixHits, ...wildcardHits];

  // Fallback to DAPI wildcard XML only when both returned sparse hits (e.g. >1000 matches refine notice)
  if (combined.length < 5 && cleanTerm.length >= 3 && !parentSignal?.aborted) {
    const xmlTimeout = createLinkedTimeoutSignal(1400, parentSignal);
    try {
      const xmlUrl = new URL('https://tbib.org/index.php');
      xmlUrl.searchParams.set('page', 'dapi');
      xmlUrl.searchParams.set('s', 'tag');
      xmlUrl.searchParams.set('q', 'index');
      xmlUrl.searchParams.set('limit', '25');
      xmlUrl.searchParams.set('name_pattern', `%${cleanTerm}%`);
      const xmlRes = await upstreamFetch(xmlUrl.toString(), {
        headers: { ...headers, Accept: 'application/xml,text/xml,*/*' },
        signal: xmlTimeout.signal,
      });
      if (xmlRes.ok) {
        combined.push(...parseTbibTagsXml(await xmlRes.text()));
      }
    } catch {
      // Ignore fallback timeout
    } finally {
      xmlTimeout.cleanup();
    }
  }

  return combined;
}

async function queryAllTheFallenAutocomplete(
  term: string,
  clientCreds?: SiteCredentials,
  parentSignal?: AbortSignal
): Promise<RawTagSuggestion[]> {
  const { signal, cleanup } = createLinkedTimeoutSignal(1600, parentSignal);
  try {
    const auth = resolveAllTheFallenAuth(clientCreds);
    const url = new URL('https://booru.allthefallen.moe/autocomplete.json');
    url.searchParams.set('search[query]', term);
    url.searchParams.set('search[type]', 'tag_query');
    url.searchParams.set('limit', '15');
    if (auth?.username && auth?.apiKey) {
      url.searchParams.set('login', auth.username);
      url.searchParams.set('api_key', auth.apiKey);
    }

    const headers: Record<string, string> = {
      'User-Agent': BROWSER_UA,
      Referer: REFERER_BY_SOURCE.allthefallen,
      Accept: 'application/json',
    };
    if (auth?.username && auth?.apiKey) {
      headers.Authorization = `Basic ${encodeBase64Utf8(
        `${auth.username}:${auth.apiKey}`
      )}`;
    }
    const cookie = sanitizeCookieHeader(auth?.authToken);
    if (cookie) {
      headers.Cookie = cookie;
    }

    const res = await upstreamFetch(url.toString(), {
      headers,
      signal,
    });
    if (!res.ok) return [];
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return [];
    return parseAllTheFallenAutocompleteJson(await res.json());
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function queryGelbooruAutocomplete(
  term: string,
  parentSignal?: AbortSignal
): Promise<RawTagSuggestion[]> {
  const { signal, cleanup } = createLinkedTimeoutSignal(1800, parentSignal);
  try {
    const url = new URL('https://gelbooru.com/index.php');
    url.searchParams.set('page', 'autocomplete2');
    url.searchParams.set('term', term);
    url.searchParams.set('type', 'tag_query');
    url.searchParams.set('limit', '15');

    const res = await upstreamFetch(url.toString(), {
      headers: {
        'User-Agent': BROWSER_UA,
        Referer: 'https://gelbooru.com/',
        Accept: 'application/json',
      },
      signal,
    });
    return res.ok ? parseGelbooruAutocompleteJson(await res.json()) : [];
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function queryDanbooruAutocomplete(
  term: string,
  parentSignal?: AbortSignal
): Promise<RawTagSuggestion[]> {
  const { signal, cleanup } = createLinkedTimeoutSignal(1800, parentSignal);
  try {
    const url = new URL('https://danbooru.donmai.us/autocomplete.json');
    url.searchParams.set('search[query]', term);
    url.searchParams.set('search[type]', 'tag_query');
    url.searchParams.set('limit', '15');

    const res = await upstreamFetch(url.toString(), {
      headers: { 'User-Agent': DANBOORU_UA, Accept: 'application/json' },
      signal,
    });
    return res.ok ? parseDanbooruAutocompleteJson(await res.json()) : [];
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function queryPahealAutocomplete(
  term: string,
  parentSignal?: AbortSignal
): Promise<RawTagSuggestion[]> {
  const { signal, cleanup } = createLinkedTimeoutSignal(1600, parentSignal);
  try {
    const res = await upstreamFetch(
      `https://rule34.paheal.net/api/internal/autocomplete?s=${encodeURIComponent(
        term
      )}`,
      {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: 'https://rule34.paheal.net/',
          Accept: 'application/json',
        },
        signal,
      }
    );
    return res.ok ? parsePahealAutocompleteJson(await res.json()) : [];
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function queryRule34VideoAutocomplete(
  term: string
): Promise<RawTagSuggestion[]> {
  const [tags, cats, models] = await Promise.all([
    queryRule34VideoAutocompleteEndpoint('tags_json.php', 'tag', term),
    queryRule34VideoAutocompleteEndpoint(
      'categories_json.php',
      'category',
      term
    ),
    queryRule34VideoAutocompleteEndpoint('models_json.php', 'model', term),
  ]);
  return [...tags, ...cats, ...models];
}

const inFlightTagQueries = new Map<string, Promise<TagSuggestionsResponse>>();

export async function fetchTagSuggestions(
  rawQuery: string,
  source: SourceFilter,
  clientAuth?: BoardAuthMap,
  parentSignal?: AbortSignal
): Promise<TagSuggestionsResponse> {
  const query = rawQuery.trim();
  if (!query) {
    return { query: '', suggestions: [] };
  }

  const authKey =
    source === 'allthefallen' || source === 'all'
      ? authFingerprint(clientAuth)
      : 'anon';
  const cacheKey = `${source}|${query.toLowerCase()}|${authKey}`;
  const cached = tagsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const existingInFlight = inFlightTagQueries.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const taskPromise = (async (): Promise<TagSuggestionsResponse> => {
    const booruQuery = query.replace(/\s+/g, '_');
    const words = query.replace(/_/g, ' ').split(/\s+/).filter(Boolean);
    const queryVariants = [booruQuery];
    if (words.length === 2) {
      const reversed = `${words[1]}_${words[0]}`;
      if (reversed.toLowerCase() !== booruQuery.toLowerCase()) {
        queryVariants.push(reversed);
      }
    }

    const tasks: Array<Promise<RawTagSuggestion[]>> = [];

    // Strict single-site isolation so tags NEVER mix across platforms when viewing a specific site
    if (source === 'danbooru') {
      for (const q of queryVariants) tasks.push(queryDanbooruAutocomplete(q, parentSignal));
    } else if (source === 'paheal') {
      for (const q of queryVariants) tasks.push(queryPahealAutocomplete(q, parentSignal));
    } else if (source === 'rule34') {
      for (const q of queryVariants) tasks.push(queryRule34Autocomplete(q, parentSignal));
    } else if (source === 'gelbooru') {
      for (const q of queryVariants) tasks.push(queryGelbooruAutocomplete(q, parentSignal));
    } else if (source === 'tbib') {
      for (const q of queryVariants) tasks.push(queryTbibAutocomplete(q, true, parentSignal));
    } else if (source === 'allthefallen') {
      for (const q of queryVariants) {
        tasks.push(queryAllTheFallenAutocomplete(q, clientAuth?.allthefallen, parentSignal));
      }
    } else if (source === 'rule34video') {
      tasks.push(queryRule34VideoAutocomplete(query));
    } else {
      // All Sites: query primary boards fast without blocking on the slowest straggler
      tasks.push(queryDanbooruAutocomplete(booruQuery, parentSignal));
      tasks.push(queryRule34Autocomplete(booruQuery, parentSignal));
      tasks.push(queryGelbooruAutocomplete(booruQuery, parentSignal));
      tasks.push(queryTbibAutocomplete(booruQuery, false, parentSignal));
      tasks.push(queryPahealAutocomplete(booruQuery, parentSignal));
      tasks.push(
        queryAllTheFallenAutocomplete(booruQuery, clientAuth?.allthefallen, parentSignal)
      );
      if (queryVariants.length > 1) {
        tasks.push(queryDanbooruAutocomplete(queryVariants[1], parentSignal));
        tasks.push(queryRule34Autocomplete(queryVariants[1], parentSignal));
      }
      if (query.length >= 2) {
        tasks.push(queryRule34VideoAutocomplete(query));
      }
    }

    const preserveExact = source === 'rule34video' || source === 'paheal';
    const buildResponse = (raw: RawTagSuggestion[]): TagSuggestionsResponse => {
      const scopedRaw =
        source === 'all' ? raw : raw.filter((item) => item.source === source);
      const suggestions = mergeAndSortTagSuggestions(
        scopedRaw,
        query,
        15,
        preserveExact
      );
      return { query, suggestions };
    };

    const writeCache = (response: TagSuggestionsResponse) => {
      if (response.suggestions.length === 0) return;
      if (tagsCache.size >= MAX_TAGS_CACHE) {
        const oldest = tagsCache.keys().next().value;
        if (oldest !== undefined) tagsCache.delete(oldest);
      }
      tagsCache.set(cacheKey, {
        expiresAt: Date.now() + TAGS_CACHE_TTL_MS,
        data: response,
      });
    };

    let allRaw: RawTagSuggestion[];

    if (source === 'all' && tasks.length > 1) {
      // Fast-return race: once fast boards respond (e.g. Danbooru/Rule34/Gelbooru in ~150ms),
      // wait at most 220ms for other fast peers instead of blocking 2-3s on a slow straggler!
      // Any late stragglers still upgrade the cache in the background for the next keystroke.
      allRaw = await new Promise<RawTagSuggestion[]>((resolve) => {
        const collected: RawTagSuggestion[] = [];
        let settledCount = 0;
        let nonEmptyBoards = 0;
        let resolved = false;
        let graceTimer: ReturnType<typeof setTimeout> | null = null;
        let hardTimer: ReturnType<typeof setTimeout> | null = null;

        const finishEarly = () => {
          if (resolved) return;
          resolved = true;
          if (graceTimer !== null) clearTimeout(graceTimer);
          if (hardTimer !== null) clearTimeout(hardTimer);
          resolve([...collected]);
        };

        const onAbort = () => finishEarly();
        parentSignal?.addEventListener('abort', onAbort, { once: true });

        hardTimer = setTimeout(finishEarly, 1100);

        for (const t of tasks) {
          t.then((items) => {
            if (items.length > 0) {
              collected.push(...items);
              nonEmptyBoards++;
              if (!resolved && (nonEmptyBoards >= 2 || collected.length >= 8) && graceTimer === null) {
                graceTimer = setTimeout(finishEarly, 220);
              }
            }
          })
            .catch(() => undefined)
            .finally(() => {
              settledCount++;
              if (settledCount === tasks.length) {
                parentSignal?.removeEventListener('abort', onAbort);
                if (!resolved) {
                  finishEarly();
                } else if (collected.length > 0) {
                  // Late boards finished — enrich cache silently for instant repeat/prefix lookups
                  writeCache(buildResponse(collected));
                }
              }
            });
        }
      });
    } else {
      allRaw = (await Promise.all(tasks)).flat();
    }

    const response = buildResponse(allRaw);
    writeCache(response);
    return response;
  })();

  inFlightTagQueries.set(cacheKey, taskPromise);
  try {
    return await taskPromise;
  } finally {
    inFlightTagQueries.delete(cacheKey);
  }
}

// ── Video Streaming Proxy (Redirect Cache + 768KB Head-Chunk Pre-Warm Buffer) ──

export const VIDEO_HEAD_CHUNK_BYTES = 384 * 1024;
export const VIDEO_TAIL_CHUNK_BYTES = 256 * 1024;
const MAX_VIDEO_HEAD_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB
const MAX_VIDEO_HEAD_CACHE_ENTRIES = 64;
const VIDEO_HEAD_CACHE_TTL_MS = 10 * 60 * 1000;

const videoRedirectCache = new Map<string, { url: string; expiresAt: number }>();
const MAX_VIDEO_REDIRECT_CACHE = 600;
const VIDEO_REDIRECT_TTL_MS = 8 * 60 * 1000;

function getVideoRedirectCache(source: BoardSource, url: string): string | undefined {
  const key = `${source}:${url}`;
  const hit = videoRedirectCache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    videoRedirectCache.delete(key);
    return undefined;
  }
  return hit.url;
}

function setVideoRedirectCache(source: BoardSource, url: string, finalUrl: string): void {
  if (!finalUrl || finalUrl === url || !isAllowedMediaUrl(finalUrl, source)) return;
  const key = `${source}:${url}`;
  if (videoRedirectCache.size >= MAX_VIDEO_REDIRECT_CACHE) {
    const oldest = videoRedirectCache.keys().next().value;
    if (oldest !== undefined) videoRedirectCache.delete(oldest);
  }
  videoRedirectCache.set(key, {
    url: finalUrl,
    expiresAt: Date.now() + VIDEO_REDIRECT_TTL_MS,
  });
}

function deleteVideoRedirectCache(source: BoardSource, url: string): void {
  videoRedirectCache.delete(`${source}:${url}`);
}

export interface CachedVideoHead {
  bytes: Uint8Array;
  contentType: string;
  totalSize: number | null;
  finalUrl: string;
  expiresAt: number;
}

const videoHeadCache = new Map<string, CachedVideoHead>();
let videoHeadCacheTotalBytes = 0;
const inFlightVideoWarms = new Map<string, Promise<boolean>>();

export function getCachedVideoHead(
  resolvedUrl: string,
  source: BoardSource
): CachedVideoHead | null {
  const key = `${source}:${resolvedUrl}`;
  const hit = videoHeadCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    videoHeadCache.delete(key);
    videoHeadCacheTotalBytes = Math.max(0, videoHeadCacheTotalBytes - hit.bytes.byteLength);
    return null;
  }
  // Refresh LRU order
  videoHeadCache.delete(key);
  videoHeadCache.set(key, hit);
  return hit;
}

export function setCachedVideoHead(
  resolvedUrl: string,
  source: BoardSource,
  entry: Omit<CachedVideoHead, 'expiresAt'>
): void {
  if (entry.bytes.byteLength === 0 || entry.bytes.byteLength > VIDEO_HEAD_CHUNK_BYTES) {
    return;
  }
  const key = `${source}:${resolvedUrl}`;
  const existing = videoHeadCache.get(key);
  if (existing) {
    videoHeadCacheTotalBytes = Math.max(
      0,
      videoHeadCacheTotalBytes - existing.bytes.byteLength
    );
    videoHeadCache.delete(key);
  }
  while (
    videoHeadCache.size >= MAX_VIDEO_HEAD_CACHE_ENTRIES ||
    videoHeadCacheTotalBytes + entry.bytes.byteLength > MAX_VIDEO_HEAD_CACHE_BYTES
  ) {
    const oldestKey = videoHeadCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = videoHeadCache.get(oldestKey);
    if (oldest) {
      videoHeadCacheTotalBytes = Math.max(
        0,
        videoHeadCacheTotalBytes - oldest.bytes.byteLength
      );
    }
    videoHeadCache.delete(oldestKey);
  }
  videoHeadCache.set(key, {
    ...entry,
    expiresAt: Date.now() + VIDEO_HEAD_CACHE_TTL_MS,
  });
  videoHeadCacheTotalBytes += entry.bytes.byteLength;
}

export interface CachedVideoTailEntry {
  tailStart: number;
  bytes: Uint8Array;
  contentType: string;
  totalSize: number;
  expiresAt: number;
}
const videoTailCache = new Map<string, CachedVideoTailEntry>();
const MAX_VIDEO_TAIL_CACHE_BYTES = 12 * 1024 * 1024;
let videoTailCacheTotalBytes = 0;

export function getCachedVideoTail(
  resolvedUrl: string,
  source: BoardSource
): CachedVideoTailEntry | null {
  const key = `${source}:${resolvedUrl}`;
  const hit = videoTailCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    videoTailCacheTotalBytes = Math.max(
      0,
      videoTailCacheTotalBytes - hit.bytes.byteLength
    );
    videoTailCache.delete(key);
    return null;
  }
  return hit;
}

function setCachedVideoTail(
  resolvedUrl: string,
  source: BoardSource,
  entry: Omit<CachedVideoTailEntry, 'expiresAt'>
): void {
  if (entry.bytes.byteLength === 0 || entry.bytes.byteLength > VIDEO_TAIL_CHUNK_BYTES + 4096) {
    return;
  }
  const key = `${source}:${resolvedUrl}`;
  const existing = videoTailCache.get(key);
  if (existing) {
    videoTailCacheTotalBytes = Math.max(
      0,
      videoTailCacheTotalBytes - existing.bytes.byteLength
    );
    videoTailCache.delete(key);
  }
  while (
    videoTailCache.size >= 40 ||
    videoTailCacheTotalBytes + entry.bytes.byteLength > MAX_VIDEO_TAIL_CACHE_BYTES
  ) {
    const oldestKey = videoTailCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = videoTailCache.get(oldestKey);
    if (oldest) {
      videoTailCacheTotalBytes = Math.max(
        0,
        videoTailCacheTotalBytes - oldest.bytes.byteLength
      );
    }
    videoTailCache.delete(oldestKey);
  }
  videoTailCache.set(key, {
    ...entry,
    expiresAt: Date.now() + VIDEO_HEAD_CACHE_TTL_MS,
  });
  videoTailCacheTotalBytes += entry.bytes.byteLength;
}

export function evictCachedVideoHead(resolvedUrl: string, source: BoardSource): void {
  const key = `${source}:${resolvedUrl}`;
  const existing = videoHeadCache.get(key);
  if (existing) {
    videoHeadCacheTotalBytes = Math.max(
      0,
      videoHeadCacheTotalBytes - existing.bytes.byteLength
    );
    videoHeadCache.delete(key);
  }
  const existingTail = videoTailCache.get(key);
  if (existingTail) {
    videoTailCacheTotalBytes = Math.max(
      0,
      videoTailCacheTotalBytes - existingTail.bytes.byteLength
    );
    videoTailCache.delete(key);
  }
  deleteVideoRedirectCache(source, resolvedUrl);
}

async function probeVideoCandidate(
  url: string,
  source: BoardSource,
  parentSignal?: AbortSignal
): Promise<boolean> {
  if (!isAllowedMediaUrl(url, source)) return false;
  const { signal, cleanup } = createLinkedTimeoutSignal(3000, parentSignal);
  try {
    const res = await upstreamFetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      headers: {
        'User-Agent': source === 'danbooru' ? DANBOORU_UA : BROWSER_UA,
        Referer: REFERER_BY_SOURCE[source],
        Accept: 'video/mp4,video/webm,video/*',
      },
      signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (loc) {
        const nextUrl = new URL(loc, url).toString();
        return isAllowedMediaUrl(nextUrl, source);
      }
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    return (
      res.ok &&
      (contentType.startsWith('video/') ||
        contentType === 'application/octet-stream')
    );
  } catch {
    return false;
  } finally {
    cleanup();
  }
}

export async function fetchVideoQualities(
  rawUrl: string,
  source: BoardSource
): Promise<VideoQualitiesResponse> {
  if (!isAllowedMediaUrl(rawUrl, source)) {
    return { qualities: [], defaultQuality: null };
  }

  if (
    source === 'rule34video' &&
    /^https:\/\/rule34video\.com\/video\/\d+\//i.test(rawUrl)
  ) {
    let qualities = getCachedVideoQualities(rawUrl);
    if (!qualities) {
      const detail = await fetchAndCacheRule34VideoDetail(rawUrl);
      qualities = detail?.qualities || [];
    }
    const stripped = qualities.map(({ id, label, height }) => ({
      id,
      label,
      height,
    }));
    return {
      qualities: stripped,
      defaultQuality: stripped[0]?.id || null,
    };
  }

  return {
    qualities: [{ id: 'original', label: 'Original', height: 0 }],
    defaultQuality: 'original',
  };
}

export async function resolveVideoMediaUrl(
  rawUrl: string,
  source: BoardSource,
  preferredQuality = 'max'
): Promise<string | null> {
  if (!isAllowedMediaUrl(rawUrl, source)) return null;

  const normQuality = (preferredQuality || 'max').trim().toLowerCase();
  const isMax = !normQuality || normQuality === 'max';

  if (
    source === 'rule34video' &&
    /^https:\/\/rule34video\.com\/video\/\d+\//i.test(rawUrl)
  ) {
    let qualities = getCachedVideoQualities(rawUrl);
    if (!qualities) {
      const detail = await fetchAndCacheRule34VideoDetail(rawUrl);
      qualities = detail?.qualities || [];
    }
    const picked = pickQualityVariant(qualities, normQuality);
    if (picked?.url && isAllowedMediaUrl(picked.url, 'rule34video')) {
      return picked.url;
    }
    return null;
  }

  const cacheKey = isMax
    ? `video:${source}:${rawUrl}`
    : `video:${source}:${normQuality}:${rawUrl}`;
  const cached = getResolvedCache(cacheKey);
  if (cached && isAllowedMediaUrl(cached, source)) {
    return cached;
  }

  if (
    source === 'rule34video' &&
    rawUrl.includes('rule34video.com/get_file/')
  ) {
    return rawUrl;
  }

  if (
    source === 'danbooru' ||
    source === 'paheal' ||
    source === 'tbib' ||
    source === 'allthefallen'
  ) {
    setResolvedCache(cacheKey, rawUrl);
    return rawUrl;
  }

  const candidates = deriveBooruVideoCandidates(rawUrl, source);
  if (candidates.length === 1) {
    setResolvedCache(cacheKey, candidates[0]);
    return candidates[0];
  }
  if (candidates.length > 1) {
    const winner = await findFirstValidCandidate(candidates, (c, sig) =>
      probeVideoCandidate(c, source, sig)
    );
    if (winner) {
      setResolvedCache(cacheKey, winner);
      return winner;
    }
  }

  return null;
}

export async function safeFetchVideoStream(
  url: string,
  source: BoardSource,
  rangeHeader: string | undefined,
  signal: AbortSignal
): Promise<{ response: Response; finalUrl: string } | null> {
  const referer = REFERER_BY_SOURCE[source];

  const makeHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {
      'User-Agent': source === 'danbooru' ? DANBOORU_UA : BROWSER_UA,
      Referer: referer,
      Accept: 'video/mp4,video/webm,video/*;q=0.9,*/*;q=0.5',
    };
    if (rangeHeader) {
      headers.Range = rangeHeader;
    }
    return headers;
  };

  // Fast path: skip 302 redirect chains by hitting cached final CDN URL directly
  const cachedFinal = getVideoRedirectCache(source, url);
  if (cachedFinal && cachedFinal !== url && isAllowedMediaUrl(cachedFinal, source)) {
    try {
      const directRes = await upstreamFetch(cachedFinal, {
        method: 'GET',
        redirect: 'manual',
        headers: makeHeaders(),
        signal,
      });
      if (directRes.ok || directRes.status === 206 || directRes.status === 416) {
        return { response: directRes, finalUrl: cachedFinal };
      }
      directRes.body?.cancel?.().catch(() => undefined);
      deleteVideoRedirectCache(source, url);
    } catch {
      if (signal.aborted) return null;
      deleteVideoRedirectCache(source, url);
    }
  }

  let currentUrl = url;
  for (let hop = 0; hop < 4; hop++) {
    if (!isAllowedMediaUrl(currentUrl, source)) {
      return null;
    }

    const res = await upstreamFetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: makeHeaders(),
      signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      res.body?.cancel?.().catch(() => undefined);
      if (!location) return null;
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return null;
      }
      continue;
    }

    if ((res.ok || res.status === 206) && currentUrl !== url) {
      setVideoRedirectCache(source, url, currentUrl);
    }

    return { response: res, finalUrl: currentUrl };
  }

  return null;
}

function parseContentRangeTotal(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (!match) return null;
  const total = Number.parseInt(match[1], 10);
  return Number.isFinite(total) && total > 0 ? total : null;
}

export function getCachedPostTagsForVideoUrl(
  rawUrl: string,
  source: BoardSource
): PostTagsResponse | null {
  if (source !== 'rule34video') return null;
  const idMatch = rawUrl.match(/\/video\/(\d+)\//i)?.[1];
  if (!idMatch) return null;
  const cached = postTagsCache.get(`rule34video:${idMatch}`);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  return null;
}

export async function warmVideoMedia(
  rawUrl: string,
  source: BoardSource,
  preferredQuality = 'max'
): Promise<boolean> {
  if (!isAllowedMediaUrl(rawUrl, source)) return false;

  const normQuality = (preferredQuality || 'max').trim().toLowerCase();
  const warmKey = `${source}:${normQuality}:${rawUrl}`;
  const existingFlight = inFlightVideoWarms.get(warmKey);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async (): Promise<boolean> => {
    try {
      const resolvedUrl = await resolveVideoMediaUrl(
        rawUrl,
        source,
        normQuality
      );
      if (!resolvedUrl || !isAllowedMediaUrl(resolvedUrl, source)) {
        return false;
      }
      if (getCachedVideoHead(resolvedUrl, source)) {
        return true;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const rangeEnd = VIDEO_HEAD_CHUNK_BYTES - 1;
        const streamResult = await safeFetchVideoStream(
          resolvedUrl,
          source,
          `bytes=0-${rangeEnd}`,
          controller.signal
        );
        if (!streamResult) return false;

        const { response: upstream, finalUrl } = streamResult;
        const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
        if (
          (!upstream.ok && upstream.status !== 206) ||
          (!rawCt.startsWith('video/') && rawCt !== 'application/octet-stream')
        ) {
          upstream.body?.cancel?.().catch(() => undefined);
          return false;
        }

        const contentType = rawCt.startsWith('video/')
          ? rawCt
          : finalUrl.toLowerCase().includes('.webm')
            ? 'video/webm'
            : 'video/mp4';

        let totalSize = parseContentRangeTotal(
          upstream.headers.get('content-range')
        );
        if (totalSize === null && upstream.status === 200) {
          const cl = Number.parseInt(
            upstream.headers.get('content-length') || '',
            10
          );
          if (Number.isFinite(cl) && cl > 0) {
            totalSize = cl;
          }
        }

        // Read up to VIDEO_HEAD_CHUNK_BYTES cleanly even if upstream ignored Range
        let bytes: Uint8Array;
        if (upstream.status === 206) {
          const ab = await upstream.arrayBuffer();
          bytes = new Uint8Array(
            ab,
            0,
            Math.min(ab.byteLength, VIDEO_HEAD_CHUNK_BYTES)
          );
        } else if (upstream.body) {
          const reader = upstream.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          try {
            while (received < VIDEO_HEAD_CHUNK_BYTES) {
              const { done, value } = await reader.read();
              if (done || !value) break;
              const remaining = VIDEO_HEAD_CHUNK_BYTES - received;
              const slice =
                value.byteLength > remaining
                  ? value.subarray(0, remaining)
                  : value;
              chunks.push(slice);
              received += slice.byteLength;
              if (received >= VIDEO_HEAD_CHUNK_BYTES) {
                reader.cancel().catch(() => undefined);
                break;
              }
            }
          } catch {
            // Partial read is fine if aborted
          }
          bytes = new Uint8Array(received);
          let offset = 0;
          for (const c of chunks) {
            bytes.set(c, offset);
            offset += c.byteLength;
          }
        } else {
          return false;
        }

        if (bytes.byteLength > 0) {
          setCachedVideoHead(resolvedUrl, source, {
            bytes,
            contentType,
            totalSize,
            finalUrl,
          });
          if (
            contentType === 'video/mp4' &&
            totalSize !== null &&
            mp4NeedsTailMoov(bytes, totalSize) &&
            !getCachedVideoTail(resolvedUrl, source)
          ) {
            const tailStart = Math.max(
              bytes.byteLength,
              totalSize - VIDEO_TAIL_CHUNK_BYTES
            );
            if (tailStart < totalSize) {
              try {
                const tailRes = await safeFetchVideoStream(
                  resolvedUrl,
                  source,
                  `bytes=${tailStart}-${totalSize - 1}`,
                  controller.signal
                );
                const tailCr = (
                  tailRes?.response.headers.get('content-range') || ''
                ).toLowerCase();
                if (
                  tailRes &&
                  tailRes.response.status === 206 &&
                  tailCr.startsWith(`bytes ${tailStart}-`)
                ) {
                  const tailBytes = new Uint8Array(
                    await tailRes.response.arrayBuffer()
                  );
                  if (tailBytes.byteLength > 0) {
                    setCachedVideoTail(resolvedUrl, source, {
                      tailStart,
                      bytes: tailBytes,
                      contentType,
                      totalSize,
                    });
                  }
                } else {
                  tailRes?.response.body?.cancel?.().catch(() => undefined);
                }
              } catch {
                // Tail warm is best-effort
              }
            }
          }
          return true;
        }
        return false;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return false;
    }
  })();

  inFlightVideoWarms.set(warmKey, task);
  try {
    return await task;
  } finally {
    inFlightVideoWarms.delete(warmKey);
  }
}

// ── Tag Wiki Preview (Danbooru Wiki API) ──

interface CachedTagWiki {
  data: TagWikiResponse;
  expiresAt: number;
}
const tagWikiCache = new Map<string, CachedTagWiki>();
const TAG_WIKI_TTL_MS = 30 * 60 * 1000;

export async function fetchTagWiki(
  rawTag: string,
  clientAuth?: BoardAuthMap
): Promise<TagWikiResponse> {
  const cleanTag = rawTag.trim().toLowerCase().replace(/\s+/g, '_');
  if (!cleanTag) {
    return {
      tag: '',
      title: '',
      summary: '',
      otherNames: [],
      wikiUrl: null,
      found: false,
    };
  }

  const cached = tagWikiCache.get(cleanTag);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const auth = resolveDanbooruAuth(clientAuth?.danbooru);
  const headers: Record<string, string> = {
    'User-Agent': DANBOORU_UA,
    Accept: 'application/json',
  };
  if (auth) {
    headers.Authorization = `Basic ${encodeBase64Utf8(
      `${auth.username}:${auth.apiKey}`
    )}`;
  }

  const tryLookup = async (titleQuery: string): Promise<TagWikiResponse | null> => {
    const url = new URL('https://danbooru.donmai.us/wiki_pages.json');
    url.searchParams.set('search[title]', titleQuery);
    url.searchParams.set('limit', '1');
    const res = await upstreamFetch(url.toString(), {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!Array.isArray(json) || json.length === 0) return null;
    const page = json[0] as {
      title?: string;
      body?: string;
      other_names?: unknown[];
      is_deleted?: boolean;
    };
    if (!page || page.is_deleted) return null;
    const title = String(page.title || titleQuery);
    const summary = cleanDanbooruWikiText(String(page.body || ''), 320);
    const otherNames = Array.isArray(page.other_names)
      ? page.other_names
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .slice(0, 6)
      : [];
    return {
      tag: cleanTag,
      title,
      summary,
      otherNames,
      wikiUrl: `https://danbooru.donmai.us/wiki_pages/${encodeURIComponent(title)}`,
      found: Boolean(summary || otherNames.length > 0),
    };
  };

  try {
    let result = await tryLookup(cleanTag);
    if (!result && cleanTag.includes('-')) {
      result = await tryLookup(cleanTag.replace(/-/g, '_'));
    }
    const finalResult: TagWikiResponse = result || {
      tag: cleanTag,
      title: cleanTag,
      summary: '',
      otherNames: [],
      wikiUrl: `https://danbooru.donmai.us/wiki_pages/${encodeURIComponent(cleanTag)}`,
      found: false,
    };
    if (tagWikiCache.size > 300) {
      const oldest = tagWikiCache.keys().next().value;
      if (oldest !== undefined) tagWikiCache.delete(oldest);
    }
    tagWikiCache.set(cleanTag, {
      data: finalResult,
      expiresAt: Date.now() + TAG_WIKI_TTL_MS,
    });
    return finalResult;
  } catch {
    return {
      tag: cleanTag,
      title: cleanTag,
      summary: '',
      otherNames: [],
      wikiUrl: null,
      found: false,
    };
  }
}

// ── Single-Board Parent/Child Family Fetcher (Fixes Cross-Board ID Collisions) ──

interface CachedPostFamily {
  data: PostFamilyResponse;
  expiresAt: number;
}
const postFamilyCache = new Map<string, CachedPostFamily>();
const POST_FAMILY_TTL_MS = 3 * 60 * 1000;

async function fetchSingleBoardPostById(
  source: BoardSource,
  id: string,
  clientAuth?: BoardAuthMap
): Promise<BoardPost | null> {
  if (!/^\d+$/.test(id)) return null;
  try {
    if (source === 'danbooru' || source === 'allthefallen') {
      const origin =
        source === 'danbooru'
          ? 'https://danbooru.donmai.us'
          : 'https://booru.allthefallen.moe';
      const url = new URL(`${origin}/posts/${encodeURIComponent(id)}.json`);
      const headers: Record<string, string> = {
        'User-Agent': source === 'danbooru' ? DANBOORU_UA : BROWSER_UA,
        Accept: 'application/json',
      };
      if (source === 'danbooru') {
        const auth = resolveDanbooruAuth(clientAuth?.danbooru);
        if (auth) {
          headers.Authorization = `Basic ${encodeBase64Utf8(`${auth.username}:${auth.apiKey}`)}`;
        }
      } else {
        const auth = resolveAllTheFallenAuth(clientAuth?.allthefallen);
        headers.Referer = REFERER_BY_SOURCE.allthefallen;
        if (auth?.username && auth?.apiKey) {
          headers.Authorization = `Basic ${encodeBase64Utf8(`${auth.username}:${auth.apiKey}`)}`;
          url.searchParams.set('login', auth.username);
          url.searchParams.set('api_key', auth.apiKey);
        }
        const cookie = sanitizeCookieHeader(auth?.authToken);
        if (cookie) headers.Cookie = cookie;
      }
      const res = await upstreamFetch(url.toString(), {
        headers,
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return null;
      const item = await res.json();
      const parsed =
        source === 'danbooru'
          ? parseDanbooruPostsJson([item])
          : parseAllTheFallenPostsJson([item]);
      return parsed[0] || null;
    }

    if (source === 'gelbooru' || source === 'rule34' || source === 'tbib') {
      const apiUrl = new URL(
        source === 'gelbooru'
          ? 'https://gelbooru.com/index.php'
          : source === 'rule34'
            ? 'https://api.rule34.xxx/index.php'
            : 'https://tbib.org/index.php'
      );
      apiUrl.searchParams.set('page', 'dapi');
      apiUrl.searchParams.set('s', 'post');
      apiUrl.searchParams.set('q', 'index');
      apiUrl.searchParams.set('id', id);
      if (source !== 'tbib') apiUrl.searchParams.set('json', '1');
      const creds =
        source === 'gelbooru'
          ? resolveGelbooruAuth(clientAuth?.gelbooru)
          : source === 'rule34'
            ? resolveRule34Auth(clientAuth?.rule34)
            : resolveTbibAuth(clientAuth?.tbib);
      if (source === 'rule34' && !creds) return null;
      if (creds?.apiKey && creds?.userId) {
        apiUrl.searchParams.set('api_key', creds.apiKey);
        apiUrl.searchParams.set('user_id', creds.userId);
      }
      const res = await upstreamFetch(apiUrl.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: REFERER_BY_SOURCE[source],
          Accept: source === 'tbib' ? 'application/xml,text/xml,*/*' : 'application/json',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return null;
      const txt = (await res.text()).trim();
      if (!txt) return null;
      const parsed =
        source === 'tbib'
          ? parseTbibXml(txt)
          : source === 'gelbooru'
            ? parseGelbooruJson(JSON.parse(txt))
            : parseRule34XxxJson(JSON.parse(txt));
      return parsed.find((p) => p.id === id) || null;
    }
  } catch {
    return null;
  }
  return null;
}

export async function fetchPostFamily(
  source: BoardSource,
  postId: string,
  parentId?: string | null,
  clientAuth?: BoardAuthMap
): Promise<PostFamilyResponse> {
  const cleanPostId = postId.trim();
  const cleanParentId = parentId?.trim() || '';
  let rootId = cleanParentId && /^\d+$/.test(cleanParentId) ? cleanParentId : cleanPostId;

  if (!rootId || !/^\d+$/.test(rootId) || source === 'paheal' || source === 'rule34video') {
    return { source, rootId, posts: [] };
  }

  const cacheKey = `${source}|${rootId}|${authFingerprint(clientAuth)}`;
  const cached = postFamilyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const byUid = new Map<string, BoardPost>();
  const allowedParentIds = new Set<string>([rootId]);

  const addMatching = (list: BoardPost[]) => {
    for (const p of list) {
      if (p.source !== source) continue;
      if (
        p.id === rootId ||
        allowedParentIds.has(p.id) ||
        (p.parentId && allowedParentIds.has(p.parentId))
      ) {
        byUid.set(p.uid, p);
        allowedParentIds.add(p.id);
      }
    }
  };

  try {
    // Run direct parent: query AND native single-post root lookup in parallel
    const [familyRes, rootPost] = await Promise.all([
      fetchBoardPosts(
        source,
        `parent:${rootId}`,
        1,
        'oldest',
        false,
        clientAuth,
        ALL_RATINGS_ENABLED,
        'all'
      ).catch(() => null),
      fetchSingleBoardPostById(source, rootId, clientAuth),
    ]);

    // Walk up 1 level if the parent post itself has a grandparent (chained comic pages)
    if (rootPost?.parentId && /^\d+$/.test(rootPost.parentId) && rootPost.parentId !== rootId) {
      const grandParentId = rootPost.parentId;
      rootId = grandParentId;
      allowedParentIds.add(grandParentId);
      const [gpFamily, gpPost] = await Promise.all([
        fetchBoardPosts(
          source,
          `parent:${grandParentId}`,
          1,
          'oldest',
          false,
          clientAuth,
          ALL_RATINGS_ENABLED,
          'all'
        ).catch(() => null),
        fetchSingleBoardPostById(source, grandParentId, clientAuth),
      ]);
      if (gpPost) addMatching([gpPost]);
      if (gpFamily) addMatching(gpFamily.posts);
    }

    if (rootPost) addMatching([rootPost]);
    if (familyRes) addMatching(familyRes.posts);

    // If the original post had children too (e.g. a middle node), also collect its direct children
    if (cleanPostId !== rootId && /^\d+$/.test(cleanPostId)) {
      const childRes = await fetchBoardPosts(
        source,
        `parent:${cleanPostId}`,
        1,
        'oldest',
        false,
        clientAuth,
        ALL_RATINGS_ENABLED,
        'all'
      ).catch(() => null);
      if (childRes) addMatching(childRes.posts);
    }
  } catch {
    // Return any partial family collected
  }

  const sorted = Array.from(byUid.values()).sort((a, b) => {
    if (a.id === rootId && b.id !== rootId) return -1;
    if (b.id === rootId && a.id !== rootId) return 1;
    return Number(a.id) - Number(b.id);
  });

  const result: PostFamilyResponse = {
    source,
    rootId,
    posts: sorted,
  };

  if (postFamilyCache.size > 150) {
    const oldest = postFamilyCache.keys().next().value;
    if (oldest !== undefined) postFamilyCache.delete(oldest);
  }
  postFamilyCache.set(cacheKey, {
    data: result,
    expiresAt: Date.now() + POST_FAMILY_TTL_MS,
  });

  return result;
}

// ── Single-Board Pool / Comic Reader Fetcher ──

interface CachedPoolDetails {
  data: PoolDetailsResponse;
  expiresAt: number;
}
const poolDetailsCache = new Map<string, CachedPoolDetails>();
const POOL_DETAILS_TTL_MS = 5 * 60 * 1000;

export async function fetchPoolPosts(
  source: BoardSource,
  poolId: string,
  clientAuth?: BoardAuthMap
): Promise<PoolDetailsResponse> {
  const cleanPoolId = poolId.trim();
  if (!cleanPoolId || !/^\d+$/.test(cleanPoolId) || source === 'paheal' || source === 'rule34video') {
    return {
      source,
      poolId: cleanPoolId,
      name: `Pool #${cleanPoolId}`,
      description: '',
      posts: [],
    };
  }

  const cacheKey = `${source}|${cleanPoolId}|${authFingerprint(clientAuth)}`;
  const cached = poolDetailsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let poolName = `Pool #${cleanPoolId}`;
  let poolDesc = '';
  let orderedIds: string[] = [];

  // Danbooru & ATFBooru expose /pools/<id>.json with exact name, description, and ordered post_ids
  if (source === 'danbooru' || source === 'allthefallen') {
    try {
      const baseOrigin =
        source === 'danbooru'
          ? 'https://danbooru.donmai.us'
          : 'https://booru.allthefallen.moe';
      const metaUrl = new URL(`${baseOrigin}/pools/${encodeURIComponent(cleanPoolId)}.json`);
      const headers: Record<string, string> = {
        'User-Agent': source === 'danbooru' ? DANBOORU_UA : BROWSER_UA,
        Accept: 'application/json',
      };
      if (source === 'danbooru') {
        const auth = resolveDanbooruAuth(clientAuth?.danbooru);
        if (auth) {
          headers.Authorization = `Basic ${encodeBase64Utf8(`${auth.username}:${auth.apiKey}`)}`;
        }
      } else {
        const auth = resolveAllTheFallenAuth(clientAuth?.allthefallen);
        headers.Referer = REFERER_BY_SOURCE.allthefallen;
        if (auth?.username && auth?.apiKey) {
          headers.Authorization = `Basic ${encodeBase64Utf8(`${auth.username}:${auth.apiKey}`)}`;
          metaUrl.searchParams.set('login', auth.username);
          metaUrl.searchParams.set('api_key', auth.apiKey);
        }
        const cookie = sanitizeCookieHeader(auth?.authToken);
        if (cookie) headers.Cookie = cookie;
      }

      const res = await upstreamFetch(metaUrl.toString(), {
        headers,
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const meta = (await res.json()) as {
          name?: string;
          description?: string;
          post_ids?: unknown[];
        };
        if (meta?.name) {
          poolName = String(meta.name).replace(/_/g, ' ').trim();
        }
        if (meta?.description) {
          poolDesc = cleanDanbooruWikiText(String(meta.description), 260);
        }
        if (Array.isArray(meta?.post_ids)) {
          orderedIds = meta.post_ids
            .map((id) => String(id))
            .filter((id) => /^\d+$/.test(id));
        }
      }
    } catch {
      // Fall back to direct pool:<id> query
    }
  }

  // Fetch up to 3 pages of posts in the pool (up to ~90-100 pages)
  const collected = new Map<string, BoardPost>();
  const maxPages = orderedIds.length > 30 ? 3 : 2;
  for (let p = 1; p <= maxPages; p++) {
    try {
      const pageRes = await fetchBoardPosts(
        source,
        `pool:${cleanPoolId}`,
        p,
        'oldest',
        false,
        clientAuth,
        ALL_RATINGS_ENABLED,
        'all'
      );
      let added = 0;
      for (const post of pageRes.posts) {
        if (post.source !== source) continue;
        if (!collected.has(post.id)) {
          collected.set(post.id, post);
          added++;
        }
      }
      if (added === 0 || pageRes.posts.length < 25) break;
    } catch {
      break;
    }
  }

  let orderedPosts: BoardPost[];
  if (orderedIds.length > 0) {
    const orderMap = new Map<string, number>();
    orderedIds.forEach((id, idx) => orderMap.set(id, idx));
    orderedPosts = Array.from(collected.values()).sort((a, b) => {
      const ia = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const ib = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      return Number(a.id) - Number(b.id);
    });
  } else {
    orderedPosts = Array.from(collected.values()).sort(
      (a, b) => Number(a.id) - Number(b.id)
    );
  }

  const result: PoolDetailsResponse = {
    source,
    poolId: cleanPoolId,
    name: poolName,
    description: poolDesc,
    posts: orderedPosts,
  };

  if (poolDetailsCache.size > 100) {
    const oldest = poolDetailsCache.keys().next().value;
    if (oldest !== undefined) poolDetailsCache.delete(oldest);
  }
  poolDetailsCache.set(cacheKey, {
    data: result,
    expiresAt: Date.now() + POOL_DETAILS_TTL_MS,
  });

  return result;
}

// ── Dead-Link Checker for Favourites Maintenance ──

export interface LinkCheckInput {
  uid: string;
  source: BoardSource;
  id: string;
  postUrl: string;
}

async function checkSinglePostLink(
  item: LinkCheckInput,
  clientAuth?: BoardAuthMap
): Promise<LinkCheckResult> {
  const { uid, source, id, postUrl } = item;
  try {
    if (source === 'danbooru' || source === 'allthefallen') {
      const baseOrigin =
        source === 'danbooru'
          ? 'https://danbooru.donmai.us'
          : 'https://booru.allthefallen.moe';
      const url = new URL(`${baseOrigin}/posts/${encodeURIComponent(id)}.json`);
      const headers: Record<string, string> = {
        'User-Agent': source === 'danbooru' ? DANBOORU_UA : BROWSER_UA,
        Accept: 'application/json',
      };
      if (source === 'danbooru') {
        const auth = resolveDanbooruAuth(clientAuth?.danbooru);
        if (auth) {
          headers.Authorization = `Basic ${encodeBase64Utf8(`${auth.username}:${auth.apiKey}`)}`;
        }
      } else {
        const auth = resolveAllTheFallenAuth(clientAuth?.allthefallen);
        headers.Referer = REFERER_BY_SOURCE.allthefallen;
        if (auth?.username && auth?.apiKey) {
          headers.Authorization = `Basic ${encodeBase64Utf8(`${auth.username}:${auth.apiKey}`)}`;
          url.searchParams.set('login', auth.username);
          url.searchParams.set('api_key', auth.apiKey);
        }
        const cookie = sanitizeCookieHeader(auth?.authToken);
        if (cookie) headers.Cookie = cookie;
      }

      const res = await upstreamFetch(url.toString(), {
        headers,
        signal: AbortSignal.timeout(6000),
      });
      if (res.status === 404 || res.status === 410) {
        return { uid, status: 'dead', httpStatus: res.status };
      }
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          is_deleted?: boolean;
          id?: number;
        } | null;
        if (data?.is_deleted === true) {
          return { uid, status: 'dead', httpStatus: 410 };
        }
        return { uid, status: 'alive', httpStatus: res.status };
      }
      return { uid, status: 'unknown', httpStatus: res.status };
    }

    if (source === 'gelbooru' || source === 'rule34' || source === 'tbib') {
      const apiUrl = new URL(
        source === 'gelbooru'
          ? 'https://gelbooru.com/index.php'
          : source === 'rule34'
            ? 'https://api.rule34.xxx/index.php'
            : 'https://tbib.org/index.php'
      );
      apiUrl.searchParams.set('page', 'dapi');
      apiUrl.searchParams.set('s', 'post');
      apiUrl.searchParams.set('q', 'index');
      apiUrl.searchParams.set('id', id);
      if (source !== 'tbib') {
        apiUrl.searchParams.set('json', '1');
      }

      const creds =
        source === 'gelbooru'
          ? resolveGelbooruAuth(clientAuth?.gelbooru)
          : source === 'rule34'
            ? resolveRule34Auth(clientAuth?.rule34)
            : resolveTbibAuth(clientAuth?.tbib);
      if (source === 'rule34' && !creds) {
        return { uid, status: 'unknown' };
      }
      if (creds?.apiKey && creds?.userId) {
        apiUrl.searchParams.set('api_key', creds.apiKey);
        apiUrl.searchParams.set('user_id', creds.userId);
      }

      const res = await upstreamFetch(apiUrl.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: REFERER_BY_SOURCE[source],
          Accept: source === 'tbib' ? 'application/xml,text/xml,*/*' : 'application/json',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (res.status === 404 || res.status === 410) {
        return { uid, status: 'dead', httpStatus: res.status };
      }
      if (!res.ok) {
        return { uid, status: 'unknown', httpStatus: res.status };
      }
      const body = (await res.text()).trim();
      if (!body) {
        return { uid, status: 'dead', httpStatus: 200 };
      }
      if (source === 'tbib') {
        const hasPost = /<post\b/i.test(body);
        return { uid, status: hasPost ? 'alive' : 'dead', httpStatus: 200 };
      }
      const lower = body.toLowerCase();
      if (lower.includes('missing authentication') || lower.includes('access denied')) {
        return { uid, status: 'unknown', httpStatus: 401 };
      }
      const parsed = JSON.parse(body);
      const count = Array.isArray(parsed)
        ? parsed.length
        : Array.isArray(parsed?.post)
          ? parsed.post.length
          : 0;
      return { uid, status: count > 0 ? 'alive' : 'dead', httpStatus: 200 };
    }

    // Paheal & Rule34Video: validate post URL with HEAD/GET
    if (!isAllowedMediaUrl(postUrl, source)) {
      return { uid, status: 'unknown' };
    }
    const res = await upstreamFetch(postUrl, {
      method: 'HEAD',
      headers: {
        'User-Agent': BROWSER_UA,
        Referer: REFERER_BY_SOURCE[source],
      },
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 404 || res.status === 410) {
      return { uid, status: 'dead', httpStatus: res.status };
    }
    if (res.ok) {
      return { uid, status: 'alive', httpStatus: res.status };
    }
    if (res.status === 405) {
      const getRes = await upstreamFetch(postUrl, {
        method: 'GET',
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: REFERER_BY_SOURCE[source],
        },
        signal: AbortSignal.timeout(6000),
      });
      if (getRes.status === 404 || getRes.status === 410) {
        return { uid, status: 'dead', httpStatus: getRes.status };
      }
      if (getRes.ok) {
        return { uid, status: 'alive', httpStatus: getRes.status };
      }
    }
    return { uid, status: 'unknown', httpStatus: res.status };
  } catch {
    return { uid, status: 'unknown' };
  }
}

export async function checkPostLinks(
  items: LinkCheckInput[],
  clientAuth?: BoardAuthMap
): Promise<LinkCheckResult[]> {
  const safeBatch = items.slice(0, 25);
  const results: LinkCheckResult[] = [];
  const CONCURRENCY = 4;

  for (let i = 0; i < safeBatch.length; i += CONCURRENCY) {
    const slice = safeBatch.slice(i, i + CONCURRENCY);
    const wave = await Promise.all(
      slice.map((item) => checkSinglePostLink(item, clientAuth))
    );
    results.push(...wave);
  }
  return results;
}
