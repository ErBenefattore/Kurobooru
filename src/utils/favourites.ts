import type {
  BoardPost,
  FavouriteCollection,
  SourceFilter,
} from '../types/post';
import { parseTagQuery } from './tagQuery';

export const FAVOURITES_STORAGE_KEY = 'kurobooru_favourites_v1';
export const MAX_FAVOURITES = 10000;

export interface FavouritePost extends BoardPost {
  favouritedAt: number;
  collectionIds?: string[];
}

function compactFavouriteForStorage(item: FavouritePost): FavouritePost {
  return {
    uid: item.uid,
    id: item.id,
    source: item.source,
    mediaType: item.mediaType,
    title: item.title,
    author: item.author,
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 60) : [],
    categorizedTags: item.categorizedTags
      ? {
          artists: item.categorizedTags.artists.slice(0, 8),
          copyrights: item.categorizedTags.copyrights.slice(0, 8),
          characters: item.categorizedTags.characters.slice(0, 12),
          general: item.categorizedTags.general.slice(0, 32),
          meta: item.categorizedTags.meta.slice(0, 10),
        }
      : undefined,
    tagsLoaded: item.tagsLoaded,
    isAnimatedGif: item.isAnimatedGif,
    previewUrl: item.previewUrl,
    fullUrl: item.fullUrl,
    thumbUrl: item.thumbUrl,
    videoUrl: item.videoUrl,
    previewVideoUrl: item.previewVideoUrl,
    postUrl: item.postUrl,
    width: item.width,
    height: item.height,
    score: item.score,
    rating: item.rating,
    parentId: item.parentId,
    hasChildren: item.hasChildren,
    poolIds: item.poolIds,
    md5: item.md5,
    mirrors: item.mirrors,
    favouritedAt: item.favouritedAt,
    collectionIds:
      item.collectionIds && item.collectionIds.length > 0
        ? item.collectionIds
        : undefined,
  };
}

export function loadFavourites(): FavouritePost[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAVOURITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is FavouritePost =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.uid === 'string' &&
          typeof item.source === 'string' &&
          typeof item.postUrl === 'string'
      )
      .slice(0, MAX_FAVOURITES);
  } catch {
    return [];
  }
}

export function saveFavourites(items: FavouritePost[]): void {
  if (typeof window === 'undefined') return;
  const compacted = items.slice(0, MAX_FAVOURITES).map(compactFavouriteForStorage);
  try {
    window.localStorage.setItem(FAVOURITES_STORAGE_KEY, JSON.stringify(compacted));
  } catch {
    // Graceful quota fallback: progressively trim oldest entries only if browser hits hard localStorage ceiling
    let limit = Math.floor(compacted.length * 0.85);
    while (limit > 0) {
      try {
        window.localStorage.setItem(
          FAVOURITES_STORAGE_KEY,
          JSON.stringify(compacted.slice(0, limit))
        );
        return;
      } catch {
        limit = Math.floor(limit * 0.8);
      }
    }
  }
}

export function toggleFavouritePost(
  items: FavouritePost[],
  post: BoardPost,
  now = Date.now()
): FavouritePost[] {
  const exists = items.some((item) => item.uid === post.uid);
  if (exists) {
    return items.filter((item) => item.uid !== post.uid);
  }
  const entry: FavouritePost = {
    ...post,
    favouritedAt: now,
  };
  return [entry, ...items].slice(0, MAX_FAVOURITES);
}

export function toggleFavouriteCollection(
  items: FavouritePost[],
  uid: string,
  collectionId: string
): FavouritePost[] {
  return items.map((item) => {
    if (item.uid !== uid) return item;
    const current = item.collectionIds || [];
    const exists = current.includes(collectionId);
    return {
      ...item,
      collectionIds: exists
        ? current.filter((id) => id !== collectionId)
        : [...current, collectionId],
    };
  });
}

export function removeCollectionFromFavourites(
  items: FavouritePost[],
  collectionId: string
): FavouritePost[] {
  return items.map((item) =>
    item.collectionIds?.includes(collectionId)
      ? {
          ...item,
          collectionIds: item.collectionIds.filter((id) => id !== collectionId),
        }
      : item
  );
}

