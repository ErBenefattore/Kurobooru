export type BoardSource =
  | 'danbooru'
  | 'paheal'
  | 'rule34'
  | 'gelbooru'
  | 'tbib'
  | 'allthefallen'
  | 'rule34video';

export type SourceFilter = 'all' | BoardSource;
export type ViewMode = 'gallery' | 'feed' | 'reels';
export type TagActionType = 'only' | 'add' | 'exclude';
export type MediaType = 'image' | 'video';
export type MediaFilter = 'all' | 'image' | 'video' | 'gif';
export type MinScoreFilter = 0 | 25 | 50 | 100;
export type MobileGridColumns = 1 | 2 | 3;

export interface SavedSearch {
  id: string;
  query: string;
  source: SourceFilter;
  createdAt: number;
}

export interface FavouriteCollection {
  id: string;
  name: string;
  createdAt: number;
  smartQuery?: string;
  smartSource?: SourceFilter;
}

export interface TagSubscription {
  id: string;
  tag: string;
  createdAt: number;
}

export interface PostMirror {
  source: BoardSource;
  id: string;
  postUrl: string;
  width: number | null;
  height: number | null;
}

export interface TagWikiResponse {
  tag: string;
  title: string;
  summary: string;
  otherNames: string[];
  wikiUrl: string | null;
  found: boolean;
}

export interface PoolDetailsResponse {
  source: BoardSource;
  poolId: string;
  name: string;
  description: string;
  posts: BoardPost[];
}

export interface PostFamilyResponse {
  source: BoardSource;
  rootId: string;
  posts: BoardPost[];
}

export interface HistoryEntry {
  post: BoardPost;
  viewedAt: number;
}

export interface DownloadedPostEntry {
  post: BoardPost;
  filename: string;
  downloadedAt: number;
  sizeBytes?: number;
  isPrivate?: boolean;
}

export interface NativeDownloadedFileInfo {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  modifiedAt: number;
  isPrivate: boolean;
}

export interface LinkCheckResult {
  uid: string;
  status: 'alive' | 'dead' | 'unknown';
  httpStatus?: number;
}

export type SortOrder =
  | 'recent'
  | 'score'
  | 'popular'
  | 'views'
  | 'oldest'
  | 'random';

export type VideoQualityPreference =
  | 'max'
  | '2160p'
  | '1440p'
  | '1080p'
  | '720p'
  | '480p'
  | '360p';

export interface VideoQualityOption {
  id: string;
  label: string;
  height: number;
}

export interface VideoQualitiesResponse {
  qualities: VideoQualityOption[];
  defaultQuality: string | null;
}

export type TagCategory =
  | 'artist'
  | 'copyright'
  | 'character'
  | 'general'
  | 'meta';

export interface CategorizedTags {
  artists: string[];
  copyrights: string[];
  characters: string[];
  general: string[];
  meta: string[];
}

export interface TagToken {
  raw: string;
  tag: string;
  excluded: boolean;
}

export interface TagSuggestion {
  tag: string;
  count: number;
  translation?: string;
  sources: BoardSource[];
  category?: TagCategory;
}

export interface TagSuggestionsResponse {
  query: string;
  suggestions: TagSuggestion[];
}

export interface PostTagsResponse {
  uid: string;
  tags: string[];
  categorizedTags: CategorizedTags;
  author?: string | null;
}

export interface BoardPost {
  uid: string;
  id: string;
  source: BoardSource;
  mediaType: MediaType;
  title: string;
  author: string | null;
  tags: string[];
  categorizedTags?: CategorizedTags;
  tagsLoaded?: boolean;
  isAnimatedGif?: boolean;
  previewUrl: string;
  fullUrl: string;
  thumbUrl: string;
  videoUrl: string | null;
  previewVideoUrl?: string | null;
  postUrl: string;
  width: number | null;
  height: number | null;
  score: number | null;
  rating: string | null;
  parentId?: string | null;
  hasChildren?: boolean;
  poolIds?: string[];
  md5?: string | null;
  mirrors?: PostMirror[];
}

export interface SourceStatus {
  source: BoardSource;
  ok: boolean;
  count: number;
  error?: string;
  authRequired?: boolean;
}

export interface PostsResponse {
  posts: BoardPost[];
  page: number;
  hasMore: boolean;
  sourceStatuses: SourceStatus[];
}

export interface SiteCredentials {
  username?: string;
  userId?: string;
  apiKey?: string;
  authToken?: string;
}

export type BoardAuthMap = Partial<Record<BoardSource, SiteCredentials>>;

export type SiteBlacklistMap = Record<BoardSource, string[]>;

export interface AuthStatusResponse {
  serverConfigured: Record<BoardSource, boolean>;
}

export type ContentRatingKey =
  | 'general'
  | 'sensitive'
  | 'questionable'
  | 'explicit';

export type RatingFilterSettings = Record<ContentRatingKey, boolean>;

export interface AppSettings {
  blockAiPosts: boolean;
  ratingFilter: RatingFilterSettings;
  blacklistEnabled: boolean;
  globalBlacklist: string[];
  siteBlacklists: SiteBlacklistMap;
  fullSizeImages: boolean;
  autoplayGifs: boolean;
  videoQuality: VideoQualityPreference;
  hapticEnabled: boolean;
  hapticStrength: number;
  syncAndroidColor: boolean;
  themeSeed: string;
  siteAuth: BoardAuthMap;
  mobileColumns: MobileGridColumns;
  privacyMode: boolean;
  appLockEnabled: boolean;
  appLockPin: string;
  autoCheckUpdates: boolean;
  deduplicateCrossBoard: boolean;
  recordHistory: boolean;
  hideSeenPosts: boolean;
  hideDownloadsFromGallery: boolean;
}
