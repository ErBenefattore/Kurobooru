import type {
  BoardAuthMap,
  BoardSource,
  SiteCredentials,
  SortOrder,
  SourceFilter,
} from '../types/post';
import {
  checkPostLinks,
  fetchBoardPosts,
  fetchPoolPosts,
  fetchPostCategorizedTags,
  fetchPostFamily,
  fetchTagSuggestions,
  fetchTagWiki,
  getServerAuthStatus,
  setUpstreamFetch,
} from '../server/boardClients';
import { isAllowedMediaUrl, parseMediaFilterParam } from '../server/urlSafety';
import { toShardedApiProxyUrl } from '../utils/authHeader';
import { parseRatingFilterParam } from '../utils/tagQuery';

declare global {
  interface Window {
    __KUROBOORU_ANDROID__?: boolean;
    __KUROBOORU_ANDROID_ACCENT__?: string;
    __KUROBOORU_PROXY_PORTS__?: {
      api?: number[];
      image?: number[];
      video?: number[];
      warm?: number[];
    };
    __kurobooruHandleBack?: () => boolean;
    __kurobooruOnSiteVerified?: (siteId: string, cookie: string) => void;
    __kurobooruOnDeviceUnlocked?: (ok: boolean) => void;
    __kurobooruOnCacheSize?: (bytes: number) => void;
    __kurobooruOnDownloadSaved?: (
      filename: string,
      sizeBytes: number,
      isPrivate: boolean
    ) => void;
    __kurobooruUpdateProgress?: (
      percent: number,
      status: 'downloading' | 'installing' | 'permission_required' | 'error',
      message?: string
    ) => void;
    KurobooruNative?: {
      openSiteVerification?: (url: string, siteId: string) => void;
      vibrate?: (durationMs: number, amplitude: number) => void;
      setScrollbarsVisible?: (visible: boolean) => void;
      setPrivacyMode?: (enabled: boolean) => void;
      setHideFromGallery?: (enabled: boolean) => void;
      saveMedia?: (rawUrl: string, filename: string, mimeType: string) => void;
      saveMediaPrivate?: (rawUrl: string, filename: string, mimeType: string) => void;
      removeMedia?: (filename: string) => boolean;
      listDownloadedMediaJson?: () => string;
      shareLink?: (title: string, url: string) => void;
      requestCacheSize?: () => void;
      getCacheSizeBytes?: () => number;
      clearAppCache?: () => boolean;
      authenticateDevice?: () => boolean;
      downloadAndInstallApk?: (url: string, version: string) => boolean;
    };
  }
}

const VALID_SOURCES = new Set<SourceFilter>([
  'all',
  'danbooru',
  'paheal',
  'rule34',
  'gelbooru',
  'tbib',
  'allthefallen',
  'rule34video',
]);

const VALID_BOARD_SOURCES = new Set<BoardSource>([
  'danbooru',
  'paheal',
  'rule34',
  'gelbooru',
  'tbib',
  'allthefallen',
  'rule34video',
]);

const VALID_SORTS = new Set<SortOrder>([
  'recent',
  'score',
  'popular',
  'views',
  'oldest',
  'random',
]);

