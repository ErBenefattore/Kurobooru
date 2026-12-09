import type { BoardPost, BoardSource, PostMirror } from '../types/post';
import type { FavouritePost } from './favourites';

const MD5_EXACT_RE = /^[0-9a-f]{32}$/i;
const MD5_IN_PATH_RE = /(?:^|[^0-9a-f])([0-9a-f]{32})(?:[^0-9a-f]|$)/i;

const SOURCE_QUALITY_RANK: Record<BoardSource, number> = {
  danbooru: 7,
  allthefallen: 6,
  gelbooru: 5,
  rule34: 4,
  tbib: 3,
  paheal: 2,
  rule34video: 1,
};

export function extractPostMd5(post: Pick<BoardPost, 'md5' | 'fullUrl' | 'previewUrl' | 'thumbUrl' | 'videoUrl'>): string | null {
  if (typeof post.md5 === 'string' && MD5_EXACT_RE.test(post.md5.trim())) {
    return post.md5.trim().toLowerCase();
  }

  const candidates = [post.fullUrl, post.previewUrl, post.thumbUrl, post.videoUrl];
  for (const raw of candidates) {
    if (!raw) continue;
    let candidate = raw;
    try {
      const parsed = new URL(raw, 'http://localhost');
      const inner = parsed.searchParams.get('url');
      if (inner) candidate = inner;
    } catch {
      // keep raw
    }
    const match = candidate.match(MD5_IN_PATH_RE);
    if (match?.[1]) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

function postQualityScore(post: BoardPost): number {
  const area =
    typeof post.width === 'number' &&
    typeof post.height === 'number' &&
    post.width > 0 &&
    post.height > 0
      ? Math.min(post.width * post.height, 40_000_000) / 100_000
      : 0;
  const sourceRank = (SOURCE_QUALITY_RANK[post.source] || 0) * 10;
  const videoBonus = post.mediaType === 'video' && post.videoUrl ? 1000 : 0;
  const catBonus = post.tagsLoaded && post.categorizedTags?.artists?.length ? 8 : 0;
  const scoreBonus = Math.min(Math.max(post.score ?? 0, 0), 500) / 100;
  return videoBonus + area + sourceRank + catBonus + scoreBonus;
}

function mergePostsWithMirrors(group: BoardPost[]): BoardPost {
  if (group.length === 1) return group[0];

  let bestIdx = 0;
  let bestScore = postQualityScore(group[0]);
  for (let i = 1; i < group.length; i++) {
    const score = postQualityScore(group[i]);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const primary = group[bestIdx];
  const existingMirrorMap = new Map<string, PostMirror>();
  if (primary.mirrors) {
    for (const m of primary.mirrors) {
      existingMirrorMap.set(`${m.source}:${m.id}`, m);
    }
  }

  const mergedTagSet = new Set(primary.tags);
  let mergedAuthor = primary.author;
  let mergedCategorized = primary.categorizedTags;
  let mergedPoolIds = primary.poolIds ? [...primary.poolIds] : undefined;

  for (let i = 0; i < group.length; i++) {
    if (i === bestIdx) continue;
    const other = group[i];
    if (other.uid !== primary.uid) {
      existingMirrorMap.set(`${other.source}:${other.id}`, {
        source: other.source,
        id: other.id,
        postUrl: other.postUrl,
        width: other.width,
        height: other.height,
      });
    }
    if (other.mirrors) {
      for (const m of other.mirrors) {
        if (`${m.source}:${m.id}` !== `${primary.source}:${primary.id}`) {
          existingMirrorMap.set(`${m.source}:${m.id}`, m);
        }
      }
    }
    for (const t of other.tags) {
      mergedTagSet.add(t);
    }
    if (!mergedAuthor && other.author) {
      mergedAuthor = other.author;
    }
    if (
      (!mergedCategorized || mergedCategorized.artists.length === 0) &&
      other.categorizedTags &&
      other.categorizedTags.artists.length > 0
    ) {
      mergedCategorized = other.categorizedTags;
    }
    if (other.poolIds && other.poolIds.length > 0 && other.source === primary.source) {
      mergedPoolIds = Array.from(new Set([...(mergedPoolIds || []), ...other.poolIds]));
    }
  }

  const mirrors = Array.from(existingMirrorMap.values());
  const md5 = extractPostMd5(primary) || extractPostMd5(group[0]);

  return {
    ...primary,
    md5: md5 || primary.md5 || null,
    author: mergedAuthor,
    tags: Array.from(mergedTagSet),
    categorizedTags: mergedCategorized,
    poolIds: mergedPoolIds && mergedPoolIds.length > 0 ? mergedPoolIds : undefined,
    mirrors: mirrors.length > 0 ? mirrors : undefined,
  };
}

/**
 * Collapses cross-board duplicate posts sharing the same MD5 hash while preserving
 * the original feed order of the first occurrence and preferring the highest-quality copy.
 */
export function deduplicatePosts(posts: BoardPost[]): BoardPost[] {
  if (posts.length <= 1) return posts;

  const groupsByMd5 = new Map<string, BoardPost[]>();
  const order: Array<{ kind: 'md5'; key: string } | { kind: 'single'; post: BoardPost }> = [];
  const seenUids = new Set<string>();

  for (const post of posts) {
    if (seenUids.has(post.uid)) continue;
    seenUids.add(post.uid);

    const md5 = extractPostMd5(post);
    if (!md5) {
      order.push({ kind: 'single', post });
      continue;
    }

    const existing = groupsByMd5.get(md5);
    if (existing) {
      existing.push(post);
    } else {
      groupsByMd5.set(md5, [post]);
      order.push({ kind: 'md5', key: md5 });
    }
  }

  const result: BoardPost[] = [];
  for (const slot of order) {
    if (slot.kind === 'single') {
      result.push(slot.post);
    } else {
      const group = groupsByMd5.get(slot.key);
      if (group && group.length > 0) {
        result.push(mergePostsWithMirrors(group));
      }
    }
  }
  return result;
}

export interface DuplicateFavouriteGroup {
  key: string;
  kept: FavouritePost;
  duplicates: FavouritePost[];
}

export function findDuplicateFavouriteGroups(
  favourites: FavouritePost[]
): DuplicateFavouriteGroup[] {
  const byKey = new Map<string, FavouritePost[]>();

  for (const fav of favourites) {
    const md5 = extractPostMd5(fav);
    const key = md5 ? `md5:${md5}` : `uid:${fav.uid}`;
    const list = byKey.get(key);
    if (list) {
      list.push(fav);
    } else {
      byKey.set(key, [fav]);
    }
  }

  const groups: DuplicateFavouriteGroup[] = [];
  for (const [key, list] of byKey.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => postQualityScore(b) - postQualityScore(a));
    groups.push({
      key,
      kept: sorted[0],
      duplicates: sorted.slice(1),
    });
  }
  return groups;
}

/**
 * Removes duplicate favourites (matching MD5 or UID), keeping the highest-resolution copy
 * and merging collection memberships + mirrors from removed duplicates into the kept entry.
 */
export function deduplicateFavourites(favourites: FavouritePost[]): {
  cleaned: FavouritePost[];
  removedCount: number;
} {
  if (favourites.length <= 1) {
    return { cleaned: favourites, removedCount: 0 };
  }

  const groups = findDuplicateFavouriteGroups(favourites);
  if (groups.length === 0) {
    return { cleaned: favourites, removedCount: 0 };
  }

  const dropUids = new Set<string>();
  const mergedReplacement = new Map<string, FavouritePost>();

  for (const group of groups) {
    const allInGroup = [group.kept, ...group.duplicates];
    const mergedBase = mergePostsWithMirrors(allInGroup);
    const mergedCollections = Array.from(
      new Set(allInGroup.flatMap((item) => item.collectionIds || []))
    );
    const latestFavAt = Math.max(...allInGroup.map((item) => item.favouritedAt || 0));

    mergedReplacement.set(group.kept.uid, {
      ...mergedBase,
      favouritedAt: latestFavAt || group.kept.favouritedAt,
      collectionIds: mergedCollections.length > 0 ? mergedCollections : undefined,
    });

    for (const dup of group.duplicates) {
      dropUids.add(dup.uid);
    }
  }

  const cleaned: FavouritePost[] = [];
  const emitted = new Set<string>();
  for (const fav of favourites) {
    if (dropUids.has(fav.uid)) continue;
    if (emitted.has(fav.uid)) continue;
    emitted.add(fav.uid);
    cleaned.push(mergedReplacement.get(fav.uid) || fav);
  }

  return {
    cleaned,
    removedCount: favourites.length - cleaned.length,
  };
}
