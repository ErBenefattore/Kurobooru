import type {
  BoardPost,
  BoardSource,
  CategorizedTags,
  MediaFilter,
  TagCategory,
} from '../types/post';

const ALLOWED_IMAGE_HOST_SUFFIXES: Record<BoardSource, string[]> = {
  danbooru: ['donmai.us'],
  paheal: ['paheal.net', 'paheal-cdn.net'],
  rule34: ['rule34.xxx'],
  gelbooru: ['gelbooru.com'],
  tbib: ['tbib.org'],
  allthefallen: ['allthefallen.moe'],
  rule34video: ['rule34video.com', 'boomio-cdn.com'],
};

const ALL_ALLOWED_IMAGE_SUFFIXES = [
  'donmai.us',
  'paheal.net',
  'paheal-cdn.net',
  'rule34.xxx',
  'gelbooru.com',
  'tbib.org',
  'allthefallen.moe',
  'rule34video.com',
  'boomio-cdn.com',
];

const IP_LITERAL_RE =
  /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[?[0-9a-fA-F:]+\]?)$/;

const VIDEO_HINT_TAGS = new Set([
  'video',
  'mp4',
  'webm',
  'sound',
  'has_audio',
  'video_with_sound',
  'animated_video',
  '3d_video',
]);

const KNOWN_META_TAGS = new Set([
  'animated',
  'animated_gif',
  'animated_png',
  'animated_video',
  'gif',
  'mp4',
  'webm',
  'video',
  'sound',
  'has_audio',
  'video_with_sound',
  'loop',
  'highres',
  'absurdres',
  'incredibly_absurdres',
  'lowres',
  'commentary',
  'commentary_request',
  'translated',
  'translation_request',
  'english_text',
  'japanese_text',
  'comic',
  '4koma',
  'watermark',
  'web_address',
  'tagme',
  'bad_id',
  'ai_generated',
  'ai-generated',
  'ai_assisted',
  'stable_diffusion',
  'novelai',
  'midjourney',
  'uncensored',
  'censored',
  'mosaic_censoring',
  'bar_censor',
  '3d',
  '2d',
  '3d_video',
  '60fps',
  '1080p',
  '720p',
  '4k',
  'hd',
]);

export function isAllowedMediaUrl(
  rawUrl: string,
  source?: BoardSource
): boolean {
  if (!rawUrl || rawUrl.length > 2048) return false;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    IP_LITERAL_RE.test(host)
  ) {
    return false;
  }

  const suffixes = source
    ? ALLOWED_IMAGE_HOST_SUFFIXES[source]
    : ALL_ALLOWED_IMAGE_SUFFIXES;

  return suffixes.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

/**
 * Normalizes API key + User ID credentials for Gelbooru-family APIs (rule34.xxx, gelbooru.com).
 * Handles pasted query snippets (`&api_key=...&user_id=...`), quotes, prefixes,
 * whitespace, or accidentally swapped key/userId values.
 */
export function normalizeKeyPairCredentials(
  rawApiKey?: string | null,
  rawUserId?: string | null
): { apiKey: string; userId: string } | null {
  const strip = (val?: string | null): string =>
    (val || '')
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .trim();

  let apiKey = strip(rawApiKey);
  let userId = strip(rawUserId);

  const extractFromSnippet = (snippet: string) => {
    const cleaned = snippet.replace(/^[?&]+/, '');
    if (!cleaned.includes('=')) return;
    const params = new URLSearchParams(cleaned);
    const k = params.get('api_key') || params.get('apikey') || params.get('key');
    const u = params.get('user_id') || params.get('userid') || params.get('uid');
    if (k && k.trim()) apiKey = strip(k);
    if (u && u.trim()) userId = strip(u);
  };

  if (apiKey.includes('=') || apiKey.includes('&')) {
    extractFromSnippet(apiKey);
  }
  if (userId.includes('=') || userId.includes('&')) {
    extractFromSnippet(userId);
  }

  apiKey = apiKey.replace(/^[?&]?(?:api_key|apikey|key)=/i, '').trim();
  userId = userId.replace(/^[?&]?(?:user_id|userid|uid)=/i, '').trim();

  // Strip stray trailing &param=... if only one side was pasted
  apiKey = apiKey.split('&')[0]?.trim() || '';
  userId = userId.split('&')[0]?.trim() || '';

  if (!apiKey || !userId) return null;

  // Auto-correct swapped fields: user_id is numeric, api_key is a long hex/alphanumeric token
  if (/^\d{1,12}$/.test(apiKey) && !/^\d{1,12}$/.test(userId)) {
    const temp = apiKey;
    apiKey = userId;
    userId = temp;
  }

  return { apiKey, userId };
}

export const normalizeRule34Credentials = normalizeKeyPairCredentials;

export function classifyFlatTags(tags: string[]): CategorizedTags {
  const general: string[] = [];
  const meta: string[] = [];
  const seen = new Set<string>();

  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (KNOWN_META_TAGS.has(key)) {
      meta.push(tag);
    } else {
      general.push(tag);
    }
  }

  return {
    artists: [],
    copyrights: [],
    characters: [],
    general,
    meta,
  };
}

export function isVideoPost(tags: string[], urlOrFilename?: string): boolean {
  if (urlOrFilename && /\.(?:mp4|webm|m4v)(?:\?|\/|$)/i.test(urlOrFilename)) {
    return true;
  }
  if (
    urlOrFilename &&
    isImageExtensionUrl(urlOrFilename) &&
    !urlOrFilename.includes('/thumbnails/')
  ) {
    return false;
  }
  return tags.some((tag) => VIDEO_HINT_TAGS.has(tag.trim().toLowerCase()));
}

export function isImageExtensionUrl(url: string): boolean {
  return /\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)/i.test(url);
}

export function isGifPost(tags: string[], urlOrFilename?: string): boolean {
  if (urlOrFilename && /\.gif(?:\?|\/|$)/i.test(urlOrFilename)) {
    return true;
  }
  if (
    urlOrFilename &&
    /\.(?:jpe?g|png|webp|avif|mp4|webm|m4v)(?:\?|\/|$)/i.test(urlOrFilename) &&
    !urlOrFilename.includes('/thumbnails/')
  ) {
    return false;
  }
  return tags.some((tag) => {
    const lower = tag.trim().toLowerCase();
    return lower === 'animated_gif' || lower === 'gif';
  });
}

const VALID_MEDIA_FILTERS = new Set<MediaFilter>([
  'all',
  'image',
  'video',
  'gif',
]);

export function parseMediaFilterParam(raw?: string | null): MediaFilter {
  const cleaned = (raw || 'all').trim().toLowerCase() as MediaFilter;
  return VALID_MEDIA_FILTERS.has(cleaned) ? cleaned : 'all';
}

export function matchesMediaFilter(
  post: Pick<BoardPost, 'mediaType' | 'isAnimatedGif'>,
  mediaFilter: MediaFilter = 'all'
): boolean {
  if (mediaFilter === 'all') return true;
  if (mediaFilter === 'video') return post.mediaType === 'video';
  if (mediaFilter === 'gif') {
    return post.mediaType === 'image' && Boolean(post.isAnimatedGif);
  }
  return post.mediaType === 'image' && !post.isAnimatedGif;
}

export function normalizeRule34VideoTagKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[:'’.,!?/\\]+/g, ' ')
    .replace(/[_\-\s]+/g, ' ')
    .trim();
}

export function decomposeBooruQualifiedTag(
  rawTag: string
): { base: string; qualifier: string } | null {
  const match = rawTag.trim().match(/^(.+?)_\(([^()]+)\)$/);
  if (!match) return null;
  const base = match[1].trim();
  const qualifier = match[2].trim();
  if (!base || !qualifier) return null;
  return { base, qualifier };
}

