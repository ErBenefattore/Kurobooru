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
  ChevronDown,
  Download,
  FolderPlus,
  Heart,
  History,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Rss,
  Shuffle,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AuthStatusResponse,
  BoardAuthMap,
  BoardPost,
  BoardSource,
  DownloadedPostEntry,
  FavouriteCollection,
  HistoryEntry,
  MediaFilter,
  MinScoreFilter,
  MobileGridColumns,
  NativeDownloadedFileInfo,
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
  mixBoardPostsOrganic,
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
  prefetchPostsMedia,
} from './utils/authHeader';
import {
  installGlobalInteractionHaptics,
  setHapticsConfig,
  triggerHaptic,
} from './utils/haptics';
import {
  filterFavourites,
  getCollectionFavourites,
  loadFavourites,
  removeCollectionFromFavourites,
  saveFavourites,
  toggleFavouriteCollection,
  toggleFavouritePost,
  type FavouritePost,
} from './utils/favourites';
import { deduplicatePosts, extractPostMd5 } from './utils/dedup';
import { buildForYouProfile, rankPostsForYou } from './utils/forYou';
import {
  buildBackupPayload,
  buildOfflineVaultPosts,
  checkLatestGithubRelease,
  createCollection,
  deleteCollection,
  downloadPostMedia,
  formatBytes,
  listNativeDownloadedFiles,
  loadCollections,
  loadDownloadedMap,
  loadDownloadedPosts,
  loadHistory,
  loadRecentSearches,
  loadSavedSearches,
  loadSubscriptions,
  parseBackupPayload,
  recordDownloadedPost,
  recordHistoryEntry,
  recordRecentSearch,
  removeDownloadedPostEntry,
  removeDownloadedPostMedia,
  removeRecentSearch,
  removeSubscription,
  saveCollections,
  saveDownloadedMap,
  saveDownloadedPosts,
  saveHistory,
  saveRecentSearches,
  saveSavedSearches,
  saveSubscriptions,
  toggleSavedSearch,
  toggleSubscription,
  triggerJsonDownload,
  type GithubReleaseUpdate,
  type OfflineVaultPost,
} from './utils/userData';
import { isAndroidAppEnvironment } from './android/androidApiShim';
import { AppLockScreen } from './components/AppLockScreen';
import { Header } from './components/Header';
import { SearchToolbar } from './components/SearchToolbar';
import { GalleryView } from './components/GalleryView';
import { FeedView } from './components/FeedView';
import { ReelsView } from './components/ReelsView';
import { LightboxModal } from './components/LightboxModal';
import {
  PoolReaderModal,
  type PoolReaderTarget,
} from './components/PoolReaderModal';
import {
  SettingsPage,
  type InAppUpdateState,
  type SettingsTab,
} from './components/SettingsPage';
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
  deduplicateCrossBoard: true,
  recordHistory: true,
  hideSeenPosts: false,
  hideDownloadsFromGallery: false,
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
      deduplicateCrossBoard:
        typeof parsed.deduplicateCrossBoard === 'boolean'
          ? parsed.deduplicateCrossBoard
          : true,
      recordHistory:
        typeof parsed.recordHistory === 'boolean' ? parsed.recordHistory : true,
      hideSeenPosts: Boolean(parsed.hideSeenPosts),
      hideDownloadsFromGallery: Boolean(parsed.hideDownloadsFromGallery),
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