function decodeBoardAuthHeader(rawHeader: string | null): BoardAuthMap | undefined {
  if (!rawHeader || rawHeader.length > 16384) return undefined;
  try {
    const binary = atob(rawHeader);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined;
    }

    const out: BoardAuthMap = {};
    for (const src of VALID_BOARD_SOURCES) {
      const entry = parsed[src];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const creds: SiteCredentials = {};
      if (typeof obj.username === 'string' && obj.username.trim()) {
        creds.username = obj.username.trim().slice(0, 128);
      }
      if (typeof obj.userId === 'string' && obj.userId.trim()) {
        creds.userId = obj.userId.trim().slice(0, 128);
      }
      if (typeof obj.apiKey === 'string' && obj.apiKey.trim()) {
        creds.apiKey = obj.apiKey.trim().slice(0, 512);
      }
      if (typeof obj.authToken === 'string' && obj.authToken.trim()) {
        creds.authToken = obj.authToken.trim().slice(0, 4096);
      }
      if (Object.keys(creds).length > 0) {
        out[src] = creds;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function normalizeHeadersRecord(headers?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      result[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      result[k] = v;
    }
  } else {
    for (const [k, v] of Object.entries(headers)) {
      if (typeof v === 'string') {
        result[k] = v;
      }
    }
  }
  return result;
}

function makeRelayResponse(
  status: number,
  upstreamHeaders: Record<string, string>,
  bodyBytes: ArrayBuffer
): Response {
  const hdrs = new Headers();
  for (const [k, v] of Object.entries(upstreamHeaders)) {
    try {
      hdrs.set(k, v);
    } catch {
      // Skip invalid header names
    }
  }

  const ok = status >= 200 && status < 300;
  const textDecoder = new TextDecoder();

  const synthetic: Partial<Response> = {
    ok,
    status,
    statusText: '',
    headers: hdrs,
    redirected: false,
    type: 'basic',
    url: '',
    bodyUsed: false,
    async arrayBuffer() {
      return bodyBytes;
    },
    async text() {
      return textDecoder.decode(bodyBytes);
    },
    async json() {
      return JSON.parse(textDecoder.decode(bodyBytes));
    },
    async blob() {
      return new Blob([bodyBytes], {
        type: hdrs.get('content-type') || 'application/octet-stream',
      });
    },
    clone() {
      return makeRelayResponse(status, upstreamHeaders, bodyBytes.slice(0));
    },
  };

  return synthetic as Response;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function isAndroidAppEnvironment(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__KUROBOORU_ANDROID__);
}

export function installAndroidApiShim(): void {
  if (!isAndroidAppEnvironment()) return;

  const rawFetch = window.fetch.bind(window);

  // Route all outbound boardClients.ts fetches through the native Kotlin loopback HTTP relay
  setUpstreamFetch(async (input, init) => {
    const targetUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const method = (init?.method || 'GET').toUpperCase();
    const headers = normalizeHeadersRecord(init?.headers);
    const redirect = init?.redirect || 'follow';

    const relayRes = await rawFetch(toShardedApiProxyUrl('/__relay', targetUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        url: targetUrl,
        method,
        headers,
        redirect,
      }),
      signal: init?.signal ?? undefined,
      priority: 'high',
    } as RequestInit);

    const upstreamStatus = Number.parseInt(
      relayRes.headers.get('X-Relay-Status') || String(relayRes.status),
      10
    );
    let upstreamHeaders: Record<string, string> = {};
    const rawHdrJson = relayRes.headers.get('X-Relay-Headers');
    if (rawHdrJson) {
      try {
        upstreamHeaders = JSON.parse(rawHdrJson) as Record<string, string>;
      } catch {
        upstreamHeaders = {};
      }
    }
    const ct = relayRes.headers.get('Content-Type');
    if (ct && !upstreamHeaders['content-type'] && !upstreamHeaders['Content-Type']) {
      upstreamHeaders['content-type'] = ct;
    }

    const buf = await relayRes.arrayBuffer();
    return makeRelayResponse(
      Number.isFinite(upstreamStatus) ? upstreamStatus : 502,
      upstreamHeaders,
      buf
    );
  });

  // Intercept same-origin JSON API routes in WebView while letting /api/image, /api/video,
  // /api/video-warm, and /__relay go directly to the local Kotlin HTTP server.
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    let parsed: URL;
    try {
      parsed = new URL(urlStr, window.location.origin);
    } catch {
      return rawFetch(input, init);
    }

    if (parsed.origin !== window.location.origin) {
      return rawFetch(input, init);
    }

    const pathname = parsed.pathname;

    if (pathname === '/api/auth-status') {
      return jsonResponse(getServerAuthStatus());
    }

    if (pathname === '/api/posts') {
      const rawSource = (parsed.searchParams.get('source') || 'all').toLowerCase() as SourceFilter;
      const source: SourceFilter = VALID_SOURCES.has(rawSource) ? rawSource : 'all';
      const rawTags = (parsed.searchParams.get('tags') || '').slice(0, 400);
      const parsedPage = Number.parseInt(parsed.searchParams.get('page') || '1', 10);
      const page = Number.isFinite(parsedPage)
        ? Math.min(Math.max(parsedPage, 1), 100)
        : 1;
      const rawSort = (parsed.searchParams.get('sort') || 'recent').toLowerCase() as SortOrder;
      const sort: SortOrder = VALID_SORTS.has(rawSort) ? rawSort : 'recent';
      const blockAi = (parsed.searchParams.get('blockAi') || '0') === '1';
      const ratingFilter = parseRatingFilterParam(
        parsed.searchParams.get('ratings')
      );
      const mediaFilter = parseMediaFilterParam(
        parsed.searchParams.get('media')
      );

      const reqHeaders = normalizeHeadersRecord(init?.headers);
      const authHeader = reqHeaders['X-Board-Auth'] || reqHeaders['x-board-auth'] || null;
      const clientAuth = decodeBoardAuthHeader(authHeader);

      try {
        const result = await fetchBoardPosts(
          source,
          rawTags,
          page,
          sort,
          blockAi,
          clientAuth,
          ratingFilter,
          mediaFilter,
          init?.signal ?? undefined
        );
        return jsonResponse(result);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || init?.signal?.aborted) {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const message = err instanceof Error ? err.message : 'Failed to load posts';
        return jsonResponse(
          {
            posts: [],
            page,
            hasMore: false,
            sourceStatuses: [],
            error: message,
          },
          502
        );
      }
    }

    if (pathname === '/api/tags') {
      const rawQuery = (parsed.searchParams.get('q') || '').trim().slice(0, 80);
      const rawSource = (parsed.searchParams.get('source') || 'all').toLowerCase() as SourceFilter;
      const source: SourceFilter = VALID_SOURCES.has(rawSource) ? rawSource : 'all';
      const reqHeaders = normalizeHeadersRecord(init?.headers);
      const authHeader = reqHeaders['X-Board-Auth'] || reqHeaders['x-board-auth'] || null;
      const clientAuth = decodeBoardAuthHeader(authHeader);
      if (!rawQuery) {
        return jsonResponse({ query: '', suggestions: [] });
      }
      try {
        const result = await fetchTagSuggestions(
          rawQuery,
          source,
          clientAuth,
          init?.signal ?? undefined
        );
        return jsonResponse(result);
      } catch {
        return jsonResponse({ query: rawQuery, suggestions: [] });
      }
    }

    if (pathname === '/api/post-tags') {
      const rawSource = (parsed.searchParams.get('source') || '').toLowerCase() as BoardSource;
      const id = (parsed.searchParams.get('id') || '').trim().slice(0, 64);
      const postUrl = (parsed.searchParams.get('postUrl') || '').trim();
      const rawTags = (parsed.searchParams.get('tags') || '').slice(0, 5000);
      const reqHeaders = normalizeHeadersRecord(init?.headers);
      const authHeader = reqHeaders['X-Board-Auth'] || reqHeaders['x-board-auth'] || null;
      const clientAuth = decodeBoardAuthHeader(authHeader);

      if (!VALID_BOARD_SOURCES.has(rawSource) || !id) {
        return jsonResponse({ error: 'Invalid post tag parameters' }, 400);
      }
      if (postUrl && !isAllowedMediaUrl(postUrl, rawSource)) {
        return jsonResponse({ error: 'Disallowed post URL' }, 400);
      }

      const existingTags = rawTags
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 200);

      try {
        const result = await fetchPostCategorizedTags(
          rawSource,
          id,
          postUrl,
          existingTags,
          clientAuth
        );
        return jsonResponse(result);
      } catch {
        return jsonResponse({ error: 'Unable to load post tags' }, 502);
      }
    }

    if (pathname === '/api/tag-wiki') {
      const rawTag = (parsed.searchParams.get('tag') || '').trim().slice(0, 120);
      const reqHeaders = normalizeHeadersRecord(init?.headers);
      const authHeader = reqHeaders['X-Board-Auth'] || reqHeaders['x-board-auth'] || null;
      const clientAuth = decodeBoardAuthHeader(authHeader);
      if (!rawTag) {
        return jsonResponse({
          tag: '',
          title: '',
          summary: '',
          otherNames: [],
          wikiUrl: null,
          found: false,
        });
      }
      try {
        const result = await fetchTagWiki(rawTag, clientAuth);
        return jsonResponse(result);
      } catch {
        return jsonResponse({
          tag: rawTag,
          title: rawTag,
          summary: '',
          otherNames: [],
          wikiUrl: null,
          found: false,
        });
      }
    }

    if (pathname === '/api/post-family') {
      const rawSource = (parsed.searchParams.get('source') || '').toLowerCase() as BoardSource;
      const id = (parsed.searchParams.get('id') || '').trim().slice(0, 64);
      const parentId = parsed.searchParams.get('parentId')?.trim().slice(0, 64) || null;
      const reqHeaders = normalizeHeadersRecord(init?.headers);
      const authHeader = reqHeaders['X-Board-Auth'] || reqHeaders['x-board-auth'] || null;
      const clientAuth = decodeBoardAuthHeader(authHeader);
      if (!VALID_BOARD_SOURCES.has(rawSource) || !id) {
        return jsonResponse({ error: 'Invalid post family parameters' }, 400);
      }
      try {
        const result = await fetchPostFamily(rawSource, id, parentId, clientAuth);
        return jsonResponse(result);
      } catch {
        return jsonResponse({ source: rawSource, rootId: parentId || id, posts: [] }, 502);
      }
    }

    if (pathname === '/api/pool') {
      const rawSource = (parsed.searchParams.get('source') || '').toLowerCase() as BoardSource;
      const poolId = (parsed.searchParams.get('poolId') || '').trim().slice(0, 64);
      const reqHeaders = normalizeHeadersRecord(init?.headers);
      const authHeader = reqHeaders['X-Board-Auth'] || reqHeaders['x-board-auth'] || null;
      const clientAuth = decodeBoardAuthHeader(authHeader);
      if (!VALID_BOARD_SOURCES.has(rawSource) || !poolId) {
        return jsonResponse({ error: 'Invalid pool parameters' }, 400);
      }
      try {
        const result = await fetchPoolPosts(rawSource, poolId, clientAuth);
        return jsonResponse(result);
      } catch {
        return jsonResponse(
          { source: rawSource, poolId, name: `Pool #${poolId}`, description: '', posts: [] },
          502
        );
      }
    }

    if (pathname === '/api/check-links') {
      const reqHeaders = normalizeHeadersRecord(init?.headers);
      const authHeader = reqHeaders['X-Board-Auth'] || reqHeaders['x-board-auth'] || null;
      const clientAuth = decodeBoardAuthHeader(authHeader);
      try {
        const rawBody = typeof init?.body === 'string' ? init.body : '';
        const parsedBody = rawBody ? (JSON.parse(rawBody) as { items?: unknown }) : {};
        const rawItems = Array.isArray(parsedBody?.items) ? parsedBody.items : [];
        const safeItems = rawItems
          .filter(
            (it): it is { uid: string; source: BoardSource; id: string; postUrl: string } =>
              Boolean(it) &&
              typeof it === 'object' &&
              typeof (it as { uid?: unknown }).uid === 'string' &&
              typeof (it as { id?: unknown }).id === 'string' &&
              typeof (it as { postUrl?: unknown }).postUrl === 'string' &&
              VALID_BOARD_SOURCES.has((it as { source?: BoardSource }).source as BoardSource)
          )
          .slice(0, 25);
        const results = await checkPostLinks(safeItems, clientAuth);
        return jsonResponse({ results });
      } catch {
        return jsonResponse({ results: [] }, 502);
      }
    }

    if (pathname === '/api/video-qualities') {
      return rawFetch(
        toShardedApiProxyUrl(parsed.pathname + parsed.search, parsed.search),
        init
      );
    }

    return rawFetch(input, init);
  };

  // Native Android back button hook: closes open modals/overlays via Escape before exiting
  window.__kurobooruHandleBack = () => {
    const hasOpenModal = Boolean(
      document.querySelector('[role="dialog"], [aria-modal="true"], .fixed.inset-0')
    );
    if (hasOpenModal) {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          bubbles: true,
          cancelable: true,
        })
      );
      return true;
    }
    return false;
  };
}