export function buildProxyImageUrl(
  url: string,
  source: BoardSource,
  mode: 'preview' | 'full' | 'thumb',
  fallback?: string
): string {
  const params = new URLSearchParams({
    url,
    source,
    mode,
  });
  if (fallback && fallback !== url) {
    params.set('fallback', fallback);
  }
  return `/api/image?${params.toString()}`;
}

export function buildProxyVideoUrl(
  url: string,
  source: BoardSource,
  postId?: string
): string {
  const params = new URLSearchParams({
    url,
    source,
  });
  if (postId) {
    params.set('postId', postId);
  }
  return `/api/video?${params.toString()}`;
}

export function mp4NeedsTailMoov(
  head: Uint8Array,
  totalSize: number | null
): boolean {
  if (totalSize === null || totalSize <= head.byteLength || head.byteLength < 16) {
    return false;
  }
  // Check for 'ftyp' box at offset 4..7
  if (
    head[4] !== 0x66 || // f
    head[5] !== 0x74 || // t
    head[6] !== 0x79 || // y
    head[7] !== 0x70 // p
  ) {
    return false;
  }
  let offset = 0;
  let sawMdatExtendingPastHead = false;
  while (offset + 8 <= head.byteLength) {
    const size32 =
      ((head[offset] << 24) >>> 0) |
      (head[offset + 1] << 16) |
      (head[offset + 2] << 8) |
      head[offset + 3];
    const isMoov =
      head[offset + 4] === 0x6d && // m
      head[offset + 5] === 0x6f && // o
      head[offset + 6] === 0x6f && // o
      head[offset + 7] === 0x76; // v
    if (isMoov) return false;

    let boxSize = size32;
    if (size32 === 0) {
      boxSize = totalSize - offset;
    } else if (size32 === 1) {
      if (offset + 16 > head.byteLength) break;
      const hi =
        ((head[offset + 8] << 24) >>> 0) |
        (head[offset + 9] << 16) |
        (head[offset + 10] << 8) |
        head[offset + 11];
      const lo =
        ((head[offset + 12] << 24) >>> 0) |
        (head[offset + 13] << 16) |
        (head[offset + 14] << 8) |
        head[offset + 15];
      boxSize = hi * 4294967296 + lo;
    }
    if (boxSize < 8) break;
    const isMdat =
      head[offset + 4] === 0x6d && // m
      head[offset + 5] === 0x64 && // d
      head[offset + 6] === 0x61 && // a
      head[offset + 7] === 0x74; // t
    if (isMdat && offset + boxSize > head.byteLength) {
      sawMdatExtendingPastHead = true;
    }
    offset += boxSize;
  }
  return sawMdatExtendingPastHead;
}

export function deriveRule34VideoHighResPoster(thumbUrl: string): string {
  // Rule34Video cards serve 336x189/1.jpg, while /preview.jpg in the parent video folder is crisp HD (~500KB)
  const match = thumbUrl.match(
    /^(https:\/\/rule34video\.com\/contents\/videos_screenshots\/\d+\/\d+)\/\d+x\d+\/[^/]+$/i
  );
  if (match) {
    return `${match[1]}/preview.jpg`;
  }
  return thumbUrl;
}

export function deriveBooruHighResCandidates(
  thumbUrl: string,
  mode: 'preview' | 'full' | 'thumb'
): string[] {
  if (mode === 'thumb') return [thumbUrl];

  const match = thumbUrl.match(
    /^(https:\/\/[^/]+)\/thumbnails\/([^/]+)\/([^/]+)\/thumbnail_([a-f0-9]+)\.[a-z0-9]+$/i
  );
  if (!match) return [thumbUrl];

  const [, origin, dir1, dir2, hash] = match;
  const sampleJpg = `${origin}/samples/${dir1}/${dir2}/sample_${hash}.jpg`;
  const imgJpg = `${origin}/images/${dir1}/${dir2}/${hash}.jpg`;
  const imgPng = `${origin}/images/${dir1}/${dir2}/${hash}.png`;
  const imgJpeg = `${origin}/images/${dir1}/${dir2}/${hash}.jpeg`;
  const imgWebp = `${origin}/images/${dir1}/${dir2}/${hash}.webp`;

  if (mode === 'full') {
    return [imgJpg, imgPng, imgJpeg, imgWebp, sampleJpg, thumbUrl];
  }
  return [sampleJpg, imgJpg, imgPng, imgJpeg, imgWebp, thumbUrl];
}

