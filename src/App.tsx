import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  ArrowUp,
  FolderPlus,
  Heart,
  KeyRound,
  Loader2,
  Plus,
  Rss,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AuthStatusResponse,
  BoardAuthMap,
  BoardPost,
  BoardSource,
  FavouriteCollection,
  MediaFilter,
  MinScoreFilter,
  MobileGridColumns,
  PostsResponse,
  PostTagsResponse,
  SavedSearch,
  SiteBlacklistMap,
  SortOrder,
  SourceFilter,
  SourceStatus,
  TagActionType,
  TagSubscription,
  VideoQualityPreference,
  ViewMode,
} from './types/post';
import {
  ALL_RATINGS_ENABLED,
  applyBlacklistToQuery,
  applyTagAction,
  filterAiPosts,
  filterPostsByExcludedTags,
  filterPostsByRatings,
  filterPostsBySiteBlacklists,
  getEffectiveBlacklistForSource,
  interleavePosts,
  parseTagQuery,
  removeTagFromQuery,
  serializeRatingFilter,
} from './utils/tagQuery';
import {
  LUSH_GREEN_SEED,
  applyM3PaletteToDocument,
  detectAndroidSystemAccentColor,
  generateM3DarkPaletteFromHex,
} from './utils/m3Theme';
import {
  buildAuthHeaders,
  cancelPendingVideoWarms,
  onWarmedPostTags,
} from './utils/authHeader';
import {
  installGlobalInteractionHaptics,
  setHapticsConfig,
  triggerHaptic,
} from './utils/haptics';
import {
  filterFavourites,
  loadFavourites,
  removeCollectionFromFavourites,
  saveFavourites,
  toggleFavouriteCollection,
  toggleFavouritePost,
  type FavouritePost,
} from './utils/favourites';
import {
  buildBackupPayload,
  checkLatestGithubRelease,
  createCollection,
  deleteCollection,
  downloadPostMedia,
  loadCollections,
  loadDownloadedMap,
  loadRecentSearches,
  loadSavedSearches,
  loadSubscriptions,
  parseBackupPayload,
  recordRecentSearch,
  removeDownloadedPostMedia,
  removeRecentSearch,
  removeSubscription,
  saveCollections,
  saveDownloadedMap,
  saveRecentSearches,
  saveSavedSearches,
  saveSubscriptions,
  toggleSavedSearch,
  toggleSubscription,
  triggerJsonDownload,
  type GithubReleaseUpdate,
} from './utils/userData';
import { AppLockScreen } from './components/AppLockScreen';
import { Header } from './components/Header';
import { SearchToolbar } from './components/SearchToolbar';
import { GalleryView } from './components/GalleryView';
import { FeedView } from './components/FeedView';
import { LightboxModal } from './components/LightboxModal';
import { SettingsPage, type SettingsTab } from './components/SettingsPage';
import {
  TagActionMenu,
  type ActiveTagMenuState,
} from './components/TagActionMenu';

const SETTINGS_STORAGE_KEY = 'kurobooru_settings_v3';

const EMPTY_SITE_BLACKLISTS: SiteBlacklistMap = {
  danbooru: [],
  paheal: [],
  rule34: [],
  gelbooru: [],
  tbib: [],
  allthefallen: [],
  rule34video: [],
};

const VALID_VIDEO_QUALITIES = new Set<VideoQualityPreference>([
  'max',
  '2160p',
  '1440p',
  '1080p',
  '720p',
  '480p',
  '360p',
]);

const DEFAULT_SETTINGS: AppSettings = {
  blockAiPosts: false,
  ratingFilter: { ...ALL_RATINGS_ENABLED },
  blacklistEnabled: false,
  globalBlacklist: [],
  siteBlacklists: { ...EMPTY_SITE_BLACKLISTS },
  fullSizeImages: false,
  autoplayGifs: true,
  videoQuality: 'max',
  hapticEnabled: true,
  hapticStrength: 55,
  syncAndroidColor: true,
  themeSeed: LUSH_GREEN_SEED,
  siteAuth: {},
  mobileColumns: 1,
  privacyMode: false,
  appLockEnabled: false,
  appLockPin: '',
  autoCheckUpdates: true,
};

const EMPTY_SERVER_CONFIGURED: Record<BoardSource, boolean> = {
  danbooru: false,
  paheal: false,
  rule34: false,
  gelbooru: false,
  tbib: false,
  allthefallen: false,
  rule34video: false,
};

function loadInitialSettings(): AppSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw =
      window.localStorage.getItem(SETTINGS_STORAGE_KEY) ||
      window.localStorage.getItem('kurobooru_settings_v2') ||
      window.localStorage.getItem('kurobooru_settings_v1');
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<
      AppSettings & { blacklistedTags?: string[] }
    >;

    const globalBlacklist = Array.isArray(parsed.globalBlacklist)
      ? parsed.globalBlacklist.filter((t): t is string => typeof t === 'string')
      : Array.isArray(parsed.blacklistedTags)
        ? parsed.blacklistedTags.filter((t): t is string => typeof t === 'string')
        : [];

    const siteBlacklists: SiteBlacklistMap = { ...EMPTY_SITE_BLACKLISTS };
    if (parsed.siteBlacklists && typeof parsed.siteBlacklists === 'object') {
      for (const site of Object.keys(EMPTY_SITE_BLACKLISTS) as BoardSource[]) {
        const arr = (parsed.siteBlacklists as Record<string, unknown>)[site];
        if (Array.isArray(arr)) {
          siteBlacklists[site] = arr.filter(
            (t): t is string => typeof t === 'string'
          );
        }
      }
    }

    const siteAuth: BoardAuthMap =
      parsed.siteAuth && typeof parsed.siteAuth === 'object'
        ? (parsed.siteAuth as BoardAuthMap)
        : {};

    const rawRating = (parsed as { ratingFilter?: Partial<Record<string, unknown>> }).ratingFilter;
    const legacyHideNonExplicit = Boolean(
      (parsed as { hideNonExplicit?: unknown }).hideNonExplicit
    );
    const ratingFilter =
      rawRating && typeof rawRating === 'object'
        ? {
            general:
              typeof rawRating.general === 'boolean' ? rawRating.general : true,
            sensitive:
              typeof rawRating.sensitive === 'boolean'
                ? rawRating.sensitive
                : true,
            questionable:
              typeof rawRating.questionable === 'boolean'
                ? rawRating.questionable
                : true,
            explicit:
              typeof rawRating.explicit === 'boolean'
                ? rawRating.explicit
                : true,
          }
        : legacyHideNonExplicit
          ? {
              general: false,
              sensitive: false,
              questionable: false,
              explicit: true,
            }
          : { ...ALL_RATINGS_ENABLED };
    if (
      !ratingFilter.general &&
      !ratingFilter.sensitive &&
      !ratingFilter.questionable &&
      !ratingFilter.explicit
    ) {
      ratingFilter.explicit = true;
    }

    return {
      blockAiPosts: Boolean(parsed.blockAiPosts),
      ratingFilter,
      blacklistEnabled:
        typeof parsed.blacklistEnabled === 'boolean'
          ? parsed.blacklistEnabled
          : globalBlacklist.length > 0,
      globalBlacklist,
      siteBlacklists,
      fullSizeImages: Boolean(parsed.fullSizeImages),
      autoplayGifs:
        typeof parsed.autoplayGifs === 'boolean' ? parsed.autoplayGifs : true,
      videoQuality:
        typeof parsed.videoQuality === 'string' &&
        VALID_VIDEO_QUALITIES.has(parsed.videoQuality as VideoQualityPreference)
          ? (parsed.videoQuality as VideoQualityPreference)
          : 'max',
      hapticEnabled:
        typeof parsed.hapticEnabled === 'boolean' ? parsed.hapticEnabled : true,
      hapticStrength:
        typeof parsed.hapticStrength === 'number' &&
        Number.isFinite(parsed.hapticStrength)
          ? Math.min(100, Math.max(10, Math.round(parsed.hapticStrength)))
          : 55,
      syncAndroidColor:
        typeof parsed.syncAndroidColor === 'boolean'
          ? parsed.syncAndroidColor
          : true,
      themeSeed:
        typeof parsed.themeSeed === 'string' &&
        /^#[0-9a-f]{6}$/i.test(parsed.themeSeed)
          ? parsed.themeSeed.toUpperCase()
          : LUSH_GREEN_SEED,
      siteAuth,
      mobileColumns:
        parsed.mobileColumns === 1 || parsed.mobileColumns === 2 || parsed.mobileColumns === 3
          ? (parsed.mobileColumns as MobileGridColumns)
          : 1,
      privacyMode: Boolean(parsed.privacyMode),
      appLockEnabled: Boolean(parsed.appLockEnabled),
      appLockPin: typeof parsed.appLockPin === 'string' ? parsed.appLockPin : '',
      autoCheckUpdates:
        typeof parsed.autoCheckUpdates === 'boolean' ? parsed.autoCheckUpdates : true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

interface QueryHistoryEntry {
  query: string;
  scrollY: number;
  anchorPostUid: string | null;
  anchorOffsetTop: number;
  posts: BoardPost[];
  page: number;
  hasMore: boolean;
  sourceStatuses: SourceStatus[];
  expandedTagPosts: string[];
  source: SourceFilter;
  sortOrder: SortOrder;
  ratingsParam: string;
  mediaFilter: MediaFilter;
  showFavouritesView: boolean;
}

function findPostCardElement(uid: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const nodes = document.querySelectorAll<HTMLElement>('[data-post-uid]');
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].dataset.postUid === uid) return nodes[i];
  }
  return null;
}

