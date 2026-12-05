import type { BoardPost, SourceFilter } from '../types/post';
import { parseTagQuery } from './tagQuery';

export const FAVOURITES_STORAGE_KEY = 'kurobooru_favourites_v1';
const MAX_FAVOURITES = 500;

export interface FavouritePost extends BoardPost {
  favouritedAt: number;
  collectionIds?: string[];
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
  try {
    window.localStorage.setItem(
      FAVOURITES_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_FAVOURITES))
    );
  } catch {
    // Ignore storage quota errors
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

export function filterFavourites(
  items: FavouritePost[],
  source: SourceFilter,
  rawQuery: string,
  collectionId: string | null = null
): FavouritePost[] {
  const byCollection = collectionId
    ? items.filter((post) => post.collectionIds?.includes(collectionId))
    : items;
  const bySource =
    source === 'all'
      ? byCollection
      : byCollection.filter((post) => post.source === source);

  const tokens = parseTagQuery(rawQuery);
  if (tokens.length === 0) {
    return bySource;
  }

  const included = tokens
    .filter((t) => !t.excluded)
    .map((t) => t.tag.toLowerCase());
  const excluded = tokens
    .filter((t) => t.excluded)
    .map((t) => t.tag.toLowerCase());

  return bySource.filter((post) => {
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

    for (const ex of excluded) {
      if (
        normalizedTags.has(ex) ||
        normalizedTags.has(ex.replace(/_/g, ' '))
      ) {
        return false;
      }
    }

    for (const inc of included) {
      const spaced = inc.replace(/_/g, ' ');
      if (
        !normalizedTags.has(inc) &&
        !normalizedTags.has(spaced) &&
        !searchableText.includes(spaced) &&
        !searchableText.includes(inc)
      ) {
        return false;
      }
    }

    return true;
  });
}