export function deriveBooruVideoCandidates(
  rawUrl: string,
  source: BoardSource
): string[] {
  if (/\.(?:mp4|webm|m4v)(?:[?#]|\/|$)/i.test(rawUrl)) {
    return [rawUrl];
  }

  if (source === 'paheal' && isAllowedMediaUrl(rawUrl, 'paheal')) {
    return [rawUrl];
  }

  const match = rawUrl.match(
    /^(https:\/\/[^/]+)\/thumbnails\/([^/]+)\/([^/]+)\/thumbnail_([a-f0-9]+)\.[a-z0-9]+$/i
  );
  if (!match) return [];

  const [, origin, dir1, dir2, hash] = match;

  if (source === 'rule34') {
    return [
      `https://api-cdn-mp4.rule34.xxx/images/${dir1}/${dir2}/${hash}.mp4`,
      `https://api-cdn-mp4.rule34.xxx/images/${dir1}/${dir2}/${hash}.webm`,
      `${origin}/images/${dir1}/${dir2}/${hash}.mp4`,
      `${origin}/images/${dir1}/${dir2}/${hash}.webm`,
    ];
  }

  if (source === 'gelbooru') {
    return [
      `https://video-cdn3.gelbooru.com/images/${dir1}/${dir2}/${hash}.mp4`,
      `https://video-cdn3.gelbooru.com/images/${dir1}/${dir2}/${hash}.webm`,
      `${origin}/images/${dir1}/${dir2}/${hash}.mp4`,
      `${origin}/images/${dir1}/${dir2}/${hash}.webm`,
    ];
  }

  return [];
}

interface DanbooruVariant {
  type?: string;
  url?: string;
  file_ext?: string;
  width?: number;
  height?: number;
}

interface DanbooruApiItem {
  id?: number | string;
  file_ext?: string;
  file_url?: string;
  large_file_url?: string;
  preview_file_url?: string;
  image_width?: number;
  image_height?: number;
  score?: number;
  rating?: string;
  tag_string?: string;
  tag_string_artist?: string;
  tag_string_copyright?: string;
  tag_string_character?: string;
  tag_string_general?: string;
  tag_string_meta?: string;
  media_asset?: {
    variants?: DanbooruVariant[];
  };
}

const DANBOORU_RATING_MAP: Record<string, string> = {
  g: 'general',
  s: 'sensitive',
  q: 'questionable',
  e: 'explicit',
};

function splitTagsField(raw?: string): string[] {
  return decodeHtmlEntities(String(raw || ''))
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function pickDanbooruFamilyHighResPoster(
  item: DanbooruApiItem,
  fallbackThumb: string,
  source: 'danbooru' | 'allthefallen'
): string {
  const variants = item.media_asset?.variants;
  if (Array.isArray(variants) && variants.length > 0) {
    const imageVariants = variants.filter(
      (v) =>
        v.url &&
        v.file_ext &&
        /^(?:jpe?g|png|webp)$/i.test(v.file_ext) &&
        isAllowedMediaUrl(v.url, source)
    );
    const preferred =
      imageVariants.find((v) => v.type === 'sample') ||
      imageVariants.find((v) => v.type === '720x720') ||
      imageVariants.find((v) => v.type === '360x360');
    if (preferred?.url) {
      return preferred.url;
    }
  }
  if (
    item.large_file_url &&
    isImageExtensionUrl(item.large_file_url) &&
    isAllowedMediaUrl(item.large_file_url, source)
  ) {
    return item.large_file_url;
  }
  return fallbackThumb;
}

function pickDanbooruFamilyPreviewImage(
  item: DanbooruApiItem,
  fallbackPreview: string,
  source: 'danbooru' | 'allthefallen'
): string {
  // If the board already provides a smaller sample URL distinct from the full original, use it
  if (
    item.large_file_url &&
    item.large_file_url !== item.file_url &&
    isImageExtensionUrl(item.large_file_url) &&
    isAllowedMediaUrl(item.large_file_url, source)
  ) {
    return item.large_file_url;
  }
  // Otherwise prefer the 720x720 or sample variant over downloading a multi-MB raw PNG in the gallery
  const variants = item.media_asset?.variants;
  if (Array.isArray(variants) && variants.length > 0) {
    const imageVariants = variants.filter(
      (v) =>
        v.url &&
        v.file_ext &&
        /^(?:jpe?g|png|webp)$/i.test(v.file_ext) &&
        isAllowedMediaUrl(v.url, source)
    );
    const preferred =
      imageVariants.find((v) => v.type === 'sample') ||
      imageVariants.find((v) => v.type === '720x720');
    if (preferred?.url) {
      return preferred.url;
    }
  }
  return fallbackPreview;
}

function pickDanbooruFamilyPreviewVideo(
  item: DanbooruApiItem,
  fullVideoUrl: string,
  source: 'danbooru' | 'allthefallen'
): string {
  const variants = item.media_asset?.variants;
  if (Array.isArray(variants) && variants.length > 0) {
    const videoVariants = variants.filter(
      (v) =>
        v.url &&
        v.file_ext &&
        /^(?:mp4|webm)$/i.test(v.file_ext) &&
        v.type !== 'original' &&
        isAllowedMediaUrl(v.url, source)
    );
    const preferred =
      videoVariants.find(
        (v) => v.type === 'sample' && /\.mp4(?:\?|$)/i.test(v.url || '')
      ) ||
      videoVariants.find((v) => v.type === 'sample') ||
      videoVariants.find((v) => /\.mp4(?:\?|$)/i.test(v.url || '')) ||
      videoVariants[0];
    if (preferred?.url) {
      return preferred.url;
    }
  }
  return fullVideoUrl;
}

function parseDanbooruFamilyPostsJson(
  data: unknown,
  source: 'danbooru' | 'allthefallen',
  basePostUrl: string,
  fallbackLabel: string
): BoardPost[] {
  if (!Array.isArray(data)) return [];
  const posts: BoardPost[] = [];

  for (const item of data as DanbooruApiItem[]) {
    if (!item || !item.id) continue;
    const ext = String(item.file_ext || '').toLowerCase();
    if (ext === 'zip' || ext === 'swf') continue;

    const id = String(item.id);
    const thumb = String(
      item.preview_file_url || item.large_file_url || item.file_url || ''
    ).trim();
    const rawPreview = String(
      item.large_file_url || item.file_url || thumb
    ).trim();
    const full = String(item.file_url || rawPreview).trim();
    const preview =
      ext === 'gif' || ext === 'mp4' || ext === 'webm'
        ? rawPreview
        : pickDanbooruFamilyPreviewImage(item, rawPreview, source);

    if (!thumb || !isAllowedMediaUrl(thumb, source)) continue;
    if (!isAllowedMediaUrl(preview, source)) continue;

    const artists = splitTagsField(item.tag_string_artist);
    const copyrights = splitTagsField(item.tag_string_copyright);
    const characters = splitTagsField(item.tag_string_character);
    const general = splitTagsField(item.tag_string_general);
    const meta = splitTagsField(item.tag_string_meta);
    const allTags = splitTagsField(item.tag_string);

    const hasCategories =
      artists.length > 0 ||
      copyrights.length > 0 ||
      characters.length > 0 ||
      general.length > 0 ||
      meta.length > 0;

    const categorizedTags: CategorizedTags = hasCategories
      ? { artists, copyrights, characters, general, meta }
      : classifyFlatTags(allTags);

    const tags =
      allTags.length > 0
        ? allTags
        : [...artists, ...copyrights, ...characters, ...general, ...meta];

    const video = ext
      ? ext === 'mp4' || ext === 'webm' || ext === 'm4v'
      : isVideoPost(tags, full);
    const animatedGif = !video && (ext ? ext === 'gif' : isGifPost(tags, full));
    const artist = artists[0];

    const displayTitle =
      tags.slice(0, 3).map((t) => t.replace(/_/g, ' ')).join(', ') ||
      `${fallbackLabel} #${id}`;

    const videoSourceUrl =
      video && isAllowedMediaUrl(full, source)
        ? buildProxyVideoUrl(full, source, id)
        : null;
    const previewVideoRaw = video
      ? pickDanbooruFamilyPreviewVideo(item, full, source)
      : '';
    const previewVideoProxyUrl =
      video && previewVideoRaw && isAllowedMediaUrl(previewVideoRaw, source)
        ? previewVideoRaw === full
          ? videoSourceUrl
          : buildProxyVideoUrl(previewVideoRaw, source, id)
        : videoSourceUrl;

    const videoPosterRaw = video
      ? pickDanbooruFamilyHighResPoster(item, thumb, source)
      : preview;

    const previewProxyUrl = video
      ? buildProxyImageUrl(videoPosterRaw, source, 'preview', thumb)
      : buildProxyImageUrl(preview, source, 'preview', thumb);
    const fullProxyUrl = video
      ? previewProxyUrl
      : full === preview
        ? previewProxyUrl
        : buildProxyImageUrl(full, source, 'full', preview);

    const rawPoolStr = typeof (item as { pool_string?: unknown }).pool_string === 'string'
      ? String((item as { pool_string?: unknown }).pool_string)
      : '';
    const poolIds = rawPoolStr
      ? Array.from(rawPoolStr.matchAll(/pool:(\d+)/g), (m) => m[1])
      : undefined;
    const rawParentId = (item as { parent_id?: unknown }).parent_id;
    const parentId =
      typeof rawParentId === 'number' && rawParentId > 0
        ? String(rawParentId)
        : null;
    const hasChildren = Boolean((item as { has_children?: unknown }).has_children);

    posts.push({
      uid: `${source}:${id}`,
      id,
      source,
      mediaType: video && videoSourceUrl ? 'video' : 'image',
      title: displayTitle,
      author: artist ? artist.replace(/_/g, ' ') : null,
      tags,
      categorizedTags,
      tagsLoaded: true,
      isAnimatedGif: animatedGif,
      previewUrl: previewProxyUrl,
      fullUrl: fullProxyUrl,
      thumbUrl: buildProxyImageUrl(thumb, source, 'thumb'),
      videoUrl: videoSourceUrl,
      previewVideoUrl: previewVideoProxyUrl,
      postUrl: `${basePostUrl}${encodeURIComponent(id)}`,
      width: typeof item.image_width === 'number' ? item.image_width : null,
      height: typeof item.image_height === 'number' ? item.image_height : null,
      score: typeof item.score === 'number' ? item.score : null,
      rating: item.rating
        ? DANBOORU_RATING_MAP[String(item.rating).toLowerCase()] ||
          String(item.rating)
        : null,
      parentId,
      hasChildren,
      poolIds: poolIds && poolIds.length > 0 ? poolIds : undefined,
      md5: extractMd5Hash(
        typeof (item as { md5?: unknown }).md5 === 'string'
          ? String((item as { md5?: unknown }).md5)
          : null,
        full,
        preview
      ),
    });
  }

  return posts;
}

export function parseDanbooruPostsJson(data: unknown): BoardPost[] {
  return parseDanbooruFamilyPostsJson(
    data,
    'danbooru',
    'https://danbooru.donmai.us/posts/',
    'Danbooru'
  );
}

export function parseAllTheFallenPostsJson(data: unknown): BoardPost[] {
  return parseDanbooruFamilyPostsJson(
    data,
    'allthefallen',
    'https://booru.allthefallen.moe/posts/',
    'ATFBooru'
  );
}

function getXmlAttr(tagChunk: string, attrName: string): string {
  const match = tagChunk.match(
    new RegExp(`\\b${attrName}=(["'])([\\s\\S]*?)\\1`, 'i')
  );
  return match ? decodeHtmlEntities(match[2]).trim() : '';
}

export function parsePahealXml(xml: string): BoardPost[] {
  const posts: BoardPost[] = [];
  const tagMatches = xml.match(/<post\b[^>]*>/gi) || [];

  for (const chunk of tagMatches) {
    const id = getXmlAttr(chunk, 'id');
    const fileUrl = getXmlAttr(chunk, 'file_url');
    const previewUrl = getXmlAttr(chunk, 'preview_url') || fileUrl;
    const fileName = getXmlAttr(chunk, 'file_name');

    if (!id || !fileUrl) continue;
    if (!isAllowedMediaUrl(fileUrl, 'paheal')) continue;
    if (!isAllowedMediaUrl(previewUrl, 'paheal')) continue;
    if (/\.swf$/i.test(fileName)) continue;

    const rawTags = getXmlAttr(chunk, 'tags');
    const tags = rawTags
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const video = isVideoPost(tags, fileName || fileUrl);
    const animatedGif = !video && isGifPost(tags, fileName || fileUrl);
    const widthVal = Number.parseInt(getXmlAttr(chunk, 'width'), 10);
    const heightVal = Number.parseInt(getXmlAttr(chunk, 'height'), 10);
    const scoreVal = Number.parseInt(getXmlAttr(chunk, 'score'), 10);
    const author = getXmlAttr(chunk, 'author') || null;
    const rawRating = getXmlAttr(chunk, 'rating');

    const displayTitle =
      tags.slice(0, 3).map((t) => t.replace(/_/g, ' ')).join(', ') ||
      `Paheal #${id}`;

    const proxiedVideo = video
      ? buildProxyVideoUrl(fileUrl, 'paheal', id)
      : null;

    // Paheal has no separate sample tier, so share one proxy URL across preview & full to avoid double downloads
    const pahealImageProxy = video
      ? buildProxyImageUrl(previewUrl, 'paheal', 'preview')
      : buildProxyImageUrl(fileUrl, 'paheal', 'preview', previewUrl);

    posts.push({
      uid: `paheal:${id}`,
      id,
      source: 'paheal',
      mediaType: video ? 'video' : 'image',
      title: displayTitle,
      author,
      tags,
      categorizedTags: {
        artists: [],
        copyrights: [],
        characters: [],
        general: tags,
        meta: [],
      },
      tagsLoaded: true,
      isAnimatedGif: animatedGif,
      previewUrl: pahealImageProxy,
      fullUrl: pahealImageProxy,
      thumbUrl: buildProxyImageUrl(previewUrl, 'paheal', 'thumb'),
      videoUrl: proxiedVideo,
      previewVideoUrl: proxiedVideo,
      postUrl: `https://rule34.paheal.net/post/view/${encodeURIComponent(id)}`,
      width: Number.isFinite(widthVal) && widthVal > 0 ? widthVal : null,
      height: Number.isFinite(heightVal) && heightVal > 0 ? heightVal : null,
      score: Number.isFinite(scoreVal) ? scoreVal : null,
      rating: rawRating && rawRating !== '?' ? rawRating : null,
      md5: extractMd5Hash(getXmlAttr(chunk, 'md5'), fileUrl, previewUrl),
    });
  }

  return posts;
}

interface GelbooruFamilyApiItem {
  id?: number | string;
  tags?: string;
  file_url?: string;
  sample_url?: string;
  preview_url?: string;
  width?: number;
  height?: number;
  score?: number;
  rating?: string;
  owner?: string;
  hash?: string;
  md5?: string;
  parent_id?: number | string;
  has_children?: boolean | string;
}

export function parseRule34XxxJson(data: unknown): BoardPost[] {
  if (!Array.isArray(data)) return [];
  const posts: BoardPost[] = [];

  for (const item of data as GelbooruFamilyApiItem[]) {
    if (!item || !item.id) continue;
    const id = String(item.id);
    const thumb = String(
      item.preview_url || item.sample_url || item.file_url || ''
    ).trim();
    const preview = String(item.sample_url || item.file_url || thumb).trim();
    const full = String(item.file_url || preview).trim();

    if (!isAllowedMediaUrl(preview, 'rule34')) continue;

    const tags = decodeHtmlEntities(String(item.tags || ''))
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const video = isVideoPost(tags, full);
    const animatedGif = !video && isGifPost(tags, full);
    const displayTitle =
      tags.slice(0, 3).map((t) => t.replace(/_/g, ' ')).join(', ') ||
      `Rule34 #${id}`;

    const proxiedVideo =
      video && isAllowedMediaUrl(full, 'rule34')
        ? buildProxyVideoUrl(full, 'rule34', id)
        : null;

    const videoPosterRaw =
      video && item.sample_url && isImageExtensionUrl(item.sample_url)
        ? item.sample_url
        : thumb;

    const r34PreviewProxy = video
      ? buildProxyImageUrl(videoPosterRaw, 'rule34', 'preview', thumb)
      : buildProxyImageUrl(preview, 'rule34', 'preview', thumb);
    const r34FullProxy = video
      ? r34PreviewProxy
      : full === preview
        ? r34PreviewProxy
        : buildProxyImageUrl(full, 'rule34', 'full', preview);

    posts.push({
      uid: `rule34:${id}`,
      id,
      source: 'rule34',
      mediaType: video && proxiedVideo ? 'video' : 'image',
      title: displayTitle,
      author: item.owner ? String(item.owner).trim() : null,
      tags,
      categorizedTags: classifyFlatTags(tags),
      tagsLoaded: false,
      isAnimatedGif: animatedGif,
      previewUrl: r34PreviewProxy,
      fullUrl: r34FullProxy,
      thumbUrl: buildProxyImageUrl(thumb, 'rule34', 'thumb'),
      videoUrl: proxiedVideo,
      previewVideoUrl: proxiedVideo,
      postUrl: `https://rule34.xxx/index.php?page=post&s=view&id=${encodeURIComponent(id)}`,
      width: typeof item.width === 'number' ? item.width : null,
      height: typeof item.height === 'number' ? item.height : null,
      score: typeof item.score === 'number' ? item.score : null,
      rating: item.rating ? String(item.rating) : null,
      parentId:
        Number.isFinite(Number(item.parent_id)) && Number(item.parent_id) > 0
          ? String(Number(item.parent_id))
          : null,
      hasChildren:
        item.has_children === true ||
        item.has_children === 'true' ||
        (item.has_children as unknown) === 1 ||
        (item.has_children as unknown) === '1',
      md5: extractMd5Hash(item.hash, item.md5, full, preview),
    });
  }

  return posts;
}

export function parseGelbooruJson(data: unknown): BoardPost[] {
  let items: GelbooruFamilyApiItem[] = [];
  if (Array.isArray(data)) {
    items = data as GelbooruFamilyApiItem[];
  } else if (
    data &&
    typeof data === 'object' &&
    Array.isArray((data as { post?: unknown }).post)
  ) {
    items = (data as { post: GelbooruFamilyApiItem[] }).post;
  }
  if (items.length === 0) return [];

  const posts: BoardPost[] = [];
  for (const item of items) {
    if (!item || !item.id) continue;
    const id = String(item.id);
    const thumb = String(
      item.preview_url || item.sample_url || item.file_url || ''
    ).trim();
    const preview = String(item.sample_url || item.file_url || thumb).trim();
    const full = String(item.file_url || preview).trim();

    if (!thumb || !isAllowedMediaUrl(thumb, 'gelbooru')) continue;
    if (!isAllowedMediaUrl(preview, 'gelbooru')) continue;

    const tags = decodeHtmlEntities(String(item.tags || ''))
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const video = isVideoPost(tags, full);
    const animatedGif = !video && isGifPost(tags, full);
    const displayTitle =
      tags.slice(0, 3).map((t) => t.replace(/_/g, ' ')).join(', ') ||
      `Gelbooru #${id}`;

    const proxiedVideo =
      video && isAllowedMediaUrl(full, 'gelbooru')
        ? buildProxyVideoUrl(full, 'gelbooru', id)
        : null;

    const videoPosterRaw =
      video && item.sample_url && isImageExtensionUrl(item.sample_url)
        ? item.sample_url
        : thumb;

    const gelPreviewProxy = video
      ? buildProxyImageUrl(videoPosterRaw, 'gelbooru', 'preview', thumb)
      : buildProxyImageUrl(preview, 'gelbooru', 'preview', thumb);
    const gelFullProxy = video
      ? gelPreviewProxy
      : full === preview
        ? gelPreviewProxy
        : buildProxyImageUrl(full, 'gelbooru', 'full', preview);

    const rawGelParent = (item as { parent_id?: unknown }).parent_id;
    const gelParentNum = Number(rawGelParent);
    const parentId =
      Number.isFinite(gelParentNum) && gelParentNum > 0
        ? String(gelParentNum)
        : null;
    const rawGelChildren = (item as { has_children?: unknown }).has_children;
    const hasChildren =
      rawGelChildren === true ||
      rawGelChildren === 'true' ||
      rawGelChildren === 1 ||
      rawGelChildren === '1';

    posts.push({
      uid: `gelbooru:${id}`,
      id,
      source: 'gelbooru',
      mediaType: video && proxiedVideo ? 'video' : 'image',
      title: displayTitle,
      author: item.owner ? String(item.owner).trim() : null,
      tags,
      categorizedTags: classifyFlatTags(tags),
      tagsLoaded: false,
      isAnimatedGif: animatedGif,
      previewUrl: gelPreviewProxy,
      fullUrl: gelFullProxy,
      thumbUrl: buildProxyImageUrl(thumb, 'gelbooru', 'thumb'),
      videoUrl: proxiedVideo,
      previewVideoUrl: proxiedVideo,
      postUrl: `https://gelbooru.com/index.php?page=post&s=view&id=${encodeURIComponent(id)}`,
      width: typeof item.width === 'number' ? item.width : null,
      height: typeof item.height === 'number' ? item.height : null,
      score: typeof item.score === 'number' ? item.score : null,
      rating: item.rating ? String(item.rating) : null,
      parentId,
      hasChildren,
      md5: extractMd5Hash(item.md5, item.hash, full, preview),
    });
  }

  return posts;
}

const TBIB_RATING_MAP: Record<string, string> = {
  s: 'safe',
  q: 'questionable',
  e: 'explicit',
};

export function parseTbibXml(xml: string): BoardPost[] {
  const posts: BoardPost[] = [];
  const tagMatches = xml.match(/<post\b[^>]*>/gi) || [];

  for (const chunk of tagMatches) {
    const id = getXmlAttr(chunk, 'id');
    const fileUrl = getXmlAttr(chunk, 'file_url');
    const sampleUrl = getXmlAttr(chunk, 'sample_url');
    const previewRaw = getXmlAttr(chunk, 'preview_url');

    const thumb = previewRaw || sampleUrl || fileUrl;
    const preview = sampleUrl || fileUrl || thumb;
    const full = fileUrl || preview;

    if (!id || !thumb || !preview) continue;
    if (!isAllowedMediaUrl(thumb, 'tbib')) continue;
    if (!isAllowedMediaUrl(preview, 'tbib')) continue;

    const tags = getXmlAttr(chunk, 'tags')
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);

    // Do not misclassify animated .gif files as <video> even when tagged with video/webm
    const video = !isImageExtensionUrl(full) && isVideoPost(tags, full);
    const animatedGif = !video && isGifPost(tags, full);
    const widthVal = Number.parseInt(getXmlAttr(chunk, 'width'), 10);
    const heightVal = Number.parseInt(getXmlAttr(chunk, 'height'), 10);
    const scoreVal = Number.parseInt(getXmlAttr(chunk, 'score'), 10);
    const rawRating = getXmlAttr(chunk, 'rating').toLowerCase();

    const displayTitle =
      tags.slice(0, 3).map((t) => t.replace(/_/g, ' ')).join(', ') ||
      `TBIB #${id}`;

    const proxiedVideo =
      video && isAllowedMediaUrl(full, 'tbib')
        ? buildProxyVideoUrl(full, 'tbib', id)
        : null;

    const videoPosterRaw =
      video && sampleUrl && isImageExtensionUrl(sampleUrl) ? sampleUrl : thumb;

    const tbibPreviewProxy = video
      ? buildProxyImageUrl(videoPosterRaw, 'tbib', 'preview', thumb)
      : buildProxyImageUrl(preview, 'tbib', 'preview', thumb);
    const tbibFullProxy = video
      ? tbibPreviewProxy
      : full === preview
        ? tbibPreviewProxy
        : buildProxyImageUrl(full, 'tbib', 'full', preview);

    posts.push({
      uid: `tbib:${id}`,
      id,
      source: 'tbib',
      mediaType: video && proxiedVideo ? 'video' : 'image',
      title: displayTitle,
      author: null,
      tags,
      categorizedTags: classifyFlatTags(tags),
      tagsLoaded: false,
      isAnimatedGif: animatedGif,
      previewUrl: tbibPreviewProxy,
      fullUrl: tbibFullProxy,
      thumbUrl: buildProxyImageUrl(thumb, 'tbib', 'thumb'),
      videoUrl: proxiedVideo,
      previewVideoUrl: proxiedVideo,
      postUrl: `https://tbib.org/index.php?page=post&s=view&id=${encodeURIComponent(id)}`,
      width: Number.isFinite(widthVal) && widthVal > 0 ? widthVal : null,
      height: Number.isFinite(heightVal) && heightVal > 0 ? heightVal : null,
      score: Number.isFinite(scoreVal) ? scoreVal : null,
      rating: rawRating ? TBIB_RATING_MAP[rawRating] || rawRating : null,
      parentId: (() => {
        const p = Number.parseInt(getXmlAttr(chunk, 'parent_id'), 10);
        return Number.isFinite(p) && p > 0 ? String(p) : null;
      })(),
      hasChildren: getXmlAttr(chunk, 'has_children').toLowerCase() === 'true',
      md5: extractMd5Hash(getXmlAttr(chunk, 'md5'), fileUrl, previewRaw),
    });
  }

  return posts;
}

export function parseDanbooruTagTypesJson(data: unknown): Map<string, number> {
  const typeByTag = new Map<string, number>();
  if (!Array.isArray(data)) return typeByTag;

  for (const item of data as Array<{ name?: unknown; category?: unknown }>) {
    const name = decodeHtmlEntities(String(item?.name || ''))
      .trim()
      .toLowerCase();
    const category = Number(item?.category);
    if (name && Number.isFinite(category)) {
      typeByTag.set(name, category);
    }
  }

  return typeByTag;
}

export function categorizeTagsFromTypeMap(
  orderedTags: string[],
  typeByTag: ReadonlyMap<string, number>
): CategorizedTags {
  const out: CategorizedTags = {
    artists: [],
    copyrights: [],
    characters: [],
    general: [],
    meta: [],
  };

  const seen = new Set<string>();
  const uniqueTags: string[] = [];
  for (const raw of orderedTags) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueTags.push(tag);
  }

  // First pass: collect known artists & copyrights so OC/character tags like `name_(artist)` or `name_(series)` classify cleanly
  const knownArtistOrSeries = new Set<string>();
  for (const tag of uniqueTags) {
    const key = tag.toLowerCase();
    const t = typeByTag.get(key);
    if (t === 1 || t === 3) {
      knownArtistOrSeries.add(key);
    }
  }

  for (const tag of uniqueTags) {
    const key = tag.toLowerCase();
    const t = typeByTag.get(key);

    if (t === 1) {
      out.artists.push(tag);
      continue;
    }
    if (t === 3) {
      out.copyrights.push(tag);
      continue;
    }
    if (t === 4) {
      out.characters.push(tag);
      continue;
    }
    if (t === 5) {
      out.meta.push(tag);
      continue;
    }
    if (t === 0) {
      out.general.push(tag);
      continue;
    }

    // Fallback for unmapped tags (e.g. site-specific rule34.xxx OCs or meta tags):
    // 1. Tags of the form `character_name_(known_artist_or_series)` are characters
    const parenMatch = key.match(/^.+_\(([^()]+)\)$/);
    if (parenMatch) {
      const qualifier = parenMatch[1].trim();
      const qualifierType = typeByTag.get(qualifier);
      if (
        knownArtistOrSeries.has(qualifier) ||
        qualifierType === 1 ||
        qualifierType === 3 ||
        qualifier === 'oc'
      ) {
        out.characters.push(tag);
        continue;
      }
    }

    // 2. Known meta tags (animated, gif, tagme, highres, etc.)
    if (KNOWN_META_TAGS.has(key)) {
      out.meta.push(tag);
      continue;
    }

    out.general.push(tag);
  }

  return out;
}

export function parseBooruTagTypesXmlToMap(xml: string): Map<string, number> {
  const typeByTag = new Map<string, number>();
  const matches = xml.match(/<tag\b[^>]*>/gi) || [];
  for (const chunk of matches) {
    const name = getXmlAttr(chunk, 'name').toLowerCase();
    const typeVal = Number.parseInt(getXmlAttr(chunk, 'type'), 10);
    if (name && Number.isFinite(typeVal)) {
      typeByTag.set(name, typeVal);
    }
  }
  return typeByTag;
}

export function parseRule34TagTypesXml(
  xml: string,
  orderedTags: string[]
): CategorizedTags {
  return categorizeTagsFromTypeMap(orderedTags, parseBooruTagTypesXmlToMap(xml));
}

export function parseRule34VideoListHtml(html: string): BoardPost[] {
  const posts: BoardPost[] = [];
  const seenIds = new Set<string>();
  const cardParts = html.split(/data-video-card-id="/i);

  for (let i = 1; i < cardParts.length; i++) {
    const chunk = cardParts[i].slice(0, 2600);
    const idMatch = chunk.match(/^(\d+)"/);
    if (!idMatch) continue;
    const id = idMatch[1];
    if (seenIds.has(id)) continue;

    const hrefMatch = chunk.match(
      /href="(https:\/\/rule34video\.com\/video\/\d+\/[^"]*)"/i
    );
    const titleMatch =
      chunk.match(/class="[^"]*video_title[^"]*"[^>]*>([\s\S]*?)<\/div>/i) ||
      chunk.match(/title="([^"]+)"/i);
    const thumbMatch =
      chunk.match(/<img[^>]+data-original="([^"]+)"/i) ||
      chunk.match(
        /<img[^>]+src="(https:\/\/rule34video\.com\/contents\/videos_screenshots\/[^"]+)"/i
      );
    const previewMp4Match = chunk.match(/data-preview="([^"]+)"/i);

    if (!hrefMatch || !thumbMatch) continue;
    const postUrl = decodeHtmlEntities(hrefMatch[1]).trim();
    const thumbRaw = decodeHtmlEntities(thumbMatch[1]).trim();
    const previewMp4Raw = previewMp4Match
      ? decodeHtmlEntities(previewMp4Match[1]).trim()
      : '';

    if (!isAllowedMediaUrl(postUrl, 'rule34video')) continue;
    if (!isAllowedMediaUrl(thumbRaw, 'rule34video')) continue;

    const title = titleMatch
      ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim()
      : `Rule34Video #${id}`;

    const hdPosterRaw = deriveRule34VideoHighResPoster(thumbRaw);

    seenIds.add(id);
    posts.push({
      uid: `rule34video:${id}`,
      id,
      source: 'rule34video',
      mediaType: 'video',
      title,
      author: null,
      // Real tags are loaded verbatim from the video detail page (#tab_video_info)
      tags: [],
      tagsLoaded: false,
      previewUrl: buildProxyImageUrl(
        hdPosterRaw,
        'rule34video',
        'preview',
        thumbRaw
      ),
      fullUrl: buildProxyImageUrl(
        hdPosterRaw,
        'rule34video',
        'preview',
        thumbRaw
      ),
      thumbUrl: buildProxyImageUrl(thumbRaw, 'rule34video', 'thumb'),
      videoUrl: buildProxyVideoUrl(postUrl, 'rule34video', id),
      // Do NOT play the blurry 336x189 preview.mp4 over the crisp 1280x720 HD preview.jpg
      previewVideoUrl: null,
      postUrl,
      width: 16,
      height: 9,
      score: null,
      rating: null,
    });
  }

  return posts;
}