function scrollPostIntoView(uid: string, keepBodyLocked: boolean): void {
  const el = findPostCardElement(uid);
  if (!el) return;
  if (document.body.style.overflow === 'hidden') {
    document.body.style.overflow = '';
  }
  const rect = el.getBoundingClientRect();
  const targetY = Math.max(0, window.scrollY + rect.top - 72);
  window.scrollTo({ top: targetY, behavior: 'auto' });
  if (keepBodyLocked) {
    document.body.style.overflow = 'hidden';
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
  const [lastStandardViewMode, setLastStandardViewMode] = useState<'gallery' | 'feed'>('gallery');

  const [favourites, setFavourites] = useState<FavouritePost[]>(loadFavourites);
  const [showFavouritesView, setShowFavouritesView] = useState(false);
  const [collections, setCollections] = useState<FavouriteCollection[]>(loadCollections);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [newCollectionSmartQuery, setNewCollectionSmartQuery] = useState('');
  const [creatingSmartCollection, setCreatingSmartCollection] = useState(false);
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>(loadSavedSearches);
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches);
  const [subscriptions, setSubscriptions] = useState<TagSubscription[]>(loadSubscriptions);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [showHistoryView, setShowHistoryView] = useState(false);
  const [showForYouView, setShowForYouView] = useState(false);
  const [forYouPosts, setForYouPosts] = useState<BoardPost[]>([]);
  const [forYouTopTags, setForYouTopTags] = useState<Array<{ tag: string; score: number }>>([]);
  const [forYouTagsExpanded, setForYouTagsExpanded] = useState(false);
  const [isForYouLoading, setIsForYouLoading] = useState(false);
  const [forYouSalt, setForYouSalt] = useState(0);
  const [followingDropdownOpen, setFollowingDropdownOpen] = useState(false);
  const followingDropdownRef = useRef<HTMLDivElement | null>(null);
  const [favShuffleSeed, setFavShuffleSeed] = useState(0);

  useEffect(() => {
    if (!followingDropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        followingDropdownRef.current &&
        !followingDropdownRef.current.contains(e.target as Node)
      ) {
        setFollowingDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [followingDropdownOpen]);
  const [seenSnapshot, setSeenSnapshot] = useState<{
    uids: Set<string>;
    md5s: Set<string>;
  }>(() => ({ uids: new Set(), md5s: new Set() }));
  const [poolReaderTarget, setPoolReaderTarget] = useState<PoolReaderTarget | null>(null);
  const [updateState, setUpdateState] = useState<InAppUpdateState>({
    active: false,
    percent: 0,
    status: 'idle',
    message: '',
  });
  const [downloadedMap, setDownloadedMap] = useState<Record<string, string>>(loadDownloadedMap);
  const downloadedMapRef = useRef(downloadedMap);
  downloadedMapRef.current = downloadedMap;
  const [downloadedPosts, setDownloadedPosts] = useState<DownloadedPostEntry[]>(loadDownloadedPosts);
  const downloadedPostsRef = useRef(downloadedPosts);
  downloadedPostsRef.current = downloadedPosts;
  const [nativeDownloadedFiles, setNativeDownloadedFiles] = useState<NativeDownloadedFileInfo[]>(
    listNativeDownloadedFiles
  );
  const [showDownloadsView, setShowDownloadsView] = useState(false);
  const [downloadsShuffleSeed, setDownloadsShuffleSeed] = useState(0);
  const [brokenPostUids, setBrokenPostUids] = useState<Set<string>>(() => new Set());
  const offlineVaultPosts = useMemo(
    () =>
      buildOfflineVaultPosts(
        downloadedPosts,
        nativeDownloadedFiles,
        isAndroidAppEnvironment()
      ),
    [downloadedPosts, nativeDownloadedFiles]
  );
  const downloadedIds = useMemo(() => {
    const ids = new Set(Object.keys(downloadedMap));
    for (const p of offlineVaultPosts) {
      ids.add(p.uid);
    }
    return ids;
  }, [downloadedMap, offlineVaultPosts]);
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
  const appendReqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const appendAbortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const nextPagePrefetchRef = useRef<{
    key: string;
    pageNum: number;
    promise: Promise<{
      posts: BoardPost[];
      hasMore: boolean;
      sourceStatuses: SourceStatus[];
    } | null>;
    resolved?: {
      posts: BoardPost[];
      hasMore: boolean;
      sourceStatuses: SourceStatus[];
      expiresAt: number;
    };
  } | null>(null);
  const videoQualityRef = useRef<VideoQualityPreference>(settings.videoQuality);
  videoQualityRef.current = settings.videoQuality;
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

  // Debounce heavy localStorage JSON writes so rapid swipes never stall the main thread
  const favouritesRef = useRef(favourites);
  favouritesRef.current = favourites;
  const historyRef = useRef(history);
  historyRef.current = history;
  const subscriptionsRef = useRef(subscriptions);
  subscriptionsRef.current = subscriptions;

  useEffect(() => {
    const timer = window.setTimeout(() => saveFavourites(favourites), 600);
    return () => window.clearTimeout(timer);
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

  useEffect(() => {
    const timer = window.setTimeout(() => saveDownloadedPosts(downloadedPosts), 500);
    return () => window.clearTimeout(timer);
  }, [downloadedPosts]);

  useEffect(() => {
    const timer = window.setTimeout(() => saveHistory(history), 800);
    return () => window.clearTimeout(timer);
  }, [history]);

  useEffect(() => {
    const flush = () => {
      saveFavourites(favouritesRef.current);
      saveHistory(historyRef.current);
      saveDownloadedPosts(downloadedPostsRef.current);
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  const refreshNativeDownloads = useCallback(() => {
    setNativeDownloadedFiles(listNativeDownloadedFiles());
  }, []);

  useEffect(() => {
    window.__kurobooruOnDownloadSaved = (filename, sizeBytes, isPrivate) => {
      setDownloadedPosts((prev) =>
        prev.map((entry) =>
          entry.filename === filename
            ? { ...entry, sizeBytes, isPrivate }
            : entry
        )
      );
      setNativeDownloadedFiles(listNativeDownloadedFiles());
    };
    return () => {
      delete window.__kurobooruOnDownloadSaved;
    };
  }, []);

  useEffect(() => {
    if (showDownloadsView) {
      refreshNativeDownloads();
    }
  }, [showDownloadsView, refreshNativeDownloads]);

  useEffect(() => {
    window.KurobooruNative?.setHideFromGallery?.(settings.hideDownloadsFromGallery);
  }, [settings.hideDownloadsFromGallery]);

  useEffect(() => {
    window.__kurobooruUpdateProgress = (percent, status, message) => {
      setUpdateState({
        active: status === 'downloading' || status === 'installing',
        percent: Math.min(100, Math.max(0, Math.round(percent))),
        status,
        message: message || '',
      });
    };
    return () => {
      delete window.__kurobooruUpdateProgress;
    };
  }, []);

  const handleStartInAppUpdate = useCallback(() => {
    if (!updateInfo?.apkUrl) return;
    if (window.KurobooruNative?.downloadAndInstallApk) {
      setUpdateState({
        active: true,
        percent: 0,
        status: 'downloading',
        message: 'Starting download…',
      });
      const started = window.KurobooruNative.downloadAndInstallApk(
        updateInfo.apkUrl,
        updateInfo.version
      );
      if (!started) {
        setUpdateState({
          active: false,
          percent: 0,
          status: 'error',
          message: 'Could not start in-app update.',
        });
      }
    }
  }, [updateInfo]);

  const recordHistoryRef = useRef(settings.recordHistory);
  recordHistoryRef.current = settings.recordHistory;
  const lastRecordedUidRef = useRef<string | null>(null);

  const handleRecordView = useCallback((post: BoardPost) => {
    if (!recordHistoryRef.current) return;
    if (lastRecordedUidRef.current === post.uid) return;
    lastRecordedUidRef.current = post.uid;
    setHistory((prev) => recordHistoryEntry(prev, post));
  }, []);

  const preferCompactThumb = useCallback(() => {
    return (
      typeof window !== 'undefined' &&
      window.innerWidth < 768 &&
      settings.mobileColumns >= 2
    );
  }, [settings.mobileColumns]);
  const preferCompactThumbRef = useRef(preferCompactThumb);
  preferCompactThumbRef.current = preferCompactThumb;

  const hideFromGalleryRef = useRef(settings.hideDownloadsFromGallery);
  hideFromGalleryRef.current = settings.hideDownloadsFromGallery;

  const handleToggleDownload = useCallback((post: BoardPost) => {
    const vaultFile = (post as Partial<OfflineVaultPost>).vaultFilename;
    const existing = downloadedMapRef.current[post.uid] || vaultFile;
    if (existing) {
      removeDownloadedPostMedia(existing);
      setDownloadedMap((prev) => {
        const next = { ...prev };
        delete next[post.uid];
        return next;
      });
      setDownloadedPosts((prev) => removeDownloadedPostEntry(prev, post.uid));
      setDownloadedPosts((prev) => removeDownloadedPostEntry(prev, existing));
      window.setTimeout(() => {
        setNativeDownloadedFiles(listNativeDownloadedFiles());
      }, 220);
      triggerHaptic('tap');
      return;
    }
    triggerHaptic('confirm');
    const isPrivate = hideFromGalleryRef.current;
    void downloadPostMedia(post, isPrivate).then((filename) => {
      setDownloadedMap((prev) => ({ ...prev, [post.uid]: filename }));
      setDownloadedPosts((prev) =>
        recordDownloadedPost(prev, post, filename, { isPrivate })
      );
    });
  }, []);

  const handlePostImageFailed = useCallback((uid: string) => {
    setBrokenPostUids((prev) => {
      if (prev.has(uid)) return prev;
      const next = new Set(prev);
      next.add(uid);
      return next;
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

  const scheduleNextPagePrefetch = useCallback(
    (
      source: SourceFilter,
      query: string,
      nextPageNum: number,
      sort: SortOrder,
      ratings: string,
      media: MediaFilter
    ) => {
      if (sort === 'random' || nextPageNum > 50) return;
      const cacheKey = `${source}|${query}|${sort}|${ratings}|${media}`;
      const existing = nextPagePrefetchRef.current;
      if (
        existing &&
        existing.key === cacheKey &&
        existing.pageNum === nextPageNum &&
        (!existing.resolved || existing.resolved.expiresAt > Date.now())
      ) {
        return;
      }

      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
      if (prefetchAbortRef.current) {
        prefetchAbortRef.current.abort();
        prefetchAbortRef.current = null;
      }

      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        const controller = new AbortController();
        prefetchAbortRef.current = controller;

        const runPrefetch = async (): Promise<{
          posts: BoardPost[];
          hasMore: boolean;
          sourceStatuses: SourceStatus[];
        } | null> => {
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
              const lists: BoardPost[][] = [];
              const statuses: SourceStatus[] = [];
              let anyMore = false;
              await Promise.all(
                allBoards.map(async (board) => {
                  try {
                    const params = new URLSearchParams({
                      source: board,
                      tags: query,
                      page: String(nextPageNum),
                      sort,
                      blockAi: '0',
                      ratings,
                      media,
                    });
                    const res = await fetch(`/api/posts?${params.toString()}`, {
                      signal: controller.signal,
                      headers: buildAuthHeaders(siteAuthRef.current),
                    });
                    if (!res.ok) return;
                    const data = (await res.json()) as PostsResponse;
                    if (controller.signal.aborted) return;
                    lists.push(data.posts || []);
                    if (data.hasMore) anyMore = true;
                    if (data.sourceStatuses?.[0]) {
                      statuses.push(data.sourceStatuses[0]);
                    }
                  } catch {
                    // Best-effort speculative prefetch
                  }
                })
              );
              if (controller.signal.aborted) return null;
              const merged = mixBoardPostsOrganic(lists);
              if (merged.length === 0) return null;
              prefetchPostsMedia(merged, videoQualityRef.current, 24, preferCompactThumbRef.current());
              return { posts: merged, hasMore: anyMore, sourceStatuses: statuses };
            }

            const params = new URLSearchParams({
              source,
              tags: query,
              page: String(nextPageNum),
              sort,
              blockAi: '0',
              ratings,
              media,
            });
            const res = await fetch(`/api/posts?${params.toString()}`, {
              signal: controller.signal,
              headers: buildAuthHeaders(siteAuthRef.current),
            });
            if (!res.ok || controller.signal.aborted) return null;
            const data = (await res.json()) as PostsResponse;
            if (controller.signal.aborted || !data.posts?.length) return null;
            prefetchPostsMedia(data.posts, videoQualityRef.current, 24, preferCompactThumbRef.current());
            return {
              posts: data.posts,
              hasMore: Boolean(data.hasMore),
              sourceStatuses: data.sourceStatuses || [],
            };
          } catch {
            return null;
          }
        };

        const promise = runPrefetch();
        const entry = {
          key: cacheKey,
          pageNum: nextPageNum,
          promise,
          resolved: undefined as
            | {
                posts: BoardPost[];
                hasMore: boolean;
                sourceStatuses: SourceStatus[];
                expiresAt: number;
              }
            | undefined,
        };
        nextPagePrefetchRef.current = entry;
        void promise.then((result) => {
          if (result && nextPagePrefetchRef.current === entry) {
            entry.resolved = { ...result, expiresAt: Date.now() + 90_000 };
          }
        });
      }, 500);
    },
    []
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
      const cacheKey = `${source}|${query}|${sort}|${ratings}|${media}`;

      // Fast path 1: Zero-latency append from speculative next-page prefetch!
      if (append) {
        const prefetched = nextPagePrefetchRef.current;
        if (
          prefetched &&
          prefetched.key === cacheKey &&
          prefetched.pageNum === pageNum
        ) {
          if (prefetched.resolved && prefetched.resolved.expiresAt > Date.now()) {
            const hit = prefetched.resolved;
            nextPagePrefetchRef.current = null;
            setPosts((prev) => {
              const existing = new Set(prev.map((p) => p.uid));
              const fresh = hit.posts.filter((p) => !existing.has(p.uid));
              return fresh.length > 0 ? [...prev, ...fresh] : prev;
            });
            setHasMore(hit.hasMore);
            setPage(pageNum);
            if (hit.hasMore) {
              scheduleNextPagePrefetch(source, query, pageNum + 1, sort, ratings, media);
            }
            return;
          }
          // In-flight speculative prefetch — reuse it instead of issuing a duplicate network request!
          const snapReplaceId = requestIdRef.current;
          const myAppendId = ++appendReqIdRef.current;
          setIsLoadingMore(true);
          try {
            const hit = await prefetched.promise;
            if (
              snapReplaceId !== requestIdRef.current ||
              myAppendId !== appendReqIdRef.current
            ) {
              return;
            }
            if (hit && hit.posts.length > 0) {
              nextPagePrefetchRef.current = null;
              setPosts((prev) => {
                const existing = new Set(prev.map((p) => p.uid));
                const fresh = hit.posts.filter((p) => !existing.has(p.uid));
                return fresh.length > 0 ? [...prev, ...fresh] : prev;
              });
              setHasMore(hit.hasMore);
              setPage(pageNum);
              setIsLoadingMore(false);
              if (hit.hasMore) {
                scheduleNextPagePrefetch(source, query, pageNum + 1, sort, ratings, media);
              }
              return;
            }
          } catch {
            // Fall through to normal fetch
          }
        }
      }

      const reqId = append ? requestIdRef.current : ++requestIdRef.current;
      const myAppendId = ++appendReqIdRef.current;
      const isStaleRequest = () =>
        reqId !== requestIdRef.current || (append && myAppendId !== appendReqIdRef.current);
      if (append) {
        if (appendAbortRef.current) {
          appendAbortRef.current.abort();
        }
      } else {
        if (abortRef.current) {
          abortRef.current.abort();
        }
        if (appendAbortRef.current) {
          appendAbortRef.current.abort();
          appendAbortRef.current = null;
        }
        if (prefetchAbortRef.current) {
          prefetchAbortRef.current.abort();
          prefetchAbortRef.current = null;
        }
        if (prefetchTimerRef.current !== null) {
          window.clearTimeout(prefetchTimerRef.current);
          prefetchTimerRef.current = null;
        }
        nextPagePrefetchRef.current = null;
      }
      const controller = new AbortController();
      if (append) {
        appendAbortRef.current = controller;
      } else {
        abortRef.current = controller;
      }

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
          prefetchPostsMedia(cached.posts, videoQualityRef.current, 24, preferCompactThumbRef.current());
          if (cached.hasMore) {
            scheduleNextPagePrefetch(source, query, 2, sort, ratings, media);
          }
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
            const interleaved = mixBoardPostsOrganic(lists);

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
              prefetchPostsMedia(interleaved, videoQualityRef.current, 24, preferCompactThumbRef.current());
              return;
            }

            const tail = interleaved.filter((p) => !lockedUids.has(p.uid));
            const nextPosts = [...lockedPrefix, ...tail];
            setPosts(nextPosts);
            setSourceStatuses(buildStatuses());
            setHasMore(boardsWithMore.size > 0);
          };

          const appendPendingBatches: BoardPost[][] = [];
          let appendFlushTimer: number | null = null;
          const flushAppendBatches = () => {
            if (appendFlushTimer !== null) {
              window.clearTimeout(appendFlushTimer);
              appendFlushTimer = null;
            }
            if (reqId !== requestIdRef.current || controller.signal.aborted) return;
            if (appendPendingBatches.length === 0) return;
            const batches = appendPendingBatches.splice(0, appendPendingBatches.length);
            setPosts((prev) => {
              const existing = new Set(prev.map((p) => p.uid));
              const lastSrc = prev.length > 0 ? prev[prev.length - 1].source : null;
              const mixed = mixBoardPostsOrganic(batches, lastSrc).filter(
                (p) => !existing.has(p.uid)
              );
              return mixed.length > 0 ? [...prev, ...mixed] : prev;
            });
            setSourceStatuses(buildStatuses());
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
                    appendPendingBatches.push(boardPosts);
                    if (appendFlushTimer === null) {
                      appendFlushTimer = window.setTimeout(flushAppendBatches, 180);
                    }
                  } else {
                    setSourceStatuses(buildStatuses());
                  }
                } else {
                  if (!hasPaintedInitial) {
                    if (boardPosts.length > 0 && paintTimer === null) {
                      paintTimer = window.setTimeout(flushInitialPaint, 65);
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
          if (appendFlushTimer !== null) {
            window.clearTimeout(appendFlushTimer);
            appendFlushTimer = null;
          }
          if (reqId !== requestIdRef.current || controller.signal.aborted) return;

          if (append) {
            flushAppendBatches();
          }

          const finalStatuses = buildStatuses();
          const finalLists = allBoards.map((b) => boardPostsMap.get(b) || []);
          const finalInterleaved = mixBoardPostsOrganic(finalLists);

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
              if (page1CacheRef.current.size >= 48) {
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
                expiresAt: Date.now() + 300_000,
              });
            }
            if (boardsWithMore.size > 0) {
              scheduleNextPagePrefetch(
                source,
                query,
                pageNum + 1,
                sort,
                ratings,
                media
              );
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
            if (boardsWithMore.size > 0) {
              scheduleNextPagePrefetch(
                source,
                query,
                pageNum + 1,
                sort,
                ratings,
                media
              );
            }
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
          prefetchPostsMedia(data.posts, videoQualityRef.current, 24, preferCompactThumbRef.current());
          if (pageNum === 1 && data.posts.length > 0) {
            if (page1CacheRef.current.size >= 48) {
              const firstKey = page1CacheRef.current.keys().next().value;
              if (firstKey) page1CacheRef.current.delete(firstKey);
            }
            page1CacheRef.current.set(cacheKey, {
              posts: data.posts,
              hasMore: Boolean(data.hasMore),
              sourceStatuses: data.sourceStatuses || [],
              expiresAt: Date.now() + 300_000,
            });
          }
        }
        if (data.hasMore) {
          scheduleNextPagePrefetch(
            source,
            query,
            pageNum + 1,
            sort,
            ratings,
            media
          );
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        if (reqId !== requestIdRef.current) return;
        const message =
          err instanceof Error ? err.message : 'Unable to load posts';
        setError(message);
      } finally {
        if (!isStaleRequest()) {
          if (append) {
            setIsLoadingMore(false);
          } else {
            setIsLoading(false);
            setIsLoadingMore(false);
          }
        }
      }
    },
    [scheduleNextPagePrefetch]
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

  // Snapshot seen UIDs/MD5s only on view/query/setting transitions (never live mid-scroll!)
  useEffect(() => {
    if (!settings.hideSeenPosts) {
      setSeenSnapshot({ uids: new Set(), md5s: new Set() });
      return;
    }
    const uids = new Set<string>();
    const md5s = new Set<string>();
    for (const entry of historyRef.current) {
      uids.add(entry.post.uid);
      const m = extractPostMd5(entry.post);
      if (m) md5s.add(m);
    }
    setSeenSnapshot({ uids, md5s });
  }, [
    settings.hideSeenPosts,
    activeSource,
    activeQuery,
    sortOrder,
    mediaFilter,
    showFollowingView,
    showForYouView,
    forYouSalt,
  ]);

  // Load Local "For You" Feed from snapshotted taste profile (8 diverse seeds in 2 fast waves)
  useEffect(() => {
    if (!showForYouView) return;
    const excludedSet = new Set<string>(
      settings.blacklistEnabled
        ? effectiveBlacklist.map((t) => t.toLowerCase())
        : []
    );
    const profile = buildForYouProfile(
      favouritesRef.current,
      subscriptionsRef.current,
      historyRef.current,
      excludedSet,
      forYouSalt
    );
    setForYouTopTags(profile.topTags);
    const seeds = profile.seedQueries;
    if (seeds.length === 0) {
      setForYouPosts([]);
      setIsForYouLoading(false);
      return;
    }

    const seenUids = new Set(historyRef.current.map((h) => h.post.uid));
    const controller = new AbortController();
    setIsForYouLoading(true);

    void (async () => {
      try {
        const collected: BoardPost[][] = [];
        const flushForYou = () => {
          if (controller.signal.aborted) return;
          const combined = mixBoardPostsOrganic(collected);
          const ranked = rankPostsForYou(combined, profile, seenUids);
          setForYouPosts(ranked);
          if (ranked.length > 0) {
            setIsForYouLoading(false);
            prefetchPostsMedia(ranked, videoQualityRef.current, 20, preferCompactThumbRef.current());
          }
        };

        // 2 waves of 4 seeds = 8 diverse tags without saturating sockets
        for (let i = 0; i < seeds.length; i += 4) {
          if (controller.signal.aborted) break;
          const wave = seeds.slice(i, i + 4);
          await Promise.all(
            wave.map(async (tag) => {
              try {
                const params = new URLSearchParams({
                  source: activeSource,
                  tags: tag,
                  page: '1',
                  sort: sortOrder === 'oldest' ? 'score' : sortOrder,
                  blockAi: '0',
                  ratings: ratingsParam,
                  media: mediaFilter,
                });
                const res = await fetch(`/api/posts?${params.toString()}`, {
                  signal: controller.signal,
                  headers: buildAuthHeaders(siteAuthRef.current),
                });
                if (!res.ok) return;
                const data = (await res.json()) as PostsResponse;
                if (controller.signal.aborted) return;
                if (data.posts?.length) {
                  collected.push(data.posts);
                  flushForYou();
                }
              } catch {
                // Ignore per-seed transient failure
              }
            })
          );
        }
        flushForYou();
      } finally {
        if (!controller.signal.aborted) {
          setIsForYouLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [
    showForYouView,
    activeSource,
    sortOrder,
    ratingsParam,
    mediaFilter,
    authRevision,
    forYouSalt,
    settings.blacklistEnabled,
    effectiveBlacklist,
  ]);

  const effectiveTokens = useMemo(
    () => parseTagQuery(effectiveQuery),
    [effectiveQuery]
  );

  const matchesMediaAndScore = useCallback(
    (p: BoardPost): boolean => {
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
    },
    [mediaFilter, minScore]
  );

  const applySharedClientFilters = useCallback(
    (
      rawList: BoardPost[],
      opts: { allowDedup: boolean; allowHideSeen: boolean }
    ): BoardPost[] => {
      let list = filterPostsBySiteBlacklists(
        rawList,
        settings.siteBlacklists,
        settings.blacklistEnabled
      );
      list = filterPostsByExcludedTags(list, effectiveTokens);
      list = filterAiPosts(list, settings.blockAiPosts);
      list = filterPostsByRatings(list, settings.ratingFilter);
      list = list.filter(matchesMediaAndScore);
      if (opts.allowDedup && settings.deduplicateCrossBoard) {
        list = deduplicatePosts(list);
      }
      if (brokenPostUids.size > 0) {
        list = list.filter((p) => !brokenPostUids.has(p.uid));
      }
      if (opts.allowHideSeen && settings.hideSeenPosts && seenSnapshot.uids.size > 0) {
        list = list.filter((p) => {
          if (seenSnapshot.uids.has(p.uid)) return false;
          const m = extractPostMd5(p);
          if (m && seenSnapshot.md5s.has(m)) return false;
          return true;
        });
      }
      return list;
    },
    [
      settings.siteBlacklists,
      settings.blacklistEnabled,
      settings.blockAiPosts,
      settings.ratingFilter,
      settings.deduplicateCrossBoard,
      settings.hideSeenPosts,
      effectiveTokens,
      matchesMediaAndScore,
      seenSnapshot,
      brokenPostUids,
    ]
  );

  const visiblePosts = useMemo(
    () =>
      applySharedClientFilters(posts, {
        allowDedup: true,
        allowHideSeen: true,
      }),
    [posts, applySharedClientFilters]
  );

  const activeCollectionObj = useMemo(
    () =>
      activeCollectionId
        ? collections.find((c) => c.id === activeCollectionId) || null
        : null,
    [collections, activeCollectionId]
  );

  const displayedPosts = useMemo(() => {
    if (showDownloadsView) {
      const vaultFiltered = filterFavourites(
        offlineVaultPosts.map((p) => ({ ...p, favouritedAt: p.vaultDownloadedAt })),
        activeSource,
        activeQuery,
        null
      ).filter(matchesMediaAndScore);
      if (downloadsShuffleSeed === 0 || vaultFiltered.length <= 1) {
        return vaultFiltered;
      }
      const copy = [...vaultFiltered];
      let s = (downloadsShuffleSeed * 2654435761) >>> 0;
      for (let i = copy.length - 1; i > 0; i--) {
        s = (Math.imul(s ^ (s >>> 15), 2246822519) + 1) >>> 0;
        const j = s % (i + 1);
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy;
    }

    if (showHistoryView) {
      return filterFavourites(
        history.map((h) => ({ ...h.post, favouritedAt: h.viewedAt })),
        activeSource,
        activeQuery,
        null
      )
        .filter(matchesMediaAndScore)
        .filter((p) => !brokenPostUids.has(p.uid));
    }

    if (showFavouritesView) {
      const favs = filterFavourites(
        favourites,
        activeSource,
        activeQuery,
        activeCollectionObj
      ).filter(matchesMediaAndScore);
      if (favShuffleSeed === 0 || favs.length <= 1) return favs;
      // Deterministic seeded Fisher-Yates shuffle
      const copy = [...favs];
      let s = (favShuffleSeed * 2654435761) >>> 0;
      for (let i = copy.length - 1; i > 0; i--) {
        s = (Math.imul(s ^ (s >>> 15), 2246822519) + 1) >>> 0;
        const j = s % (i + 1);
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy;
    }

    if (showFollowingView) {
      return applySharedClientFilters(followingPosts, {
        allowDedup: true,
        allowHideSeen: true,
      });
    }

    if (showForYouView) {
      return applySharedClientFilters(forYouPosts, {
        allowDedup: true,
        allowHideSeen: true,
      });
    }

    return visiblePosts;
  }, [
    showDownloadsView,
    offlineVaultPosts,
    downloadsShuffleSeed,
    showHistoryView,
    history,
    brokenPostUids,
    showFavouritesView,
    showFollowingView,
    showForYouView,
    followingPosts,
    forYouPosts,
    favourites,
    favShuffleSeed,
    activeSource,
    activeQuery,
    activeCollectionObj,
    visiblePosts,
    applySharedClientFilters,
    matchesMediaAndScore,
  ]);

  const handleLoadMore = useCallback(() => {
    if (
      showDownloadsView ||
      showFavouritesView ||
      showHistoryView ||
      showForYouView ||
      showFollowingView ||
      isLoading ||
      isLoadingMore ||
      !hasMore
    ) {
      return;
    }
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
    showDownloadsView,
    showFavouritesView,
    showHistoryView,
    showForYouView,
    showFollowingView,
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
    if (!node || settingsOpen || showFavouritesView || showDownloadsView) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          handleLoadMore();
        }
      },
      { rootMargin: '2200px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [handleLoadMore, settingsOpen, showFavouritesView, showDownloadsView]);

  const stickySearchOpenRef = useRef(stickySearchOpen);
  stickySearchOpenRef.current = stickySearchOpen;
  const stickySearchOpenedScrollYRef = useRef<number>(0);

  useEffect(() => {
    if (stickySearchOpen) {
      stickySearchOpenedScrollYRef.current = window.scrollY;
    }
  }, [stickySearchOpen]);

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
        } else if (
          stickySearchOpenRef.current &&
          Math.abs(y - stickySearchOpenedScrollYRef.current) > 45
        ) {
          setStickySearchOpen(false);
          if (document.activeElement instanceof HTMLInputElement) {
            document.activeElement.blur();
          }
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

  // Centralized single-owner scroll lock: eliminates ALL nested/overlapping prevOverflow races
  // across LightboxModal, PoolReaderModal, and ReelsView that could permanently freeze scrolling!
  const hasActiveLightbox =
    lightboxIndex !== null &&
    lightboxIndex >= 0 &&
    lightboxIndex < displayedPosts.length;
  const hasActivePoolReader = poolReaderTarget !== null;
  const hasActiveReels = viewMode === 'reels' && displayedPosts.length > 0;
  const isOverlayOpen =
    !settingsOpen &&
    !isLocked &&
    (hasActiveLightbox || hasActivePoolReader || hasActiveReels);
  const isOverlayOpenRef = useRef(isOverlayOpen);
  isOverlayOpenRef.current = isOverlayOpen;

  useEffect(() => {
    if (lightboxIndex !== null && displayedPosts.length === 0) {
      setLightboxIndex(null);
      setLightboxTagsOpen(false);
    } else if (lightboxIndex !== null && lightboxIndex >= displayedPosts.length) {
      setLightboxIndex(Math.max(0, displayedPosts.length - 1));
    }
  }, [lightboxIndex, displayedPosts.length]);

  useEffect(() => {
    if (isOverlayOpen) {
      document.body.style.overflow = 'hidden';
      document.documentElement.classList.add('kuro-hide-scrollbar');
      document.body.classList.add('kuro-hide-scrollbar');
      window.KurobooruNative?.setScrollbarsVisible?.(false);
    } else {
      document.body.style.overflow = '';
      document.body.style.overflowY = '';
      document.documentElement.style.overflow = '';
      document.documentElement.style.overflowY = '';
      document.documentElement.classList.remove('kuro-hide-scrollbar');
      document.body.classList.remove('kuro-hide-scrollbar');
      window.KurobooruNative?.setScrollbarsVisible?.(true);
    }
    return () => {
      document.body.style.overflow = '';
      document.body.style.overflowY = '';
      document.documentElement.style.overflow = '';
      document.documentElement.style.overflowY = '';
      document.documentElement.classList.remove('kuro-hide-scrollbar');
      document.body.classList.remove('kuro-hide-scrollbar');
      window.KurobooruNative?.setScrollbarsVisible?.(true);
    };
  }, [isOverlayOpen]);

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
          scrollPostIntoView(uid, isOverlayOpenRef.current);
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
    poolReaderTarget,
    lightboxIndex,
    lightboxTagsOpen,
    viewMode,
    lastStandardViewMode,
    tagMenu,
    stickySearchOpen,
    settingsOpen,
    showDownloadsView,
    showHistoryView,
    showFavouritesView,
    showFollowingView,
    showForYouView,
  });
  backStateRef.current = {
    poolReaderTarget,
    lightboxIndex,
    lightboxTagsOpen,
    viewMode,
    lastStandardViewMode,
    tagMenu,
    stickySearchOpen,
    settingsOpen,
    showDownloadsView,
    showHistoryView,
    showFavouritesView,
    showFollowingView,
    showForYouView,
  };

  // Unified Android hardware/gesture Back handler: reader -> lightbox -> reels -> settings -> views -> nested tag search history
  useEffect(() => {
    window.__kurobooruHandleBack = () => {
      const st = backStateRef.current;
      if (st.poolReaderTarget !== null) {
        setPoolReaderTarget(null);
        return true;
      }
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
      if (st.viewMode === 'reels') {
        setViewMode(st.lastStandardViewMode);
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
      if (st.showDownloadsView) {
        setShowDownloadsView(false);
        return true;
      }
      if (st.showHistoryView) {
        setShowHistoryView(false);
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
      if (st.showForYouView) {
        setShowForYouView(false);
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

  const hydratingUidsRef = useRef<Set<string>>(new Set());

  const hydratePostTags = useCallback(async (post: BoardPost) => {
    if (post.tagsLoaded || hydratingUidsRef.current.has(post.uid)) return;
    hydratingUidsRef.current.add(post.uid);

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
      const applyHydrated = <T extends BoardPost>(list: T[]): T[] => {
        let changed = false;
        const mapped = list.map((p) => {
          if (p.uid !== post.uid) return p;
          changed = true;
          return {
            ...p,
            tags: data.tags.length > 0 ? data.tags : p.tags,
            categorizedTags: data.categorizedTags,
            author: data.author || p.author,
            tagsLoaded: true,
          };
        });
        return changed ? mapped : list;
      };
      setPosts(applyHydrated);
      setFavourites(applyHydrated);
      setFollowingPosts(applyHydrated);
      setForYouPosts(applyHydrated);
    } catch {
      // Leave existing tags intact
    } finally {
      hydratingUidsRef.current.delete(post.uid);
      setLoadingTagPosts((prev) => {
        if (!prev.has(post.uid)) return prev;
        const next = new Set(prev);
        next.delete(post.uid);
        return next;
      });
    }
  }, []);

  // Silently categorize visible un-hydrated posts in the background so opening any tag drawer
  // shows neatly sorted Artists / Series / Characters / General / Meta immediately.
  useEffect(() => {
    if (displayedPosts.length === 0 || showDownloadsView) return;
    const candidates = displayedPosts
      .slice(0, 14)
      .filter((p) => p.tagsLoaded === false && !hydratingUidsRef.current.has(p.uid));
    if (candidates.length === 0) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const CONCURRENCY = 2;
        for (let i = 0; i < candidates.length; i += CONCURRENCY) {
          if (cancelled) return;
          const batch = candidates.slice(i, i + CONCURRENCY);
          await Promise.all(batch.map((p) => hydratePostTags(p)));
        }
      })();
    }, 650);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [displayedPosts, showDownloadsView, hydratePostTags]);

  // Build an instant 0ms local tag pool from loaded posts, favourites, subscriptions & recent searches
  const localTagPool = useMemo(() => {
    const counts = new Map<string, number>();
    const bump = (raw: string, weight: number) => {
      const clean = raw.trim().toLowerCase().replace(/\s+/g, '_');
      if (!clean || clean.length < 2 || clean.includes(':')) return;
      counts.set(clean, (counts.get(clean) || 0) + weight);
    };
    for (const s of subscriptions) bump(s.tag, 6);
    for (const q of recentSearches) {
      for (const tok of parseTagQuery(q)) {
        if (!tok.excluded) bump(tok.tag, 5);
      }
    }
    const sourceFilteredPosts =
      activeSource === 'all'
        ? displayedPosts
        : displayedPosts.filter((p) => p.source === activeSource);
    for (let i = 0; i < Math.min(sourceFilteredPosts.length, 40); i++) {
      const p = sourceFilteredPosts[i];
      if (p.author) bump(p.author, 3);
      for (let j = 0; j < Math.min(p.tags.length, 25); j++) {
        bump(p.tags[j], 1);
      }
    }
    for (let i = 0; i < Math.min(favourites.length, 40); i++) {
      const f = favourites[i];
      if (activeSource !== 'all' && f.source !== activeSource) continue;
      if (f.author) bump(f.author, 2);
      for (let j = 0; j < Math.min(f.tags.length, 15); j++) {
        bump(f.tags[j], 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 400)
      .map(([tag]) => tag);
  }, [displayedPosts, favourites, subscriptions, recentSearches, activeSource]);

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

  const handleCloseLightbox = useCallback(() => {
    setLightboxTagsOpen(false);
    setLightboxIndex(null);
    setTagMenu(null);
  }, []);

  const handleNavigateLightbox = useCallback((nextIdx: number) => {
    const list = viewSnapshotRef.current.displayedPosts;
    lightboxTrackRef.current.currentIndex = nextIdx;
    lightboxTrackRef.current.currentUid = list[nextIdx]?.uid ?? null;
    setLightboxIndex(nextIdx);
    setTagMenu(null);
  }, []);

  const handleQuickSearch = useCallback(
    (query: string, targetSource?: BoardSource) => {
      if (targetSource) {
        setActiveSource(targetSource);
      }
      setShowDownloadsView(false);
      setShowFavouritesView(false);
      setShowFollowingView(false);
      setShowForYouView(false);
      setShowHistoryView(false);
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
      history,
      downloadedPosts,
    });
    triggerJsonDownload(
      `kurobooru-backup-${new Date().toISOString().slice(0, 10)}.json`,
      payload
    );
  }, [settings, favourites, collections, savedSearches, recentSearches, subscriptions, history, downloadedPosts]);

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
    if (parsed.history) {
      setHistory(parsed.history);
    }
    if (parsed.downloadedPosts) {
      setDownloadedPosts(parsed.downloadedPosts);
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
        updateState={updateState}
        onStartInAppUpdate={handleStartInAppUpdate}
        historyCount={history.length}
        onOpenHistory={() => {
          setSettingsOpen(false);
          setShowHistoryView(true);
          setShowDownloadsView(false);
          setShowFavouritesView(false);
          setShowFollowingView(false);
          setShowForYouView(false);
          window.scrollTo({ top: 0, behavior: 'auto' });
        }}
        onClearHistory={() => setHistory([])}
        downloadsCount={offlineVaultPosts.length}
        onOpenDownloads={() => {
          setSettingsOpen(false);
          setShowDownloadsView(true);
          setShowHistoryView(false);
          setShowFavouritesView(false);
          setShowFollowingView(false);
          setShowForYouView(false);
          refreshNativeDownloads();
          window.scrollTo({ top: 0, behavior: 'auto' });
        }}
        favourites={favourites}
        onReplaceFavourites={setFavourites}
      />
    );
  }

  const activeSourceFailure =
    activeSource !== 'all'
      ? sourceStatuses.find((s) => s.source === activeSource && !s.ok)
      : sourceStatuses.length > 0 && sourceStatuses.every((s) => !s.ok)
        ? sourceStatuses[0]
        : null;
  const totalVaultBytes = offlineVaultPosts.reduce(
    (sum, p) => sum + (p.vaultSizeBytes || 0),
    0
  );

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
              if (next) {
                setShowDownloadsView(false);
                setShowFollowingView(false);
                setShowForYouView(false);
                setShowHistoryView(false);
              }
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
              if (next) {
                setShowDownloadsView(false);
                setShowFavouritesView(false);
                setShowForYouView(false);
                setShowHistoryView(false);
              }
              return next;
            });
            setLightboxIndex(null);
            setTagMenu(null);
            setStickySearchOpen(false);
          }}
          showForYou={showForYouView}
          onToggleForYou={() => {
            setShowForYouView((prev) => {
              const next = !prev;
              if (next) {
                setShowDownloadsView(false);
                setShowFavouritesView(false);
                setShowFollowingView(false);
                setShowHistoryView(false);
              }
              return next;
            });
            setLightboxIndex(null);
            setTagMenu(null);
            setStickySearchOpen(false);
          }}
          showHistory={showHistoryView}
          historyCount={history.length}
          onOpenHistory={() => {
            setShowHistoryView(true);
            setShowDownloadsView(false);
            setShowFavouritesView(false);
            setShowFollowingView(false);
            setShowForYouView(false);
            setLightboxIndex(null);
            setTagMenu(null);
            setStickySearchOpen(false);
          }}
          showDownloads={showDownloadsView}
          downloadsCount={offlineVaultPosts.length}
          onOpenDownloads={() => {
            setShowDownloadsView(true);
            setShowHistoryView(false);
            setShowFavouritesView(false);
            setShowFollowingView(false);
            setShowForYouView(false);
            setLightboxIndex(null);
            setTagMenu(null);
            setStickySearchOpen(false);
            refreshNativeDownloads();
          }}
          onExitSpecialViews={() => {
            setShowDownloadsView(false);
            setShowHistoryView(false);
            setShowFavouritesView(false);
            setShowFollowingView(false);
            setShowForYouView(false);
            setLightboxIndex(null);
            setTagMenu(null);
            setStickySearchOpen(false);
          }}
          isLoading={isLoading || isFollowingLoading || isForYouLoading}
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
            if (mode !== 'reels') {
              setLastStandardViewMode(mode);
            }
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
          localTagPool={localTagPool}
        />

        {updateInfo && !updateBannerDismissed && (
          <div className="mx-auto mt-3 flex max-w-[1440px] items-center justify-between gap-3 px-3 sm:px-6">
            <div className="flex w-full flex-col gap-2 rounded-2xl border border-md-primary/40 bg-md-primary-container/25 px-4 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-md-on-surface">
                  Update available: <strong className="text-md-primary">{updateInfo.version}</strong>
                  {updateState.status !== 'idle' && updateState.message && (
                    <span className="ml-2 text-md-on-surface-variant">
                      · {updateState.message}
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  {isAndroidAppEnvironment() && updateInfo.apkUrl ? (
                    <button
                      type="button"
                      disabled={updateState.active}
                      onClick={handleStartInAppUpdate}
                      className="inline-flex items-center gap-1.5 rounded-full bg-md-primary px-3 py-1 font-semibold text-md-on-primary hover:bg-md-primary-hover disabled:opacity-60"
                    >
                      {updateState.active && (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      )}
                      <span>
                        {updateState.active
                          ? `${updateState.percent}%`
                          : 'Install'}
                      </span>
                    </button>
                  ) : (
                    <a
                      href={updateInfo.apkUrl || updateInfo.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-full bg-md-primary px-3 py-1 font-semibold text-md-on-primary hover:bg-md-primary-hover"
                    >
                      Download
                    </a>
                  )}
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
              {updateState.active && (
                <div className="h-1 w-full overflow-hidden rounded-full bg-md-surface-highest">
                  <div
                    className="h-full rounded-full bg-md-primary transition-all duration-150"
                    style={{ width: `${Math.max(4, updateState.percent)}%` }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {showDownloadsView && (
          <div className="mx-auto mt-3 flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 sm:px-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-md-on-surface-variant">
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 font-semibold text-emerald-200">
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Downloads Vault ({offlineVaultPosts.length})</span>
              </span>
              {totalVaultBytes > 0 && (
                <span className="rounded-full bg-md-surface-low px-2.5 py-1 font-mono text-[11px] text-md-on-surface-variant">
                  {formatBytes(totalVaultBytes)}
                </span>
              )}
              {settings.hideDownloadsFromGallery && (
                <span className="inline-flex items-center gap-1 rounded-full bg-md-surface-high px-2.5 py-1 text-[11px] text-md-primary">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Private (.nomedia)</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {offlineVaultPosts.length > 1 && (
                <div className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => setDownloadsShuffleSeed((s) => s + 1)}
                    className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium transition-colors ${
                      downloadsShuffleSeed > 0
                        ? 'rounded-l-full bg-md-primary-container text-md-on-primary-container'
                        : 'rounded-full bg-md-surface-high text-md-on-surface hover:bg-md-surface-highest'
                    }`}
                  >
                    <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Shuffle</span>
                  </button>
                  {downloadsShuffleSeed > 0 && (
                    <button
                      type="button"
                      onClick={() => setDownloadsShuffleSeed(0)}
                      aria-label="Reset downloads order"
                      className="flex h-8 w-7 items-center justify-center rounded-r-full bg-md-primary-container/80 text-md-on-primary-container hover:bg-md-error-container hover:text-md-on-error-container"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              {isAndroidAppEnvironment() && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    refreshNativeDownloads();
                  }}
                  aria-label="Rescan device downloads"
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-md-surface-high px-3 text-xs font-medium text-md-on-surface hover:bg-md-surface-highest"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Rescan</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowDownloadsView(false)}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-md-primary-container px-3 text-xs font-semibold text-md-on-primary-container"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Done</span>
              </button>
            </div>
          </div>
        )}

        {showHistoryView && (
          <div className="mx-auto mt-3 flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 sm:px-6">
            <div className="flex items-center gap-2 text-xs text-md-on-surface-variant">
              <History className="h-4 w-4 text-md-primary" aria-hidden="true" />
              <span className="font-semibold text-md-on-surface">
                Browsing History ({history.length})
              </span>
              {!settings.recordHistory && (
                <span className="rounded-full bg-md-surface-high px-2 py-0.5 text-[10px] text-amber-300">
                  Recording paused
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => setHistory([])}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-md-surface-high px-3 text-xs font-medium text-md-on-surface hover:bg-md-error-container hover:text-md-on-error-container"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowHistoryView(false)}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-md-primary-container px-3 text-xs font-semibold text-md-on-primary-container"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Done</span>
              </button>
            </div>
          </div>
        )}

        {showForYouView && (
          <div className="mx-auto mt-2.5 max-w-[1440px] px-3 sm:px-6">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-amber-500/15 px-3 text-xs font-semibold text-amber-200">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>For You</span>
              </span>
              {forYouTopTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => setForYouTagsExpanded((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-md-outline-variant/50 bg-md-surface-low px-2.5 text-[11px] font-medium text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface"
                >
                  <span>{forYouTopTags.length} tags</span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform ${forYouTagsExpanded ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}
              <button
                type="button"
                disabled={isForYouLoading}
                onClick={() => setForYouSalt((s) => s + 1)}
                className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-md-surface-high px-3 text-xs font-medium text-md-on-surface hover:bg-md-surface-highest disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isForYouLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Shuffle</span>
              </button>
            </div>
            {forYouTagsExpanded && forYouTopTags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5 rounded-2xl border border-md-outline-variant/40 bg-md-surface-low p-2.5">
                {forYouTopTags.slice(0, 24).map((t) => (
                  <button
                    key={t.tag}
                    type="button"
                    onClick={() => handleQuickSearch(t.tag)}
                    className="h-6 rounded-full bg-md-surface-high px-2 font-mono text-[10px] text-md-on-surface-variant hover:text-md-primary"
                  >
                    {t.tag}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {showFollowingView && (
          <div className="mx-auto mt-2.5 flex max-w-[1440px] flex-wrap items-center gap-2 px-3 sm:px-6">
            <div ref={followingDropdownRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={followingDropdownOpen}
                onClick={() => setFollowingDropdownOpen((o) => !o)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-md-primary-container px-3 text-xs font-medium text-md-on-primary-container"
              >
                <Rss className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="max-w-[160px] truncate">
                  {activeSubscriptionTag || `Following (${subscriptions.length})`}
                </span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${followingDropdownOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {followingDropdownOpen && (
                <div
                  role="menu"
                  className="m3-stage-in absolute top-full left-0 z-40 mt-2 max-h-64 w-60 overflow-y-auto rounded-2xl border border-md-outline-variant/60 bg-md-surface-container p-1.5 shadow-[0_16px_42px_rgba(0,0,0,0.75)]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSubscriptionTag(null);
                      setFollowingDropdownOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium ${
                      activeSubscriptionTag === null
                        ? 'bg-md-primary-container text-md-on-primary-container'
                        : 'text-md-on-surface hover:bg-md-surface-high'
                    }`}
                  >
                    <span>All Following</span>
                    <span className="font-mono text-[10px] opacity-75">
                      {subscriptions.length}
                    </span>
                  </button>
                  {subscriptions.map((sub) => (
                    <div
                      key={sub.id}
                      className="flex items-center justify-between gap-1 rounded-xl hover:bg-md-surface-high"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSubscriptionTag(sub.tag);
                          setFollowingDropdownOpen(false);
                        }}
                        className={`min-w-0 flex-1 truncate px-3 py-2 text-left font-mono text-xs ${
                          activeSubscriptionTag === sub.tag
                            ? 'font-semibold text-md-primary'
                            : 'text-md-on-surface'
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
                        className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-error-container hover:text-md-on-error-container"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {activeSubscriptionTag && (
              <button
                type="button"
                onClick={() => setActiveSubscriptionTag(null)}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-md-surface-low px-2.5 text-[11px] text-md-on-surface-variant hover:bg-md-surface-high"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                <span>All</span>
              </button>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newSubTag.trim()) return;
                setSubscriptions((prev) => toggleSubscription(prev, newSubTag));
                setNewSubTag('');
              }}
              className="ml-auto inline-flex items-center gap-1"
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
            <div className="inline-flex items-center">
              <button
                type="button"
                onClick={() => setFavShuffleSeed((s) => s + 1)}
                className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium transition-colors ${
                  favShuffleSeed > 0
                    ? 'rounded-l-full bg-md-primary-container text-md-on-primary-container'
                    : 'rounded-full bg-md-surface-high text-md-on-surface hover:bg-md-surface-highest'
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Shuffle</span>
              </button>
              {favShuffleSeed > 0 && (
                <button
                  type="button"
                  onClick={() => setFavShuffleSeed(0)}
                  aria-label="Reset favourites order"
                  title="Reset to recent order"
                  className="flex h-8 w-7 items-center justify-center rounded-r-full bg-md-primary-container/80 text-md-on-primary-container hover:bg-md-error-container hover:text-md-on-error-container"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
            {collections.map((col) => {
              const isSmart = Boolean(col.smartQuery?.trim());
              const matchCount = getCollectionFavourites(favourites, col).length;
              return (
                <div key={col.id} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => setActiveCollectionId(col.id)}
                    title={isSmart ? `Smart query: ${col.smartQuery}` : col.name}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-l-full pl-3 pr-2 text-xs font-medium transition-colors ${
                      activeCollectionId === col.id
                        ? 'bg-md-primary-container text-md-on-primary-container'
                        : 'bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
                    }`}
                  >
                    {isSmart && (
                      <Wand2 className="h-3 w-3 text-amber-300" aria-hidden="true" />
                    )}
                    <span>{col.name}</span>
                    <span className="font-mono text-[10px] opacity-75">
                      {matchCount}
                    </span>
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
              );
            })}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCollectionName.trim()) return;
                if (creatingSmartCollection && !newCollectionSmartQuery.trim()) return;
                setCollections((prev) =>
                  createCollection(
                    prev,
                    newCollectionName,
                    creatingSmartCollection ? newCollectionSmartQuery : undefined,
                    creatingSmartCollection ? activeSource : undefined
                  )
                );
                setNewCollectionName('');
                setNewCollectionSmartQuery('');
                setCreatingSmartCollection(false);
              }}
              className="inline-flex flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => setCreatingSmartCollection((v) => !v)}
                aria-pressed={creatingSmartCollection}
                title="Toggle Smart Collection (auto-matches tags)"
                className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                  creatingSmartCollection
                    ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                    : 'border-md-outline-variant bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
                }`}
              >
                <Wand2 className="h-3 w-3" aria-hidden="true" />
                <span>Smart</span>
              </button>
              <input
                type="text"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder={creatingSmartCollection ? 'Smart name…' : 'New collection…'}
                maxLength={32}
                className="h-8 w-32 rounded-full border border-md-outline-variant bg-md-surface-low px-3 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
              />
              {creatingSmartCollection && (
                <input
                  type="text"
                  value={newCollectionSmartQuery}
                  onChange={(e) => setNewCollectionSmartQuery(e.target.value)}
                  placeholder="Tags e.g. animated -sketch"
                  maxLength={120}
                  className="h-8 w-44 rounded-full border border-amber-400/50 bg-md-surface-low px-3 font-mono text-xs text-md-on-surface placeholder:text-md-outline focus:border-amber-300 focus:outline-none"
                />
              )}
              <button
                type="submit"
                aria-label={
                  creatingSmartCollection ? 'Create smart collection' : 'Create collection'
                }
                className="flex h-8 w-8 items-center justify-center rounded-full bg-md-surface-high text-md-primary hover:bg-md-surface-highest"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        )}

        <main className="min-h-[65vh] pb-20">
          {!showDownloadsView &&
            !showFavouritesView &&
            !showHistoryView &&
            (isLoading || (showForYouView && isForYouLoading)) &&
            displayedPosts.length === 0 && (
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

          {!showDownloadsView &&
            !showFavouritesView &&
            !showHistoryView &&
            !showForYouView &&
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

          {showDownloadsView && displayedPosts.length === 0 && (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-20 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300">
                <Download className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="font-display mt-4 text-lg font-semibold text-md-on-surface">
                {offlineVaultPosts.length === 0
                  ? 'Your Downloads Vault is empty'
                  : 'No matching downloads'}
              </h1>
              <p className="mt-1.5 text-sm text-md-on-surface-variant">
                {offlineVaultPosts.length === 0
                  ? 'Tap the download icon on any image or video to save it here for instant offline browsing — even when hidden from your phone Gallery.'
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
                  onClick={() => setShowDownloadsView(false)}
                  className="rounded-full bg-md-primary px-5 py-2 text-sm font-semibold text-md-on-primary hover:bg-md-primary-hover"
                >
                  Browse posts
                </button>
              </div>
            </div>
          )}

          {showHistoryView && displayedPosts.length === 0 && (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-20 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-md-primary-container/40 text-md-primary">
                <History className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="font-display mt-4 text-lg font-semibold text-md-on-surface">
                {history.length === 0 ? 'No browsing history yet' : 'No matching history'}
              </h1>
              <p className="mt-1.5 text-sm text-md-on-surface-variant">
                Posts you open in fullscreen, Reels, or the Comic Reader appear here.
              </p>
            </div>
          )}

          {showForYouView && !isForYouLoading && displayedPosts.length === 0 && (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center px-6 py-20 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/20 text-amber-300">
                <Sparkles className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="font-display mt-4 text-lg font-semibold text-md-on-surface">
                Build your local For You feed
              </h1>
              <p className="mt-1.5 text-sm text-md-on-surface-variant">
                Favourite a few posts, follow artists/tags, or browse fullscreen — Kurobooru computes recommendations 100% locally on your device.
              </p>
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

          {!showDownloadsView &&
            !showFavouritesView &&
            !showHistoryView &&
            !showForYouView &&
            !showFollowingView &&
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
              {viewMode === 'gallery' || viewMode === 'reels' ? (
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
                  onOpenPoolReader={(source, poolId, postId) =>
                    setPoolReaderTarget({
                      kind: 'pool',
                      source,
                      poolId,
                      initialPostId: postId,
                    })
                  }
                  onPostImageFailed={
                    !showFavouritesView && !showDownloadsView
                      ? handlePostImageFailed
                      : undefined
                  }
                  onPrefetchTags={hydratePostTags}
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
                  onOpenPoolReader={(source, poolId, postId) =>
                    setPoolReaderTarget({
                      kind: 'pool',
                      source,
                      poolId,
                      initialPostId: postId,
                    })
                  }
                  downloadedIds={downloadedIds}
                  onToggleDownload={handleToggleDownload}
                  onPostImageFailed={
                    !showFavouritesView && !showDownloadsView
                      ? handlePostImageFailed
                      : undefined
                  }
                  onPrefetchTags={hydratePostTags}
                />
              )}

              {!showDownloadsView &&
                !showFavouritesView &&
                !showHistoryView &&
                !showForYouView &&
                !showFollowingView && (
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

      {viewMode === 'reels' && displayedPosts.length > 0 && (
        <ReelsView
          posts={displayedPosts}
          favouriteIds={favouriteIds}
          downloadedIds={downloadedIds}
          defaultVideoQuality={settings.videoQuality}
          hasMore={
            hasMore &&
            !showDownloadsView &&
            !showFavouritesView &&
            !showHistoryView &&
            !showForYouView &&
            !showFollowingView
          }
          isLoadingMore={isLoadingMore}
          highlightedTags={highlightedTags}
          collections={collections}
          getPostCollectionIds={(uid) =>
            favourites.find((f) => f.uid === uid)?.collectionIds || []
          }
          onTogglePostCollection={(uid, colId) =>
            setFavourites((prev) => toggleFavouriteCollection(prev, uid, colId))
          }
          onLoadMore={handleLoadMore}
          onToggleFavourite={handleToggleFavourite}
          onToggleDownload={handleToggleDownload}
          onTagClick={handleTagClick}
          onHydratePostTags={hydratePostTags}
          onQuickSearch={handleQuickSearch}
          onOpenLightbox={(idx) => {
            setViewMode(lastStandardViewMode);
            handleOpenLightbox(idx);
          }}
          onOpenPoolReader={(source, poolId, postId) =>
            setPoolReaderTarget({
              kind: 'pool',
              source,
              poolId,
              initialPostId: postId,
            })
          }
          onPostImageFailed={
            !showFavouritesView && !showDownloadsView
              ? handlePostImageFailed
              : undefined
          }
          onRecordView={handleRecordView}
          onExitReels={() => setViewMode(lastStandardViewMode)}
        />
      )}

      <LightboxModal
        posts={displayedPosts}
        activeIndex={lightboxIndex}
        favouriteIds={favouriteIds}
        defaultVideoQuality={settings.videoQuality}
        hasMore={
          hasMore &&
          !showDownloadsView &&
          !showFavouritesView &&
          !showHistoryView &&
          !showForYouView &&
          !showFollowingView
        }
        isLoadingMore={isLoadingMore}
        onLoadMore={handleLoadMore}
        onToggleFavourite={handleToggleFavourite}
        onClose={handleCloseLightbox}
        onNavigate={handleNavigateLightbox}
        onTagClick={handleTagClick}
        onHydratePostTags={hydratePostTags}
        onSearchQuery={handleQuickSearch}
        onOpenPoolReader={(source, poolId, postId) =>
          setPoolReaderTarget({
            kind: 'pool',
            source,
            poolId,
            initialPostId: postId,
          })
        }
        onOpenFamilyReader={(source, rootId, familyPosts, postId) =>
          setPoolReaderTarget({
            kind: 'family',
            source,
            rootId,
            initialPosts: familyPosts,
            initialPostId: postId,
          })
        }
        onRecordView={handleRecordView}
        siteAuth={settings.siteAuth}
        collections={collections}
        getPostCollectionIds={(uid) =>
          favourites.find((f) => f.uid === uid)?.collectionIds || []
        }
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
        downloadedIds={downloadedIds}
        onToggleDownload={handleToggleDownload}
        hideDownloadsFromGallery={settings.hideDownloadsFromGallery}
      />

      <PoolReaderModal
        target={poolReaderTarget}
        siteAuth={settings.siteAuth}
        favouriteIds={favouriteIds}
        downloadedIds={downloadedIds}
        defaultVideoQuality={settings.videoQuality}
        onToggleFavourite={handleToggleFavourite}
        onToggleDownload={handleToggleDownload}
        onRecordView={handleRecordView}
        onClose={() => setPoolReaderTarget(null)}
      />

      <TagActionMenu
        menu={tagMenu}
        siteAuth={settings.siteAuth}
        onSelectAction={handleTagMenuAction}
        onClose={() => setTagMenu(null)}
      />
    </div>
  );
}
