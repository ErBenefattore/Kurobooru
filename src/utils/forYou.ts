import type {
  BoardPost,
  HistoryEntry,
  TagSubscription,
} from '../types/post';
import type { FavouritePost } from './favourites';

const GENERIC_BOILERPLATE_TAGS = new Set([
  '1girl',
  '1boy',
  'solo',
  '2girls',
  'multiple_girls',
  'multiple_boys',
  'highres',
  'absurdres',
  'incredibly_absurdres',
  'commentary',
  'commentary_request',
  'partial_commentary',
  'translated',
  'translation_request',
  'check_translation',
  'bad_id',
  'bad_pixiv_id',
  'tagme',
  'looking_at_viewer',
  'blush',
  'smile',
  'open_mouth',
  'long_hair',
  'short_hair',
  'breasts',
  'large_breasts',
  'medium_breasts',
  'small_breasts',
  'ass',
  'thighs',
  'navel',
  'simple_background',
  'white_background',
  'transparent_background',
  'monochrome',
  'greyscale',
  'comic',
  'sound',
  'has_audio',
  'audio',
  'video',
  'mp4',
  'webm',
  'animated',
  'animated_gif',
  'gif',
  'loop',
  'censored',
  'uncensored',
  'bar_censor',
  'mosaic_censoring',
  'english_text',
  'japanese_text',
  'speech_bubble',
  'watermark',
  'signature',
  'artist_name',
  'dated',
  'web_address',
  'twitter_username',
  'patreon_username',
  'original',
  'female',
  'male',
  'female_only',
  'nude',
  'completely_nude',
  'nipples',
  'pussy',
  'penis',
  'sex',
  'vaginal',
  'cum',
  'nsfw',
  'sfw',
  'ai_generated',
  'ai-generated',
]);

export interface TagAffinityScore {
  tag: string;
  score: number;
  category: 'artist' | 'character' | 'copyright' | 'general';
}

export interface ForYouProfile {
  topTags: TagAffinityScore[];
  seedQueries: string[];
  tagWeights: Map<string, number>;
  favouriteUids: Set<string>;
}

function normalizeAffinityTag(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, '_');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 64) return null;
  if (cleaned.includes(':') || cleaned.startsWith('-')) return null;
  if (/^\d+$/.test(cleaned)) return null;
  if (GENERIC_BOILERPLATE_TAGS.has(cleaned)) return null;
  return cleaned;
}

function addWeightedTag(
  weights: Map<string, number>,
  categories: Map<string, 'artist' | 'character' | 'copyright' | 'general'>,
  rawTag: string,
  delta: number,
  category: 'artist' | 'character' | 'copyright' | 'general'
): void {
  const tag = normalizeAffinityTag(rawTag);
  if (!tag) return;
  weights.set(tag, (weights.get(tag) || 0) + delta);
  const prevCat = categories.get(tag);
  const rank = { artist: 4, character: 3, copyright: 2, general: 1 };
  if (!prevCat || rank[category] > rank[prevCat]) {
    categories.set(tag, category);
  }
}

function accumulatePostTags(
  post: BoardPost,
  baseMultiplier: number,
  weights: Map<string, number>,
  categories: Map<string, 'artist' | 'character' | 'copyright' | 'general'>
): void {
  if (post.author) {
    addWeightedTag(weights, categories, post.author, baseMultiplier * 2.8, 'artist');
  }
  const cat = post.categorizedTags;
  if (cat) {
    for (const t of cat.artists.slice(0, 3)) {
      addWeightedTag(weights, categories, t, baseMultiplier * 3.0, 'artist');
    }
    for (const t of cat.characters.slice(0, 4)) {
      addWeightedTag(weights, categories, t, baseMultiplier * 2.4, 'character');
    }
    for (const t of cat.copyrights.slice(0, 3)) {
      addWeightedTag(weights, categories, t, baseMultiplier * 1.5, 'copyright');
    }
    for (const t of cat.general.slice(0, 10)) {
      addWeightedTag(weights, categories, t, baseMultiplier * 0.9, 'general');
    }
  } else {
    for (const t of post.tags.slice(0, 12)) {
      addWeightedTag(weights, categories, t, baseMultiplier * 1.0, 'general');
    }
  }
}

/**
 * Builds a 100% local, on-device recommendation profile from favourites, subscriptions, and history.
 */
