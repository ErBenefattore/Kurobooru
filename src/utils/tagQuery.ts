import type {
  BoardPost,
  BoardSource,
  ContentRatingKey,
  RatingFilterSettings,
  SiteBlacklistMap,
  SourceFilter,
  TagActionType,
  TagCategory,
  TagToken,
} from '../types/post';

const AI_TAG_EXACT = new Set([
  'ai_generated',
  'ai-generated',
  'ai_art',
  'ai_artwork',
  'stable_diffusion',
  'novelai',
  'midjourney',
  'dall-e',
  'dalle',
  'nai_diffusion',
  'anything_v3',
  'pony_diffusion',
  'illustrious_xl',
  'flux_ai',
]);

const NEGATED_AI_TITLE_RE =
  /\b(?:not|no|non|anti)[-_\s]+(?:ai[-_\s]?generated|ai[-_\s]?art|stable\s?diffusion|novelai)\b/i;
const POSITIVE_AI_TITLE_RE =
  /\b(?:ai[-_\s]?generated|stable\s?diffusion|novelai)\b/i;

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^[+-]+/, '')
    .replace(/\s+/g, '_')
    .replace(/,+$/g, '');
}

export function parseTagQuery(query: string): TagToken[] {
  const parts = query
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const seen = new Map<string, TagToken>();

  for (const part of parts) {
    const excluded = part.startsWith('-');
    const clean = normalizeTag(excluded ? part.slice(1) : part);
    if (!clean) continue;

    const key = clean.toLowerCase();
    seen.set(key, {
      raw: excluded ? `-${clean}` : clean,
      tag: clean,
      excluded,
    });
  }

  return Array.from(seen.values());
}

export function formatTagQuery(tokens: TagToken[]): string {
  return tokens.map((t) => (t.excluded ? `-${t.tag}` : t.tag)).join(' ');
}

export function applyTagAction(
  currentQuery: string,
  tag: string,
  action: TagActionType
): string {
  const clean = normalizeTag(tag);
  if (!clean) return currentQuery.trim();

  if (action === 'only') {
    return clean;
  }

  const tokens = parseTagQuery(currentQuery);
  const targetKey = clean.toLowerCase();
  const filtered = tokens.filter((t) => t.tag.toLowerCase() !== targetKey);

  if (action === 'add') {
    filtered.push({ raw: clean, tag: clean, excluded: false });
  } else if (action === 'exclude') {
    filtered.push({ raw: `-${clean}`, tag: clean, excluded: true });
  }

  return formatTagQuery(filtered);
}

export function removeTagFromQuery(currentQuery: string, tag: string): string {
  const targetKey = normalizeTag(tag).toLowerCase();
  const tokens = parseTagQuery(currentQuery).filter(
    (t) => t.tag.toLowerCase() !== targetKey
  );
  return formatTagQuery(tokens);
}

export function isAiGeneratedPost(post: Pick<BoardPost, 'tags' | 'title'>): boolean {
  for (const rawTag of post.tags) {
    const normalized = normalizeTag(rawTag).toLowerCase();
    if (!normalized) continue;
    if (AI_TAG_EXACT.has(normalized)) return true;
    if (
      normalized.startsWith('ai_generated_') ||
      normalized.startsWith('ai-generated_')
    ) {
      return true;
    }
  }
  // Only fall back to title matching when a post has no tags yet (e.g. unhydrated video cards)
  if (
    post.tags.length === 0 &&
    post.title &&
    !NEGATED_AI_TITLE_RE.test(post.title) &&
    POSITIVE_AI_TITLE_RE.test(post.title)
  ) {
    return true;
  }
  return false;
}

export function filterAiPosts(posts: BoardPost[], blockAi: boolean): BoardPost[] {
  if (!blockAi) return posts;
  return posts.filter((post) => !isAiGeneratedPost(post));
}

export const ALL_RATINGS_ENABLED: RatingFilterSettings = {
  general: true,
  sensitive: true,
  questionable: true,
  explicit: true,
};

export function normalizePostRating(
  rawRating?: string | null
): ContentRatingKey | null {
  if (!rawRating) return null;
  const r = rawRating.trim().toLowerCase();
  if (r === 'general' || r === 'safe' || r === 'g') return 'general';
  if (r === 'sensitive' || r === 's') return 'sensitive';
  if (r === 'questionable' || r === 'q') return 'questionable';
  if (r === 'explicit' || r === 'e') return 'explicit';
  return null;
}