export function parseRule34VideoDetailTags(html: string): {
  tags: string[];
  categorizedTags: CategorizedTags;
  author: string | null;
} {
  const categorized: CategorizedTags = {
    artists: [],
    copyrights: [],
    characters: [],
    general: [],
    meta: [],
  };

  const infoIdx = html.indexOf('id="tab_video_info"');
  let scope: string;
  if (infoIdx >= 0) {
    const nextTabIdx = html.indexOf('id="tab_', infoIdx + 20);
    const endIdx =
      nextTabIdx > infoIdx
        ? Math.min(nextTabIdx, infoIdx + 200_000)
        : infoIdx + 200_000;
    scope = html.slice(infoIdx, endIdx);
  } else {
    scope = html.slice(0, 120_000);
  }

  const seenAll = new Set<string>();
  const pushUnique = (bucket: string[], raw: string) => {
    const rawClean = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawClean || rawClean.startsWith('+')) return;
    const cleaned = rawClean.replace(/^#/, '').trim();
    const key = cleaned.toLowerCase();
    if (
      !cleaned ||
      key === 'all tags' ||
      key === 'add tags' ||
      key === 'suggest' ||
      key === '+ suggest' ||
      key === 'suggest tag' ||
      key === 'suggest tags' ||
      key === 'show more' ||
      key === 'show less'
    ) {
      return;
    }
    if (!seenAll.has(key)) {
      seenAll.add(key);
      bucket.push(cleaned);
    }
  };

  // Match structured video info groups (.vp-group__title -> exact links inside the group)
  const groupRegex =
    /<div[^>]*class="[^"]*vp-group__title[^"]*"[^>]*>([\s\S]*?)<\/div>([\s\S]*?)(?=<div[^>]*class="[^"]*vp-group__title|<div[^>]*id="tab_|$)/gi;

  let matchedStructured = false;
  for (const match of scope.matchAll(groupRegex)) {
    const rawHeading = decodeHtmlEntities(
      match[1].replace(/<[^>]+>/g, '')
    )
      .trim()
      .toLowerCase();
    const block = match[2] || '';

    const anchorTexts = [
      ...block.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi),
    ];
    if (anchorTexts.length === 0) continue;
    matchedStructured = true;

    for (const [, href, inner] of anchorTexts) {
      const lowerHref = href.toLowerCase();
      if (
        lowerHref === '#' ||
        (!lowerHref.includes('/tags/') &&
          !lowerHref.includes('/models/') &&
          !lowerHref.includes('/categories/') &&
          !lowerHref.includes('/characters/'))
      ) {
        continue;
      }
      const label = inner.replace(/<[^>]+>/g, '').trim();
      if (!label) continue;
      if (
        rawHeading.includes('artist') ||
        rawHeading.includes('model') ||
        lowerHref.includes('/models/')
      ) {
        pushUnique(categorized.artists, label);
      } else if (
        rawHeading.includes('character') ||
        lowerHref.includes('/characters/')
      ) {
        pushUnique(categorized.characters, label);
      } else if (
        rawHeading.includes('categor') ||
        rawHeading.includes('series') ||
        lowerHref.includes('/categories/')
      ) {
        pushUnique(categorized.copyrights, label);
      } else {
        pushUnique(categorized.general, label);
      }
    }
  }

  // Fallback: match direct /tags/, /models/, /categories/, /characters/ links inside the info panel
  if (!matchedStructured) {
    for (const m of scope.matchAll(
      /<a\b[^>]*href="https:\/\/rule34video\.com\/(tags|models|categories|characters)\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi
    )) {
      const kind = m[1].toLowerCase();
      const label = m[2].replace(/<[^>]+>/g, '').trim();
      if (!label) continue;
      if (kind === 'models') {
        pushUnique(categorized.artists, label);
      } else if (kind === 'characters') {
        pushUnique(categorized.characters, label);
      } else if (kind === 'categories') {
        pushUnique(categorized.copyrights, label);
      } else {
        pushUnique(categorized.general, label);
      }
    }
  }

  const allTags = [
    ...categorized.artists,
    ...categorized.copyrights,
    ...categorized.characters,
    ...categorized.general,
    ...categorized.meta,
  ];

  const author = categorized.artists[0] || null;

  return { tags: allTags, categorizedTags: categorized, author };
}

