import 'dotenv/config';
import express, { type Request } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { Readable } from 'stream';
import type {
  BoardAuthMap,
  BoardSource,
  SiteCredentials,
  SortOrder,
  SourceFilter,
} from './src/types/post';
import {
  checkPostLinks,
  evictCachedVideoHead,
  fetchBoardPosts,
  fetchPoolPosts,
  fetchPostCategorizedTags,
  fetchPostFamily,
  fetchTagSuggestions,
  fetchTagWiki,
  fetchVideoQualities,
  getCachedPostTagsForVideoUrl,
  getCachedVideoHead,
  getCachedVideoTail,
  getServerAuthStatus,
  openProxiedImage,
  resolveVideoMediaUrl,
  safeFetchVideoStream,
  setCachedVideoHead,
  VIDEO_HEAD_CHUNK_BYTES,
  warmVideoMedia,
} from './src/server/boardClients';
import { isAllowedMediaUrl, parseMediaFilterParam } from './src/server/urlSafety';
import { parseRatingFilterParam } from './src/utils/tagQuery';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
const VALID_IMAGE_MODES = new Set<'preview' | 'full' | 'thumb'>([
  'preview',
  'full',
  'thumb',
]);

function parseClientBoardAuth(req: Request): BoardAuthMap | undefined {
  const rawHeader = req.headers['x-board-auth'];
  if (typeof rawHeader !== 'string' || !rawHeader || rawHeader.length > 16384) {
    return undefined;
  }
  try {
    const decoded = Buffer.from(rawHeader, 'base64').toString('utf8');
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

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.get('/api/auth-status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getServerAuthStatus());
  });

  app.get('/api/posts', async (req, res) => {
    const rawSource = String(req.query.source || 'all').toLowerCase() as SourceFilter;
    const source: SourceFilter = VALID_SOURCES.has(rawSource) ? rawSource : 'all';

    const rawTags = String(req.query.tags || '').slice(0, 400);
    const parsedPage = Number.parseInt(String(req.query.page || '1'), 10);
    const page = Number.isFinite(parsedPage)
      ? Math.min(Math.max(parsedPage, 1), 100)
      : 1;

    const rawSort = String(req.query.sort || 'recent').toLowerCase() as SortOrder;
    const sort: SortOrder = VALID_SORTS.has(rawSort) ? rawSort : 'recent';
    const blockAi = String(req.query.blockAi || '0') === '1';
    const ratingFilter = parseRatingFilterParam(
      req.query.ratings ? String(req.query.ratings) : undefined
    );
    const mediaFilter = parseMediaFilterParam(
      req.query.media ? String(req.query.media) : undefined
    );
    const clientAuth = parseClientBoardAuth(req);

    const controller = new AbortController();
    req.on('close', () => controller.abort());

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
        controller.signal
      );
      if (controller.signal.aborted || res.writableEnded) return;
      const hasTransientFailure = result.sourceStatuses.some(
        (s) => !s.ok && !s.authRequired
      );
      res.setHeader(
        'Cache-Control',
        clientAuth || sort === 'random' || hasTransientFailure
          ? 'private, no-store'
          : 'public, max-age=30'
      );
      res.json(result);
    } catch (err) {
      if (controller.signal.aborted || res.writableEnded) return;
      const message = err instanceof Error ? err.message : 'Failed to load posts';
      res.status(502).json({
        posts: [],
        page,
        hasMore: false,
        sourceStatuses: [],
        error: message,
      });
    }
  });

  app.get('/api/tags', async (req, res) => {
    const rawQuery = String(req.query.q || '').trim().slice(0, 80);
    const rawSource = String(req.query.source || 'all').toLowerCase() as SourceFilter;
    const source: SourceFilter = VALID_SOURCES.has(rawSource) ? rawSource : 'all';
    const clientAuth = parseClientBoardAuth(req);

    if (!rawQuery) {
      res.json({ query: '', suggestions: [] });
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      const result = await fetchTagSuggestions(
        rawQuery,
        source,
        clientAuth,
        controller.signal
      );
      if (controller.signal.aborted) return;
      res.setHeader(
        'Cache-Control',
        clientAuth ? 'private, max-age=120' : 'public, max-age=120'
      );
      res.json(result);
    } catch {
      if (!controller.signal.aborted) {
        res.json({ query: rawQuery, suggestions: [] });
      }
    }
  });

  app.get('/api/post-tags', async (req, res) => {
    const rawSource = String(req.query.source || '').toLowerCase() as BoardSource;
    const id = String(req.query.id || '').trim().slice(0, 64);
    const postUrl = String(req.query.postUrl || '').trim();
    const rawTags = String(req.query.tags || '').slice(0, 5000);
    const clientAuth = parseClientBoardAuth(req);

    if (!VALID_BOARD_SOURCES.has(rawSource) || !id) {
      res.status(400).json({ error: 'Invalid post tag parameters' });
      return;
    }

    if (postUrl && !isAllowedMediaUrl(postUrl, rawSource)) {
      res.status(400).json({ error: 'Disallowed post URL' });
      return;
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
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.json(result);
    } catch {
      res.status(502).json({ error: 'Unable to load post tags' });
    }
  });

  app.get('/api/tag-wiki', async (req, res) => {
    const rawTag = String(req.query.tag || '').trim().slice(0, 120);
    const clientAuth = parseClientBoardAuth(req);
    if (!rawTag) {
      res.json({ tag: '', title: '', summary: '', otherNames: [], wikiUrl: null, found: false });
      return;
    }
    try {
      const result = await fetchTagWiki(rawTag, clientAuth);
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.json(result);
    } catch {
      res.json({ tag: rawTag, title: rawTag, summary: '', otherNames: [], wikiUrl: null, found: false });
    }
  });

  app.get('/api/post-family', async (req, res) => {
    const rawSource = String(req.query.source || '').toLowerCase() as BoardSource;
    const id = String(req.query.id || '').trim().slice(0, 64);
    const parentId = req.query.parentId ? String(req.query.parentId).trim().slice(0, 64) : null;
    const clientAuth = parseClientBoardAuth(req);
    if (!VALID_BOARD_SOURCES.has(rawSource) || !id) {
      res.status(400).json({ error: 'Invalid post family parameters' });
      return;
    }
    try {
      const result = await fetchPostFamily(rawSource, id, parentId, clientAuth);
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.json(result);
    } catch {
      res.status(502).json({ source: rawSource, rootId: parentId || id, posts: [] });
    }
  });

  app.get('/api/pool', async (req, res) => {
    const rawSource = String(req.query.source || '').toLowerCase() as BoardSource;
    const poolId = String(req.query.poolId || '').trim().slice(0, 64);
    const clientAuth = parseClientBoardAuth(req);
    if (!VALID_BOARD_SOURCES.has(rawSource) || !poolId) {
      res.status(400).json({ error: 'Invalid pool parameters' });
      return;
    }
    try {
      const result = await fetchPoolPosts(rawSource, poolId, clientAuth);
      res.setHeader('Cache-Control', 'private, max-age=180');
      res.json(result);
    } catch {
      res.status(502).json({
        source: rawSource,
        poolId,
        name: `Pool #${poolId}`,
        description: '',
        posts: [],
      });
    }
  });

  app.post('/api/check-links', async (req, res) => {
    const clientAuth = parseClientBoardAuth(req);
    const body = req.body as { items?: unknown };
    const rawItems = Array.isArray(body?.items) ? body.items : [];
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

    try {
      const results = await checkPostLinks(safeItems, clientAuth);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ results });
    } catch {
      res.status(502).json({ results: [] });
    }
  });

  app.get('/api/image', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const rawSource = String(req.query.source || '').toLowerCase() as BoardSource;
    const rawMode = String(req.query.mode || 'preview').toLowerCase() as
      | 'preview'
      | 'full'
      | 'thumb';
    const rawFallback = req.query.fallback ? String(req.query.fallback) : undefined;

    if (!VALID_BOARD_SOURCES.has(rawSource)) {
      res.status(400).json({ error: 'Invalid source' });
      return;
    }

    const mode = VALID_IMAGE_MODES.has(rawMode) ? rawMode : 'preview';

    if (!isAllowedMediaUrl(rawUrl, rawSource)) {
      res.status(400).json({ error: 'Disallowed image URL' });
      return;
    }

    if (rawFallback && !isAllowedMediaUrl(rawFallback, rawSource)) {
      res.status(400).json({ error: 'Disallowed fallback URL' });
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const image = await openProxiedImage(
      rawUrl,
      rawSource,
      mode,
      rawFallback,
      controller.signal
    );
    if (!image) {
      if (!res.headersSent) res.status(404).end();
      return;
    }

    if (image.kind === 'cached') {
      res.setHeader('ETag', image.etag);
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      if (req.headers['if-none-match'] === image.etag) {
        res.status(304).end();
        return;
      }

      res.setHeader('Content-Type', image.contentType);
      res.send(image.buffer);
      return;
    }

    // Streaming path for large (>3MB) uncached images
    res.setHeader('Content-Type', image.contentType);
    if (image.contentLength) {
      res.setHeader('Content-Length', String(image.contentLength));
    }
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.flushHeaders();

    if (!image.response.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(
      image.response.body as unknown as import('stream/web').ReadableStream
    );
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  });

  function parseQualityQuery(raw: unknown): string {
    const cleaned = String(raw || 'max').trim().toLowerCase();
    return /^(?:max|\d{3,4}p|original)$/.test(cleaned) ? cleaned : 'max';
  }

  app.get('/api/video-qualities', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const rawSource = String(req.query.source || '').toLowerCase() as BoardSource;

    if (!VALID_BOARD_SOURCES.has(rawSource)) {
      res.status(400).json({ error: 'Invalid source' });
      return;
    }

    if (!isAllowedMediaUrl(rawUrl, rawSource)) {
      res.status(400).json({ error: 'Disallowed video URL' });
      return;
    }

    try {
      const data = await fetchVideoQualities(rawUrl, rawSource);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.json(data);
    } catch {
      res.json({ qualities: [], defaultQuality: null });
    }
  });

  app.get('/api/video-warm', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const rawSource = String(req.query.source || '').toLowerCase() as BoardSource;
    const quality = parseQualityQuery(req.query.quality);

    if (!VALID_BOARD_SOURCES.has(rawSource)) {
      res.status(400).json({ error: 'Invalid source' });
      return;
    }

    if (!isAllowedMediaUrl(rawUrl, rawSource)) {
      res.status(400).json({ error: 'Disallowed video URL' });
      return;
    }

    try {
      const ready = await warmVideoMedia(rawUrl, rawSource, quality);
      const postTags = getCachedPostTagsForVideoUrl(rawUrl, rawSource);
      res.setHeader('Cache-Control', ready ? 'private, max-age=300' : 'no-store');
      res.json({ ok: true, ready, ...(postTags ? { postTags } : {}) });
    } catch {
      res.json({ ok: false, ready: false });
    }
  });

  function parseByteRange(
    rangeHeader?: string
  ): { start: number; end?: number } | null {
    if (!rangeHeader) return { start: 0 };
    const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
    if (!match) return null;
    const start = Number.parseInt(match[1], 10);
    const end = match[2] ? Number.parseInt(match[2], 10) : undefined;
    if (!Number.isFinite(start) || start < 0) return null;
    if (end !== undefined && (!Number.isFinite(end) || end < start)) return null;
    return { start, end };
  }

  function extractTotalFromContentRange(
    contentRange: string | null,
    status: number,
    contentLength: string | null
  ): number | null {
    if (contentRange) {
      const m = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
      if (m) {
        const parsed = Number.parseInt(m[1], 10);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    }
    if (status === 200 && contentLength) {
      const parsed = Number.parseInt(contentLength, 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return null;
  }

  app.get('/api/video', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const rawSource = String(req.query.source || '').toLowerCase() as BoardSource;
    const quality = parseQualityQuery(req.query.quality);

    if (!VALID_BOARD_SOURCES.has(rawSource)) {
      res.status(400).json({ error: 'Invalid source' });
      return;
    }

    if (!isAllowedMediaUrl(rawUrl, rawSource)) {
      res.status(400).json({ error: 'Disallowed video URL' });
      return;
    }

    const resolvedUrl = await resolveVideoMediaUrl(rawUrl, rawSource, quality);
    if (!resolvedUrl || !isAllowedMediaUrl(resolvedUrl, rawSource)) {
      res.status(404).end();
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const rangeHeader =
      typeof req.headers.range === 'string' &&
      /^bytes=\d*-\d*$/.test(req.headers.range.trim())
        ? req.headers.range.trim()
        : undefined;
    const parsedRange = parseByteRange(rangeHeader);

    // Fast path: serve from 512KB head-chunk cache immediately (0ms TTFB), stitching tail from cached CDN URL if needed
    const cachedHead = getCachedVideoHead(resolvedUrl, rawSource);
    if (cachedHead && parsedRange && parsedRange.start < cachedHead.bytes.byteLength) {
      const headLen = cachedHead.bytes.byteLength;
      const totalSize = cachedHead.totalSize;
      const requestedEnd = parsedRange.end;

      const fullyCoveredByHead =
        (requestedEnd !== undefined && requestedEnd < headLen) ||
        (totalSize !== null && totalSize <= headLen);

      if (fullyCoveredByHead) {
        const effectiveEnd =
          requestedEnd !== undefined
            ? Math.min(requestedEnd, headLen - 1)
            : headLen - 1;
        const slice = Buffer.from(
          cachedHead.bytes.subarray(parsedRange.start, effectiveEnd + 1)
        );
        const isPartial = Boolean(rangeHeader);
        res.status(isPartial ? 206 : 200);
        res.setHeader('Content-Type', cachedHead.contentType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(slice.length));
        if (isPartial) {
          res.setHeader(
            'Content-Range',
            `bytes ${parsedRange.start}-${effectiveEnd}/${totalSize ?? headLen}`
          );
        }
        res.setHeader('Cache-Control', 'no-store');
        res.end(slice);
        return;
      }

      if (totalSize !== null && headLen < totalSize) {
        const effectiveEnd =
          requestedEnd !== undefined
            ? Math.min(requestedEnd, totalSize - 1)
            : totalSize - 1;
        const totalOutLen = effectiveEnd - parsedRange.start + 1;
        const isPartial = Boolean(rangeHeader);

        res.status(isPartial ? 206 : 200);
        res.setHeader('Content-Type', cachedHead.contentType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(totalOutLen));
        if (isPartial) {
          res.setHeader(
            'Content-Range',
            `bytes ${parsedRange.start}-${effectiveEnd}/${totalSize}`
          );
        }
        res.setHeader('Cache-Control', 'no-store');
        res.flushHeaders();

        const headSlice = Buffer.from(cachedHead.bytes.subarray(parsedRange.start));
        res.write(headSlice);

        if (controller.signal.aborted || res.writableEnded) {
          return;
        }

        try {
          const tailRange = `bytes=${headLen}-${effectiveEnd}`;
          const tailResult = await safeFetchVideoStream(
            resolvedUrl,
            rawSource,
            tailRange,
            controller.signal
          );
          const tailCr = tailResult?.response.headers.get('content-range') || '';
          const validTail =
            Boolean(tailResult) &&
            tailResult!.response.status === 206 &&
            tailCr.toLowerCase().startsWith(`bytes ${headLen}-`) &&
            Boolean(tailResult!.response.body);

          if (!validTail) {
            tailResult?.response.body?.cancel?.().catch(() => undefined);
            evictCachedVideoHead(resolvedUrl, rawSource);
            if (!res.writableEnded) res.end();
            return;
          }

          const tailStream = Readable.fromWeb(
            tailResult!.response.body as unknown as import('stream/web').ReadableStream
          );
          tailStream.on('error', () => {
            if (!res.writableEnded) res.end();
          });
          tailStream.pipe(res);
        } catch {
          if (!res.writableEnded) res.end();
        }
        return;
      }
    }

    if (parsedRange && rangeHeader) {
      const cachedTail = getCachedVideoTail(resolvedUrl, rawSource);
      if (
        cachedTail &&
        parsedRange.start >= cachedTail.tailStart &&
        parsedRange.start < cachedTail.totalSize &&
        (parsedRange.end === undefined || parsedRange.end < cachedTail.totalSize)
      ) {
        const effectiveEnd = parsedRange.end ?? cachedTail.totalSize - 1;
        const startIdx = parsedRange.start - cachedTail.tailStart;
        const sliceLen = effectiveEnd - parsedRange.start + 1;
        if (
          startIdx >= 0 &&
          sliceLen > 0 &&
          startIdx + sliceLen <= cachedTail.bytes.byteLength
        ) {
          const slice = Buffer.from(
            cachedTail.bytes.subarray(startIdx, startIdx + sliceLen)
          );
          res.status(206);
          res.setHeader('Content-Type', cachedTail.contentType);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Length', String(slice.length));
          res.setHeader(
            'Content-Range',
            `bytes ${parsedRange.start}-${effectiveEnd}/${cachedTail.totalSize}`
          );
          res.setHeader('Cache-Control', 'no-store');
          res.end(slice);
          return;
        }
      }
    }

    try {
      const streamResult = await safeFetchVideoStream(
        resolvedUrl,
        rawSource,
        rangeHeader,
        controller.signal
      );

      if (!streamResult) {
        res.status(404).end();
        return;
      }

      const { response: upstream, finalUrl } = streamResult;
      const rawContentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!upstream.ok && upstream.status !== 206) {
        upstream.body?.cancel?.().catch(() => undefined);
        res.status(upstream.status === 416 ? 416 : 404).end();
        return;
      }
      if (
        !rawContentType.startsWith('video/') &&
        rawContentType !== 'application/octet-stream'
      ) {
        upstream.body?.cancel?.().catch(() => undefined);
        res.status(415).end();
        return;
      }

      const resolvedContentType = rawContentType.startsWith('video/')
        ? rawContentType
        : finalUrl.toLowerCase().includes('.webm')
          ? 'video/webm'
          : 'video/mp4';

      const contentLength = upstream.headers.get('content-length');
      const contentRange = upstream.headers.get('content-range');

      res.status(upstream.status);
      res.setHeader('Content-Type', resolvedContentType);
      res.setHeader(
        'Accept-Ranges',
        upstream.headers.get('accept-ranges') || 'bytes'
      );
      if (contentLength) res.setHeader('Content-Length', contentLength);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders();

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('stream/web').ReadableStream
      );

      // Opportunistically cache first 512KB when starting from byte 0 so replays & fullscreen transitions are instant
      const upstreamTotalSize = extractTotalFromContentRange(
        contentRange,
        upstream.status,
        contentLength
      );
      const shouldCaptureHead =
        !cachedHead &&
        parsedRange?.start === 0 &&
        (upstreamTotalSize !== null || upstream.status === 200);

      if (shouldCaptureHead) {
        const capturedChunks: Uint8Array[] = [];
        let capturedLen = 0;
        let headSaved = false;

        const saveHead = () => {
          if (headSaved || capturedLen === 0) return;
          headSaved = true;
          const combined = new Uint8Array(capturedLen);
          let offset = 0;
          for (const c of capturedChunks) {
            combined.set(c, offset);
            offset += c.byteLength;
          }
          setCachedVideoHead(resolvedUrl, rawSource, {
            bytes: combined,
            contentType: resolvedContentType,
            totalSize: upstreamTotalSize,
            finalUrl,
          });
        };

        nodeStream.on('data', (chunk: Buffer | Uint8Array) => {
          if (headSaved) return;
          const remaining = VIDEO_HEAD_CHUNK_BYTES - capturedLen;
          if (remaining <= 0) {
            saveHead();
            return;
          }
          const copy = new Uint8Array(
            chunk.buffer,
            chunk.byteOffset,
            Math.min(chunk.byteLength, remaining)
          );
          capturedChunks.push(copy.slice());
          capturedLen += copy.byteLength;
          if (capturedLen >= VIDEO_HEAD_CHUNK_BYTES) {
            saveHead();
          }
        });
        nodeStream.on('end', () => {
          if (
            !headSaved &&
            !controller.signal.aborted &&
            capturedLen > 0 &&
            (upstreamTotalSize === null || capturedLen === upstreamTotalSize)
          ) {
            saveHead();
          }
        });
      }

      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(502).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kurobooru server listening on http://localhost:${PORT}`);
  });
}

startServer();