function scrollPostIntoView(uid: string): void {
  const el = findPostCardElement(uid);
  if (!el) return;
  const prevOverflow = document.body.style.overflow;
  if (prevOverflow === 'hidden') {
    document.body.style.overflow = '';
  }
  const rect = el.getBoundingClientRect();
  const targetY = Math.max(0, window.scrollY + rect.top - 72);
  window.scrollTo({ top: targetY, behavior: 'auto' });
  if (prevOverflow === 'hidden') {
    document.body.style.overflow = prevOverflow;
  }
}

function captureViewportPostAnchor(): {
  anchorPostUid: string | null;
  anchorOffsetTop: number;
} {
  if (typeof document === 'undefined') {
    return { anchorPostUid: null, anchorOffsetTop: 0 };
  }
  const nodes = document.querySelectorAll<HTMLElement>('[data-post-uid]');
  for (let i = 0; i < nodes.length; i++) {
    const rect = nodes[i].getBoundingClientRect();
    if (rect.bottom > 80) {
      return {
        anchorPostUid: nodes[i].dataset.postUid ?? null,
        anchorOffsetTop: rect.top,
      };
    }
  }
  return { anchorPostUid: null, anchorOffsetTop: 0 };
}

export default function App() {
  const [activeSource, setActiveSource] = useState<SourceFilter>('all');
  const [activeQuery, setActiveQuery] = useState('');
  const [queryHistory, setQueryHistory] = useState<QueryHistoryEntry[]>([]);
  const [sortOrder, setSortOrder] = useState<SortOrder>('recent');
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [detectedAndroidAccent, setDetectedAndroidAccent] = useState<
    string | null
  >(null);
  const [serverConfigured, setServerConfigured] = useState<
    Record<BoardSource, boolean>
  >(EMPTY_SERVER_CONFIGURED);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] =
    useState<SettingsTab>('general');
  const [viewMode, setViewMode] = useState<ViewMode>('gallery');

  const [favourites, setFavourites] = useState<FavouritePost[]>(loadFavourites);
  const [showFavouritesView, setShowFavouritesView] = useState(false);
  const [collections, setCollections] = useState<FavouriteCollection[]>(loadCollections);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>(loadSavedSearches);
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches);
  const [subscriptions, setSubscriptions] = useState<TagSubscription[]>(loadSubscriptions);
  const [downloadedMap, setDownloadedMap] = useState<Record<string, string>>(loadDownloadedMap);
  const downloadedMapRef = useRef(downloadedMap);
  downloadedMapRef.current = downloadedMap;
  const downloadedIds = useMemo(
    () => new Set(Object.keys(downloadedMap)),
    [downloadedMap]
  );
  const [showFollowingView, setShowFollowingView] = useState(false);
  const [activeSubscriptionTag, setActiveSubscriptionTag] = useState<string | null>(null);
  const [newSubTag, setNewSubTag] = useState('');
  const [followingPosts, setFollowingPosts] = useState<BoardPost[]>([]);
  const [isFollowingLoading, setIsFollowingLoading] = useState(false);
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [minScore, setMinScore] = useState<MinScoreFilter>(0);
  const [lightboxTagsOpen, setLightboxTagsOpen] = useState(false);
  const [isLocked, setIsLocked] = useState(
    () => settings.appLockEnabled && settings.appLockPin.length >= 4
  );
  const [updateInfo, setUpdateInfo] = useState<GithubReleaseUpdate | null>(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const hiddenAtRef = useRef<number | null>(null);
  const page1CacheRef = useRef<
    Map<string, { posts: BoardPost[]; hasMore: boolean; sourceStatuses: SourceStatus[]; expiresAt: number }>
  >(new Map());

  const [posts, setPosts] = useState<BoardPost[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceStatuses, setSourceStatuses] = useState<SourceStatus[]>([]);

  const [expandedTagPosts, setExpandedTagPosts] = useState<Set<string>>(
    () => new Set()
  );
  const [loadingTagPosts, setLoadingTagPosts] = useState<Set<string>>(
    () => new Set()
  );
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [tagMenu, setTagMenu] = useState<ActiveTagMenuState | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [isScrolledPastSearch, setIsScrolledPastSearch] = useState(false);
  const [stickySearchOpen, setStickySearchOpen] = useState(false);
  const [searchFocusCounter, setSearchFocusCounter] = useState(0);

  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const siteAuthRef = useRef<BoardAuthMap>(settings.siteAuth);
  const activeQueryRef = useRef(activeQuery);
  const queryHistoryRef = useRef(queryHistory);
  activeQueryRef.current = activeQuery;
  queryHistoryRef.current = queryHistory;

  const skipNextLoadRef = useRef<{
    query: string;
    source: SourceFilter;
    sortOrder: SortOrder;
    ratingsParam: string;
    mediaFilter: MediaFilter;
  } | null>(null);
  const pendingScrollRestoreRef = useRef<{
    scrollY: number;
    anchorPostUid: string | null;
    anchorOffsetTop: number;
  } | null>(null);
  const lightboxTrackRef = useRef<{
    openedIndex: number | null;
    currentIndex: number | null;
    currentUid: string | null;
  }>({ openedIndex: null, currentIndex: null, currentUid: null });

  useEffect(() => {
    setHapticsConfig(settings.hapticEnabled, settings.hapticStrength);
  }, [settings.hapticEnabled, settings.hapticStrength]);

  useEffect(() => {
    return installGlobalInteractionHaptics();
  }, []);

  // Initialize browser history state & support browser Back/Forward across nested tag searches
  useEffect(() => {
    try {
      if (!window.history.state || typeof window.history.state.kurobooruQuery !== 'string') {
        window.history.replaceState(
          { ...(window.history.state || {}), kurobooruQuery: activeQueryRef.current },
          ''
        );
      }
    } catch {
      // Ignore history API restrictions
    }

    const onPopState = (event: PopStateEvent) => {
      const stateQuery =
        event.state && typeof event.state.kurobooruQuery === 'string'
          ? event.state.kurobooruQuery
          : '';
      if (stateQuery === activeQueryRef.current) return;
      const history = queryHistoryRef.current;
      if (history.length > 0 && history[history.length - 1].query === stateQuery) {
        const entry = history[history.length - 1];
        setQueryHistory((prev) => prev.slice(0, -1));
        restoreHistoryEntry(entry);
        return;
      }
      setActiveQuery(stateQuery);
      setTagMenu(null);
      setLightboxIndex(null);
      setStickySearchOpen(false);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    siteAuthRef.current = settings.siteAuth;
  }, [settings.siteAuth]);

  useEffect(() => {
    const detected = detectAndroidSystemAccentColor();
    setDetectedAndroidAccent(detected);

    fetch('/api/auth-status')
      .then((r) => (r.ok ? (r.json() as Promise<AuthStatusResponse>) : null))
      .then((data) => {
        if (data?.serverConfigured) {
          setServerConfigured(data.serverConfigured);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const activeSeed =
      settings.syncAndroidColor && detectedAndroidAccent
        ? detectedAndroidAccent
        : settings.themeSeed || LUSH_GREEN_SEED;
    const palette = generateM3DarkPaletteFromHex(activeSeed);
    applyM3PaletteToDocument(palette);
  }, [settings.syncAndroidColor, settings.themeSeed, detectedAndroidAccent]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify(settings)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  useEffect(() => {
    saveFavourites(favourites);
  }, [favourites]);

  useEffect(() => {
    saveCollections(collections);
  }, [collections]);

  useEffect(() => {
    saveSavedSearches(savedSearches);
  }, [savedSearches]);

  useEffect(() => {
    saveRecentSearches(recentSearches);
  }, [recentSearches]);

  useEffect(() => {
    saveSubscriptions(subscriptions);
  }, [subscriptions]);

  useEffect(() => {
    saveDownloadedMap(downloadedMap);
  }, [downloadedMap]);

  const handleToggleDownload = useCallback((post: BoardPost) => {
    const existing = downloadedMapRef.current[post.uid];
    if (existing) {
      removeDownloadedPostMedia(existing);
      setDownloadedMap((prev) => {
        const next = { ...prev };
        delete next[post.uid];
        return next;
      });
      triggerHaptic('tap');
      return;
    }
    triggerHaptic('confirm');
    void downloadPostMedia(post).then((filename) => {
      setDownloadedMap((prev) => ({ ...prev, [post.uid]: filename }));
    });
  }, []);

  useEffect(() => {
    window.KurobooruNative?.setPrivacyMode?.(settings.privacyMode);
  }, [settings.privacyMode]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
      } else if (
        document.visibilityState === 'visible' &&
        settings.appLockEnabled &&
        settings.appLockPin.length >= 4 &&
        hiddenAtRef.current !== null &&
        Date.now() - hiddenAtRef.current > 15_000
      ) {
        setIsLocked(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [settings.appLockEnabled, settings.appLockPin]);

  const handleCheckUpdates = useCallback(async () => {
    setIsCheckingUpdates(true);
    const found = await checkLatestGithubRelease();
    setUpdateInfo(found);
    setUpdateBannerDismissed(false);
    setIsCheckingUpdates(false);
  }, []);

  useEffect(() => {
    if (!settings.autoCheckUpdates) return;
    const timer = window.setTimeout(() => {
      void checkLatestGithubRelease().then((found) => {
        if (found) setUpdateInfo(found);
      });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [settings.autoCheckUpdates]);

  const favouriteIds = useMemo(
    () => new Set(favourites.map((f) => f.uid)),
    [favourites]
  );

  const handleToggleFavourite = useCallback((post: BoardPost) => {
    setFavourites((prev) => toggleFavouritePost(prev, post));
  }, []);

  const effectiveBlacklist = useMemo(
    () =>
      getEffectiveBlacklistForSource(
        activeSource,
        settings.globalBlacklist,
        settings.siteBlacklists
      ),
    [activeSource, settings.globalBlacklist, settings.siteBlacklists]
  );

  const effectiveQuery = useMemo(
    () =>
      applyBlacklistToQuery(
        activeQuery,
        effectiveBlacklist,
        settings.blacklistEnabled
      ),
    [activeQuery, effectiveBlacklist, settings.blacklistEnabled]
  );

  const highlightedTags = useMemo(() => {
    const set = new Set<string>();
    const addVariants = (raw: string) => {
      const lower = raw.trim().toLowerCase();
      if (!lower) return;
      set.add(lower);
      set.add(lower.replace(/_/g, ' '));
      set.add(lower.replace(/\s+/g, '_'));
      set.add(lower.replace(/[_\s]+/g, '-'));
    };
    for (const token of parseTagQuery(activeQuery)) {
      if (token.excluded) continue;
      addVariants(token.tag);
      const qualMatch = token.tag.trim().match(/^(.+?)_\(([^()]+)\)$/);
      if (qualMatch) {
        addVariants(qualMatch[1]);
        addVariants(qualMatch[2]);
      }
    }
    return set;
  }, [activeQuery]);

  const authRevision = useMemo(
    () => JSON.stringify(settings.siteAuth),
    [settings.siteAuth]
  );

  const ratingsParam = useMemo(
    () => serializeRatingFilter(settings.ratingFilter),
    [settings.ratingFilter]
  );

  const loadPosts = useCallback(
    async (
      source: SourceFilter,
      query: string,
      pageNum: number,
      sort: SortOrder,
      ratings: string,
      media: MediaFilter,
      append: boolean
    ) => {
      const reqId = ++requestIdRef.current;
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      const cacheKey = `${source}|${query}|${sort}|${ratings}|${media}`;
      if (!append) {
        const cached = page1CacheRef.current.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
          setSourceStatuses(cached.sourceStatuses);
          setHasMore(cached.hasMore);
          setPage(1);
          setPosts(cached.posts);
          setExpandedTagPosts(new Set());
          setIsLoading(false);
          setIsLoadingMore(false);
          setError(null);
          return;
        }
      }

      if (append) {
        setIsLoadingMore(true);
      } else {
        cancelPendingVideoWarms();
        setIsLoading(true);
        setError(null);
      }

      try {
        if (source === 'all') {
          const allBoards: BoardSource[] = (
            [
              'danbooru',
              'gelbooru',
              'rule34',
              'paheal',
              'tbib',
              'allthefallen',
              'rule34video',
            ] as BoardSource[]
          ).filter(
            (b) =>
              !(b === 'rule34video' && (media === 'image' || media === 'gif'))
          );
          const boardPostsMap = new Map<BoardSource, BoardPost[]>();
          const boardsWithMore = new Set<BoardSource>();
          const boardStatusMap = new Map<BoardSource, SourceStatus>();
          let hasPaintedInitial = false;
          let paintTimer: number | null = null;
          let lockedPrefix: BoardPost[] = [];
          let lockedUids = new Set<string>();

          const buildStatuses = (): SourceStatus[] =>
            allBoards
              .map((b) => boardStatusMap.get(b))
              .filter((s): s is SourceStatus => Boolean(s));

          const flushInitialPaint = () => {
            if (paintTimer !== null) {
              window.clearTimeout(paintTimer);
              paintTimer = null;
            }
            if (reqId !== requestIdRef.current || controller.signal.aborted) return;

            const lists = allBoards.map((b) => boardPostsMap.get(b) || []);
            const interleaved = interleavePosts(lists);

            if (!hasPaintedInitial) {
              hasPaintedInitial = true;
              const prefixCount = Math.min(interleaved.length, 16);
              lockedPrefix = interleaved.slice(0, prefixCount);
              lockedUids = new Set(lockedPrefix.map((p) => p.uid));
              setPosts(interleaved);
              setExpandedTagPosts(new Set());
              setSourceStatuses(buildStatuses());
              setHasMore(boardsWithMore.size > 0);
              setPage(pageNum);
              setIsLoading(false);
              return;
            }

            const tail = interleaved.filter((p) => !lockedUids.has(p.uid));
            const nextPosts = [...lockedPrefix, ...tail];
            setPosts(nextPosts);
            setSourceStatuses(buildStatuses());
            setHasMore(boardsWithMore.size > 0);
          };

          await Promise.all(
            allBoards.map(async (board) => {
              const boardController = new AbortController();
              let timedOut = false;
              const onParentAbort = () => boardController.abort();
              controller.signal.addEventListener('abort', onParentAbort, { once: true });
              const deadlineTimer = window.setTimeout(() => {
                timedOut = true;
                boardController.abort();
              }, 6500);
              try {
                const params = new URLSearchParams({
                  source: board,
                  tags: query,
                  page: String(pageNum),
                  sort,
                  blockAi: '0',
                  ratings,
                  media,
                });
                const res = await fetch(`/api/posts?${params.toString()}`, {
                  signal: boardController.signal,
                  headers: buildAuthHeaders(siteAuthRef.current),
                });
                if (!res.ok) {
                  throw new Error(`HTTP ${res.status}`);
                }
                const data = (await res.json()) as PostsResponse;
                if (reqId !== requestIdRef.current || controller.signal.aborted) return;

                const boardPosts = data.posts || [];
                const status: SourceStatus = data.sourceStatuses?.[0] || {
                  source: board,
                  ok: true,
                  count: boardPosts.length,
                };
                boardPostsMap.set(board, boardPosts);
                if (data.hasMore) boardsWithMore.add(board);
                boardStatusMap.set(board, status);

                if (append) {
                  if (boardPosts.length > 0) {
                    setPosts((prev) => {
                      const existing = new Set(prev.map((p) => p.uid));
                      const fresh = boardPosts.filter((p) => !existing.has(p.uid));
                      return fresh.length > 0 ? [...prev, ...fresh] : prev;
                    });
                  }
                  setSourceStatuses(buildStatuses());
                } else {
                  if (!hasPaintedInitial) {
                    if (boardPosts.length > 0 && paintTimer === null) {
                      paintTimer = window.setTimeout(flushInitialPaint, 140);
                    }
                  } else {
                    flushInitialPaint();
                  }
                }
              } catch (err) {
                if (controller.signal.aborted) return;
                if (!timedOut && (err as Error).name === 'AbortError') return;
                if (reqId !== requestIdRef.current) return;
                boardPostsMap.set(board, []);
                boardStatusMap.set(board, {
                  source: board,
                  ok: false,
                  count: 0,
                  error: timedOut
                    ? `${board} timed out`
                    : err instanceof Error
                      ? err.message
                      : 'Request failed',
                });
                if (hasPaintedInitial) {
                  setSourceStatuses(buildStatuses());
                }
              } finally {
                window.clearTimeout(deadlineTimer);
                controller.signal.removeEventListener('abort', onParentAbort);
              }
            })
          );

          if (paintTimer !== null) {
            window.clearTimeout(paintTimer);
            paintTimer = null;
          }
          if (reqId !== requestIdRef.current || controller.signal.aborted) return;

          const finalStatuses = buildStatuses();
          const finalLists = allBoards.map((b) => boardPostsMap.get(b) || []);
          const finalInterleaved = interleavePosts(finalLists);

          if (!append) {
            if (!hasPaintedInitial) {
              setPosts(finalInterleaved);
              setExpandedTagPosts(new Set());
              setSourceStatuses(finalStatuses);
              setHasMore(boardsWithMore.size > 0);
              setPage(pageNum);
            } else {
              flushInitialPaint();
            }

            if (pageNum === 1 && finalInterleaved.length > 0 && sort !== 'random') {
              if (page1CacheRef.current.size >= 24) {
                const firstKey = page1CacheRef.current.keys().next().value;
                if (firstKey) page1CacheRef.current.delete(firstKey);
              }
              page1CacheRef.current.set(cacheKey, {
                posts: hasPaintedInitial
                  ? [
                      ...lockedPrefix,
                      ...finalInterleaved.filter((p) => !lockedUids.has(p.uid)),
                    ]
                  : finalInterleaved,
                hasMore: boardsWithMore.size > 0,
                sourceStatuses: finalStatuses,
                expiresAt: Date.now() + 120_000,
              });
            }

            const transientFailed = finalStatuses
              .filter((s) => !s.ok && !s.authRequired)
              .map((s) => s.source);
            if (transientFailed.length > 0) {
              window.setTimeout(() => {
                if (reqId !== requestIdRef.current || controller.signal.aborted) {
                  return;
                }
                void Promise.all(
                  transientFailed.map(async (failedSrc) => {
                    try {
                      const retryParams = new URLSearchParams({
                        source: failedSrc,
                        tags: query,
                        page: '1',
                        sort,
                        blockAi: '0',
                        ratings,
                        media,
                      });
                      const retryRes = await fetch(
                        `/api/posts?${retryParams.toString()}`,
                        {
                          signal: controller.signal,
                          headers: buildAuthHeaders(siteAuthRef.current),
                        }
                      );
                      if (!retryRes.ok || reqId !== requestIdRef.current) return;
                      const retryData = (await retryRes.json()) as PostsResponse;
                      if (reqId !== requestIdRef.current) return;
                      const freshStatus = retryData.sourceStatuses?.[0];
                      if (freshStatus?.ok) {
                        if (retryData.hasMore) setHasMore(true);
                        setSourceStatuses((prev) =>
                          prev.map((st) =>
                            st.source === failedSrc ? freshStatus : st
                          )
                        );
                        if (retryData.posts.length > 0) {
                          setPosts((prev) => {
                            const existing = new Set(prev.map((p) => p.uid));
                            const fresh = retryData.posts.filter(
                              (p) => !existing.has(p.uid)
                            );
                            return fresh.length > 0 ? [...prev, ...fresh] : prev;
                          });
                        }
                      }
                    } catch {
                      // Ignore background retry errors
                    }
                  })
                );
              }, 1200);
            }
          } else {
            setHasMore(boardsWithMore.size > 0);
            setPage(pageNum);
          }
          return;
        }

        const params = new URLSearchParams({
          source,
          tags: query,
          page: String(pageNum),
          sort,
          blockAi: '0',
          ratings,
          media,
        });

        const res = await fetch(`/api/posts?${params.toString()}`, {
          signal: controller.signal,
          headers: buildAuthHeaders(siteAuthRef.current),
        });
        if (!res.ok) {
          throw new Error(`Server returned HTTP ${res.status}`);
        }
        const data = (await res.json()) as PostsResponse;
        if (reqId !== requestIdRef.current) return;

        setSourceStatuses(data.sourceStatuses || []);
        setHasMore(Boolean(data.hasMore));
        setPage(pageNum);

      if (append) {
          setPosts((prev) => {
            const existing = new Set(prev.map((p) => p.uid));
            const fresh = data.posts.filter((p) => !existing.has(p.uid));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
        } else {
          setPosts(data.posts);
          setExpandedTagPosts(new Set());
          if (pageNum === 1 && data.posts.length > 0) {
            if (page1CacheRef.current.size >= 24) {
              const firstKey = page1CacheRef.current.keys().next().value;
              if (firstKey) page1CacheRef.current.delete(firstKey);
            }
            page1CacheRef.current.set(cacheKey, {
              posts: data.posts,
              hasMore: Boolean(data.hasMore),
              sourceStatuses: data.sourceStatuses || [],
              expiresAt: Date.now() + 120_000,
            });
          }
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        if (reqId !== requestIdRef.current) return;
        const message =
          err instanceof Error ? err.message : 'Unable to load posts';
        setError(message);
      } finally {
        if (reqId === requestIdRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const skip = skipNextLoadRef.current;
    if (
      skip &&
      skip.query === activeQuery &&
      skip.source === activeSource &&
      skip.sortOrder === sortOrder &&
      skip.ratingsParam === ratingsParam &&
      skip.mediaFilter === mediaFilter
    ) {
      skipNextLoadRef.current = null;
      return;
    }
    loadPosts(
      activeSource,
      effectiveQuery,
      1,
      sortOrder,
      ratingsParam,
      mediaFilter,
      false
    );
  }, [
    activeQuery,
    activeSource,
    effectiveQuery,
    sortOrder,
    ratingsParam,
    mediaFilter,
    authRevision,
    loadPosts,
  ]);

  useEffect(() => {
    if (!showFollowingView) return;
    const tagsToFetch = activeSubscriptionTag
      ? [activeSubscriptionTag]
      : subscriptions.slice(0, 8).map((s) => s.tag);
    if (tagsToFetch.length === 0) {
      setFollowingPosts([]);
      setIsFollowingLoading(false);
      return;
    }
    const controller = new AbortController();
    setIsFollowingLoading(true);
    void (async () => {
      const lists: BoardPost[][] = [];
      const mergeLists = (allLists: BoardPost[][]): BoardPost[] => {
        const merged: BoardPost[] = [];
        const seen = new Set<string>();
        const maxLen = Math.max(0, ...allLists.map((l) => l.length));
        for (let i = 0; i < maxLen; i++) {
          for (const list of allLists) {
            const p = list[i];
            if (p && !seen.has(p.uid)) {
              seen.add(p.uid);
              merged.push(p);
            }
          }
        }
        return merged;
      };

      const CONCURRENCY = 3;
      for (let i = 0; i < tagsToFetch.length; i += CONCURRENCY) {
        if (controller.signal.aborted) break;
        const batch = tagsToFetch.slice(i, i + CONCURRENCY);
        const batchResults = await Promise.all(
          batch.map(async (tag) => {
            try {
              const params = new URLSearchParams({
                source: activeSource,
                tags: tag,
                page: '1',
                sort: sortOrder,
                blockAi: '0',
                ratings: ratingsParam,
                media: mediaFilter,
              });
              const res = await fetch(`/api/posts?${params.toString()}`, {
                signal: controller.signal,
                headers: buildAuthHeaders(siteAuthRef.current),
              });
              if (!res.ok) return [] as BoardPost[];
              const data = (await res.json()) as PostsResponse;
              return data.posts || [];
            } catch {
              return [] as BoardPost[];
            }
          })
        );
        if (controller.signal.aborted) return;
        lists.push(...batchResults);
        setFollowingPosts(mergeLists(lists));
        setIsFollowingLoading(false);
      }
    })().finally(() => {
      if (!controller.signal.aborted) {
        setIsFollowingLoading(false);
      }
    });
    return () => controller.abort();
  }, [
    showFollowingView,
    activeSubscriptionTag,
    subscriptions,
    activeSource,
    sortOrder,
    ratingsParam,
    mediaFilter,
    authRevision,
  ]);

  const effectiveTokens = useMemo(
    () => parseTagQuery(effectiveQuery),
    [effectiveQuery]
  );

  const visiblePosts = useMemo(() => {
    const siteFiltered = filterPostsBySiteBlacklists(
      posts,
      settings.siteBlacklists,
      settings.blacklistEnabled
    );
    const excludeFiltered = filterPostsByExcludedTags(
      siteFiltered,
      effectiveTokens
    );
    const aiFiltered = filterAiPosts(excludeFiltered, settings.blockAiPosts);
    const ratingFiltered = filterPostsByRatings(aiFiltered, settings.ratingFilter);
    return ratingFiltered.filter((p) => {
      if (mediaFilter === 'video' && p.mediaType !== 'video') return false;
      if (mediaFilter === 'gif' && (p.mediaType !== 'image' || !p.isAnimatedGif)) {
        return false;
      }
      if (mediaFilter === 'image' && (p.mediaType !== 'image' || p.isAnimatedGif)) {
        return false;
      }
      if (minScore > 0 && (p.score === null || p.score < minScore)) {
        return false;
      }
      return true;
    });
  }, [
    posts,
    effectiveTokens,
    settings.siteBlacklists,
    settings.blacklistEnabled,
    settings.blockAiPosts,
    settings.ratingFilter,
    mediaFilter,
    minScore,
  ]);

  const displayedPosts = useMemo(() => {
    const base = showFavouritesView
      ? filterFavourites(favourites, activeSource, activeQuery, activeCollectionId)
      : showFollowingView
        ? followingPosts
        : visiblePosts;
    if (!showFavouritesView && !showFollowingView) return base;
    return base.filter((p) => {
      if (mediaFilter === 'video' && p.mediaType !== 'video') return false;
      if (mediaFilter === 'gif' && (p.mediaType !== 'image' || !p.isAnimatedGif)) {
        return false;
      }
      if (mediaFilter === 'image' && (p.mediaType !== 'image' || p.isAnimatedGif)) {
        return false;
      }
      if (minScore > 0 && (p.score === null || p.score < minScore)) {
        return false;
      }
      return true;
    });
  }, [
    showFavouritesView,
    showFollowingView,
    followingPosts,
    favourites,
    activeSource,
    activeQuery,
    activeCollectionId,
    visiblePosts,
    mediaFilter,
    minScore,
  ]);

  const handleLoadMore = useCallback(() => {
    if (showFavouritesView || isLoading || isLoadingMore || !hasMore) return;
    loadPosts(
      activeSource,
      effectiveQuery,
      page + 1,
      sortOrder,
      ratingsParam,
      mediaFilter,
      true
    );
  }, [
    showFavouritesView,
    isLoading,
    isLoadingMore,
    hasMore,
    activeSource,
    effectiveQuery,
    page,
    sortOrder,
    ratingsParam,
    mediaFilter,
    loadPosts,
  ]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || settingsOpen || showFavouritesView) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          handleLoadMore();
        }
      },
      { rootMargin: '1100px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [handleLoadMore, settingsOpen, showFavouritesView]);

  useEffect(() => {
    let rafId: number | null = null;
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const y = window.scrollY;
        setShowScrollTop(y > 700);
        const past = y > 150;
        setIsScrolledPastSearch(past);
        if (!past) {
          setStickySearchOpen(false);
        }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Automatically hydrate R34Video tag counts & categories as videos warm near the viewport
  useEffect(() => {
    return onWarmedPostTags((data) => {
      const applyHydrated = <T extends BoardPost>(list: T[]): T[] => {
        let changed = false;
        const next = list.map((p) => {
          if (p.uid !== data.uid) return p;
          if (p.tagsLoaded && p.tags.length > 0) return p;
          changed = true;
          return {
            ...p,
            tags: data.tags.length > 0 ? data.tags : p.tags,
            categorizedTags: data.categorizedTags,
            author: data.author || p.author,
            tagsLoaded: true,
          };
        });
        return changed ? next : list;
      };
      setPosts(applyHydrated);
      setFavourites(applyHydrated);
    });
  }, []);

  // Quick '/' shortcut to open & focus search from any scroll position
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || settingsOpen || lightboxIndex !== null) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      if (window.scrollY > 150) {
        setStickySearchOpen(true);
      }
      setSearchFocusCounter((c) => c + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, lightboxIndex]);

  const viewSnapshotRef = useRef({
    posts,
    page,
    hasMore,
    sourceStatuses,
    expandedTagPosts,
    activeSource,
    sortOrder,
    ratingsParam,
    mediaFilter,
    showFavouritesView,
    displayedPosts,
  });
  viewSnapshotRef.current = {
    posts,
    page,
    hasMore,
    sourceStatuses,
    expandedTagPosts,
    activeSource,
    sortOrder,
    ratingsParam,
    mediaFilter,
    showFavouritesView,
    displayedPosts,
  };

  const restoreHistoryEntry = useCallback((entry: QueryHistoryEntry) => {
    lightboxTrackRef.current = {
      openedIndex: null,
      currentIndex: null,
      currentUid: null,
    };
    setTagMenu(null);
    setLightboxIndex(null);
    setStickySearchOpen(false);

    const snap = viewSnapshotRef.current;
    const canRestorePosts =
      entry.source === snap.activeSource &&
      entry.sortOrder === snap.sortOrder &&
      entry.ratingsParam === snap.ratingsParam &&
      entry.mediaFilter === snap.mediaFilter &&
      entry.showFavouritesView === snap.showFavouritesView &&
      (entry.showFavouritesView || entry.posts.length > 0);

    if (canRestorePosts && !entry.showFavouritesView) {
      abortRef.current?.abort();
      requestIdRef.current += 1;
      cancelPendingVideoWarms();
      skipNextLoadRef.current = {
        query: entry.query,
        source: entry.source,
        sortOrder: entry.sortOrder,
        ratingsParam: entry.ratingsParam,
        mediaFilter: entry.mediaFilter,
      };
      setPosts(entry.posts);
      setPage(entry.page);
      setHasMore(entry.hasMore);
      setSourceStatuses(entry.sourceStatuses);
      setExpandedTagPosts(new Set(entry.expandedTagPosts));
      setIsLoading(false);
      setIsLoadingMore(false);
      setError(null);
    }

    pendingScrollRestoreRef.current = {
      scrollY: entry.scrollY,
      anchorPostUid: entry.anchorPostUid,
      anchorOffsetTop: entry.anchorOffsetTop,
    };
    setActiveQuery(entry.query);
  }, []);

  const navigateQuery = useCallback((nextRaw: string) => {
    const next = nextRaw.trim();
    const current = activeQueryRef.current.trim();
    if (next === current) return;
    lightboxTrackRef.current = {
      openedIndex: null,
      currentIndex: null,
      currentUid: null,
    };
    pendingScrollRestoreRef.current = null;
    const snap = viewSnapshotRef.current;
    const { anchorPostUid, anchorOffsetTop } = captureViewportPostAnchor();
    const entry: QueryHistoryEntry = {
      query: current,
      scrollY: window.scrollY,
      anchorPostUid,
      anchorOffsetTop,
      posts: snap.posts,
      page: snap.page,
      hasMore: snap.hasMore,
      sourceStatuses: snap.sourceStatuses,
      expandedTagPosts: Array.from(snap.expandedTagPosts),
      source: snap.activeSource,
      sortOrder: snap.sortOrder,
      ratingsParam: snap.ratingsParam,
      mediaFilter: snap.mediaFilter,
      showFavouritesView: snap.showFavouritesView,
    };
    setQueryHistory((prev) => [...prev.slice(-19), entry]);
    if (next) {
      setRecentSearches((prev) => recordRecentSearch(prev, next));
    }
    setActiveQuery(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      window.history.pushState({ kurobooruQuery: next }, '');
    } catch {
      // Ignore history API restrictions
    }
  }, []);

  const handleStepBackQuery = useCallback(() => {
    const history = queryHistoryRef.current;
    if (history.length === 0) return false;
    const previous = history[history.length - 1];
    setQueryHistory((prev) => prev.slice(0, -1));
    restoreHistoryEntry(previous);
    try {
      window.history.replaceState({ kurobooruQuery: previous.query }, '');
    } catch {
      // Ignore history API restrictions
    }
    return true;
  }, [restoreHistoryEntry]);

  // Restore exact scroll position after stepping back in nested tag search
  useLayoutEffect(() => {
    const target = pendingScrollRestoreRef.current;
    if (!target || isLoading) return;
    pendingScrollRestoreRef.current = null;
    window.scrollTo({ top: target.scrollY, behavior: 'auto' });
    if (target.anchorPostUid) {
      const uid = target.anchorPostUid;
      const expectedTop = target.anchorOffsetTop;
      requestAnimationFrame(() => {
        const el = findPostCardElement(uid);
        if (!el) return;
        const delta = el.getBoundingClientRect().top - expectedTop;
        if (Math.abs(delta) > 2) {
          window.scrollTo({
            top: Math.max(0, window.scrollY + delta),
            behavior: 'auto',
          });
        }
      });
    }
  }, [activeQuery, posts, isLoading]);

  // Sync feed/gallery scroll position live while navigating in fullscreen so exiting is seamless
  useLayoutEffect(() => {
    if (lightboxIndex !== null) {
      const list = viewSnapshotRef.current.displayedPosts;
      const track = lightboxTrackRef.current;
      if (track.openedIndex === null) {
        track.openedIndex = lightboxIndex;
      }
      track.currentIndex = lightboxIndex;
      const uid = list[lightboxIndex]?.uid ?? null;
      track.currentUid = uid;
      if (uid && track.openedIndex !== null && lightboxIndex !== track.openedIndex) {
        const timer = window.setTimeout(() => {
          scrollPostIntoView(uid);
        }, 120);
        return () => window.clearTimeout(timer);
      }
      return;
    }

    const tracked = lightboxTrackRef.current;
    lightboxTrackRef.current = {
      openedIndex: null,
      currentIndex: null,
      currentUid: null,
    };

    if (
      tracked.currentUid &&
      tracked.openedIndex !== null &&
      tracked.currentIndex !== null &&
      tracked.currentIndex !== tracked.openedIndex
    ) {
      const el = findPostCardElement(tracked.currentUid);
      if (el) {
        const rect = el.getBoundingClientRect();
        if (Math.abs(rect.top - 72) > 24) {
          window.scrollTo({
            top: Math.max(0, window.scrollY + rect.top - 72),
            behavior: 'auto',
          });
        }
      }
    }
  }, [lightboxIndex]);

  // Keep fresh refs so Android back gesture handler never observes stale overlay state
  const backStateRef = useRef({
    lightboxIndex,
    lightboxTagsOpen,
    tagMenu,
    stickySearchOpen,
    settingsOpen,
    showFavouritesView,
    showFollowingView,
  });
  backStateRef.current = {
    lightboxIndex,
    lightboxTagsOpen,
    tagMenu,
    stickySearchOpen,
    settingsOpen,
    showFavouritesView,
    showFollowingView,
  };

  // Unified Android hardware/gesture Back handler: overlays -> settings -> favourites -> following -> nested tag search history
  useEffect(() => {
    window.__kurobooruHandleBack = () => {
      const st = backStateRef.current;
      if (st.lightboxTagsOpen) {
        setLightboxTagsOpen(false);
        return true;
      }
      if (st.lightboxIndex !== null) {
        setLightboxIndex(null);
        return true;
      }
      if (st.tagMenu !== null) {
        setTagMenu(null);
        return true;
      }
      if (st.stickySearchOpen) {
        setStickySearchOpen(false);
        return true;
      }
      if (st.settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      if (st.showFavouritesView) {
        setShowFavouritesView(false);
        return true;
      }
      if (st.showFollowingView) {
        setShowFollowingView(false);
        return true;
      }
      if (queryHistoryRef.current.length > 0) {
        return handleStepBackQuery();
      }
      return false;
    };
  }, [handleStepBackQuery]);

  const handleSubmitSearch = (query: string) => {
    triggerHaptic('confirm');
    navigateQuery(query);
    setTagMenu(null);
    setStickySearchOpen(false);
  };

  const handleRemoveTag = (tag: string) => {
    const next = removeTagFromQuery(activeQuery, tag);
    navigateQuery(next);
  };

  const handleClearSearch = () => {
    navigateQuery('');
    setTagMenu(null);
  };

  const hydratePostTags = useCallback(async (post: BoardPost) => {
    if (post.tagsLoaded) return;

    setLoadingTagPosts((prev) => {
      if (prev.has(post.uid)) return prev;
      const next = new Set(prev);
      next.add(post.uid);
      return next;
    });

    try {
      const params = new URLSearchParams({
        source: post.source,
        id: post.id,
        postUrl: post.postUrl,
        tags: post.tags.slice(0, 180).join(' '),
      });
      const res = await fetch(`/api/post-tags?${params.toString()}`, {
        headers: buildAuthHeaders(siteAuthRef.current),
      });
      if (!res.ok) return;
      const data = (await res.json()) as PostTagsResponse;
      const applyHydrated = <T extends BoardPost>(list: T[]): T[] =>
        list.map((p) =>
          p.uid === post.uid
            ? {
                ...p,
                tags: data.tags.length > 0 ? data.tags : p.tags,
                categorizedTags: data.categorizedTags,
                author: data.author || p.author,
                tagsLoaded: true,
              }
            : p
        );
      setPosts(applyHydrated);
      setFavourites(applyHydrated);
    } catch {
      // Leave existing tags intact
    } finally {
      setLoadingTagPosts((prev) => {
        if (!prev.has(post.uid)) return prev;
        const next = new Set(prev);
        next.delete(post.uid);
        return next;
      });
    }
  }, []);

  const handleTogglePostTags = useCallback(
    (post: BoardPost) => {
      const willExpand = !expandedTagPosts.has(post.uid);
      setExpandedTagPosts((prev) => {
        const next = new Set(prev);
        if (next.has(post.uid)) {
          next.delete(post.uid);
        } else {
          next.add(post.uid);
        }
        return next;
      });
      if (willExpand && !post.tagsLoaded) {
        void hydratePostTags(post);
      }
    },
    [expandedTagPosts, hydratePostTags]
  );

  const handleTagClick = useCallback((tag: string, rect: DOMRect) => {
    setTagMenu({
      tag,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      },
    });
  }, []);

  const handleTagMenuAction = useCallback(
    (tag: string, action: TagActionType) => {
      const nextQuery = applyTagAction(activeQuery, tag, action);
      triggerHaptic('confirm');
      navigateQuery(nextQuery);
      setTagMenu(null);
      setLightboxIndex(null);
    },
    [activeQuery, navigateQuery]
  );

  const retryFailedSources = useCallback(
    async (targetSources?: BoardSource[]) => {
      const toRetry =
        targetSources && targetSources.length > 0
          ? targetSources
          : sourceStatuses
              .filter((s) => !s.ok && !s.authRequired)
              .map((s) => s.source);
      if (toRetry.length === 0) return;
      const reqId = requestIdRef.current;

      await Promise.all(
        toRetry.map(async (failedSrc) => {
          try {
            const params = new URLSearchParams({
              source: failedSrc,
              tags: effectiveQuery,
              page: '1',
              sort: sortOrder,
              blockAi: '0',
              ratings: ratingsParam,
              media: mediaFilter,
            });
            const res = await fetch(`/api/posts?${params.toString()}`, {
              headers: buildAuthHeaders(siteAuthRef.current),
            });
            if (!res.ok || reqId !== requestIdRef.current) return;
            const data = (await res.json()) as PostsResponse;
            if (reqId !== requestIdRef.current) return;
            const freshStatus = data.sourceStatuses?.[0];
            if (freshStatus) {
              setSourceStatuses((prev) =>
                prev.map((st) => (st.source === failedSrc ? freshStatus : st))
              );
            }
            if (freshStatus?.ok && data.posts.length > 0) {
              setPosts((prev) => {
                const existing = new Set(prev.map((p) => p.uid));
                const fresh = data.posts.filter((p) => !existing.has(p.uid));
                return fresh.length > 0 ? [...prev, ...fresh] : prev;
              });
            }
          } catch {
            // Ignore manual retry errors
          }
        })
      );
    },
    [sourceStatuses, effectiveQuery, sortOrder, ratingsParam, mediaFilter]
  );

  const handleRefresh = () => {
    page1CacheRef.current.clear();
    loadPosts(
      activeSource,
      effectiveQuery,
      1,
      sortOrder,
      ratingsParam,
      mediaFilter,
      false
    );
  };

  const openSettings = (tab: SettingsTab = 'general') => {
    setSettingsInitialTab(tab);
    setSettingsOpen(true);
    setTagMenu(null);
    setLightboxIndex(null);
    window.scrollTo({ top: 0 });
  };

  const handleOpenLightbox = useCallback(
    (idx: number) => {
      const list = viewSnapshotRef.current.displayedPosts;
      lightboxTrackRef.current = {
        openedIndex: idx,
        currentIndex: idx,
        currentUid: list[idx]?.uid ?? null,
      };
      setLightboxTagsOpen(false);
      setLightboxIndex(idx);
    },
    []
  );

  const handleQuickSearch = useCallback(
    (query: string) => {
      navigateQuery(query);
    },
    [navigateQuery]
  );

  const handleExportBackup = useCallback(() => {
    const payload = buildBackupPayload({
      settings,
      favourites,
      collections,
      savedSearches,
      recentSearches,
      subscriptions,
    });
    triggerJsonDownload(
      `kurobooru-backup-${new Date().toISOString().slice(0, 10)}.json`,
      payload
    );
  }, [settings, favourites, collections, savedSearches, recentSearches, subscriptions]);

  const handleImportBackup = useCallback((rawJson: string): boolean => {
    const parsed = parseBackupPayload(rawJson);
    if (!parsed) return false;
    if (parsed.settings) {
      setSettings((prev) => ({ ...prev, ...parsed.settings }));
    }
    if (parsed.favourites) {
      setFavourites(parsed.favourites);
    }
    if (parsed.collections) {
      setCollections(parsed.collections);
    }
    if (parsed.savedSearches) {
      setSavedSearches(parsed.savedSearches);
    }
    if (parsed.recentSearches) {
      setRecentSearches(parsed.recentSearches);
    }
    if (parsed.subscriptions) {
      setSubscriptions(parsed.subscriptions);
    }
    return true;
  }, []);

  if (isLocked && settings.appLockEnabled && settings.appLockPin.length >= 4) {
    return (
      <AppLockScreen
        expectedPin={settings.appLockPin}
        onUnlock={() => setIsLocked(false)}
      />
    );
  }

  if (settingsOpen) {
    return (
      <SettingsPage
        settings={settings}
        initialTab={settingsInitialTab}
        detectedAndroidAccent={detectedAndroidAccent}
        serverConfigured={serverConfigured}
        onChange={(next) => {
          if (next.siteAuth !== settings.siteAuth) {
            page1CacheRef.current.clear();
          }
          setSettings(next);
        }}
        onBack={() => setSettingsOpen(false)}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        updateInfo={updateInfo}
        isCheckingUpdates={isCheckingUpdates}
        onCheckUpdates={() => void handleCheckUpdates()}
      />
    );
  }

  const isOverlayOpen = lightboxIndex !== null;
  const activeSourceFailure =
    activeSource !== 'all'
      ? sourceStatuses.find((s) => s.source === activeSource && !s.ok)
      : sourceStatuses.length > 0 && sourceStatuses.every((s) => !s.ok)
        ? sourceStatuses[0]
        : null;

  return (
    <div className="min-h-screen overflow-x-clip bg-md-surface text-md-on-surface">
      <div
        className={`transition-[filter] duration-200 ${
          isOverlayOpen
            ? 'pointer-events-none select-none blur-[10px] brightness-50'
            : ''
        }`}
      >
        <Header
          activeSource={activeSource}
          onSelectSource={(src) => {
            setActiveSource(src);
            setTagMenu(null);
            setLightboxIndex(null);
            setStickySearchOpen(false);
            window.scrollTo({ top: 0, behavior: 'auto' });
          }}
          onRefresh={handleRefresh}
          onOpenSettings={() => openSettings('general')}
          showFavourites={showFavouritesView}
          favouritesCount={favourites.length}
          onToggleFavourites={() => {
            setShowFavouritesView((prev) => {
              const next = !prev;
              if (next) setShowFollowingView(false);
              return next;
            });
            setLightboxIndex(null);
            setTagMenu(null);
            setStickySearchOpen(false);
          }}
          showFollowing={showFollowingView}
          subscriptionsCount={subscriptions.length}
          onToggleFollowing={() => {
            setShowFollowingView((prev) => {
              const next = !prev;
              if (next) setShowFavouritesView(false);
              return next;
            });
            setLightboxIndex(null);
            setTagMenu(null);
            setStickySearchOpen(false);
          }}
          isLoading={isLoading}
          showSearchTrigger={isScrolledPastSearch}
          searchDrawerOpen={stickySearchOpen}
          hasActiveQuery={Boolean(activeQuery.trim())}
          onToggleSearchDrawer={() => {
            setStickySearchOpen((open) => {
              const next = !open;
              if (next) setSearchFocusCounter((c) => c + 1);
              return next;
            });
          }}
        />

        <SearchToolbar
          activeQuery={activeQuery}
          canStepBack={queryHistory.length > 0}
          previousQuery={
            queryHistory.length > 0
              ? queryHistory[queryHistory.length - 1].query
              : null
          }
          onStepBack={handleStepBackQuery}
          onSubmitSearch={handleSubmitSearch}
          onRemoveTag={handleRemoveTag}
          onClearSearch={handleClearSearch}
          viewMode={viewMode}
          onChangeViewMode={(mode) => {
            setViewMode(mode);
            setTagMenu(null);
          }}
          sortOrder={sortOrder}
          onChangeSortOrder={(nextSort) => {
            setSortOrder(nextSort);
            setTagMenu(null);
          }}
          activeSource={activeSource}
          sourceStatuses={sourceStatuses}
          siteAuth={settings.siteAuth}
          showFavourites={showFavouritesView}
          stickyOverlay={isScrolledPastSearch && stickySearchOpen}
          autoFocusTrigger={searchFocusCounter}
          onCloseStickyOverlay={() => setStickySearchOpen(false)}
          onOpenAccountsSettings={() => openSettings('accounts')}
          onRetryFailedSources={() => void retryFailedSources()}
          savedSearches={savedSearches}
          recentSearches={recentSearches}
          onToggleSaveSearch={(q) =>
            setSavedSearches((prev) => toggleSavedSearch(prev, q, activeSource))
          }
          onRemoveSavedSearch={(id) =>
            setSavedSearches((prev) => prev.filter((s) => s.id !== id))
          }
          onRemoveRecentSearch={(q) =>
            setRecentSearches((prev) => removeRecentSearch(prev, q))
          }
          onClearRecentSearches={() => setRecentSearches([])}
          mediaFilter={mediaFilter}
          onChangeMediaFilter={(nextMedia) => {
            setMediaFilter(nextMedia);
            setTagMenu(null);
            if (!showFavouritesView) {
              window.scrollTo({ top: 0, behavior: 'auto' });
            }
          }}
          minScore={minScore}
          onChangeMinScore={setMinScore}
          isSubscribed={Boolean(
            activeQuery.trim() &&
              subscriptions.some(
                (s) => s.tag.toLowerCase() === activeQuery.trim().toLowerCase()
              )
          )}
          onToggleSubscribe={(q) =>
            setSubscriptions((prev) => toggleSubscription(prev, q))
          }
        />

        {updateInfo && !updateBannerDismissed && (
          <div className="mx-auto mt-3 flex max-w-[1440px] items-center justify-between gap-3 px-3 sm:px-6">
            <div className="flex w-full items-center justify-between gap-3 rounded-2xl border border-md-primary/40 bg-md-primary-container/25 px-4 py-2.5 text-xs">
              <span className="text-md-on-surface">
                Update available: <strong className="text-md-primary">{updateInfo.version}</strong>
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={updateInfo.apkUrl || updateInfo.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full bg-md-primary px-3 py-1 font-semibold text-md-on-primary hover:bg-md-primary-hover"
                >
                  Download
                </a>
                <button
                  type="button"
                  onClick={() => setUpdateBannerDismissed(true)}
                  aria-label="Dismiss update banner"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-black/20"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {showFollowingView && (
          <div className="mx-auto mt-3 flex max-w-[1440px] flex-wrap items-center gap-2 px-3 sm:px-6">
            <button
              type="button"
              onClick={() => setActiveSubscriptionTag(null)}
              className={`h-8 rounded-full px-3 text-xs font-medium transition-colors ${
                activeSubscriptionTag === null
                  ? 'bg-md-primary-container text-md-on-primary-container'
                  : 'bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
              }`}
            >
              All Following ({subscriptions.length})
            </button>
            {subscriptions.map((sub) => (
              <div key={sub.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setActiveSubscriptionTag(sub.tag)}
                  className={`h-8 rounded-l-full pl-3 pr-2 font-mono text-xs font-medium transition-colors ${
                    activeSubscriptionTag === sub.tag
                      ? 'bg-md-primary-container text-md-on-primary-container'
                      : 'bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
                  }`}
                >
                  {sub.tag}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSubscriptions((prev) => removeSubscription(prev, sub.id));
                    if (activeSubscriptionTag === sub.tag) {
                      setActiveSubscriptionTag(null);
                    }
                  }}
                  aria-label={`Unfollow ${sub.tag}`}
                  className="flex h-8 w-7 items-center justify-center rounded-r-full bg-md-surface-low text-md-on-surface-variant hover:bg-md-error-container hover:text-md-on-error-container"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newSubTag.trim()) return;
                setSubscriptions((prev) => toggleSubscription(prev, newSubTag));
                setNewSubTag('');
              }}
              className="inline-flex items-center gap-1"
            >
              <input
                type="text"
                value={newSubTag}
                onChange={(e) => setNewSubTag(e.target.value)}
                placeholder="Follow tag/artist…"
                maxLength={64}
                className="h-8 w-36 rounded-full border border-md-outline-variant bg-md-surface-low px-3 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Follow tag"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-md-surface-high text-md-primary hover:bg-md-surface-highest"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        )}

        {showFavouritesView && (
          <div className="mx-auto mt-3 flex max-w-[1440px] flex-wrap items-center gap-2 px-3 sm:px-6">
            <button
              type="button"
              onClick={() => setActiveCollectionId(null)}
              className={`h-8 rounded-full px-3 text-xs font-medium transition-colors ${
                activeCollectionId === null
                  ? 'bg-md-primary-container text-md-on-primary-container'
                  : 'bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
              }`}
            >
              All ({favourites.length})
            </button>
            {collections.map((col) => (
              <div key={col.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setActiveCollectionId(col.id)}
                  className={`h-8 rounded-l-full pl-3 pr-2 text-xs font-medium transition-colors ${
                    activeCollectionId === col.id
                      ? 'bg-md-primary-container text-md-on-primary-container'
                      : 'bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
                  }`}
                >
                  {col.name}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCollections((prev) => deleteCollection(prev, col.id));
                    setFavourites((prev) => removeCollectionFromFavourites(prev, col.id));
                    if (activeCollectionId === col.id) setActiveCollectionId(null);
                  }}
                  aria-label={`Delete collection ${col.name}`}
                  className="flex h-8 w-7 items-center justify-center rounded-r-full bg-md-surface-low text-md-on-surface-variant hover:bg-md-error-container hover:text-md-on-error-container"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCollectionName.trim()) return;
                setCollections((prev) => createCollection(prev, newCollectionName));
                setNewCollectionName('');
              }}
              className="inline-flex items-center gap-1"
            >
              <input
                type="text"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder="New collection…"
                maxLength={32}
                className="h-8 w-32 rounded-full border border-md-outline-variant bg-md-surface-low px-3 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Create collection"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-md-surface-high text-md-primary hover:bg-md-surface-highest"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        )}

        <main className="min-h-[65vh] pb-20">
          {!showFavouritesView && isLoading && displayedPosts.length === 0 && (
            <div
              aria-label="Loading posts"
              className="mx-auto grid max-w-[1440px] grid-cols-1 gap-3.5 px-3 py-4 md:grid-cols-2 md:gap-4 md:px-6 md:py-6 lg:grid-cols-4 xl:grid-cols-5"
            >
              {Array.from({ length: 15 }).map((_, i) => (
                <div
                  key={i}
                  className="m3-skeleton rounded-[18px] border border-md-outline-variant/30 sm:rounded-[20px]"
                  style={{ height: `${200 + (i % 3) * 60}px` }}
                />
              ))}
            </div>
          )}

          {!showFavouritesView &&
            !isLoading &&
            (error || activeSourceFailure) &&
            displayedPosts.length === 0 && (
              <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-20 text-center">
                <AlertCircle
                  className="h-8 w-8 text-md-error"
                  aria-hidden="true"
                />
                <h1 className="font-display mt-3 text-lg font-semibold text-md-on-surface">
                  Could not load posts
                </h1>
                <p className="mt-1.5 text-sm text-md-on-surface-variant">
                  {error || activeSourceFailure?.error}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  {activeSourceFailure?.authRequired && (
                    <button
                      type="button"
                      onClick={() => openSettings('accounts')}
                      className="inline-flex items-center gap-1.5 rounded-full bg-md-primary px-5 py-2.5 text-sm font-semibold text-md-on-primary hover:bg-md-primary-hover"
                    >
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      <span>Open Accounts Settings</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleRefresh}
                    className={`rounded-full px-6 py-2.5 text-sm font-semibold ${
                      activeSourceFailure?.authRequired
                        ? 'border border-md-outline-variant bg-md-surface-container text-md-on-surface hover:bg-md-surface-high'
                        : 'bg-md-primary text-md-on-primary hover:bg-md-primary-hover'
                    }`}
                  >
                    Try again
                  </button>
                </div>
              </div>
            )}

          {showFollowingView && !isFollowingLoading && displayedPosts.length === 0 && (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-20 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-md-primary-container/40 text-md-primary">
                <Rss className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="font-display mt-4 text-lg font-semibold text-md-on-surface">
                No followed tags yet
              </h1>
              <p className="mt-1.5 text-sm text-md-on-surface-variant">
                Follow artists or tags from the search bar or fullscreen tag drawer to build your personal feed.
              </p>
            </div>
          )}

          {showFavouritesView && displayedPosts.length === 0 && (
            <div
              data-testid="favourites-empty-state"
              className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-20 text-center"
            >
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/15 text-rose-300">
                <Heart className="h-6 w-6" aria-hidden="true" />
              </span>
              <h1 className="font-display mt-3 text-lg font-semibold text-md-on-surface">
                {favourites.length === 0
                  ? 'No favourites saved yet'
                  : 'No matching favourites'}
              </h1>
              <p className="mt-1.5 text-sm text-md-on-surface-variant">
                {favourites.length === 0
                  ? 'Tap the heart icon on any card or inside the fullscreen viewer to save posts here.'
                  : 'Try clearing your search filter or switching to All Sites.'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {activeQuery && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="rounded-full border border-md-outline-variant bg-md-surface-container px-5 py-2 text-sm font-medium text-md-on-surface hover:bg-md-surface-high"
                  >
                    Clear filter
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowFavouritesView(false)}
                  className="rounded-full bg-md-primary px-5 py-2 text-sm font-semibold text-md-on-primary hover:bg-md-primary-hover"
                >
                  Browse posts
                </button>
              </div>
            </div>
          )}

          {!showFavouritesView &&
            !isLoading &&
            !error &&
            !activeSourceFailure &&
            displayedPosts.length === 0 && (
              <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-20 text-center">
                <h1 className="font-display text-lg font-semibold text-md-on-surface">
                  No matching posts
                </h1>
                <p className="mt-1.5 text-sm text-md-on-surface-variant">
                  Try adjusting your tags, removing an exclusion, or switching
                  boards.
                </p>
                {activeQuery && (
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleClearSearch}
                      className="rounded-full border border-md-outline-variant bg-md-surface-container px-5 py-2 text-sm font-medium text-md-on-surface hover:bg-md-surface-high"
                    >
                      Clear search
                    </button>
                  </div>
                )}
                {!showFollowingView && hasMore && (
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={isLoadingMore}
                    className="mt-4 rounded-full bg-md-surface-high px-5 py-2 text-sm font-medium text-md-on-surface"
                  >
                    {isLoadingMore ? 'Loading next page…' : 'Load more posts'}
                  </button>
                )}
              </div>
            )}

          {displayedPosts.length > 0 && (
            <>
              {viewMode === 'gallery' ? (
                <GalleryView
                  posts={displayedPosts}
                  expandedTagPosts={expandedTagPosts}
                  loadingTagPosts={loadingTagPosts}
                  favouriteIds={favouriteIds}
                  onToggleFavourite={handleToggleFavourite}
                  onTogglePostTags={handleTogglePostTags}
                  onTagClick={handleTagClick}
                  onOpenLightbox={handleOpenLightbox}
                  pausedByOverlay={isOverlayOpen}
                  fullSizeImages={settings.fullSizeImages}
                  autoplayGifs={settings.autoplayGifs}
                  videoQuality={settings.videoQuality}
                  highlightedTags={highlightedTags}
                  mobileColumns={settings.mobileColumns}
                  onQuickSearch={handleQuickSearch}
                />
              ) : (
                <FeedView
                  posts={displayedPosts}
                  expandedTagPosts={expandedTagPosts}
                  loadingTagPosts={loadingTagPosts}
                  favouriteIds={favouriteIds}
                  onToggleFavourite={handleToggleFavourite}
                  onTogglePostTags={handleTogglePostTags}
                  onTagClick={handleTagClick}
                  onOpenLightbox={handleOpenLightbox}
                  pausedByOverlay={isOverlayOpen}
                  fullSizeImages={settings.fullSizeImages}
                  autoplayGifs={settings.autoplayGifs}
                  videoQuality={settings.videoQuality}
                  highlightedTags={highlightedTags}
                  onQuickSearch={handleQuickSearch}
                  downloadedIds={downloadedIds}
                  onToggleDownload={handleToggleDownload}
                />
              )}

              {!showFavouritesView && (
                <div
                  ref={sentinelRef}
                  className="mx-auto flex max-w-[740px] flex-col items-center justify-center gap-3 px-4 py-8"
                >
                  {isLoadingMore && (
                    <div className="flex items-center gap-2 text-xs text-md-on-surface-variant">
                      <Loader2
                        className="h-4 w-4 animate-spin text-md-primary"
                        aria-hidden="true"
                      />
                      <span>Loading next page…</span>
                    </div>
                  )}

                  {!isLoadingMore && hasMore && (
                    <button
                      type="button"
                      onClick={handleLoadMore}
                      className="rounded-full bg-md-surface-high px-6 py-2.5 text-xs font-medium text-md-on-surface hover:bg-md-surface-highest focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                    >
                      Load more posts
                    </button>
                  )}

                  {!hasMore && (
                    <p className="text-xs text-md-outline">
                      End of available results
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {showScrollTop && !isOverlayOpen && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Scroll back to top"
          className="fixed right-4 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-20 flex h-12 w-12 items-center justify-center rounded-[16px] bg-md-primary-container text-md-on-primary-container shadow-[0_8px_24px_rgba(0,0,0,0.5)] hover:bg-md-primary-container-hover focus-visible:outline-2 focus-visible:outline-md-primary transition-colors sm:right-5 sm:h-14 sm:w-14"
        >
          <ArrowUp className="h-5 w-5" aria-hidden="true" />
        </button>
      )}

      <LightboxModal
        posts={displayedPosts}
        activeIndex={lightboxIndex}
        favouriteIds={favouriteIds}
        defaultVideoQuality={settings.videoQuality}
        hasMore={hasMore && !showFavouritesView}
        isLoadingMore={isLoadingMore}
        onLoadMore={handleLoadMore}
        onToggleFavourite={handleToggleFavourite}
        onClose={() => {
          setLightboxTagsOpen(false);
          setLightboxIndex(null);
          setTagMenu(null);
        }}
        onNavigate={(nextIdx) => {
          lightboxTrackRef.current.currentIndex = nextIdx;
          lightboxTrackRef.current.currentUid =
            displayedPosts[nextIdx]?.uid ?? null;
          setLightboxIndex(nextIdx);
          setTagMenu(null);
        }}
        onTagClick={handleTagClick}
        onHydratePostTags={hydratePostTags}
        onSearchQuery={handleQuickSearch}
        collections={collections}
        postCollectionIds={
          lightboxIndex !== null && displayedPosts[lightboxIndex]
            ? favourites.find((f) => f.uid === displayedPosts[lightboxIndex].uid)
                ?.collectionIds || []
            : []
        }
        onTogglePostCollection={(uid, colId) =>
          setFavourites((prev) => toggleFavouriteCollection(prev, uid, colId))
        }
        tagsDrawerOpen={lightboxTagsOpen}
        onTagsDrawerOpenChange={setLightboxTagsOpen}
        highlightedTags={highlightedTags}
        isArtistSubscribed={Boolean(
          lightboxIndex !== null &&
            displayedPosts[lightboxIndex] &&
            (displayedPosts[lightboxIndex].author ||
              displayedPosts[lightboxIndex].categorizedTags?.artists?.[0]) &&
            subscriptions.some((s) => {
              const post = displayedPosts[lightboxIndex];
              const artistTag =
                post.categorizedTags?.artists?.[0] ||
                post.author!.trim().replace(/\s+/g, '_');
              return s.tag.toLowerCase() === artistTag.toLowerCase();
            })
        )}
        onToggleSubscribeTag={(tag) =>
          setSubscriptions((prev) => toggleSubscription(prev, tag))
        }
        isDownloaded={Boolean(
          lightboxIndex !== null &&
            displayedPosts[lightboxIndex] &&
            downloadedIds.has(displayedPosts[lightboxIndex].uid)
        )}
        onToggleDownload={handleToggleDownload}
      />

      <TagActionMenu
        menu={tagMenu}
        onSelectAction={handleTagMenuAction}
        onClose={() => setTagMenu(null)}
      />
    </div>
  );
}