export interface ParsedVideoQuality {
  id: string;
  label: string;
  height: number;
  url: string;
}

function inferVideoHeightFromTextOrUrl(url: string, labelHint?: string): number {
  const combined = `${labelHint || ''} ${url}`.toLowerCase();
  if (/(?:2160p?|4k|uhd)/i.test(combined)) return 2160;
  if (/1440p?|2k/i.test(combined)) return 1440;
  if (/1080p?/i.test(combined)) return 1080;
  if (/720p?/i.test(combined)) return 720;
  if (/480p?/i.test(combined)) return 480;
  if (/360p?/i.test(combined)) return 360;
  if (/240p?/i.test(combined)) return 240;
  const generic = combined.match(/(?:_|\/|\b)(\d{3,4})p(?:\b|_|\.)/i);
  if (generic) {
    const h = Number.parseInt(generic[1], 10);
    if (Number.isFinite(h) && h >= 144 && h <= 4320) return h;
  }
  return 0;
}

function formatQualityLabel(height: number, fallbackLabel?: string): { id: string; label: string } {
  if (height >= 2160) return { id: '2160p', label: '2160p 4K' };
  if (height >= 1440) return { id: '1440p', label: '1440p' };
  if (height >= 1080) return { id: '1080p', label: '1080p' };
  if (height >= 720) return { id: '720p', label: '720p' };
  if (height >= 480) return { id: '480p', label: '480p' };
  if (height >= 360) return { id: '360p', label: '360p' };
  if (height > 0) return { id: `${height}p`, label: `${height}p` };
  const clean = (fallbackLabel || '').trim();
  return {
    id: 'original',
    label: clean || 'Original',
  };
}