export function postMatchesLocalTagQuery(
  post: Pick<BoardPost, 'title' | 'author' | 'tags' | 'mediaType' | 'isAnimatedGif' | 'rating' | 'score'>,
  rawQuery: string
): boolean {
  const tokens = parseTagQuery(rawQuery);
  if (tokens.length === 0) return true;

  const included = tokens
    .filter((t) => !t.excluded)
    .map((t) => t.tag.toLowerCase());
  const excluded = tokens
    .filter((t) => t.excluded)
    .map((t) => t.tag.toLowerCase());

  const normalizedTags = new Set<string>();
  for (const tag of post.tags) {
    const lower = tag.toLowerCase();
    normalizedTags.add(lower);
    normalizedTags.add(lower.replace(/\s+/g, '_'));
    normalizedTags.add(lower.replace(/_/g, ' '));
  }
  const searchableText = [post.title, post.author || '', ...post.tags]
    .join(' ')
    .toLowerCase();

  const matchesSingleToken = (token: string): boolean => {
    if (token === 'video' || token === 'mp4' || token === 'webm') {
      return post.mediaType === 'video' || normalizedTags.has(token);
    }
    if (token === 'gif' || token === 'animated_gif') {
      return Boolean(post.isAnimatedGif) || normalizedTags.has(token);
    }
    if (token === 'animated') {
      return (
        post.mediaType === 'video' ||
        Boolean(post.isAnimatedGif) ||
        normalizedTags.has('animated')
      );
    }
    if (token.startsWith('rating:')) {
      const want = token.slice(7);
      const actual = (post.rating || '').toLowerCase();
      if (!actual) return false;
      if (want === 'safe' || want === 'g' || want === 'general') {
        return actual === 'safe' || actual === 'general' || actual === 'g';
      }
      if (want === 's' || want === 'sensitive') {
        return actual === 'sensitive' || actual === 's';
      }
      if (want === 'q' || want === 'questionable') {
        return actual === 'questionable' || actual === 'q';
      }
      if (want === 'e' || want === 'explicit') {
        return actual === 'explicit' || actual === 'e';
      }
      return actual === want;
    }
    if (token.startsWith('score:>=')) {
      const min = Number(token.slice(8));
      return Number.isFinite(min) ? (post.score ?? 0) >= min : true;
    }
    if (token.startsWith('score:>')) {
      const min = Number(token.slice(7));
      return Number.isFinite(min) ? (post.score ?? 0) > min : true;
    }
    const spaced = token.replace(/_/g, ' ');
    return (
      normalizedTags.has(token) ||
      normalizedTags.has(spaced) ||
      searchableText.includes(spaced) ||
      searchableText.includes(token)
    );
  };

  for (const ex of excluded) {
    if (
      normalizedTags.has(ex) ||
      normalizedTags.has(ex.replace(/_/g, ' ')) ||
      (ex === 'video' && post.mediaType === 'video') ||
      ((ex === 'gif' || ex === 'animated_gif') && Boolean(post.isAnimatedGif))
    ) {
      return false;
    }
  }

  for (const inc of included) {
    if (!matchesSingleToken(inc)) {
      return false;
    }
  }

  return true;
}

export function getCollectionFavourites(
  items: FavouritePost[],
  collection: FavouriteCollection
): FavouritePost[] {
  if (collection.smartQuery && collection.smartQuery.trim()) {
    const bySource =
      collection.smartSource && collection.smartSource !== 'all'
        ? items.filter((post) => post.source === collection.smartSource)
        : items;
    return bySource.filter((post) =>
      postMatchesLocalTagQuery(post, collection.smartQuery!)
    );
  }
  return items.filter((post) => post.collectionIds?.includes(collection.id));
}

export function filterFavourites(
  items: FavouritePost[],
  source: SourceFilter,
  rawQuery: string,
  collectionOrId: FavouriteCollection | string | null = null
): FavouritePost[] {
  let byCollection: FavouritePost[];
  if (!collectionOrId) {
    byCollection = items;
  } else if (typeof collectionOrId === 'string') {
    byCollection = items.filter((post) =>
      post.collectionIds?.includes(collectionOrId)
    );
  } else {
    byCollection = getCollectionFavourites(items, collectionOrId);
  }

  const bySource =
    source === 'all'
      ? byCollection
      : byCollection.filter((post) => post.source === source);

  if (!rawQuery.trim()) {
    return bySource;
  }

  return bySource.filter((post) => postMatchesLocalTagQuery(post, rawQuery));
}
