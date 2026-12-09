import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  Clock,
  Eye,
  Film,
  Flame,
  History,
  KeyRound,
  LayoutGrid,
  Loader2,
  Minus,
  Plus,
  Rows3,
  Rss,
  Search,
  Shuffle,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  BoardAuthMap,
  MediaFilter,
  MinScoreFilter,
  SavedSearch,
  SortOrder,
  SourceFilter,
  SourceStatus,
  TagCategory,
  TagSuggestion,
  TagSuggestionsResponse,
  ViewMode,
} from '../types/post';
import { buildAuthHeaders } from '../utils/authHeader';
import {
  formatTagCount,
  mergeTagTokensIntoQuery,
  parseManualTagInput,
  parseTagQuery,
} from '../utils/tagQuery';

interface SearchToolbarProps {
  activeQuery: string;
  canStepBack?: boolean;
  previousQuery?: string | null;
  onStepBack?: () => void;
  onSubmitSearch: (query: string) => void;
  onRemoveTag: (tag: string) => void;
  onClearSearch: () => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  sortOrder: SortOrder;
  onChangeSortOrder: (sort: SortOrder) => void;
  activeSource: SourceFilter;
  sourceStatuses: SourceStatus[];
  siteAuth?: BoardAuthMap;
  showFavourites?: boolean;
  stickyOverlay?: boolean;
  autoFocusTrigger?: number;
  onCloseStickyOverlay?: () => void;
  onOpenAccountsSettings: () => void;
  onRetryFailedSources?: () => void;
  savedSearches?: SavedSearch[];
  recentSearches?: string[];
  onToggleSaveSearch?: (query: string) => void;
  onRemoveSavedSearch?: (id: string) => void;
  onRemoveRecentSearch?: (query: string) => void;
  onClearRecentSearches?: () => void;
  mediaFilter?: MediaFilter;
  onChangeMediaFilter?: (filter: MediaFilter) => void;
  minScore?: MinScoreFilter;
  onChangeMinScore?: (score: MinScoreFilter) => void;
  isSubscribed?: boolean;
  onToggleSubscribe?: (query: string) => void;
  localTagPool?: string[];
}

const SOURCE_NAME: Record<SourceFilter, string> = {
  all: 'All Sites',
  danbooru: 'Danbooru',
  paheal: 'Paheal',
  rule34: 'Rule34',
  gelbooru: 'Gelbooru',
  tbib: 'TBIB',
  allthefallen: 'ATFBooru',
  rule34video: 'Rule34Video',
};

const SOURCE_DISPLAY: Record<SourceFilter, string> = {
  all: 'Danbooru · Paheal · Rule34 · Gelbooru · TBIB · ATFBooru · Rule34Video',
  danbooru: 'danbooru.donmai.us',
  paheal: 'rule34.paheal.net',
  rule34: 'rule34.xxx',
  gelbooru: 'gelbooru.com',
  tbib: 'tbib.org',
  allthefallen: 'booru.allthefallen.moe',
  rule34video: 'rule34video.com',
};

const SORT_OPTIONS: Array<{
  id: SortOrder;
  label: string;
  icon: typeof Clock;
}> = [
  { id: 'recent', label: 'Recent', icon: Clock },
  { id: 'score', label: 'Score', icon: TrendingUp },
  { id: 'popular', label: 'Popular', icon: Flame },
  { id: 'views', label: 'Views', icon: Eye },
  { id: 'oldest', label: 'Oldest', icon: History },
  { id: 'random', label: 'Random', icon: Shuffle },
];

const CATEGORY_DOT: Record<TagCategory, string> = {
  artist: 'bg-sky-400',
  copyright: 'bg-violet-400',
  character: 'bg-emerald-400',
  general: 'bg-md-outline',
  meta: 'bg-amber-300/80',
};

// Client-side LRU cache for 0ms repeat, backspace, and prefix autocomplete hits
const CLIENT_TAG_CACHE_MAX = 400;
const CLIENT_TAG_CACHE_TTL_MS = 10 * 60 * 1000;
const clientTagCache = new Map<
  string,
  { suggestions: TagSuggestion[]; expiresAt: number }
>();
const knownTagMetaCache = new Map<
  string,
  { count: number; category?: TagCategory; translation?: string }
>();