export function extractRule34VideoQualities(html: string): ParsedVideoQuality[] {
  // Capture optional KVS player labels like video_alt_url_text: '1080p'
  const textLabels = new Map<string, string>();
  const textMatches = html.matchAll(
    /(video_(?:alt_)?url\d*)_text\s*:\s*['"]([^'"]+)['"]/gi
  );
  for (const m of textMatches) {
    textLabels.set(m[1].toLowerCase(), decodeHtmlEntities(m[2]).trim());
  }

  const found: ParsedVideoQuality[] = [];
  const seenUrls = new Set<string>();
  const seenIds = new Set<string>();

  const matches = html.matchAll(
    /(video_(?:alt_)?url\d*)\s*:\s*['"](https:\/\/rule34video\.com\/get_file\/[^'"]+)['"]/gi
  );
  for (const m of matches) {
    const key = m[1].toLowerCase();
    const cleaned = decodeHtmlEntities(m[2]).trim();
    if (!isAllowedMediaUrl(cleaned, 'rule34video') || seenUrls.has(cleaned)) {
      continue;
    }
    seenUrls.add(cleaned);
    const hint = textLabels.get(key);
    const height = inferVideoHeightFromTextOrUrl(cleaned, hint);
    const { id, label } = formatQualityLabel(height, hint);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    found.push({ id, label, height, url: cleaned });
  }

  // Always sort highest resolution first so index 0 is the maximum quality
  found.sort((a, b) => b.height - a.height);
  return found;
}