export function buildForYouProfile(
  favourites: FavouritePost[],
  subscriptions: TagSubscription[],
  history: HistoryEntry[],
  excludedTags: ReadonlySet<string> = new Set(),
  seedSalt = 0
): ForYouProfile {
  const weights = new Map<string, number>();
  const categories = new Map<string, 'artist' | 'character' | 'copyright' | 'general'>();
  const favouriteUids = new Set(favourites.map((f) => f.uid));

  // Favourites (strongest signal, slightly weighted toward recent favourites)
  favourites.slice(0, 200).forEach((fav, idx) => {
    const recency = 1 + Math.max(0, 1 - idx / 120) * 0.5;
    accumulatePostTags(fav, 3.0 * recency, weights, categories);
  });

  // Followed subscriptions (explicit user intent)
  subscriptions.slice(0, 40).forEach((sub, idx) => {
    const recency = 1 + Math.max(0, 1 - idx / 40) * 0.4;
    const firstToken = sub.tag
      .trim()
      .split(/\s+/)
      .find((t) => !t.startsWith('-') && !t.includes(':'));
    if (firstToken) {
      addWeightedTag(weights, categories, firstToken, 4.5 * recency, 'artist');
    }
  });

  // Browsing history (lighter recency signal)
  history.slice(0, 80).forEach((entry, idx) => {
    const recency = Math.max(0.25, 1 - idx / 80);
    accumulatePostTags(entry.post, 0.9 * recency, weights, categories);
  });

  // Remove blacklisted/excluded tags
  for (const ex of excludedTags) {
    const norm = ex.trim().toLowerCase().replace(/\s+/g, '_');
    weights.delete(norm);
  }

  const ranked: TagAffinityScore[] = Array.from(weights.entries())
    .map(([tag, score]) => ({
      tag,
      score,
      category: categories.get(tag) || 'general',
    }))
    .sort((a, b) => b.score - a.score);

  const topTags = ranked.slice(0, 16);

  // Pick 4 diverse seed queries, rotating cleanly when seedSalt changes (Refresh)
  const pool = ranked.slice(0, 20);
  const seedQueries: string[] = [];
  if (pool.length > 0) {
    const stride = pool.length > 4 ? 1 : 0;
    const startOffset = pool.length > 0 ? (seedSalt * 3) % pool.length : 0;
    const used = new Set<string>();
    const perCatCount: Record<string, number> = {};

    for (let pass = 0; pass < 2 && seedQueries.length < 4; pass++) {
      for (let i = 0; i < pool.length && seedQueries.length < 4; i++) {
        const idx = (startOffset + i * (stride || 1)) % pool.length;
        const item = pool[idx];
        if (used.has(item.tag)) continue;
        if (pass === 0 && (perCatCount[item.category] || 0) >= 2) continue;
        used.add(item.tag);
        perCatCount[item.category] = (perCatCount[item.category] || 0) + 1;
        seedQueries.push(item.tag);
      }
    }
  }

  return {
    topTags,
    seedQueries,
    tagWeights: weights,
    favouriteUids,
  };
}

/**
 * Scores and ranks candidate posts by local tag affinity while enforcing artist diversity
 * and demoting already-favourited posts so recommendations stay fresh.
 */
export function rankPostsForYou(
  posts: BoardPost[],
  profile: ForYouProfile,
  seenUids?: ReadonlySet<string>
): BoardPost[] {
  if (posts.length === 0) return [];

  const scored = posts.map((post, originalIndex) => {
    let affinity = 0;
    let matchedCount = 0;

    if (post.author) {
      const aNorm = post.author.trim().toLowerCase().replace(/\s+/g, '_');
      const w = profile.tagWeights.get(aNorm);
      if (w) {
        affinity += w * 1.3;
        matchedCount++;
      }
    }

    for (const rawTag of post.tags) {
      const norm = rawTag.trim().toLowerCase().replace(/\s+/g, '_');
      const w = profile.tagWeights.get(norm);
      if (w) {
        affinity += w;
        matchedCount++;
      }
    }

    // Small quality tiebreaker from board score
    const scoreBoost = Math.min(Math.max(post.score ?? 0, 0), 300) * 0.04;
    // Slight novelty penalty if already favourited or seen
    const favPenalty = profile.favouriteUids.has(post.uid) ? 0.35 : 1;
    const seenPenalty = seenUids?.has(post.uid) ? 0.6 : 1;
    const multiMatchBonus = matchedCount >= 2 ? 1.2 : 1;

    return {
      post,
      originalIndex,
      finalScore: (affinity * multiMatchBonus + scoreBoost) * favPenalty * seenPenalty,
    };
  });

  scored.sort((a, b) => b.finalScore - a.finalScore || a.originalIndex - b.originalIndex);

  // Soft diversity cap: keep at most 2 posts per artist in the first wave, append extras after
  const primaryWave: BoardPost[] = [];
  const overflowWave: BoardPost[] = [];
  const artistCounts = new Map<string, number>();

  for (const item of scored) {
    const artistKey = (
      item.post.categorizedTags?.artists?.[0] ||
      item.post.author ||
      ''
    )
      .trim()
      .toLowerCase();

    if (artistKey) {
      const count = artistCounts.get(artistKey) || 0;
      if (count >= 2) {
        overflowWave.push(item.post);
        continue;
      }
      artistCounts.set(artistKey, count + 1);
    }
    primaryWave.push(item.post);
  }

  return [...primaryWave, ...overflowWave];
}