function getClientCachedTags(
  source: SourceFilter,
  term: string
): { exact: TagSuggestion[] | null; prefixMatches: TagSuggestion[] } {
  const norm = term.trim().toLowerCase().replace(/\s+/g, '_');
  if (!norm) return { exact: null, prefixMatches: [] };
  const now = Date.now();
  const exactKey = `${source}|${norm}`;
  const exactHit = clientTagCache.get(exactKey);
  if (exactHit && exactHit.expiresAt > now) {
    return { exact: exactHit.suggestions, prefixMatches: exactHit.suggestions };
  }

  // Try progressively shorter prefixes (e.g. "rem_" -> "rem" -> "re") for instant 0ms preview
  for (let len = norm.length - 1; len >= 1; len--) {
    const parentKey = `${source}|${norm.slice(0, len)}`;
    const parentHit = clientTagCache.get(parentKey);
    if (parentHit && parentHit.expiresAt > now && parentHit.suggestions.length > 0) {
      const spaced = norm.replace(/_/g, ' ');
      const filtered = parentHit.suggestions.filter((s) => {
        const t = s.tag.toLowerCase();
        return t.includes(norm) || t.replace(/_/g, ' ').includes(spaced);
      });
      if (filtered.length > 0) {
        return { exact: null, prefixMatches: filtered };
      }
    }
  }

  return { exact: null, prefixMatches: [] };
}

function setClientCachedTags(
  source: SourceFilter,
  term: string,
  suggestions: TagSuggestion[]
): void {
  if (suggestions.length === 0) return;
  const norm = term.trim().toLowerCase().replace(/\s+/g, '_');
  if (!norm) return;
  const key = `${source}|${norm}`;
  if (clientTagCache.size >= CLIENT_TAG_CACHE_MAX) {
    const oldest = clientTagCache.keys().next().value;
    if (oldest !== undefined) clientTagCache.delete(oldest);
  }
  clientTagCache.set(key, {
    suggestions,
    expiresAt: Date.now() + CLIENT_TAG_CACHE_TTL_MS,
  });
  for (const s of suggestions) {
    if (s.count > 0 || s.category || s.translation) {
      const metaKey = `${source}|${s.tag.toLowerCase()}`;
      if (knownTagMetaCache.size >= 2500) {
        const first = knownTagMetaCache.keys().next().value;
        if (first !== undefined) knownTagMetaCache.delete(first);
      }
      knownTagMetaCache.set(metaKey, {
        count: s.count,
        category: s.category,
        translation: s.translation,
      });
    }
  }
}

function matchLocalTagPool(
  pool: string[] | undefined,
  source: SourceFilter,
  term: string
): TagSuggestion[] {
  if (!pool || pool.length === 0) return [];
  const norm = term.trim().toLowerCase().replace(/\s+/g, '_');
  if (!norm) return [];
  const spaced = norm.replace(/_/g, ' ');
  const prefix: string[] = [];
  const contains: string[] = [];
  for (let i = 0; i < pool.length; i++) {
    const tag = pool[i];
    const lower = tag.toLowerCase();
    if (lower.startsWith(norm) || lower.replace(/_/g, ' ').startsWith(spaced)) {
      prefix.push(tag);
      if (prefix.length >= 10) break;
    } else if (
      contains.length < 6 &&
      (lower.includes(norm) || lower.replace(/_/g, ' ').includes(spaced))
    ) {
      contains.push(tag);
    }
  }
  return [...prefix, ...contains].slice(0, 10).map((tag) => {
    const known = knownTagMetaCache.get(`${source}|${tag.toLowerCase()}`);
    return {
      tag,
      count: known?.count ?? 0,
      category: known?.category,
      translation: known?.translation,
      sources: [],
    };
  });
}