export function serializeRatingFilter(filter: RatingFilterSettings): string {
  const keys: ContentRatingKey[] = [
    'general',
    'sensitive',
    'questionable',
    'explicit',
  ];
  return keys.filter((k) => filter[k]).join(',');
}

export function parseRatingFilterParam(
  raw?: string | null
): RatingFilterSettings {
  if (raw == null || raw === '') {
    return { ...ALL_RATINGS_ENABLED };
  }
  const parts = new Set(
    raw
      .toLowerCase()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  if (parts.size === 0) {
    return { ...ALL_RATINGS_ENABLED };
  }
  return {
    general: parts.has('general') || parts.has('safe'),
    sensitive: parts.has('sensitive'),
    questionable: parts.has('questionable'),
    explicit: parts.has('explicit'),
  };
}

export function filterPostsByRatings(
  posts: BoardPost[],
  ratingFilter?: RatingFilterSettings
): BoardPost[] {
  if (!ratingFilter) return posts;
  if (
    ratingFilter.general &&
    ratingFilter.sensitive &&
    ratingFilter.questionable &&
    ratingFilter.explicit
  ) {
    return posts;
  }
  return posts.filter((post) => {
    const normalized = normalizePostRating(post.rating);
    if (!normalized) {
      // Unrated adult boards (Paheal, Rule34Video) follow the Explicit toggle
      return ratingFilter.explicit;
    }
    return ratingFilter[normalized];
  });
}

export function filterPostsByExcludedTags(
  posts: BoardPost[],
  tokens: TagToken[]
): BoardPost[] {
  const excludedSet = new Set(
    tokens.filter((t) => t.excluded).map((t) => t.tag.toLowerCase())
  );
  if (excludedSet.size === 0) return posts;

  return posts.filter((post) => {
    for (const tag of post.tags) {
      const normalized = normalizeTag(tag).toLowerCase();
      if (excludedSet.has(normalized)) return false;
      if (excludedSet.has(tag.trim().toLowerCase())) return false;
    }
    return true;
  });
}

const META_TAG_PREFIX_RE =
  /^(?:rating|order|sort|score|parent|pool|id|md5|user|fav|width|height|filetype|file_ext|status|source|date|age|limit|ext)[=:]/i;

/**
 * Verifies returned posts actually contain every non-meta included search tag,
 * preventing boards that ignore unknown tags from leaking unrelated results.
 */
export function filterPostsByIncludedTags(
  posts: BoardPost[],
  tokens: TagToken[]
): BoardPost[] {
  const required = tokens
    .filter((t) => !t.excluded)
    .map((t) => t.tag.trim().toLowerCase())
    .filter((tag) => tag.length > 0 && !META_TAG_PREFIX_RE.test(tag));

  if (required.length === 0) return posts;

  const matchers = required.map((req) => {
    if (req === 'video' || req === 'mp4' || req === 'webm') {
      return (post: BoardPost, tagSet: Set<string>) =>
        post.mediaType === 'video' || tagSet.has(req);
    }
    if (req === 'gif' || req === 'animated_gif') {
      return (post: BoardPost, tagSet: Set<string>) =>
        Boolean(post.isAnimatedGif) || tagSet.has(req);
    }
    if (req === 'animated') {
      return (post: BoardPost, tagSet: Set<string>) =>
        post.mediaType === 'video' ||
        Boolean(post.isAnimatedGif) ||
        tagSet.has('animated');
    }
    if (req.includes('*')) {
      const escaped = req
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*');
      const re = new RegExp(`^${escaped}$`, 'i');
      return (_post: BoardPost, tagSet: Set<string>) => {
        for (const t of tagSet) {
          if (re.test(t)) return true;
        }
        return false;
      };
    }
    const underscored = req.replace(/\s+/g, '_');
    const spaced = req.replace(/_/g, ' ');
    return (_post: BoardPost, tagSet: Set<string>) =>
      tagSet.has(req) || tagSet.has(underscored) || tagSet.has(spaced);
  });

  return posts.filter((post) => {
    if (!post.tags || post.tags.length === 0) return false;
    const tagSet = new Set<string>();
    for (const raw of post.tags) {
      const low = raw.trim().toLowerCase();
      if (!low) continue;
      tagSet.add(low);
      tagSet.add(low.replace(/\s+/g, '_'));
    }
    return matchers.every((fn) => fn(post, tagSet));
  });
}

export function filterPostsBySiteBlacklists(
  posts: BoardPost[],
  siteBlacklists: Partial<Record<BoardSource, string[]>>,
  enabled: boolean
): BoardPost[] {
  if (!enabled) return posts;
  return posts.filter((post) => {
    const siteTags = siteBlacklists[post.source];
    if (!siteTags || siteTags.length === 0) return true;
    const blocked = new Set(siteTags.map((t) => normalizeTag(t).toLowerCase()));
    for (const tag of post.tags) {
      const norm = normalizeTag(tag).toLowerCase();
      if (blocked.has(norm) || blocked.has(tag.trim().toLowerCase())) {
        return false;
      }
    }
    return true;
  });
}

export function getEffectiveBlacklistForSource(
  source: SourceFilter,
  globalBlacklist: string[],
  siteBlacklists: SiteBlacklistMap
): string[] {
  const combined: string[] = [...globalBlacklist];
  if (source !== 'all') {
    const perSite = siteBlacklists[source] || [];
    combined.push(...perSite);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of combined) {
    const clean = normalizeTag(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function interleavePosts(groups: BoardPost[][]): BoardPost[] {
  const result: BoardPost[] = [];
  const seen = new Set<string>();
  const maxLen = groups.reduce((max, g) => Math.max(max, g.length), 0);

  for (let i = 0; i < maxLen; i++) {
    for (const group of groups) {
      const post = group[i];
      if (!post || seen.has(post.uid)) continue;
      seen.add(post.uid);
      result.push(post);
    }
  }

  return result;
}

/**
 * Organically mixes posts across multiple boards:
 * - Preserves each board's internal sort order (newest/highest-score first)
 * - Avoids mechanical 1-per-board round-robin by varying board order and allowing occasional pairs
 * - Caps consecutive posts from the same board at 2 (as long as another board has posts)
 * - Weights selection by remaining queue size so larger boards drain evenly and never dump 10+ in a row at the tail
 */
export function mixBoardPostsOrganic(
  groups: BoardPost[][],
  initialLastSource: BoardSource | null = null
): BoardPost[] {
  const seen = new Set<string>();
  const buckets = new Map<BoardSource, BoardPost[]>();

  for (const group of groups) {
    for (const post of group) {
      if (!post || seen.has(post.uid)) continue;
      seen.add(post.uid);
      let list = buckets.get(post.source);
      if (!list) {
        list = [];
        buckets.set(post.source, list);
      }
      list.push(post);
    }
  }

  const queues = Array.from(buckets.entries()).map(([source, posts]) => ({
    source,
    posts,
    cursor: 0,
  }));

  if (queues.length === 0) return [];
  if (queues.length === 1) return queues[0].posts;

  // Deterministic PRNG seeded from the first UIDs so progressive coalescing stays stable
  let seed = 2166136261;
  for (const q of queues) {
    const key = q.posts[0]?.uid || q.source;
    for (let i = 0; i < key.length; i++) {
      seed ^= key.charCodeAt(i);
      seed = Math.imul(seed, 16777619);
    }
  }
  const nextRand = (): number => {
    seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return seed / 4294967296;
  };

  const result: BoardPost[] = [];
  let lastSource: BoardSource | null = initialLastSource;
  let runLength = initialLastSource ? 1 : 0;

  while (true) {
    const active = queues.filter((q) => q.cursor < q.posts.length);
    if (active.length === 0) break;

    if (active.length === 1) {
      const sole = active[0];
      while (sole.cursor < sole.posts.length) {
        result.push(sole.posts[sole.cursor++]);
      }
      break;
    }

    const lastBucket = lastSource
      ? active.find((q) => q.source === lastSource)
      : undefined;
    const otherBuckets = active.filter((q) => q.source !== lastSource);

    let chosen = otherBuckets[0];

    // Allow a natural 2-post mini-cluster ~26% of the time (more if this board has much more remaining)
    // while strictly capping runs at 2 whenever another board still has posts
    if (lastBucket && runLength === 1 && otherBuckets.length > 0) {
      const lastRem = lastBucket.posts.length - lastBucket.cursor;
      const avgOtherRem =
        otherBuckets.reduce((sum, q) => sum + (q.posts.length - q.cursor), 0) /
        otherBuckets.length;
      const pairChance = lastRem > avgOtherRem * 1.4 ? 0.34 : 0.22;
      if (nextRand() < pairChance) {
        chosen = lastBucket;
      }
    }

    if (chosen !== lastBucket) {
      // Weighted random pick among the other boards so larger boards drain proportionally
      let totalWeight = 0;
      const weights = otherBuckets.map((q) => {
        const rem = q.posts.length - q.cursor;
        const w = Math.pow(rem, 1.35);
        totalWeight += w;
        return w;
      });
      let pick = nextRand() * totalWeight;
      chosen = otherBuckets[otherBuckets.length - 1];
      for (let i = 0; i < otherBuckets.length; i++) {
        pick -= weights[i];
        if (pick <= 0) {
          chosen = otherBuckets[i];
          break;
        }
      }
    }

    const post = chosen.posts[chosen.cursor++];
    result.push(post);
    if (chosen.source === lastSource) {
      runLength += 1;
    } else {
      lastSource = chosen.source;
      runLength = 1;
    }
  }

  return result;
}

export function extractActiveSearchFragment(input: string): {
  prefix: string;
  term: string;
  excluded: boolean;
} {
  if (!input || /\s$/.test(input)) {
    return { prefix: input, term: '', excluded: false };
  }

  const lastSpace = input.lastIndexOf(' ');
  const prefix = lastSpace >= 0 ? input.slice(0, lastSpace + 1) : '';
  const fragment = lastSpace >= 0 ? input.slice(lastSpace + 1) : input;

  const excluded = fragment.startsWith('-');
  const term = (excluded ? fragment.slice(1) : fragment).trim();
  return { prefix, term, excluded };
}

export function replaceActiveSearchFragment(
  input: string,
  selectedTag: string
): string {
  const { prefix, excluded } = extractActiveSearchFragment(input);
  const clean = normalizeTag(selectedTag);
  if (!clean) return input;
  const token = excluded ? `-${clean}` : clean;
  return `${prefix}${token} `;
}

export function parseManualTagInput(
  rawInput: string,
  suggestions: Array<{ tag: string }> = []
): TagToken[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  const resolveSinglePhrase = (segment: string): TagToken | null => {
    const seg = segment.trim();
    if (!seg) return null;
    const excluded = seg.startsWith('-');
    const body = (excluded ? seg.slice(1) : seg).trim();
    if (!body) return null;

    const underscoreForm = normalizeTag(body);
    if (!underscoreForm) return null;

    const lowerUnderscore = underscoreForm.toLowerCase();
    const inputWords = lowerUnderscore.split('_').filter(Boolean);

    let matchedTag = underscoreForm;
    if (suggestions.length > 0) {
      const exactMatch = suggestions.find(
        (s) => s.tag.toLowerCase() === lowerUnderscore
      );
      if (exactMatch) {
        matchedTag = exactMatch.tag;
      } else if (inputWords.length >= 2) {
        const reversed = [...inputWords].reverse().join('_');
        const swappedMatch = suggestions.find(
          (s) => s.tag.toLowerCase() === reversed
        );
        if (swappedMatch) {
          matchedTag = swappedMatch.tag;
        }
      }
    }

    return {
      raw: excluded ? `-${matchedTag}` : matchedTag,
      tag: matchedTag,
      excluded,
    };
  };

  if (trimmed.includes(',')) {
    const out: TagToken[] = [];
    for (const part of trimmed.split(',')) {
      const token = resolveSinglePhrase(part);
      if (token) out.push(token);
    }
    return out;
  }

  const spaceParts = trimmed.split(/\s+/).filter(Boolean);
  const looksLikeSpaceSeparatedBooruList =
    spaceParts.length > 1 &&
    (trimmed.includes('_') ||
      spaceParts.slice(1).some((part) => part.startsWith('-')) ||
      spaceParts.some((part) => part.includes(':')));

  if (looksLikeSpaceSeparatedBooruList) {
    return parseTagQuery(trimmed);
  }

  const single = resolveSinglePhrase(trimmed);
  return single ? [single] : [];
}

export function mergeTagTokensIntoQuery(
  currentQuery: string,
  incoming: TagToken[]
): string {
  if (incoming.length === 0) return currentQuery.trim();
  const base = parseTagQuery(currentQuery);
  const map = new Map<string, TagToken>();
  for (const token of base) {
    map.set(token.tag.toLowerCase(), token);
  }
  for (const token of incoming) {
    const clean = normalizeTag(token.tag);
    if (!clean) continue;
    const key = clean.toLowerCase();
    map.set(key, {
      raw: token.excluded ? `-${clean}` : clean,
      tag: clean,
      excluded: token.excluded,
    });
  }
  return formatTagQuery(Array.from(map.values()));
}

export function mergeAndSortTagSuggestions(
  items: Array<{
    tag: string;
    count: number;
    translation?: string;
    source: BoardPost['source'];
    category?: TagCategory;
  }>,
  searchLetters: string,
  limit = 15,
  preserveExact = false
): Array<{
  tag: string;
  count: number;
  translation?: string;
  sources: BoardPost['source'][];
  category?: TagCategory;
}> {
  const needle = searchLetters.trim().toLowerCase();
  const normalizedNeedle = needle.replace(/\s+/g, '_');
  const needleWords = needle
    .replace(/_/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const map = new Map<
    string,
    {
      tag: string;
      count: number;
      translation?: string;
      sources: BoardPost['source'][];
      category?: TagCategory;
    }
  >();

  for (const item of items) {
    const cleanTag = preserveExact
      ? item.tag.trim().replace(/^[+-]+/, '').replace(/,+$/g, '')
      : normalizeTag(item.tag);
    if (!cleanTag) continue;

    const lowerTag = cleanTag.toLowerCase();
    const spacedTag = lowerTag.replace(/_/g, ' ');
    const underscoredTag = lowerTag.replace(/\s+/g, '_');
    const lowerTrans = (item.translation || '').toLowerCase();

    if (needle) {
      const directMatch =
        lowerTag.includes(needle) ||
        underscoredTag.includes(normalizedNeedle) ||
        spacedTag.includes(needle) ||
        lowerTrans.includes(needle);
      const allWordsMatch =
        needleWords.length > 1 &&
        needleWords.every(
          (w) => spacedTag.includes(w) || lowerTrans.includes(w)
        );
      if (!directMatch && !allWordsMatch) {
        continue;
      }
    }

    const dedupeKey = underscoredTag;
    const existing = map.get(dedupeKey);
    const safeCount =
      Number.isFinite(item.count) && item.count > 0 ? Math.floor(item.count) : 0;
    if (existing) {
      if (safeCount > existing.count) {
        existing.count = safeCount;
        existing.tag = cleanTag;
      }
      if (!existing.translation && item.translation) {
        existing.translation = item.translation;
      }
      if (!existing.category && item.category) {
        existing.category = item.category;
      }
      if (!existing.sources.includes(item.source)) {
        existing.sources.push(item.source);
      }
    } else {
      map.set(dedupeKey, {
        tag: cleanTag,
        count: safeCount,
        translation: item.translation,
        sources: [item.source],
        category: item.category,
      });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.tag.localeCompare(b.tag);
    })
    .slice(0, limit);
}

export function formatTagCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 1 : 2)}M`;
  }
  return count.toLocaleString('en-US');
}

export function calculateSeekTime(
  currentTime: number,
  deltaSeconds: number,
  duration: number
): number {
  const safeCurrent = Number.isFinite(currentTime) ? currentTime : 0;
  const maxTime = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return Math.max(0, Math.min(maxTime, safeCurrent + deltaSeconds));
}

export function applyBlacklistToQuery(
  query: string,
  blacklistedTags: string[],
  enabled: boolean
): string {
  const baseTokens = parseTagQuery(query);
  if (!enabled || blacklistedTags.length === 0) {
    return formatTagQuery(baseTokens);
  }

  const existingKeys = new Set(baseTokens.map((t) => t.tag.toLowerCase()));
  const merged = [...baseTokens];

  for (const raw of blacklistedTags) {
    const clean = normalizeTag(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    merged.push({
      raw: `-${clean}`,
      tag: clean,
      excluded: true,
    });
  }

  return formatTagQuery(merged);
}