export function pickQualityVariant(
  qualities: ParsedVideoQuality[],
  preferredQuality?: string | null
): ParsedVideoQuality | null {
  if (qualities.length === 0) return null;
  const pref = (preferredQuality || 'max').trim().toLowerCase();
  if (!pref || pref === 'max' || pref === 'auto') {
    return qualities[0];
  }

  const exactById = qualities.find((q) => q.id.toLowerCase() === pref);
  if (exactById) return exactById;

  const heightMatch = pref.match(/^(\d{3,4})p?$/);
  if (heightMatch) {
    const targetHeight = Number.parseInt(heightMatch[1], 10);
    if (Number.isFinite(targetHeight) && targetHeight > 0) {
      // Highest available resolution that does not exceed the requested cap
      const underOrEqual = qualities.find(
        (q) => q.height > 0 && q.height <= targetHeight
      );
      if (underOrEqual) return underOrEqual;
      // Otherwise closest lowest available
      return qualities[qualities.length - 1];
    }
  }

  return qualities[0];
}

export function extractRule34VideoBestMp4(html: string): string | null {
  const qualities = extractRule34VideoQualities(html);
  return qualities[0]?.url || null;
}

export interface RawTagSuggestion {
  tag: string;
  count: number;
  translation?: string;
  source: BoardSource;
  category?: TagCategory;
  r34vId?: string;
  r34vKind?: 'tag' | 'category' | 'model';
}

const DANBOORU_CAT_MAP: Record<number, TagCategory> = {
  0: 'general',
  1: 'artist',
  3: 'copyright',
  4: 'character',
  5: 'meta',
};

export function parseRule34AutocompleteJson(data: unknown): RawTagSuggestion[] {
  if (!Array.isArray(data)) return [];
  const out: RawTagSuggestion[] = [];
  for (const item of data as Array<{ label?: string; value?: string }>) {
    const tag = decodeHtmlEntities(String(item?.value || '')).trim();
    if (!tag) continue;
    const label = decodeHtmlEntities(String(item?.label || ''));
    const countMatch = label.match(/\((\d[\d,]*)\)\s*$/);
    const count = countMatch
      ? Number.parseInt(countMatch[1].replace(/,/g, ''), 10)
      : 0;
    out.push({
      tag,
      count: Number.isFinite(count) ? count : 0,
      source: 'rule34',
    });
  }
  return out;
}

export function parseTbibAutocompleteJson(data: unknown): RawTagSuggestion[] {
  return parseRule34AutocompleteJson(data).map((item) => ({
    ...item,
    source: 'tbib',
  }));
}