export function SearchToolbar({
  activeQuery,
  canStepBack = false,
  previousQuery = null,
  onStepBack,
  onSubmitSearch,
  onRemoveTag,
  onClearSearch,
  viewMode,
  onChangeViewMode,
  sortOrder,
  onChangeSortOrder,
  activeSource,
  sourceStatuses,
  siteAuth,
  showFavourites = false,
  stickyOverlay = false,
  autoFocusTrigger = 0,
  onCloseStickyOverlay,
  onOpenAccountsSettings,
  onRetryFailedSources,
  savedSearches = [],
  recentSearches = [],
  onToggleSaveSearch,
  onRemoveSavedSearch,
  onRemoveRecentSearch,
  onClearRecentSearches,
  mediaFilter = 'all',
  onChangeMediaFilter,
  minScore = 0,
  onChangeMinScore,
  isSubscribed = false,
  onToggleSubscribe,
  localTagPool,
}: SearchToolbarProps) {
  const tokens = parseTagQuery(activeQuery);
  const failedSources = sourceStatuses.filter((s) => !s.ok);
  const hasAuthFailure = failedSources.some((s) => s.authRequired);

  const sectionRef = useRef<HTMLElement | null>(null);
  const formWrapperRef = useRef<HTMLDivElement | null>(null);
  const sortWrapperRef = useRef<HTMLDivElement | null>(null);
  const mediaWrapperRef = useRef<HTMLDivElement | null>(null);
  const scoreWrapperRef = useRef<HTMLDivElement | null>(null);
  const viewWrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [draftText, setDraftText] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<TagSuggestion[]>([]);
  const [isLoadingTags, setIsLoadingTags] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [mediaMenuOpen, setMediaMenuOpen] = useState(false);
  const [scoreMenuOpen, setScoreMenuOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);

  const trimmedDraft = draftText.trim();
  const isDraftExcluded = trimmedDraft.startsWith('-');
  const lookupTerm = (
    isDraftExcluded ? trimmedDraft.slice(1) : trimmedDraft
  ).trim();

  const showDropdown =
    isFocused &&
    lookupTerm.length >= 1 &&
    (isLoadingTags || suggestions.length > 0);
  const showHistoryDropdown =
    isFocused &&
    lookupTerm.length === 0 &&
    (savedSearches.length > 0 || recentSearches.length > 0);
  const isCurrentSaved = Boolean(
    activeQuery.trim() &&
      savedSearches.some(
        (s) =>
          s.query.toLowerCase() === activeQuery.trim().toLowerCase() &&
          s.source === activeSource
      )
  );

  // Focus input when opened from the scrolled sticky header trigger
  useEffect(() => {
    if (autoFocusTrigger > 0) {
      inputRef.current?.focus();
      setIsFocused(true);
    }
  }, [autoFocusTrigger]);

  // Immediately clear stale suggestions when switching sites so tags never cross-contaminate
  useEffect(() => {
    setSuggestions([]);
    setHighlightedIdx(-1);
  }, [activeSource]);

  const localTagPoolRef = useRef(localTagPool);
  localTagPoolRef.current = localTagPool;
  const siteAuthRef = useRef(siteAuth);
  siteAuthRef.current = siteAuth;

  useEffect(() => {
    if (!isFocused || lookupTerm.length < 1) {
      setSuggestions([]);
      setIsLoadingTags(false);
      setHighlightedIdx(-1);
      return;
    }

    // 1. Instant 0ms lookup from client LRU cache (exact hit or filtered prefix hit) or loaded local tags
    const { exact, prefixMatches } = getClientCachedTags(activeSource, lookupTerm);
    if (exact) {
      setSuggestions(exact);
      setIsLoadingTags(false);
      setHighlightedIdx(-1);
      return;
    }

    if (prefixMatches.length > 0) {
      setSuggestions(prefixMatches);
      setHighlightedIdx(-1);
    } else {
      const instantLocal = matchLocalTagPool(
        localTagPoolRef.current,
        activeSource,
        lookupTerm
      );
      if (instantLocal.length > 0) {
        setSuggestions(instantLocal);
        setHighlightedIdx(-1);
      }
    }

    const controller = new AbortController();
    setIsLoadingTags(true);

    // Tight 45ms debounce so typing feels seamless while still coalescing fast taps
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          q: lookupTerm,
          source: activeSource,
        });
        const res = await fetch(`/api/tags?${params.toString()}`, {
          signal: controller.signal,
          headers: buildAuthHeaders(siteAuthRef.current),
        });
        if (!res.ok) {
          return;
        }
        const data = (await res.json()) as TagSuggestionsResponse;
        if (!controller.signal.aborted) {
          const fresh = Array.isArray(data.suggestions) ? data.suggestions : [];
          setClientCachedTags(activeSource, lookupTerm, fresh);
          if (fresh.length > 0 || prefixMatches.length === 0) {
            setSuggestions(fresh);
            setHighlightedIdx(-1);
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && prefixMatches.length === 0) {
          setSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingTags(false);
        }
      }
    }, 45);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [lookupTerm, activeSource, isFocused]);

  // Dismiss sticky search bar cleanly when tapping/touching outside onto the feed
  useEffect(() => {
    if (!stickyOverlay || !onCloseStickyOverlay) return;
    const onOutsideInteract = (e: Event) => {
      const target = e.target as Element | null;
      if (!target) return;
      if (sectionRef.current && sectionRef.current.contains(target)) return;
      if (target.closest('[data-testid="sticky-search-trigger"]')) return;
      setIsFocused(false);
      inputRef.current?.blur();
      onCloseStickyOverlay();
    };
    window.addEventListener('mousedown', onOutsideInteract, { passive: true });
    window.addEventListener('touchstart', onOutsideInteract, { passive: true });
    return () => {
      window.removeEventListener('mousedown', onOutsideInteract);
      window.removeEventListener('touchstart', onOutsideInteract);
    };
  }, [stickyOverlay, onCloseStickyOverlay]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (formWrapperRef.current && !formWrapperRef.current.contains(target)) {
        setIsFocused(false);
      }
      if (sortWrapperRef.current && !sortWrapperRef.current.contains(target)) {
        setSortMenuOpen(false);
      }
      if (mediaWrapperRef.current && !mediaWrapperRef.current.contains(target)) {
        setMediaMenuOpen(false);
      }
      if (scoreWrapperRef.current && !scoreWrapperRef.current.contains(target)) {
        setScoreMenuOpen(false);
      }
      if (viewWrapperRef.current && !viewWrapperRef.current.contains(target)) {
        setViewMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const commitSuggestion = (tag: string, forceExclude?: boolean) => {
    const excluded = forceExclude ?? isDraftExcluded;
    const nextQuery = mergeTagTokensIntoQuery(activeQuery, [
      {
        raw: excluded ? `-${tag}` : tag,
        tag,
        excluded,
      },
    ]);
    onSubmitSearch(nextQuery);
    setDraftText('');
    setSuggestions([]);
    setHighlightedIdx(-1);
    inputRef.current?.focus();
  };

  const commitDraftText = () => {
    if (!trimmedDraft) {
      if (activeQuery) {
        onSubmitSearch(activeQuery);
      }
      return;
    }

    const parsed = parseManualTagInput(trimmedDraft, suggestions);
    if (parsed.length > 0) {
      const nextQuery = mergeTagTokensIntoQuery(activeQuery, parsed);
      onSubmitSearch(nextQuery);
    }
    setDraftText('');
    setSuggestions([]);
    setHighlightedIdx(-1);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (showDropdown && highlightedIdx >= 0 && suggestions[highlightedIdx]) {
      commitSuggestion(suggestions[highlightedIdx].tag);
      return;
    }
    commitDraftText();
    setIsFocused(false);
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && draftText === '' && tokens.length > 0) {
      e.preventDefault();
      onRemoveTag(tokens[tokens.length - 1].tag);
      return;
    }

    if (e.key === ',' && trimmedDraft.length > 0) {
      e.preventDefault();
      if (showDropdown && highlightedIdx >= 0 && suggestions[highlightedIdx]) {
        commitSuggestion(suggestions[highlightedIdx].tag);
      } else {
        commitDraftText();
      }
      return;
    }

    if (!showDropdown || suggestions.length === 0) {
      if (e.key === 'Escape' && stickyOverlay && onCloseStickyOverlay) {
        e.preventDefault();
        onCloseStickyOverlay();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1
      );
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsFocused(false);
      setHighlightedIdx(-1);
    } else if (e.key === 'Tab') {
      const target =
        highlightedIdx >= 0 ? suggestions[highlightedIdx] : suggestions[0];
      if (target) {
        e.preventDefault();
        commitSuggestion(target.tag);
      }
    }
  };

  const hasAnySearch = tokens.length > 0 || draftText.length > 0;
  const activeSortMeta =
    SORT_OPTIONS.find((s) => s.id === sortOrder) || SORT_OPTIONS[0];

  return (
    <section
      ref={sectionRef}
      aria-label="Search, sort, and layout controls"
      data-sticky-overlay={stickyOverlay ? 'true' : 'false'}
      className={
        stickyOverlay
          ? 'sticky top-14 z-25 border-b border-md-outline-variant/60 bg-md-surface/98 shadow-[0_14px_38px_rgba(0,0,0,0.65)] backdrop-blur-xl sm:top-15'
          : 'border-b border-md-outline-variant/30 bg-md-surface'
      }
    >
      <div className="mx-auto flex max-w-[1440px] flex-col gap-2.5 px-3 py-3 sm:gap-3 sm:px-6 sm:py-3.5">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-start lg:justify-between lg:gap-3">
          <div ref={formWrapperRef} className="relative min-w-0 flex-1">
            <form
              onSubmit={handleSubmit}
              className="flex min-w-0 items-start gap-2 sm:gap-2.5"
              role="search"
            >
              {canStepBack && onStepBack && (
                <button
                  type="button"
                  data-testid="search-step-back"
                  onClick={onStepBack}
                  title={
                    previousQuery
                      ? `Back to "${previousQuery}"`
                      : 'Back to all posts'
                  }
                  aria-label={
                    previousQuery
                      ? `Back to previous tag search ${previousQuery}`
                      : 'Back to previous tag search'
                  }
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-md-outline-variant/55 bg-md-surface-high text-md-on-surface hover:border-md-primary/60 hover:bg-md-surface-highest focus-visible:outline-2 focus-visible:outline-md-primary transition-colors sm:h-12 sm:w-12"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                </button>
              )}

              <div className="relative min-w-0 flex-1">
                <div
                  onClick={() => inputRef.current?.focus()}
                  className={`flex min-h-11 w-full flex-wrap items-center gap-1.5 bg-md-surface-high py-1.5 pr-9 pl-10 text-sm text-md-on-surface transition-all sm:min-h-12 sm:pr-10 sm:pl-11 ${
                    isFocused
                      ? 'ring-2 ring-md-primary'
                      : 'ring-1 ring-transparent'
                  } ${
                    showDropdown || showHistoryDropdown
                      ? 'rounded-t-[24px] rounded-b-none'
                      : 'rounded-[24px]'
                  }`}
                >
                  <Search
                    className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-md-on-surface-variant sm:top-3.5 sm:left-4"
                    aria-hidden="true"
                  />

                  {tokens.map((token) => (
                    <span
                      key={token.raw}
                      data-testid="active-tag-chip"
                      className={`inline-flex h-7 max-w-full items-center gap-1 rounded-full pr-1.5 pl-2.5 font-mono text-xs font-medium transition-colors ${
                        token.excluded
                          ? 'bg-md-error-container/80 text-md-on-error-container'
                          : 'bg-md-primary-container text-md-on-primary-container'
                      }`}
                    >
                      {token.excluded ? (
                        <Minus
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <Plus
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">{token.tag}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveTag(token.tag);
                        }}
                        aria-label={`Remove ${token.excluded ? 'excluded' : 'included'} tag ${token.tag}`}
                        className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-black/25 focus-visible:outline-2 focus-visible:outline-md-primary"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}

                  <label htmlFor="tag-search-input" className="sr-only">
                    Search tags on {SOURCE_NAME[activeSource]}
                  </label>
                  <input
                    ref={inputRef}
                    id="tag-search-input"
                    type="text"
                    role="combobox"
                    aria-expanded={showDropdown}
                    aria-controls="tag-suggestions-listbox"
                    aria-autocomplete="list"
                    aria-activedescendant={
                      highlightedIdx >= 0
                        ? `tag-suggestion-${highlightedIdx}`
                        : undefined
                    }
                    value={draftText}
                    onFocus={() => setIsFocused(true)}
                    onChange={(e) => {
                      setDraftText(e.target.value);
                      setIsFocused(true);
                    }}
                    onKeyDown={handleInputKeyDown}
                    placeholder={
                      showFavourites
                        ? 'Filter saved favourites by tag or title…'
                        : tokens.length > 0
                          ? 'Add tag or -exclude…'
                          : `Search ${SOURCE_NAME[activeSource]} tags…`
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className="h-8 min-w-[100px] flex-1 bg-transparent text-base text-md-on-surface placeholder:text-md-outline focus:outline-none sm:min-w-[140px] sm:text-sm"
                  />

                  {activeQuery.trim() && onToggleSubscribe && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSubscribe(activeQuery.trim());
                      }}
                      aria-label={isSubscribed ? 'Unfollow tag' : 'Follow tag'}
                      title={isSubscribed ? 'Following' : 'Follow tag'}
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                        isSubscribed
                          ? 'text-md-primary hover:bg-md-surface-highest'
                          : 'text-md-on-surface-variant hover:bg-md-surface-highest hover:text-md-on-surface'
                      }`}
                    >
                      <Rss className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}

                  {activeQuery.trim() && onToggleSaveSearch && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSaveSearch(activeQuery.trim());
                      }}
                      aria-label={isCurrentSaved ? 'Remove saved search' : 'Save search'}
                      title={isCurrentSaved ? 'Saved search' : 'Save search'}
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                        isCurrentSaved
                          ? 'text-md-primary hover:bg-md-surface-highest'
                          : 'text-md-on-surface-variant hover:bg-md-surface-highest hover:text-md-on-surface'
                      }`}
                    >
                      <Bookmark
                        className={`h-3.5 w-3.5 ${isCurrentSaved ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  )}

                  {hasAnySearch && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDraftText('');
                        setSuggestions([]);
                        if (activeQuery) onClearSearch();
                        inputRef.current?.focus();
                      }}
                      aria-label="Clear all tags"
                      className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-on-surface/[0.1] hover:text-md-on-surface focus-visible:outline-2 focus-visible:outline-md-primary sm:top-2.5 sm:right-2.5"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Saved & Recent Searches Dropdown */}
                {showHistoryDropdown && (
                  <div className="absolute top-full right-0 left-0 z-40 max-h-72 overflow-y-auto rounded-b-[24px] border-t border-md-outline-variant/60 bg-md-surface-high p-2 shadow-[0_16px_40px_rgba(0,0,0,0.65)]">
                    {savedSearches.length > 0 && (
                      <div className="mb-1.5">
                        <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-md-on-surface-variant uppercase">
                          Saved Searches
                        </div>
                        {savedSearches.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 hover:bg-md-surface-highest"
                          >
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                onSubmitSearch(item.query);
                                setIsFocused(false);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-md-on-surface"
                            >
                              <Bookmark className="h-3.5 w-3.5 shrink-0 fill-current text-md-primary" aria-hidden="true" />
                              <span className="truncate font-mono">{item.query}</span>
                            </button>
                            {onRemoveSavedSearch && (
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  onRemoveSavedSearch(item.id);
                                }}
                                aria-label={`Remove saved search ${item.query}`}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-black/20 hover:text-md-on-surface"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {recentSearches.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between px-2.5 py-1">
                          <span className="text-[10px] font-semibold tracking-wider text-md-on-surface-variant uppercase">
                            Recent
                          </span>
                          {onClearRecentSearches && (
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                onClearRecentSearches();
                              }}
                              className="text-[10px] font-medium text-md-primary hover:underline"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        {recentSearches.map((q) => (
                          <div
                            key={q}
                            className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 hover:bg-md-surface-highest"
                          >
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                onSubmitSearch(q);
                                setIsFocused(false);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-md-on-surface"
                            >
                              <History className="h-3.5 w-3.5 shrink-0 text-md-outline" aria-hidden="true" />
                              <span className="truncate font-mono">{q}</span>
                            </button>
                            {onRemoveRecentSearch && (
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  onRemoveRecentSearch(q);
                                }}
                                aria-label={`Remove recent search ${q}`}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-black/20 hover:text-md-on-surface"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Site-Scoped Live Autocomplete Dropdown */}
                {showDropdown && (
                  <div
                    id="tag-suggestions-listbox"
                    role="listbox"
                    aria-label={`Matching tags on ${SOURCE_NAME[activeSource]}`}
                    className="absolute top-full right-0 left-0 z-40 overflow-hidden rounded-b-[24px] border-t border-md-outline-variant/60 bg-md-surface-high shadow-[0_16px_40px_rgba(0,0,0,0.65)]"
                  >
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs text-md-on-surface-variant sm:px-4">
                      <span className="truncate">
                        {isDraftExcluded
                          ? `Exclude on ${SOURCE_NAME[activeSource]}: “${lookupTerm}”`
                          : `${SOURCE_NAME[activeSource]} tags: “${lookupTerm}”`}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-md-outline">
                        {isLoadingTags ? 'Searching…' : 'Most posts'}
                      </span>
                    </div>

                    {isLoadingTags && suggestions.length === 0 ? (
                      <div className="flex items-center gap-2.5 px-4 py-3.5 text-xs text-md-on-surface-variant">
                        <Loader2
                          className="h-4 w-4 animate-spin text-md-primary"
                          aria-hidden="true"
                        />
                        <span>Finding matching tags…</span>
                      </div>
                    ) : (
                      <ul className="max-h-72 overflow-y-auto pb-2 sm:max-h-80">
                        {suggestions.map((item, idx) => {
                          const isHighlighted = idx === highlightedIdx;
                          const dotColor = item.category
                            ? CATEGORY_DOT[item.category]
                            : 'bg-md-primary/70';

                          return (
                            <li
                              key={`${item.tag}-${idx}`}
                              id={`tag-suggestion-${idx}`}
                              role="option"
                              aria-selected={isHighlighted}
                              onMouseEnter={() => setHighlightedIdx(idx)}
                              className={`flex items-center gap-2 pr-2.5 pl-1 transition-colors sm:pr-3 ${
                                isHighlighted
                                  ? 'bg-md-secondary-container text-md-on-secondary-container'
                                  : 'text-md-on-surface hover:bg-md-surface-highest'
                              }`}
                            >
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  commitSuggestion(item.tag);
                                }}
                                className="flex min-w-0 flex-1 items-center justify-between gap-2.5 py-2.5 pl-2.5 text-left sm:gap-3 sm:pl-3"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    aria-hidden="true"
                                    className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`}
                                  />
                                  <span className="truncate font-mono text-xs font-medium sm:text-sm">
                                    {isDraftExcluded
                                      ? `-${item.tag}`
                                      : item.tag}
                                  </span>
                                  {item.translation &&
                                    item.translation.toLowerCase() !==
                                      item.tag.toLowerCase() && (
                                      <span className="hidden truncate text-xs text-md-on-surface-variant sm:inline">
                                        {item.translation}
                                      </span>
                                    )}
                                </div>
                                {item.count > 0 && (
                                  <span className="shrink-0 font-mono text-xs tabular-nums text-md-primary">
                                    {formatTagCount(item.count)}
                                  </span>
                                )}
                              </button>

                              {!isDraftExcluded && (
                                <button
                                  type="button"
                                  title={`Exclude ${item.tag}`}
                                  aria-label={`Exclude tag ${item.tag}`}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    commitSuggestion(item.tag, true);
                                  }}
                                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-error-container/80 hover:text-md-on-error-container focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
                                >
                                  <Minus
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                              )}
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
                aria-label="Search"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-md-primary text-sm font-semibold text-md-on-primary hover:bg-md-primary-hover active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary transition-all sm:h-12 sm:w-auto sm:px-6"
              >
                <Search className="h-4 w-4 sm:hidden" aria-hidden="true" />
                <span className="hidden sm:inline">Search</span>
              </button>
            </form>
          </div>

          {/* Single-line Compact Controls: Sort + Media + Score + Gallery/Feed */}
          <div className="flex flex-nowrap items-center gap-1.5 lg:pt-1">
            {/* Sort Filter */}
            {!showFavourites && (
              <div ref={sortWrapperRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="sort-filter-trigger"
                  aria-haspopup="menu"
                  aria-expanded={sortMenuOpen}
                  aria-label={`Sort posts (current: ${activeSortMeta.label})`}
                  onClick={() => setSortMenuOpen((o) => !o)}
                  className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-md-outline-variant bg-md-surface-low px-2.5 text-[11px] font-medium text-md-on-surface hover:bg-md-surface-high focus-visible:outline-2 focus-visible:outline-md-primary transition-colors sm:h-9 sm:px-3 sm:text-xs"
                >
                  <ArrowDownWideNarrow
                    className="h-3.5 w-3.5 text-md-primary"
                    aria-hidden="true"
                  />
                  <span>{activeSortMeta.label}</span>
                  <ChevronDown
                    className={`h-3 w-3 text-md-on-surface-variant transition-transform duration-150 ${
                      sortMenuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {sortMenuOpen && (
                  <div
                    role="menu"
                    data-testid="sort-filter-menu"
                    aria-label="Sort order"
                    className="m3-stage-in absolute top-full left-0 z-40 mt-2 w-44 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-[20px] border border-md-outline-variant/60 bg-md-surface-container p-1.5 shadow-[0_16px_42px_rgba(0,0,0,0.72)] sm:right-0 sm:left-auto"
                  >
                    {SORT_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const isSelected = sortOrder === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          data-testid={`sort-option-${opt.id}`}
                          onClick={() => {
                            onChangeSortOrder(opt.id);
                            setSortMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                            isSelected
                              ? 'bg-md-primary-container text-md-on-primary-container'
                              : 'text-md-on-surface hover:bg-md-surface-high'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{opt.label}</span>
                          </span>
                          {isSelected && (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Compact Media & Score Dropdowns */}
            {onChangeMediaFilter && (
              <div ref={mediaWrapperRef} className="relative shrink-0">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={mediaMenuOpen}
                  aria-label={`Media filter: ${mediaFilter}`}
                  onClick={() => {
                    setMediaMenuOpen((o) => !o);
                    setSortMenuOpen(false);
                    setScoreMenuOpen(false);
                  }}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium transition-colors sm:h-9 sm:px-3 sm:text-xs ${
                    mediaFilter !== 'all'
                      ? 'border-md-primary/60 bg-md-primary-container text-md-on-primary-container'
                      : 'border-md-outline-variant bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
                  }`}
                >
                  <span>
                    {mediaFilter === 'all'
                      ? 'All'
                      : mediaFilter === 'gif'
                        ? 'GIFs'
                        : mediaFilter === 'image'
                          ? 'Images'
                          : 'Videos'}
                  </span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform duration-150 ${
                      mediaMenuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {mediaMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Media filter"
                    className="m3-stage-in absolute top-full left-0 z-40 mt-2 w-36 overflow-hidden rounded-[20px] border border-md-outline-variant/60 bg-md-surface-container p-1.5 shadow-[0_16px_42px_rgba(0,0,0,0.72)]"
                  >
                    {(
                      [
                        { id: 'all', label: 'All Media' },
                        { id: 'image', label: 'Images' },
                        { id: 'video', label: 'Videos' },
                        { id: 'gif', label: 'GIFs' },
                      ] as Array<{ id: MediaFilter; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={mediaFilter === opt.id}
                        onClick={() => {
                          onChangeMediaFilter(opt.id);
                          setMediaMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                          mediaFilter === opt.id
                            ? 'bg-md-primary-container text-md-on-primary-container'
                            : 'text-md-on-surface hover:bg-md-surface-high'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {mediaFilter === opt.id && (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {onChangeMinScore && (
              <div ref={scoreWrapperRef} className="relative shrink-0">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={scoreMenuOpen}
                  aria-label={`Minimum score: ${minScore > 0 ? `${minScore}+` : 'Any'}`}
                  onClick={() => {
                    setScoreMenuOpen((o) => !o);
                    setSortMenuOpen(false);
                    setMediaMenuOpen(false);
                    setViewMenuOpen(false);
                  }}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors sm:h-9 sm:px-3 sm:text-xs ${
                    minScore > 0
                      ? 'border-md-primary/60 bg-md-primary-container text-md-on-primary-container'
                      : 'border-md-outline-variant bg-md-surface-low text-md-on-surface-variant hover:bg-md-surface-high'
                  }`}
                >
                  <span>{minScore > 0 ? `${minScore}+` : 'Score'}</span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform duration-150 ${
                      scoreMenuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {scoreMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Minimum score"
                    className="m3-stage-in absolute top-full left-0 z-40 mt-2 w-36 overflow-hidden rounded-[20px] border border-md-outline-variant/60 bg-md-surface-container p-1.5 shadow-[0_16px_42px_rgba(0,0,0,0.72)]"
                  >
                    {(
                      [
                        { id: 0, label: 'Any Score' },
                        { id: 25, label: 'Score 25+' },
                        { id: 50, label: 'Score 50+' },
                        { id: 100, label: 'Score 100+' },
                      ] as Array<{ id: MinScoreFilter; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={minScore === opt.id}
                        onClick={() => {
                          onChangeMinScore(opt.id);
                          setScoreMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                          minScore === opt.id
                            ? 'bg-md-primary-container text-md-on-primary-container'
                            : 'text-md-on-surface hover:bg-md-surface-high'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {minScore === opt.id && (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Layout View Mode Dropdown (Gallery / Feed / Reels) */}
            <div ref={viewWrapperRef} className="relative ml-auto shrink-0">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={viewMenuOpen}
                aria-label={`View layout: ${
                  viewMode === 'gallery'
                    ? 'Gallery'
                    : viewMode === 'feed'
                      ? 'Feed'
                      : 'Reels'
                }`}
                onClick={() => {
                  setViewMenuOpen((o) => !o);
                  setSortMenuOpen(false);
                  setMediaMenuOpen(false);
                  setScoreMenuOpen(false);
                }}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium transition-colors sm:h-9 sm:px-3.5 sm:text-xs ${
                  viewMode === 'reels'
                    ? 'border-md-primary/60 bg-md-primary-container text-md-on-primary-container'
                    : 'border-md-outline-variant bg-md-surface-low text-md-on-surface hover:bg-md-surface-high'
                }`}
              >
                {viewMode === 'gallery' ? (
                  <LayoutGrid className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                ) : viewMode === 'feed' ? (
                  <Rows3 className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                ) : (
                  <Film className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {viewMode === 'gallery'
                    ? 'Gallery'
                    : viewMode === 'feed'
                      ? 'Feed'
                      : 'Reels'}
                </span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform duration-150 ${
                    viewMenuOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {viewMenuOpen && (
                <div
                  role="menu"
                  aria-label="Layout view mode"
                  className="m3-stage-in absolute top-full right-0 z-40 mt-2 w-44 overflow-hidden rounded-[20px] border border-md-outline-variant/60 bg-md-surface-container p-1.5 shadow-[0_16px_42px_rgba(0,0,0,0.72)]"
                >
                  {(
                    [
                      {
                        id: 'gallery',
                        label: 'Gallery',
                        desc: 'Masonry grid',
                        Icon: LayoutGrid,
                      },
                      {
                        id: 'feed',
                        label: 'Feed',
                        desc: 'Reddit-style stream',
                        Icon: Rows3,
                      },
                      {
                        id: 'reels',
                        label: 'Reels',
                        desc: 'Vertical swipe',
                        Icon: Film,
                      },
                    ] as Array<{
                      id: ViewMode;
                      label: string;
                      desc: string;
                      Icon: typeof LayoutGrid;
                    }>
                  ).map(({ id, label, desc, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={viewMode === id}
                      onClick={() => {
                        onChangeViewMode(id);
                        setViewMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors ${
                        viewMode === id
                          ? 'bg-md-primary-container text-md-on-primary-container'
                          : 'text-md-on-surface hover:bg-md-surface-high'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block leading-tight">{label}</span>
                          <span className="block text-[10px] font-normal opacity-75">
                            {desc}
                          </span>
                        </span>
                      </span>
                      {viewMode === id && (
                        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {!showFavourites && failedSources.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-md-on-surface-variant sm:text-xs">
            <div className="flex flex-wrap items-center gap-2 text-xs text-md-error">
              <span>
                {failedSources
                  .map((s) =>
                    s.authRequired
                      ? `${SOURCE_NAME[s.source]} needs credentials`
                      : `${SOURCE_NAME[s.source]} unavailable`
                  )
                  .join(' · ')}
              </span>
              {hasAuthFailure && (
                <button
                  type="button"
                  onClick={onOpenAccountsSettings}
                  className="inline-flex items-center gap-1 rounded-full bg-md-error-container/70 px-2.5 py-0.5 text-[11px] font-semibold text-md-on-error-container hover:bg-md-error-container transition-colors"
                >
                  <KeyRound className="h-3 w-3" aria-hidden="true" />
                  <span>Set up in Accounts</span>
                </button>
              )}
              {onRetryFailedSources &&
                failedSources.some((s) => !s.authRequired) && (
                  <button
                    type="button"
                    onClick={onRetryFailedSources}
                    className="inline-flex items-center gap-1 rounded-full border border-md-outline-variant/60 bg-md-surface-high px-2.5 py-0.5 text-[11px] font-semibold text-md-on-surface hover:border-md-primary/60 hover:text-md-primary transition-colors"
                  >
                    <span>Retry</span>
                  </button>
                )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
