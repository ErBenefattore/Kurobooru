import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  Ban,
  Check,
  ChevronDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  History,
  KeyRound,
  Link2Off,
  Loader2,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AuthStatusResponse,
  BoardAuthMap,
  BoardSource,
  LinkCheckResult,
  MobileGridColumns,
  SiteCredentials,
  SourceFilter,
  TagCategory,
  TagSuggestion,
  TagSuggestionsResponse,
  VideoQualityPreference,
} from '../types/post';
import { APP_VERSION, type GithubReleaseUpdate } from '../utils/userData';
import { formatTagCount, normalizeTag } from '../utils/tagQuery';
import { LUSH_GREEN_SEED } from '../utils/m3Theme';
import { buildAuthHeaders, hasAnyCredentials } from '../utils/authHeader';
import {
  deduplicateFavourites,
  findDuplicateFavouriteGroups,
  type DuplicateFavouriteGroup,
} from '../utils/dedup';
import { MAX_FAVOURITES, type FavouritePost } from '../utils/favourites';
import { triggerHaptic } from '../utils/haptics';
import { isAndroidAppEnvironment } from '../android/androidApiShim';
import { PWAInstallButton } from './PWAInstallButton';

export type SettingsTab = 'general' | 'blacklist' | 'accounts';

export interface InAppUpdateState {
  active: boolean;
  percent: number;
  status: 'idle' | 'downloading' | 'installing' | 'permission_required' | 'error';
  message: string;
}

interface SettingsPageProps {
  settings: AppSettings;
  initialTab?: SettingsTab;
  detectedAndroidAccent: string | null;
  serverConfigured: Record<BoardSource, boolean>;
  onChange: (next: AppSettings) => void;
  onBack: () => void;
  onExportBackup?: () => void;
  onImportBackup?: (rawJson: string) => boolean;
  updateInfo?: GithubReleaseUpdate | null;
  isCheckingUpdates?: boolean;
  onCheckUpdates?: () => void;
  updateState?: InAppUpdateState;
  onStartInAppUpdate?: () => void;
  historyCount?: number;
  onOpenHistory?: () => void;
  onClearHistory?: () => void;
  downloadsCount?: number;
  onOpenDownloads?: () => void;
  favourites?: FavouritePost[];
  onReplaceFavourites?: (next: FavouritePost[]) => void;
}

const THEME_PRESETS: Array<{ label: string; hex: string }> = [
  { label: 'Lush Green', hex: LUSH_GREEN_SEED },
  { label: 'Emerald Moss', hex: '#1E8A56' },
  { label: 'Forest Fern', hex: '#4B9B4E' },
  { label: 'Jade Canopy', hex: '#1F9E89' },
  { label: 'Sage Olive', hex: '#6F9942' },
];

const BLACKLIST_SCOPES: Array<{ id: SourceFilter; label: string }> = [
  { id: 'all', label: 'Global (All)' },
  { id: 'danbooru', label: 'Danbooru' },
  { id: 'paheal', label: 'Paheal' },
  { id: 'rule34', label: 'Rule34' },
  { id: 'gelbooru', label: 'Gelbooru' },
  { id: 'tbib', label: 'TBIB' },
  { id: 'allthefallen', label: 'ATFBooru' },
  { id: 'rule34video', label: 'Rule34Video' },
];

interface AccountSiteConfig {
  id: BoardSource;
  name: string;
  domain: string;
  hint: string;
  mode: 'login_apikey' | 'userid_apikey' | 'login_token';
  supportsCookie?: boolean;
}

const ACCOUNT_SITES: AccountSiteConfig[] = [
  {
    id: 'danbooru',
    name: 'Danbooru',
    domain: 'danbooru.donmai.us',
    hint: 'Optional login + API key from Profile → API Key (raises tag search limit from 2 to 6).',
    mode: 'login_apikey',
  },
  {
    id: 'rule34',
    name: 'Rule34',
    domain: 'rule34.xxx',
    hint: 'Free from Account → Options → API Access Credentials. You can also paste &api_key=...&user_id=... directly.',
    mode: 'userid_apikey',
  },
  {
    id: 'gelbooru',
    name: 'Gelbooru',
    domain: 'gelbooru.com',
    hint: 'Free from My Account → Options → API Access Credentials. Supports pasting &api_key=...&user_id=... directly.',
    mode: 'userid_apikey',
  },
  {
    id: 'tbib',
    name: 'TBIB',
    domain: 'tbib.org',
    hint: 'Optional User ID + API Key (from My Account → Options) or browser session cookie to unlock restricted TBIB posts.',
    mode: 'userid_apikey',
    supportsCookie: true,
  },
  {
    id: 'allthefallen',
    name: 'ATFBooru',
    domain: 'booru.allthefallen.moe',
    hint: 'ATFBooru puts a browser Verification gate in front of its API — enter your Username + API Key, then tap "Verify in browser" (on Android) or paste your browser Cookie.',
    mode: 'login_apikey',
    supportsCookie: true,
  },
  {
    id: 'paheal',
    name: 'Paheal',
    domain: 'rule34.paheal.net',
    hint: 'Optional username and session/auth token cookie for authenticated Paheal requests.',
    mode: 'login_token',
  },
  {
    id: 'rule34video',
    name: 'Rule34Video',
    domain: 'rule34video.com',
    hint: 'Optional account username and session/auth token cookie for rule34video.com.',
    mode: 'login_token',
  },
];

const CATEGORY_DOT: Record<TagCategory, string> = {
  artist: 'bg-sky-400',
  copyright: 'bg-violet-400',
  character: 'bg-emerald-400',
  general: 'bg-md-outline',
  meta: 'bg-amber-300/80',
};

interface SettingsSwitchRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}