export function parseTbibTagListHtml(html: string): RawTagSuggestion[] {
  const out: RawTagSuggestion[] = [];
  const rowRe =
    /<tr>\s*<td>(\d[\d,]*)<\/td>\s*<td>\s*<span[^>]*class="tag-type-([a-z0-9_-]+)"[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(rowRe)) {
    const count = Number.parseInt(match[1].replace(/,/g, ''), 10);
    const typeRaw = match[2].toLowerCase();
    const tag = decodeHtmlEntities(match[3].replace(/<[^>]+>/g, '')).trim();
    if (!tag) continue;
    const category: TagCategory =
      GELBOORU_CAT_MAP[typeRaw] || 'general';
    out.push({
      tag,
      count: Number.isFinite(count) ? count : 0,
      source: 'tbib',
      category,
    });
    if (out.length >= 40) break;
  }
  return out;
}

export function parseTbibTagsXml(xml: string): RawTagSuggestion[] {
  const out: RawTagSuggestion[] = [];
  const matches = xml.match(/<tag\b[^>]*>/gi) || [];
  for (const chunk of matches) {
    const tag = getXmlAttr(chunk, 'name');
    if (!tag) continue;
    const count = Number.parseInt(getXmlAttr(chunk, 'count'), 10);
    const typeVal = Number.parseInt(getXmlAttr(chunk, 'type'), 10);
    out.push({
      tag,
      count: Number.isFinite(count) ? count : 0,
      source: 'tbib',
      category: Number.isFinite(typeVal) ? DANBOORU_CAT_MAP[typeVal] : 'general',
    });
  }
  return out;
}

export function parseAllTheFallenAutocompleteJson(
  data: unknown
): RawTagSuggestion[] {
  return parseDanbooruAutocompleteJson(data).map((item) => ({
    ...item,
    source: 'allthefallen',
  }));
}

const GELBOORU_CAT_MAP: Record<string, TagCategory> = {
  artist: 'artist',
  copyright: 'copyright',
  character: 'character',
  metadata: 'meta',
  meta: 'meta',
  tag: 'general',
  general: 'general',
};

export function parseGelbooruAutocompleteJson(data: unknown): RawTagSuggestion[] {
  if (!Array.isArray(data)) return [];
  const out: RawTagSuggestion[] = [];
  for (const item of data as Array<{
    value?: string;
    label?: string;
    post_count?: number | string;
    category?: string;
  }>) {
    const tag = decodeHtmlEntities(String(item?.value || '')).trim();
    if (!tag) continue;
    const count = Number.parseInt(
      String(item?.post_count ?? '0').replace(/,/g, ''),
      10
    );
    const catKey = String(item?.category || '').toLowerCase();
    out.push({
      tag,
      count: Number.isFinite(count) ? count : 0,
      source: 'gelbooru',
      category: GELBOORU_CAT_MAP[catKey] || 'general',
    });
  }
  return out;
}

export function parseDanbooruAutocompleteJson(data: unknown): RawTagSuggestion[] {
  if (!Array.isArray(data)) return [];
  const out: RawTagSuggestion[] = [];
  for (const item of data as Array<{
    value?: string;
    label?: string;
    post_count?: number | string;
    category?: number;
  }>) {
    const tag = decodeHtmlEntities(String(item?.value || '')).trim();
    if (!tag) continue;
    const count = Number.parseInt(
      String(item?.post_count ?? '0').replace(/,/g, ''),
      10
    );
    const category =
      typeof item?.category === 'number'
        ? DANBOORU_CAT_MAP[item.category]
        : undefined;
    out.push({
      tag,
      count: Number.isFinite(count) ? count : 0,
      source: 'danbooru',
      category,
    });
  }
  return out;
}

export function parsePahealAutocompleteJson(data: unknown): RawTagSuggestion[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const out: RawTagSuggestion[] = [];
  for (const [rawTag, meta] of Object.entries(
    data as Record<string, { count?: number | string } | null>
  )) {
    const tag = decodeHtmlEntities(rawTag).trim();
    if (!tag) continue;
    const count = Number.parseInt(
      String(meta?.count ?? '0').replace(/,/g, ''),
      10
    );
    out.push({
      tag,
      count: Number.isFinite(count) ? count : 0,
      source: 'paheal',
    });
  }
  return out;
}

export function parseRule34VideoAutocompleteJson(
  data: unknown,
  kind: 'tag' | 'category' | 'model'
): RawTagSuggestion[] {
  const items = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)
      ? (data as { items: unknown[] }).items
      : [];

  const category: TagCategory =
    kind === 'model'
      ? 'artist'
      : kind === 'category'
        ? 'copyright'
        : 'general';

  const out: RawTagSuggestion[] = [];
  for (const raw of items as Array<{
    id?: string | number;
    title?: string;
    name?: string;
    total?: string | number;
    total_videos?: string | number;
  }>) {
    const title = decodeHtmlEntities(String(raw?.title || raw?.name || '')).trim();
    if (!title) continue;
    const count = Number.parseInt(
      String(raw?.total ?? raw?.total_videos ?? '0').replace(/,/g, ''),
      10
    );
    out.push({
      tag: title,
      count: Number.isFinite(count) ? count : 0,
      source: 'rule34video',
      category,
      r34vId: raw?.id !== undefined ? String(raw.id) : undefined,
      r34vKind: kind,
    });
  }
  return out;
}

const MD5_TOKEN_RE = /^[0-9a-f]{32}$/i;
const MD5_EMBEDDED_RE = /(?:^|[^0-9a-f])([0-9a-f]{32})(?:[^0-9a-f]|$)/i;

export function extractMd5Hash(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (MD5_TOKEN_RE.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    const embedded = trimmed.match(MD5_EMBEDDED_RE);
    if (embedded?.[1]) {
      return embedded[1].toLowerCase();
    }
  }
  return null;
}

/**
 * Strips Danbooru DText markup into a crisp plain-text summary for Tag Wiki tooltips.
 */
export function cleanDanbooruWikiText(rawBody: string, maxLen = 340): string {
  if (!rawBody) return '';
  let text = rawBody.replace(/\r\n/g, '\n');

  // Drop collapsible expand blocks and thumb/table blocks
  text = text.replace(/\[expand[^\]]*\][\s\S]*?\[\/expand\]/gi, ' ');
  text = text.replace(/\[table\][\s\S]*?\[\/table\]/gi, ' ');
  text = text.replace(/\[quote\][\s\S]*?\[\/quote\]/gi, ' ');
  text = text.replace(/thumb #\d+/gi, ' ');

  // Stop before "See also" / "External links" headings
  const stopIdx = text.search(/^h[1-6]\.\s*(?:see also|external links|related|list of|gallery)/im);
  if (stopIdx > 20) {
    text = text.slice(0, stopIdx);
  }

  // Strip headings like "h4. Description"
  text = text.replace(/^h[1-6]\.\s*.*$/gim, ' ');
  // Strip bullet markers
  text = text.replace(/^\*+\s+/gm, '• ');

  // DText wiki links: [[target|display]] -> display, [[target]] -> target
  text = text.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2');
  text = text.replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) =>
    inner.replace(/#.*$/, '').replace(/_/g, ' ')
  );

  // DText external links: "label":[url] or "label":url
  text = text.replace(/"([^"]+)":\[[^\]]+\]/g, '$1');
  text = text.replace(/"([^"]+)":https?:\/\/\S+/g, '$1');

  // Strip BBCode style tags: [b], [i], [u], [s], [tn], [spoiler], [code]
  text = text.replace(/\[\/?(?:b|i|u|s|tn|spoiler|code|nodtext|spoilers)\]/gi, '');
  text = text.replace(/https?:\/\/\S+/g, '');

  text = decodeHtmlEntities(text)
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}