function SettingsSwitchRow({
  id,
  label,
  description,
  checked,
  onToggle,
}: SettingsSwitchRowProps) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold text-md-on-surface">{label}</p>
        <p className="mt-1 text-sm leading-relaxed text-md-on-surface-variant">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        data-testid={`setting-switch-${id}`}
        aria-checked={checked}
        aria-label={label}
        onClick={onToggle}
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary ${
          checked
            ? 'border-md-primary bg-md-primary'
            : 'border-md-outline bg-md-surface-lowest'
        }`}
      >
        <span
          className={`inline-block rounded-full transition-all ${
            checked
              ? 'h-5 w-5 translate-x-5 bg-md-on-primary'
              : 'h-4 w-4 translate-x-0.5 bg-md-on-surface'
          }`}
        />
      </button>
    </div>
  );
}

function normalizePastedPair(creds: SiteCredentials): SiteCredentials {
  const next = { ...creds };
  const tryExtract = (raw?: string) => {
    if (!raw || (!raw.includes('=') && !raw.includes('&'))) return;
    const params = new URLSearchParams(raw.trim().replace(/^[?&]+/, ''));
    const k = params.get('api_key') || params.get('apikey');
    const u = params.get('user_id') || params.get('userid');
    if (k) next.apiKey = k.trim();
    if (u) next.userId = u.trim();
  };
  tryExtract(next.apiKey);
  tryExtract(next.userId);
  return {
    username: next.username?.trim() || undefined,
    userId: next.userId?.trim() || undefined,
    apiKey: next.apiKey?.trim() || undefined,
    authToken: next.authToken?.trim() || undefined,
  };
}

export function SettingsPage({
  settings,
  initialTab = 'general',
  detectedAndroidAccent,
  serverConfigured,
  onChange,
  onBack,
  onExportBackup,
  onImportBackup,
  updateInfo = null,
  isCheckingUpdates = false,
  onCheckUpdates,
  updateState,
  onStartInAppUpdate,
  historyCount = 0,
  onOpenHistory,
  onClearHistory,
  downloadsCount = 0,
  onOpenDownloads,
  favourites = [],
  onReplaceFavourites,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [blacklistScope, setBlacklistScope] = useState<SourceFilter>('all');
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [cacheClearedToast, setCacheClearedToast] = useState(false);
  const [historyClearedToast, setHistoryClearedToast] = useState(false);

  // Dead-link & Duplicate Favourites Cleaner state
  const [dupGroups, setDupGroups] = useState<DuplicateFavouriteGroup[] | null>(null);
  const [cleanerMessage, setCleanerMessage] = useState<string | null>(null);
  const [isScanningDead, setIsScanningDead] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ checked: number; total: number }>({
    checked: 0,
    total: 0,
  });
  const [deadFavs, setDeadFavs] = useState<FavouritePost[] | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  const handleScanDuplicates = () => {
    const groups = findDuplicateFavouriteGroups(favourites);
    setDupGroups(groups);
    const totalDups = groups.reduce((acc, g) => acc + g.duplicates.length, 0);
    setCleanerMessage(
      totalDups === 0
        ? 'No duplicate favourites found.'
        : `Found ${totalDups} duplicate${totalDups === 1 ? '' : 's'} across ${groups.length} group${groups.length === 1 ? '' : 's'}.`
    );
  };

  const handleCleanDuplicates = () => {
    if (!onReplaceFavourites) return;
    const { cleaned, removedCount } = deduplicateFavourites(favourites);
    onReplaceFavourites(cleaned);
    setDupGroups([]);
    setCleanerMessage(
      removedCount > 0
        ? `Merged & removed ${removedCount} duplicate favourite${removedCount === 1 ? '' : 's'} (collections preserved).`
        : 'No duplicates to remove.'
    );
  };

  const handleScanDeadLinks = async () => {
    if (isScanningDead) {
      scanAbortRef.current?.abort();
      setIsScanningDead(false);
      return;
    }
    if (favourites.length === 0) {
      setDeadFavs([]);
      setCleanerMessage('No favourites to scan.');
      return;
    }

    const controller = new AbortController();
    scanAbortRef.current = controller;
    setIsScanningDead(true);
    setDeadFavs(null);
    setCleanerMessage(null);
    setScanProgress({ checked: 0, total: favourites.length });

    const foundDead: FavouritePost[] = [];
    const BATCH_SIZE = 20;
    let checked = 0;
    let unknownCount = 0;

    try {
      for (let i = 0; i < favourites.length; i += BATCH_SIZE) {
        if (controller.signal.aborted) break;
        const batch = favourites.slice(i, i + BATCH_SIZE);
        const res = await fetch('/api/check-links', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildAuthHeaders(settings.siteAuth),
          },
          body: JSON.stringify({
            items: batch.map((f) => ({
              uid: f.uid,
              source: f.source,
              id: f.id,
              postUrl: f.postUrl,
            })),
          }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { results?: LinkCheckResult[] };
          const map = new Map((data.results || []).map((r) => [r.uid, r]));
          for (const fav of batch) {
            const r = map.get(fav.uid);
            if (r?.status === 'dead') {
              foundDead.push(fav);
            } else if (!r || r.status === 'unknown') {
              unknownCount++;
            }
          }
        } else {
          unknownCount += batch.length;
        }
        checked += batch.length;
        setScanProgress({ checked, total: favourites.length });
      }
      if (!controller.signal.aborted) {
        setDeadFavs(foundDead);
        setCleanerMessage(
          foundDead.length === 0
            ? `Scan complete — all reachable favourites are alive${unknownCount > 0 ? ` (${unknownCount} skipped due to board rate limit / auth)` : ''}.`
            : `Found ${foundDead.length} dead/deleted favourite${foundDead.length === 1 ? '' : 's'}${unknownCount > 0 ? ` (${unknownCount} skipped)` : ''}.`
        );
      }
    } catch {
      if (!controller.signal.aborted) {
        setCleanerMessage('Dead-link scan interrupted.');
      }
    } finally {
      setIsScanningDead(false);
    }
  };

  const handleRemoveDeadFavs = () => {
    if (!onReplaceFavourites || !deadFavs || deadFavs.length === 0) return;
    const deadUids = new Set(deadFavs.map((d) => d.uid));
    const next = favourites.filter((f) => !deadUids.has(f.uid));
    onReplaceFavourites(next);
    const removed = favourites.length - next.length;
    setDeadFavs([]);
    setCleanerMessage(`Removed ${removed} dead favourite${removed === 1 ? '' : 's'}.`);
  };

  useEffect(() => {
    window.__kurobooruOnCacheSize = (bytes: number) => {
      setCacheBytes(bytes);
    };
    window.KurobooruNative?.requestCacheSize?.();
    return () => {
      delete window.__kurobooruOnCacheSize;
    };
  }, []);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);
  const [pinDraft, setPinDraft] = useState(settings.appLockPin || '');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Blacklist live autocomplete state (uses the exact same /api/tags endpoint as main search)
  const [blInput, setBlInput] = useState('');
  const [blFocused, setBlFocused] = useState(false);
  const [blSuggestions, setBlSuggestions] = useState<TagSuggestion[]>([]);
  const [blLoading, setBlLoading] = useState(false);
  const [blHighlightIdx, setBlHighlightIdx] = useState(-1);
  const blWrapRef = useRef<HTMLDivElement | null>(null);

  // Per-site account draft state
  const [authDrafts, setAuthDrafts] = useState<
    Record<BoardSource, SiteCredentials>
  >(() => ({
    danbooru: { ...(settings.siteAuth.danbooru || {}) },
    rule34: { ...(settings.siteAuth.rule34 || {}) },
    gelbooru: { ...(settings.siteAuth.gelbooru || {}) },
    paheal: { ...(settings.siteAuth.paheal || {}) },
    tbib: { ...(settings.siteAuth.tbib || {}) },
    allthefallen: { ...(settings.siteAuth.allthefallen || {}) },
    rule34video: { ...(settings.siteAuth.rule34video || {}) },
  }));
  const [revealedSecrets, setRevealedSecrets] = useState<
    Partial<Record<BoardSource, boolean>>
  >({});
  const [savedToastSite, setSavedToastSite] = useState<BoardSource | null>(
    null
  );

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Receive verified cookies back from the Android in-app verification WebView dialog
  useEffect(() => {
    const handler = (rawSiteId: string, rawCookie: string) => {
      const siteId = rawSiteId as BoardSource;
      const cookie = (rawCookie || '').trim();
      if (!cookie) return;
      setAuthDrafts((prev) => {
        const merged: SiteCredentials = {
          ...(prev[siteId] || {}),
          authToken: cookie,
        };
        const nextSiteAuth: BoardAuthMap = {
          ...settings.siteAuth,
          [siteId]: merged,
        };
        onChange({
          ...settings,
          siteAuth: nextSiteAuth,
        });
        return {
          ...prev,
          [siteId]: merged,
        };
      });
      setSavedToastSite(siteId);
      window.setTimeout(() => {
        setSavedToastSite((curr) => (curr === siteId ? null : curr));
      }, 2200);
    };
    window.__kurobooruOnSiteVerified = handler;
    return () => {
      if (window.__kurobooruOnSiteVerified === handler) {
        delete window.__kurobooruOnSiteVerified;
      }
    };
  }, [settings, onChange]);

  // Clear autocomplete when scope changes
  useEffect(() => {
    setBlSuggestions([]);
    setBlHighlightIdx(-1);
  }, [blacklistScope]);

  const blLookup = blInput.trim();
  const showBlDropdown =
    blFocused && blLookup.length >= 1 && (blLoading || blSuggestions.length > 0);

  useEffect(() => {
    if (!blFocused || blLookup.length < 1) {
      setBlSuggestions([]);
      setBlLoading(false);
      setBlHighlightIdx(-1);
      return;
    }

    const controller = new AbortController();
    setBlLoading(true);

    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          q: blLookup,
          source: blacklistScope,
        });
        const res = await fetch(`/api/tags?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          setBlSuggestions([]);
          return;
        }
        const data = (await res.json()) as TagSuggestionsResponse;
        if (!controller.signal.aborted) {
          setBlSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
          setBlHighlightIdx(-1);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setBlSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setBlLoading(false);
        }
      }
    }, 140);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [blLookup, blacklistScope, blFocused]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (blWrapRef.current && !blWrapRef.current.contains(e.target as Node)) {
        setBlFocused(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const currentScopeTags =
    blacklistScope === 'all'
      ? settings.globalBlacklist
      : settings.siteBlacklists[blacklistScope] || [];

  const totalBlockedCount =
    settings.globalBlacklist.length +
    Object.values(settings.siteBlacklists).reduce(
      (sum, arr) => sum + arr.length,
      0
    );

  const addTagsToScope = (rawTags: string[]) => {
    const cleaned = rawTags.map((t) => normalizeTag(t)).filter(Boolean);
    if (cleaned.length === 0) return;

    const existingLower = new Set(
      currentScopeTags.map((t) => t.toLowerCase())
    );
    const merged = [...currentScopeTags];
    for (const tag of cleaned) {
      const key = tag.toLowerCase();
      if (!existingLower.has(key)) {
        existingLower.add(key);
        merged.push(tag);
      }
    }

    if (blacklistScope === 'all') {
      onChange({
        ...settings,
        blacklistEnabled: true,
        globalBlacklist: merged,
      });
    } else {
      onChange({
        ...settings,
        blacklistEnabled: true,
        siteBlacklists: {
          ...settings.siteBlacklists,
          [blacklistScope]: merged,
        },
      });
    }

    setBlInput('');
    setBlSuggestions([]);
    setBlHighlightIdx(-1);
  };

  const removeTagFromScope = (tagToRemove: string) => {
    const key = tagToRemove.toLowerCase();
    const nextList = currentScopeTags.filter((t) => t.toLowerCase() !== key);

    if (blacklistScope === 'all') {
      onChange({
        ...settings,
        globalBlacklist: nextList,
      });
    } else {
      onChange({
        ...settings,
        siteBlacklists: {
          ...settings.siteBlacklists,
          [blacklistScope]: nextList,
        },
      });
    }
  };

  const clearCurrentScope = () => {
    if (blacklistScope === 'all') {
      onChange({ ...settings, globalBlacklist: [] });
    } else {
      onChange({
        ...settings,
        siteBlacklists: {
          ...settings.siteBlacklists,
          [blacklistScope]: [],
        },
      });
    }
  };

  const handleBlacklistSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (
      showBlDropdown &&
      blHighlightIdx >= 0 &&
      blSuggestions[blHighlightIdx]
    ) {
      addTagsToScope([blSuggestions[blHighlightIdx].tag]);
      return;
    }
    const parts = blInput.includes(',')
      ? blInput.split(',')
      : [blInput];
    addTagsToScope(parts);
  };

  const handleBlKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!showBlDropdown || blSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setBlHighlightIdx((prev) =>
        prev < blSuggestions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setBlHighlightIdx((prev) =>
        prev > 0 ? prev - 1 : blSuggestions.length - 1
      );
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setBlFocused(false);
    }
  };

  const handleSaveSiteAuth = (siteId: BoardSource) => {
    const normalized = normalizePastedPair(authDrafts[siteId] || {});
    setAuthDrafts((prev) => ({ ...prev, [siteId]: normalized }));
    const nextAuth = { ...settings.siteAuth };
    if (hasAnyCredentials(normalized)) {
      nextAuth[siteId] = normalized;
    } else {
      delete nextAuth[siteId];
    }
    onChange({
      ...settings,
      siteAuth: nextAuth,
    });
    setSavedToastSite(siteId);
    window.setTimeout(() => {
      setSavedToastSite((cur) => (cur === siteId ? null : cur));
    }, 1800);
  };

  const handleClearSiteAuth = (siteId: BoardSource) => {
    setAuthDrafts((prev) => ({ ...prev, [siteId]: {} }));
    const nextAuth = { ...settings.siteAuth };
    delete nextAuth[siteId];
    onChange({
      ...settings,
      siteAuth: nextAuth,
    });
  };

  const activeSeedUpper = settings.themeSeed.toUpperCase();
  const blockCountLabel =
    totalBlockedCount === 0
      ? 'None'
      : `${totalBlockedCount} tag${totalBlockedCount === 1 ? '' : 's'}`;

  const configuredAccountsCount = ACCOUNT_SITES.filter(
    (s) => hasAnyCredentials(settings.siteAuth[s.id]) || serverConfigured[s.id]
  ).length;

  return (
    <div
      data-testid="settings-page"
      className="min-h-screen overflow-x-clip bg-md-surface text-md-on-surface"
    >
      {/* Top Bar */}
      <header
        className={`sticky top-0 z-30 border-b border-md-outline-variant/40 bg-md-surface/94 backdrop-blur-md ${
          isAndroidAppEnvironment() ? '' : 'pt-[env(safe-area-inset-top)]'
        }`}
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-2.5 px-3 pt-2.5 pb-3 sm:gap-3 sm:px-6 sm:pt-3">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              data-testid="settings-back-button"
              onClick={onBack}
              aria-label="Back to browser"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <h1 className="font-display text-xl font-bold tracking-tight text-md-on-surface sm:text-2xl">
              Settings
            </h1>
          </div>

          {/* Clean Material 3 Segmented Navigation Tabs */}
          <div
            role="tablist"
            aria-label="Settings sections"
            className="grid grid-cols-3 gap-1 rounded-full border border-md-outline-variant/55 bg-md-surface-low p-1"
          >
            <button
              type="button"
              role="tab"
              data-testid="settings-tab-general"
              aria-selected={activeTab === 'general'}
              onClick={() => setActiveTab('general')}
              className={`inline-flex h-9 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-md-primary sm:gap-1.5 sm:text-xs ${
                activeTab === 'general'
                  ? 'bg-md-primary-container text-md-on-primary-container'
                  : 'text-md-on-surface-variant hover:text-md-on-surface'
              }`}
            >
              <SlidersHorizontal
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">General</span>
            </button>

            <button
              type="button"
              role="tab"
              data-testid="settings-tab-blacklist"
              aria-selected={activeTab === 'blacklist'}
              onClick={() => setActiveTab('blacklist')}
              className={`inline-flex h-9 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-md-primary sm:gap-1.5 sm:text-xs ${
                activeTab === 'blacklist'
                  ? 'bg-md-primary-container text-md-on-primary-container'
                  : 'text-md-on-surface-variant hover:text-md-on-surface'
              }`}
            >
              <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Blacklist</span>
              {totalBlockedCount > 0 && (
                <span className="shrink-0 rounded-full bg-black/25 px-1.5 font-mono text-[10px] tabular-nums">
                  {totalBlockedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              data-testid="settings-tab-accounts"
              aria-selected={activeTab === 'accounts'}
              onClick={() => setActiveTab('accounts')}
              className={`inline-flex h-9 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-md-primary sm:gap-1.5 sm:text-xs ${
                activeTab === 'accounts'
                  ? 'bg-md-primary-container text-md-on-primary-container'
                  : 'text-md-on-surface-variant hover:text-md-on-surface'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Accounts</span>
              {configuredAccountsCount > 0 && (
                <span className="shrink-0 rounded-full bg-black/25 px-1.5 font-mono text-[10px] tabular-nums">
                  {configuredAccountsCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-5 px-3 py-5 pb-24 sm:space-y-6 sm:px-6 sm:py-6">
        {/* ── TAB 1: GENERAL (Reference Image 1 Layout) ── */}
        {activeTab === 'general' && (
          <>
            <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low px-5 py-2 sm:px-6">
              <div className="divide-y divide-md-outline-variant/35">
                <SettingsSwitchRow
                  id="block-ai"
                  label="Block AI posts"
                  description="Hide posts that are tagged as AI generated"
                  checked={settings.blockAiPosts}
                  onToggle={() =>
                    onChange({
                      ...settings,
                      blockAiPosts: !settings.blockAiPosts,
                    })
                  }
                />

                <SettingsSwitchRow
                  id="dedup-cross-board"
                  label="Cross-Board Deduplication"
                  description="Collapse duplicate posts (matched by MD5) across boards in All Sites, keeping the highest resolution copy and linking mirrors."
                  checked={settings.deduplicateCrossBoard}
                  onToggle={() =>
                    onChange({
                      ...settings,
                      deduplicateCrossBoard: !settings.deduplicateCrossBoard,
                    })
                  }
                />

                {/* Per-category content rating toggles */}
                <div className="py-4">
                  <div className="mb-3">
                    <p className="text-[15px] font-semibold text-md-on-surface">
                      Content ratings
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-md-on-surface-variant">
                      Toggle which rating categories to show across boorus
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(
                      [
                        {
                          key: 'general',
                          label: 'General / Safe',
                          activeClass:
                            'border-emerald-400/60 bg-emerald-500/18 text-emerald-200',
                          dotClass: 'bg-emerald-400',
                        },
                        {
                          key: 'sensitive',
                          label: 'Sensitive',
                          activeClass:
                            'border-sky-400/60 bg-sky-500/18 text-sky-200',
                          dotClass: 'bg-sky-400',
                        },
                        {
                          key: 'questionable',
                          label: 'Questionable',
                          activeClass:
                            'border-amber-400/60 bg-amber-500/18 text-amber-200',
                          dotClass: 'bg-amber-400',
                        },
                        {
                          key: 'explicit',
                          label: 'Explicit',
                          activeClass:
                            'border-rose-400/60 bg-rose-500/18 text-rose-200',
                          dotClass: 'bg-rose-400',
                        },
                      ] as const
                    ).map((item) => {
                      const enabled = settings.ratingFilter[item.key];
                      const activeCount = Object.values(
                        settings.ratingFilter
                      ).filter(Boolean).length;
                      const isLastActive = enabled && activeCount <= 1;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          disabled={isLastActive}
                          onClick={() => {
                            if (isLastActive) return;
                            onChange({
                              ...settings,
                              ratingFilter: {
                                ...settings.ratingFilter,
                                [item.key]: !enabled,
                              },
                            });
                          }}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                            enabled
                              ? item.activeClass
                              : 'border-md-outline-variant/45 bg-md-surface-container/60 text-md-outline hover:border-md-outline-variant hover:text-md-on-surface-variant'
                          } ${isLastActive ? 'opacity-80 cursor-not-allowed' : ''}`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                enabled ? item.dotClass : 'bg-md-outline/40'
                              }`}
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.label}</span>
                          </span>
                          <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider">
                            {enabled ? 'On' : 'Off'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Tag block list row matching Reference Image 1 -> jumps to Blacklist tab */}
                <div className="flex items-center justify-between gap-6 py-4">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-md-on-surface">
                      Tag block list
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-md-on-surface-variant">
                      Automatically block posts that contain any tags that you
                      don&apos;t want to see
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid="tag-blocklist-toggle"
                    onClick={() => setActiveTab('blacklist')}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-md-outline-variant bg-md-surface-container px-3.5 text-sm font-medium text-md-on-surface hover:border-md-primary/60 hover:bg-md-surface-high focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                  >
                    <span>{blockCountLabel}</span>
                    <ChevronDown
                      className="h-4 w-4 text-md-on-surface-variant"
                      aria-hidden="true"
                    />
                  </button>
                </div>

                <SettingsSwitchRow
                  id="full-size-images"
                  label="Full size images"
                  description="Display the highest-resolution image available on posts, even though it may consume more data and memory"
                  checked={settings.fullSizeImages}
                  onToggle={() =>
                    onChange({
                      ...settings,
                      fullSizeImages: !settings.fullSizeImages,
                    })
                  }
                />

                <SettingsSwitchRow
                  id="autoplay-gifs"
                  label="Autoplay GIFs"
                  description="Automatically play animated GIFs without requiring a click"
                  checked={settings.autoplayGifs}
                  onToggle={() =>
                    onChange({
                      ...settings,
                      autoplayGifs: !settings.autoplayGifs,
                    })
                  }
                />

                <div className="flex items-center justify-between gap-6 py-4">
                  <div className="min-w-0">
                    <label
                      htmlFor="default-video-quality"
                      className="text-[15px] font-semibold text-md-on-surface"
                    >
                      Default video quality
                    </label>
                    <p className="mt-1 text-sm leading-relaxed text-md-on-surface-variant">
                      Preferred stream resolution when opening videos. Defaults
                      to the highest quality available.
                    </p>
                  </div>

                  <select
                    id="default-video-quality"
                    data-testid="default-video-quality-select"
                    value={settings.videoQuality}
                    onChange={(e) =>
                      onChange({
                        ...settings,
                        videoQuality: e.target.value as VideoQualityPreference,
                      })
                    }
                    className="h-9 shrink-0 cursor-pointer rounded-xl border border-md-outline-variant bg-md-surface-container px-3 text-sm font-medium text-md-on-surface hover:border-md-primary/60 hover:bg-md-surface-high focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                  >
                    <option value="max">Max (Highest)</option>
                    <option value="2160p">2160p (4K)</option>
                    <option value="1440p">1440p</option>
                    <option value="1080p">1080p</option>
                    <option value="720p">720p</option>
                    <option value="480p">480p</option>
                    <option value="360p">360p</option>
                  </select>
                </div>

                <div className="py-4">
                  <div className="flex items-center justify-between gap-6">
                    <div className="min-w-0">
                      <label
                        htmlFor="haptic-feedback"
                        className="block cursor-pointer text-[15px] font-semibold text-md-on-surface"
                      >
                        Haptic feedback
                      </label>
                      <p className="mt-1 text-sm leading-relaxed text-md-on-surface-variant">
                        Short, firm Gboard-style vibration on taps and controls
                      </p>
                    </div>
                    <button
                      id="haptic-feedback"
                      type="button"
                      role="switch"
                      aria-checked={settings.hapticEnabled}
                      onClick={() => {
                        const nextEnabled = !settings.hapticEnabled;
                        onChange({
                          ...settings,
                          hapticEnabled: nextEnabled,
                        });
                        if (nextEnabled) {
                          triggerHaptic('toggle', settings.hapticStrength);
                        }
                      }}
                      className={`relative inline-flex h-8 w-[52px] shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary ${
                        settings.hapticEnabled
                          ? 'border-md-primary bg-md-primary'
                          : 'border-md-outline bg-md-surface-high'
                      }`}
                    >
                      <span
                        className={`inline-block rounded-full transition-all ${
                          settings.hapticEnabled
                            ? 'h-5 w-5 translate-x-[23px] bg-md-on-primary shadow-sm'
                            : 'h-4 w-4 translate-x-1 bg-md-outline'
                        }`}
                      />
                    </button>
                  </div>

                  {settings.hapticEnabled && (
                    <div className="mt-3.5 space-y-2.5 rounded-2xl border border-md-outline-variant/40 bg-md-surface-container/60 px-3.5 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="haptic-strength-slider"
                          className="text-xs font-medium text-md-on-surface-variant"
                        >
                          Vibration strength
                        </label>
                        <div className="flex items-center gap-1.5">
                          {(
                            [
                              { label: 'Light', value: 25 },
                              { label: 'Firm', value: 55 },
                              { label: 'Strong', value: 90 },
                            ] as const
                          ).map((preset) => {
                            const active =
                              Math.abs(settings.hapticStrength - preset.value) <=
                              8;
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                data-no-haptic="true"
                                onClick={() => {
                                  onChange({
                                    ...settings,
                                    hapticStrength: preset.value,
                                  });
                                  triggerHaptic('tap', preset.value);
                                }}
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                  active
                                    ? 'bg-md-primary-container text-md-on-primary-container'
                                    : 'bg-md-surface-high text-md-on-surface-variant hover:text-md-on-surface'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                          <span className="ml-1 min-w-[34px] text-right font-mono text-[11px] tabular-nums text-md-on-surface">
                            {settings.hapticStrength}%
                          </span>
                        </div>
                      </div>
                      <input
                        id="haptic-strength-slider"
                        data-testid="haptic-strength-slider"
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        value={settings.hapticStrength}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          onChange({
                            ...settings,
                            hapticStrength: nextVal,
                          });
                          triggerHaptic('tap', nextVal);
                        }}
                        className="h-1.5 w-full cursor-pointer accent-md-primary"
                      />
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Material 3 Theme & Android Dynamic Color Sync */}
            <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low px-5 py-4 sm:px-6">
              <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-md-primary">
                <Palette className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Material 3 Theme Color</span>
              </div>

              <SettingsSwitchRow
                id="android-color-sync"
                label="Sync with Android Material 3 color"
                description={
                  detectedAndroidAccent
                    ? `Synced with your device accent (${detectedAndroidAccent}).`
                    : 'Automatically adapts on Android devices; uses Lush Green everywhere else.'
                }
                checked={settings.syncAndroidColor}
                onToggle={() =>
                  onChange({
                    ...settings,
                    syncAndroidColor: !settings.syncAndroidColor,
                  })
                }
              />

              <div className="border-t border-md-outline-variant/35 pt-4">
                <div className="mb-3 flex items-center justify-between text-xs text-md-on-surface-variant">
                  <span className="flex items-center gap-1.5">
                    <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Theme palette</span>
                  </span>
                  <span className="font-mono text-[11px] uppercase text-md-primary">
                    {settings.syncAndroidColor && detectedAndroidAccent
                      ? `Device ${detectedAndroidAccent}`
                      : activeSeedUpper}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {THEME_PRESETS.map((preset) => {
                    const isSelected =
                      (!settings.syncAndroidColor || !detectedAndroidAccent) &&
                      activeSeedUpper === preset.hex.toUpperCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() =>
                          onChange({
                            ...settings,
                            syncAndroidColor: false,
                            themeSeed: preset.hex,
                          })
                        }
                        aria-label={`Use ${preset.label} theme`}
                        aria-pressed={isSelected}
                        className={`inline-flex h-9 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-all focus-visible:outline-2 focus-visible:outline-md-primary ${
                          isSelected
                            ? 'border-md-primary bg-md-primary-container text-md-on-primary-container'
                            : 'border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:border-md-primary/60 hover:text-md-on-surface'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: preset.hex }}
                          className="inline-flex h-4 w-4 items-center justify-center rounded-full ring-1 ring-white/25"
                        >
                          {isSelected && (
                            <Check className="h-2.5 w-2.5 text-white" />
                          )}
                        </span>
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}

                  <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-md-outline-variant/60 bg-md-surface-container px-3 text-xs font-medium text-md-on-surface-variant hover:border-md-primary/60 hover:text-md-on-surface">
                    <input
                      type="color"
                      aria-label="Pick custom Material 3 theme color"
                      value={settings.themeSeed}
                      onChange={(e) =>
                        onChange({
                          ...settings,
                          syncAndroidColor: false,
                          themeSeed: e.target.value.toUpperCase(),
                        })
                      }
                      className="h-4 w-4 cursor-pointer rounded-full border-0 bg-transparent p-0"
                    />
                    <span>Custom</span>
                  </label>
                </div>
              </div>
            </section>

            {/* Install as Phone App (PWA) - hidden on native Android app */}
            {!isAndroidAppEnvironment() && (
              <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low px-5 py-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-md-primary">
                      <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Phone App (PWA)</span>
                    </div>
                    <p className="mt-1.5 text-[15px] font-semibold text-md-on-surface">
                      Install Kurobooru on your phone
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-md-on-surface-variant">
                      Add Kurobooru to your Android or iPhone home screen for a
                      full-screen native app feel without browser toolbars.
                    </p>
                  </div>
                  <PWAInstallButton variant="button" />
                </div>
              </section>
            )}

            {/* Mobile Grid Density */}
            <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low p-6">
              <div>
                <h2 className="font-display text-lg font-semibold text-md-on-surface">
                  Mobile Gallery Columns
                </h2>
                <p className="mt-1 text-sm text-md-on-surface-variant">
                  Choose how many columns to show in Gallery view on mobile screens.
                </p>
              </div>
              <div className="mt-4 grid w-full grid-cols-3 gap-2.5">
                {(
                  [
                    { cols: 1, title: '1 Col', sub: 'Large' },
                    { cols: 2, title: '2 Cols', sub: 'Balanced' },
                    { cols: 3, title: '3 Cols', sub: 'Compact' },
                  ] as Array<{ cols: MobileGridColumns; title: string; sub: string }>
                ).map(({ cols, title, sub }) => {
                  const selected = settings.mobileColumns === cols;
                  return (
                    <button
                      key={cols}
                      type="button"
                      onClick={() => onChange({ ...settings, mobileColumns: cols })}
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-3 py-3 transition-all ${
                        selected
                          ? 'border-md-primary bg-md-primary-container text-md-on-primary-container shadow-sm'
                          : 'border-md-outline-variant/50 bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-high'
                      }`}
                    >
                      <span className="flex h-4 items-center gap-1" aria-hidden="true">
                        {Array.from({ length: cols }).map((_, idx) => (
                          <span
                            key={idx}
                            className={`h-3.5 rounded-sm ${
                              cols === 1 ? 'w-5' : cols === 2 ? 'w-2.5' : 'w-1.5'
                            } ${
                              selected ? 'bg-md-on-primary-container' : 'bg-md-outline'
                            }`}
                          />
                        ))}
                      </span>
                      <span className="text-xs font-semibold">{title}</span>
                      <span className="text-[10px] opacity-80">{sub}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Browsing History & Seen Posts */}
            <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low p-6">
              <div className="flex items-center gap-2.5">
                <History className="h-5 w-5 text-md-primary" aria-hidden="true" />
                <h2 className="font-display text-lg font-semibold text-md-on-surface">
                  Browsing History &amp; Seen Posts
                </h2>
              </div>
              <div className="mt-2 divide-y divide-md-outline-variant/35">
                <SettingsSwitchRow
                  id="record-history"
                  label="Record Browsing History"
                  description="Remember posts you open in fullscreen, Reels, or the Comic Reader (also powers local For You suggestions)."
                  checked={settings.recordHistory}
                  onToggle={() =>
                    onChange({
                      ...settings,
                      recordHistory: !settings.recordHistory,
                    })
                  }
                />
                <SettingsSwitchRow
                  id="hide-seen-posts"
                  label="Hide Seen Posts"
                  description="Automatically hide posts you have already viewed from browse, Following, and For You feeds."
                  checked={settings.hideSeenPosts}
                  onToggle={() =>
                    onChange({
                      ...settings,
                      hideSeenPosts: !settings.hideSeenPosts,
                    })
                  }
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                {onOpenHistory && (
                  <button
                    type="button"
                    onClick={onOpenHistory}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-md-primary-container px-4 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container-hover"
                  >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>View History ({historyCount})</span>
                  </button>
                )}
                {onClearHistory && historyCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearHistory();
                      setHistoryClearedToast(true);
                      window.setTimeout(() => setHistoryClearedToast(false), 2000);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-md-outline-variant bg-md-surface-container px-4 text-xs font-semibold text-md-on-surface hover:bg-md-error-container hover:text-md-on-error-container"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{historyClearedToast ? 'History Cleared' : 'Clear History'}</span>
                  </button>
                )}
              </div>
            </section>

            {/* Privacy & Security */}
            <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low p-6">
              <div className="flex items-center gap-2.5">
                <Shield className="h-5 w-5 text-md-primary" aria-hidden="true" />
                <h2 className="font-display text-lg font-semibold text-md-on-surface">
                  Privacy &amp; Security
                </h2>
              </div>
              <div className="mt-2 divide-y divide-md-outline-variant/35">
                <SettingsSwitchRow
                  id="privacy-mode"
                  label="Privacy Mode (Hide in Recents)"
                  description="Blanks the app preview in Android Recents and blocks screenshots."
                  checked={settings.privacyMode}
                  onToggle={() =>
                    onChange({ ...settings, privacyMode: !settings.privacyMode })
                  }
                />
                <SettingsSwitchRow
                  id="hide-from-gallery"
                  label="Hide Downloads from Gallery"
                  description="Save downloaded images and videos to a private .nomedia folder so they stay hidden from your phone's Gallery and Photos apps."
                  checked={settings.hideDownloadsFromGallery}
                  onToggle={() =>
                    onChange({
                      ...settings,
                      hideDownloadsFromGallery: !settings.hideDownloadsFromGallery,
                    })
                  }
                />
                {onOpenDownloads && (
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold text-md-on-surface">
                        Offline Downloads Vault
                      </p>
                      <p className="mt-0.5 text-xs text-md-on-surface-variant">
                        Browse and play all saved public and private media directly offline inside Kurobooru.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenDownloads}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-md-primary-container px-4 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container-hover"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Open Vault{downloadsCount > 0 ? ` (${downloadsCount})` : ''}</span>
                    </button>
                  </div>
                )}
                <div className="py-4">
                  <div className="flex items-center justify-between gap-6">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-[15px] font-semibold text-md-on-surface">
                        <Lock className="h-4 w-4 text-md-primary" aria-hidden="true" />
                        <span>App Lock (PIN / Biometrics)</span>
                      </p>
                      <p className="mt-1 text-sm leading-relaxed text-md-on-surface-variant">
                        Require a 4–6 digit PIN (or device biometrics on Android) when opening Kurobooru.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.appLockEnabled}
                      onClick={() => {
                        if (!settings.appLockEnabled && pinDraft.length < 4) {
                          return;
                        }
                        onChange({
                          ...settings,
                          appLockEnabled: !settings.appLockEnabled,
                          appLockPin: pinDraft || settings.appLockPin,
                        });
                      }}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 transition-colors ${
                        settings.appLockEnabled
                          ? 'border-md-primary bg-md-primary'
                          : 'border-md-outline bg-md-surface-lowest'
                      }`}
                    >
                      <span
                        className={`inline-block rounded-full transition-all ${
                          settings.appLockEnabled
                            ? 'h-5 w-5 translate-x-5 bg-md-on-primary'
                            : 'h-4 w-4 translate-x-0.5 bg-md-on-surface'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={pinDraft}
                      onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Set 4–6 digit PIN"
                      className="h-9 w-40 rounded-xl border border-md-outline-variant bg-md-surface-container px-3 font-mono text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={pinDraft.length < 4}
                      onClick={() =>
                        onChange({
                          ...settings,
                          appLockPin: pinDraft,
                          appLockEnabled: true,
                        })
                      }
                      className="h-9 rounded-full bg-md-primary-container px-4 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container-hover disabled:opacity-40"
                    >
                      Save PIN
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Storage & Backup */}
            <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low p-6">
              <div className="flex items-center gap-2.5">
                <HardDrive className="h-5 w-5 text-md-primary" aria-hidden="true" />
                <h2 className="font-display text-lg font-semibold text-md-on-surface">
                  Storage &amp; Backup
                </h2>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {cacheBytes !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      const ok = window.KurobooruNative?.clearAppCache?.();
                      if (ok) {
                        setCacheBytes(0);
                        setCacheClearedToast(true);
                        window.setTimeout(() => setCacheClearedToast(false), 2000);
                      }
                    }}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-md-surface-high px-4 text-xs font-semibold text-md-on-surface hover:bg-md-surface-highest"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                    <span>
                      {cacheClearedToast
                        ? 'Cache Cleared'
                        : `Clear Cache (${(cacheBytes / (1024 * 1024)).toFixed(1)} MB)`}
                    </span>
                  </button>
                )}

                {onExportBackup && (
                  <button
                    type="button"
                    onClick={() => {
                      onExportBackup();
                      setBackupFeedback('Backup exported');
                      window.setTimeout(() => setBackupFeedback(null), 2200);
                    }}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-md-primary-container px-4 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container-hover"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export Backup</span>
                  </button>
                )}

                {onImportBackup && (
                  <>
                    <input
                      ref={importInputRef}
                      type="file"
                      accept="application/json,.json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        void file.text().then((txt) => {
                          const ok = onImportBackup(txt);
                          setBackupFeedback(ok ? 'Backup restored' : 'Invalid backup file');
                          window.setTimeout(() => setBackupFeedback(null), 2500);
                        });
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => importInputRef.current?.click()}
                      className="inline-flex h-10 items-center gap-2 rounded-full border border-md-outline-variant bg-md-surface-container px-4 text-xs font-semibold text-md-on-surface hover:bg-md-surface-high"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Import Backup</span>
                    </button>
                  </>
                )}

                {backupFeedback && (
                  <span className="text-xs font-medium text-md-primary">
                    {backupFeedback}
                  </span>
                )}
              </div>

              {/* Dead-Link & Duplicate Favourites Cleaner */}
              <div className="mt-5 border-t border-md-outline-variant/35 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-md-on-surface">
                      <Sparkles className="h-4 w-4 text-md-primary" aria-hidden="true" />
                      <span>Favourites Cleaner</span>
                    </h3>
                    <p className="mt-0.5 text-xs text-md-on-surface-variant">
                      {favourites.length.toLocaleString()} / {MAX_FAVOURITES.toLocaleString()} saved favourites. Find duplicate MD5 copies or deleted/404 posts.
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleScanDuplicates}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-md-surface-high px-4 text-xs font-semibold text-md-on-surface hover:bg-md-surface-highest"
                  >
                    <Copy className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                    <span>Find Duplicates</span>
                  </button>

                  {dupGroups && dupGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCleanDuplicates}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-md-primary px-4 text-xs font-semibold text-md-on-primary hover:bg-md-primary-hover"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        Merge &amp; Remove (
                        {dupGroups.reduce((s, g) => s + g.duplicates.length, 0)})
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleScanDeadLinks()}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors ${
                      isScanningDead
                        ? 'bg-md-error-container text-md-on-error-container'
                        : 'border border-md-outline-variant bg-md-surface-container text-md-on-surface hover:bg-md-surface-high'
                    }`}
                  >
                    {isScanningDead ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Link2Off className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                    )}
                    <span>
                      {isScanningDead
                        ? `Cancel (${scanProgress.checked}/${scanProgress.total})`
                        : 'Scan Dead Links'}
                    </span>
                  </button>

                  {deadFavs && deadFavs.length > 0 && (
                    <button
                      type="button"
                      onClick={handleRemoveDeadFavs}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-md-error px-4 text-xs font-semibold text-md-on-error"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove Dead ({deadFavs.length})</span>
                    </button>
                  )}
                </div>

                {isScanningDead && scanProgress.total > 0 && (
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-md-surface-highest">
                    <div
                      className="h-full rounded-full bg-md-primary transition-all duration-200"
                      style={{
                        width: `${Math.round((scanProgress.checked / scanProgress.total) * 100)}%`,
                      }}
                    />
                  </div>
                )}

                {cleanerMessage && (
                  <p className="mt-2 text-xs font-medium text-md-primary">
                    {cleanerMessage}
                  </p>
                )}

                {deadFavs && deadFavs.length > 0 && (
                  <div className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-md-outline-variant/40 bg-md-surface-container p-2 text-[11px]">
                    {deadFavs.slice(0, 25).map((d) => (
                      <div
                        key={d.uid}
                        className="flex items-center justify-between gap-2 text-md-on-surface-variant"
                      >
                        <span className="truncate font-mono text-md-on-surface">
                          {d.source} #{d.id}
                        </span>
                        <span className="truncate text-[10px] opacity-75">
                          {d.title}
                        </span>
                      </div>
                    ))}
                    {deadFavs.length > 25 && (
                      <p className="text-[10px] text-md-outline">
                        +{deadFavs.length - 25} more dead posts…
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* App Updates */}
            <section className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-md-on-surface">
                    App Updates
                  </h2>
                  <p className="mt-1 text-xs text-md-on-surface-variant">
                    Installed version: <span className="font-mono text-md-on-surface">v{APP_VERSION}</span>
                  </p>
                </div>
                {onCheckUpdates && (
                  <button
                    type="button"
                    disabled={isCheckingUpdates}
                    onClick={onCheckUpdates}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-md-surface-high px-4 text-xs font-semibold text-md-on-surface hover:bg-md-surface-highest disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{isCheckingUpdates ? 'Checking…' : 'Check now'}</span>
                  </button>
                )}
              </div>
              <div className="mt-2">
                <SettingsSwitchRow
                  id="auto-check-updates"
                  label="Auto-check for updates"
                  description="Check GitHub Releases on launch for newer Kurobooru APKs."
                  checked={settings.autoCheckUpdates}
                  onToggle={() =>
                    onChange({ ...settings, autoCheckUpdates: !settings.autoCheckUpdates })
                  }
                />
              </div>
              {updateInfo && (
                <div className="mt-3 space-y-2 rounded-2xl border border-md-primary/40 bg-md-primary-container/25 px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-medium text-md-on-surface">
                      New version available: <strong className="text-md-primary">{updateInfo.version}</strong>
                    </span>
                    {isAndroidAppEnvironment() && updateInfo.apkUrl && onStartInAppUpdate ? (
                      <button
                        type="button"
                        disabled={updateState?.active}
                        onClick={onStartInAppUpdate}
                        className="inline-flex items-center gap-1.5 rounded-full bg-md-primary px-3.5 py-1.5 font-semibold text-md-on-primary hover:bg-md-primary-hover disabled:opacity-60"
                      >
                        {updateState?.active && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>
                          {updateState?.active
                            ? `${updateState.percent}%`
                            : 'Install Update'}
                        </span>
                      </button>
                    ) : (
                      <a
                        href={updateInfo.apkUrl || updateInfo.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-full bg-md-primary px-3.5 py-1.5 font-semibold text-md-on-primary hover:bg-md-primary-hover"
                      >
                        Download
                      </a>
                    )}
                  </div>
                  {updateState && updateState.status !== 'idle' && (
                    <div className="space-y-1.5">
                      {updateState.active && (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-md-surface-highest">
                          <div
                            className="h-full rounded-full bg-md-primary transition-all duration-150"
                            style={{ width: `${Math.max(4, updateState.percent)}%` }}
                          />
                        </div>
                      )}
                      <p
                        className={`text-[11px] ${
                          updateState.status === 'error'
                            ? 'text-md-error'
                            : 'text-md-on-surface-variant'
                        }`}
                      >
                        {updateState.message}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}

        {/* ── TAB 2: BLACKLIST (Global + Per-Site with Live Autocomplete) ── */}
        {activeTab === 'blacklist' && (
          <section
            data-testid="blacklist-panel"
            className="space-y-5 rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low p-5 sm:p-6"
          >
            <SettingsSwitchRow
              id="blacklist-enabled"
              label="Enable tag blacklist"
              description="Automatically hide posts matching tags in your Global or Per-Site block lists."
              checked={settings.blacklistEnabled}
              onToggle={() =>
                onChange({
                  ...settings,
                  blacklistEnabled: !settings.blacklistEnabled,
                })
              }
            />

            <div className="border-t border-md-outline-variant/35 pt-4">
              <p className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-md-primary">
                Choose Blacklist Scope
              </p>
              <div className="flex flex-wrap gap-1.5">
                {BLACKLIST_SCOPES.map((scope) => {
                  const isSelected = blacklistScope === scope.id;
                  const count =
                    scope.id === 'all'
                      ? settings.globalBlacklist.length
                      : (settings.siteBlacklists[scope.id] || []).length;
                  return (
                    <button
                      key={scope.id}
                      type="button"
                      data-testid={`blacklist-scope-${scope.id}`}
                      aria-pressed={isSelected}
                      onClick={() => setBlacklistScope(scope.id)}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                        isSelected
                          ? 'border-md-primary bg-md-primary-container text-md-on-primary-container'
                          : 'border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:text-md-on-surface'
                      }`}
                    >
                      <span>{scope.label}</span>
                      {count > 0 && (
                        <span className="rounded-full bg-black/25 px-1.5 font-mono text-[10px] tabular-nums">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Site-Scoped Tag Autocomplete Input */}
            <div ref={blWrapRef} className="relative">
              <form
                onSubmit={handleBlacklistSubmit}
                className="flex items-center gap-2"
              >
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-md-on-surface-variant"
                    aria-hidden="true"
                  />
                  <label htmlFor="blacklist-tag-input" className="sr-only">
                    Search and add tag to{' '}
                    {
                      BLACKLIST_SCOPES.find((s) => s.id === blacklistScope)
                        ?.label
                    }{' '}
                    blacklist
                  </label>
                  <input
                    id="blacklist-tag-input"
                    data-testid="blacklist-autocomplete-input"
                    type="text"
                    value={blInput}
                    onFocus={() => setBlFocused(true)}
                    onChange={(e) => {
                      setBlInput(e.target.value);
                      setBlFocused(true);
                    }}
                    onKeyDown={handleBlKeyDown}
                    placeholder={`Search tags to block on ${
                      BLACKLIST_SCOPES.find((s) => s.id === blacklistScope)
                        ?.label
                    }…`}
                    autoComplete="off"
                    spellCheck={false}
                    className={`h-10 w-full border border-md-outline-variant bg-md-surface-container pr-4 pl-10 text-base text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none sm:text-xs ${
                      showBlDropdown
                        ? 'rounded-t-[20px] rounded-b-none'
                        : 'rounded-full'
                    }`}
                  />

                  {showBlDropdown && (
                    <div
                      role="listbox"
                      data-testid="blacklist-autocomplete-listbox"
                      className="absolute top-full right-0 left-0 z-40 overflow-hidden rounded-b-[20px] border border-t-0 border-md-outline-variant/65 bg-md-surface-high shadow-[0_14px_36px_rgba(0,0,0,0.65)]"
                    >
                      {blLoading && blSuggestions.length === 0 ? (
                        <div className="flex items-center gap-2 px-4 py-3 text-xs text-md-on-surface-variant">
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin text-md-primary"
                            aria-hidden="true"
                          />
                          <span>Searching tags…</span>
                        </div>
                      ) : (
                        <ul className="max-h-60 overflow-y-auto py-1">
                          {blSuggestions.map((item, idx) => {
                            const highlighted = idx === blHighlightIdx;
                            const dotColor = item.category
                              ? CATEGORY_DOT[item.category]
                              : 'bg-md-primary/70';
                            return (
                              <li
                                key={`bl-${item.tag}-${idx}`}
                                role="option"
                                aria-selected={highlighted}
                                onMouseEnter={() => setBlHighlightIdx(idx)}
                              >
                                <button
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    triggerHaptic('tap');
                                    addTagsToScope([item.tag]);
                                  }}
                                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs transition-colors ${
                                    highlighted
                                      ? 'bg-md-secondary-container text-md-on-secondary-container'
                                      : 'text-md-on-surface hover:bg-md-surface-highest'
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <span
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`}
                                    />
                                    <span className="truncate font-mono font-medium">
                                      {item.tag}
                                    </span>
                                  </span>
                                  {item.count > 0 && (
                                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-md-primary">
                                      {formatTagCount(item.count)}
                                    </span>
                                  )}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full bg-md-primary-container px-4 text-xs font-semibold text-md-on-primary-container hover:bg-md-primary-container-hover focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Block</span>
                </button>
              </form>
            </div>

            {/* Active Blocked Tags in Selected Scope */}
            <div className="rounded-2xl border border-md-outline-variant/40 bg-md-surface-container p-4">
              {currentScopeTags.length === 0 ? (
                <p className="text-xs text-md-outline">
                  No tags blocked in{' '}
                  {
                    BLACKLIST_SCOPES.find((s) => s.id === blacklistScope)
                      ?.label
                  }{' '}
                  yet. Search above to pick tags with live autocomplete.
                </p>
              ) : (
                <div>
                  <div className="flex flex-wrap gap-1.5">
                    {currentScopeTags.map((tag) => (
                      <button
                        key={`${blacklistScope}-${tag}`}
                        type="button"
                        onClick={() => removeTagFromScope(tag)}
                        aria-label={`Remove ${tag} from block list`}
                        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-md-error/35 bg-md-error-container/65 px-2.5 font-mono text-xs text-md-on-error-container hover:bg-md-error-container focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                      >
                        <span>-{tag}</span>
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={clearCurrentScope}
                    className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-md-error hover:underline"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Clear this list</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ── TAB 3: ACCOUNTS (Login, API Keys & Auth Tokens for Every Site) ── */}
        {activeTab === 'accounts' && (
          <div data-testid="accounts-panel" className="space-y-4">
            <p className="px-1 text-xs leading-relaxed text-md-on-surface-variant">
              Credentials are stored locally in your browser and sent directly
              through the backend proxy to each board. Server-configured secrets
              work automatically unless overridden here.
            </p>

            {ACCOUNT_SITES.map((site) => {
              const draft = authDrafts[site.id] || {};
              const saved = hasAnyCredentials(settings.siteAuth[site.id]);
              const serverActive = serverConfigured[site.id];
              const isRevealed = Boolean(revealedSecrets[site.id]);
              const justSaved = savedToastSite === site.id;

              return (
                <section
                  key={site.id}
                  data-testid={`account-card-${site.id}`}
                  className="rounded-[24px] border border-md-outline-variant/45 bg-md-surface-low p-5 sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-semibold text-md-on-surface">
                        {site.name}
                      </h2>
                      <p className="text-xs text-md-on-surface-variant">
                        {site.domain}
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                        saved
                          ? 'bg-md-primary-container text-md-on-primary-container'
                          : serverActive
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-md-surface-container text-md-on-surface-variant'
                      }`}
                    >
                      {saved
                        ? 'Saved locally'
                        : serverActive
                          ? 'Server key active'
                          : 'Anonymous'}
                    </span>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-md-on-surface-variant">
                    {site.hint}
                  </p>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveSiteAuth(site.id);
                    }}
                    className="mt-4 space-y-3"
                  >
                    <div className="grid gap-3 sm:grid-cols-2">
                      {site.mode === 'userid_apikey' ? (
                        <>
                          <div>
                            <label
                              htmlFor={`auth-${site.id}-userid`}
                              className="mb-1 block text-xs font-medium text-md-on-surface-variant"
                            >
                              User ID
                            </label>
                            <input
                              id={`auth-${site.id}-userid`}
                              type="text"
                              value={draft.userId || ''}
                              onChange={(e) =>
                                setAuthDrafts((prev) => ({
                                  ...prev,
                                  [site.id]: {
                                    ...prev[site.id],
                                    userId: e.target.value,
                                  },
                                }))
                              }
                              placeholder="e.g. 123456"
                              autoComplete="off"
                              spellCheck={false}
                              className="h-10 w-full rounded-xl border border-md-outline-variant bg-md-surface-container px-3.5 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`auth-${site.id}-apikey`}
                              className="mb-1 block text-xs font-medium text-md-on-surface-variant"
                            >
                              API Key
                            </label>
                            <div className="relative">
                              <input
                                id={`auth-${site.id}-apikey`}
                                type={isRevealed ? 'text' : 'password'}
                                value={draft.apiKey || ''}
                                onChange={(e) =>
                                  setAuthDrafts((prev) => ({
                                    ...prev,
                                    [site.id]: {
                                      ...prev[site.id],
                                      apiKey: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="Paste API key or &api_key=...&user_id=..."
                                autoComplete="off"
                                spellCheck={false}
                                className="h-10 w-full rounded-xl border border-md-outline-variant bg-md-surface-container pr-10 pl-3.5 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label={
                                  isRevealed
                                    ? `Hide ${site.name} API key`
                                    : `Show ${site.name} API key`
                                }
                                onClick={() =>
                                  setRevealedSecrets((prev) => ({
                                    ...prev,
                                    [site.id]: !prev[site.id],
                                  }))
                                }
                                className="absolute top-1.5 right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-lg text-md-on-surface-variant hover:text-md-on-surface"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </>
                      ) : site.mode === 'login_apikey' ? (
                        <>
                          <div>
                            <label
                              htmlFor={`auth-${site.id}-username`}
                              className="mb-1 block text-xs font-medium text-md-on-surface-variant"
                            >
                              Username / Login
                            </label>
                            <input
                              id={`auth-${site.id}-username`}
                              type="text"
                              value={draft.username || ''}
                              onChange={(e) =>
                                setAuthDrafts((prev) => ({
                                  ...prev,
                                  [site.id]: {
                                    ...prev[site.id],
                                    username: e.target.value,
                                  },
                                }))
                              }
                              placeholder={`Your ${site.name} username`}
                              autoComplete="username"
                              spellCheck={false}
                              className="h-10 w-full rounded-xl border border-md-outline-variant bg-md-surface-container px-3.5 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`auth-${site.id}-apikey`}
                              className="mb-1 block text-xs font-medium text-md-on-surface-variant"
                            >
                              API Key
                            </label>
                            <div className="relative">
                              <input
                                id={`auth-${site.id}-apikey`}
                                type={isRevealed ? 'text' : 'password'}
                                value={draft.apiKey || ''}
                                onChange={(e) =>
                                  setAuthDrafts((prev) => ({
                                    ...prev,
                                    [site.id]: {
                                      ...prev[site.id],
                                      apiKey: e.target.value,
                                    },
                                  }))
                                }
                                placeholder={`Paste ${site.name} API key`}
                                autoComplete="off"
                                spellCheck={false}
                                className="h-10 w-full rounded-xl border border-md-outline-variant bg-md-surface-container pr-10 pl-3.5 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label={
                                  isRevealed
                                    ? `Hide ${site.name} API key`
                                    : `Show ${site.name} API key`
                                }
                                onClick={() =>
                                  setRevealedSecrets((prev) => ({
                                    ...prev,
                                    [site.id]: !prev[site.id],
                                  }))
                                }
                                className="absolute top-1.5 right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-lg text-md-on-surface-variant hover:text-md-on-surface"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div>
                            <label
                              htmlFor={`auth-${site.id}-username`}
                              className="mb-1 block text-xs font-medium text-md-on-surface-variant"
                            >
                              Username
                            </label>
                            <input
                              id={`auth-${site.id}-username`}
                              type="text"
                              value={draft.username || ''}
                              onChange={(e) =>
                                setAuthDrafts((prev) => ({
                                  ...prev,
                                  [site.id]: {
                                    ...prev[site.id],
                                    username: e.target.value,
                                  },
                                }))
                              }
                              placeholder={`Your ${site.name} username`}
                              autoComplete="username"
                              spellCheck={false}
                              className="h-10 w-full rounded-xl border border-md-outline-variant bg-md-surface-container px-3.5 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`auth-${site.id}-token`}
                              className="mb-1 block text-xs font-medium text-md-on-surface-variant"
                            >
                              Auth Token / Session Cookie
                            </label>
                            <div className="relative">
                              <input
                                id={`auth-${site.id}-token`}
                                type={isRevealed ? 'text' : 'password'}
                                value={draft.authToken || ''}
                                onChange={(e) =>
                                  setAuthDrafts((prev) => ({
                                    ...prev,
                                    [site.id]: {
                                      ...prev[site.id],
                                      authToken: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="Paste session cookie or auth token"
                                autoComplete="off"
                                spellCheck={false}
                                className="h-10 w-full rounded-xl border border-md-outline-variant bg-md-surface-container pr-10 pl-3.5 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label={
                                  isRevealed
                                    ? `Hide ${site.name} auth token`
                                    : `Show ${site.name} auth token`
                                }
                                onClick={() =>
                                  setRevealedSecrets((prev) => ({
                                    ...prev,
                                    [site.id]: !prev[site.id],
                                  }))
                                }
                                className="absolute top-1.5 right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-lg text-md-on-surface-variant hover:text-md-on-surface"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {site.supportsCookie && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`auth-${site.id}-cookie`}
                            className="block text-xs font-medium text-md-on-surface-variant"
                          >
                            {site.id === 'allthefallen'
                              ? 'Browser Verification Cookie (required for ATFBooru)'
                              : 'Session Cookie (optional)'}
                          </label>
                          {typeof window !== 'undefined' &&
                            window.KurobooruNative?.openSiteVerification && (
                              <button
                                type="button"
                                onClick={() =>
                                  window.KurobooruNative?.openSiteVerification?.(
                                    site.id === 'allthefallen'
                                      ? 'https://booru.allthefallen.moe/posts'
                                      : `https://${site.domain}/`,
                                    site.id
                                  )
                                }
                                className="inline-flex h-7 items-center gap-1 rounded-full border border-md-primary/60 bg-md-primary/15 px-3 text-[11px] font-semibold text-md-primary hover:bg-md-primary/25 transition-colors"
                              >
                                <span>Verify in browser</span>
                              </button>
                            )}
                        </div>
                        <input
                          id={`auth-${site.id}-cookie`}
                          type={isRevealed ? 'text' : 'password'}
                          value={draft.authToken || ''}
                          onChange={(e) =>
                            setAuthDrafts((prev) => ({
                              ...prev,
                              [site.id]: {
                                ...prev[site.id],
                                authToken: e.target.value,
                              },
                            }))
                          }
                          placeholder={`Paste browser Cookie header for ${site.domain}`}
                          autoComplete="off"
                          spellCheck={false}
                          className="h-10 w-full rounded-xl border border-md-outline-variant bg-md-surface-container px-3.5 text-xs text-md-on-surface placeholder:text-md-outline focus:border-md-primary focus:outline-none"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div>
                        {saved && (
                          <button
                            type="button"
                            onClick={() => handleClearSiteAuth(site.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-md-error hover:underline"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Clear saved</span>
                          </button>
                        )}
                      </div>

                      <button
                        type="submit"
                        data-testid={`save-auth-${site.id}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-md-primary px-4 text-xs font-semibold text-md-on-primary hover:bg-md-primary-hover focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                      >
                        {justSaved ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Saved</span>
                          </>
                        ) : (
                          <span>Save credentials</span>
                        )}
                      </button>
                    </div>
                  </form>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}

export type { AuthStatusResponse };
