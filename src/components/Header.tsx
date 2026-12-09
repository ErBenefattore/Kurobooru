import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Globe,
  Heart,
  Play,
  RefreshCw,
  Rss,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import type { SourceFilter } from '../types/post';
import { isAndroidAppEnvironment } from '../android/androidApiShim';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  activeSource: SourceFilter;
  onSelectSource: (source: SourceFilter) => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  showFavourites: boolean;
  favouritesCount: number;
  onToggleFavourites: () => void;
  showFollowing?: boolean;
  subscriptionsCount?: number;
  onToggleFollowing?: () => void;
  showForYou?: boolean;
  onToggleForYou?: () => void;
  showHistory?: boolean;
  historyCount?: number;
  onExitHistory?: () => void;
  isLoading: boolean;
  showSearchTrigger?: boolean;
  searchDrawerOpen?: boolean;
  hasActiveQuery?: boolean;
  onToggleSearchDrawer?: () => void;
}

interface SiteMeta {
  id: SourceFilter;
  label: string;
  short: string;
  domain: string;
  badgeClass: string;
  isVideo?: boolean;
}

const SITES: SiteMeta[] = [
  {
    id: 'all',
    label: 'All Sites',
    short: 'ALL',
    domain: 'All 7 boards',
    badgeClass:
      'bg-md-primary-container text-md-on-primary-container border-md-primary/40',
  },
  {
    id: 'danbooru',
    label: 'Danbooru',
    short: 'DB',
    domain: 'danbooru.donmai.us',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-400/45',
  },
  {
    id: 'paheal',
    label: 'Paheal',
    short: 'PH',
    domain: 'rule34.paheal.net',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/45',
  },
  {
    id: 'rule34',
    label: 'Rule34',
    short: '34',
    domain: 'rule34.xxx',
    badgeClass: 'bg-lime-500/20 text-lime-300 border-lime-400/45',
  },
  {
    id: 'gelbooru',
    label: 'Gelbooru',
    short: 'GB',
    domain: 'gelbooru.com',
    badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/45',
  },
  {
    id: 'tbib',
    label: 'TBIB',
    short: 'TB',
    domain: 'tbib.org',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-400/45',
  },
  {
    id: 'allthefallen',
    label: 'ATFBooru',
    short: 'ATF',
    domain: 'booru.allthefallen.moe',
    badgeClass: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/45',
  },
  {
    id: 'rule34video',
    label: 'R34Video',
    short: '34V',
    domain: 'rule34video.com',
    badgeClass: 'bg-teal-500/20 text-teal-300 border-teal-400/45',
    isVideo: true,
  },
];

export function Header({
  activeSource,
  onSelectSource,
  onRefresh,
  onOpenSettings,
  showFavourites,
  favouritesCount,
  onToggleFavourites,
  showFollowing = false,
  subscriptionsCount = 0,
  onToggleFollowing,
  showForYou = false,
  onToggleForYou,
  showHistory = false,
  historyCount = 0,
  onExitHistory,
  isLoading,
  showSearchTrigger = false,
  searchDrawerOpen = false,
  hasActiveQuery = false,
  onToggleSearchDrawer,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const isAndroidApp = isAndroidAppEnvironment();

  const currentSite = SITES.find((s) => s.id === activeSource) || SITES[0];

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        switcherRef.current &&
        !switcherRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header
      className={`sticky top-0 z-30 border-b border-md-outline-variant/45 bg-md-surface/94 backdrop-blur-md ${
        isAndroidApp ? '' : 'pt-[env(safe-area-inset-top)]'
      }`}
    >
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-3 sm:h-15 sm:gap-3 sm:px-6">
        {/* Left: Circular Expanding Site Switcher + Brand */}
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <div ref={switcherRef} className="relative shrink-0">
            <button
              type="button"
              data-testid="site-switcher-trigger"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Switch website (current: ${currentSite.label})`}
              onClick={() => setMenuOpen((o) => !o)}
              className={`group relative inline-flex h-10 w-10 items-center justify-center rounded-full border-2 font-mono text-xs font-bold tracking-tight shadow-sm transition-all duration-200 hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary sm:h-11 sm:w-11 ${
                currentSite.badgeClass
              } ${menuOpen ? 'ring-4 ring-md-primary/25' : ''}`}
            >
              {currentSite.id === 'all' ? (
                <Globe className="h-4 w-4" aria-hidden="true" />
              ) : currentSite.isVideo ? (
                <span className="flex items-center gap-0.5 text-[10px]">
                  <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                  34
                </span>
              ) : (
                <span>{currentSite.short}</span>
              )}
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-md-surface bg-md-surface-highest text-md-on-surface"
              >
                <ChevronDown
                  className={`h-2.5 w-2.5 transition-transform duration-200 ${
                    menuOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {/* Expanding Circular Site Selector Popover */}
            {menuOpen && (
              <div
                role="menu"
                data-testid="site-switcher-menu"
                aria-label="Choose a board website"
                className="m3-stage-in absolute top-full left-0 z-50 mt-2.5 w-[288px] max-w-[calc(100vw-1.5rem)] rounded-[28px] border border-md-outline-variant/60 bg-md-surface-container/98 p-3.5 shadow-[0_20px_54px_rgba(0,0,0,0.72)] backdrop-blur-xl sm:w-[328px]"
              >
                <div className="mb-3 flex items-center justify-between gap-2 px-1.5">
                  <span className="font-display shrink-0 text-xs font-semibold uppercase tracking-wider text-md-primary">
                    Switch Site
                  </span>
                  <span className="truncate text-[11px] text-md-on-surface-variant">
                    {currentSite.domain}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {SITES.map((site) => {
                    const isActive = activeSource === site.id;
                    return (
                      <button
                        key={site.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isActive}
                        data-testid={`site-option-${site.id}`}
                        onClick={() => {
                          onSelectSource(site.id);
                          setMenuOpen(false);
                        }}
                        className={`group/opt flex flex-col items-center gap-1.5 rounded-[20px] p-2 text-center transition-all focus-visible:outline-2 focus-visible:outline-md-primary sm:p-2.5 ${
                          isActive
                            ? 'bg-md-primary-container/55 ring-1 ring-md-primary/65'
                            : 'hover:bg-md-surface-high'
                        }`}
                      >
                        <span
                          className={`relative flex h-11 w-11 items-center justify-center rounded-full border font-mono text-xs font-bold transition-transform duration-150 group-hover/opt:scale-105 sm:h-12 sm:w-12 ${site.badgeClass}`}
                        >
                          {site.id === 'all' ? (
                            <Globe className="h-4.5 w-4.5" aria-hidden="true" />
                          ) : site.isVideo ? (
                            <span className="flex items-center gap-0.5 text-[11px]">
                              <Play
                                className="h-3 w-3 fill-current"
                                aria-hidden="true"
                              />
                              34
                            </span>
                          ) : (
                            <span>{site.short}</span>
                          )}

                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute -right-0.5 -bottom-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-md-primary text-md-on-primary shadow"
                            >
                              <Check className="h-3 w-3 stroke-[3]" />
                            </span>
                          )}
                        </span>

                        <span className="text-[11px] font-medium text-md-on-surface sm:text-xs">
                          {site.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="min-w-0">
            <button
              type="button"
              onClick={() => {
                if (showFavourites) onToggleFavourites();
                if (showFollowing && onToggleFollowing) onToggleFollowing();
                if (showForYou && onToggleForYou) onToggleForYou();
                if (showHistory && onExitHistory) onExitHistory();
                onSelectSource('all');
              }}
              className="font-display block truncate text-left text-base font-semibold tracking-tight text-md-on-surface hover:text-md-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-md-primary transition-colors sm:text-xl"
            >
              Kurobooru
            </button>
            <p className="truncate text-[11px] leading-tight text-md-on-surface-variant">
              {showHistory
                ? `Browsing History · ${historyCount} viewed`
                : showFavourites
                  ? `Favourites · ${currentSite.label}`
                  : showFollowing
                    ? `Following · ${currentSite.label}`
                    : showForYou
                      ? `For You · ${currentSite.label}`
                      : `${currentSite.label} · ${currentSite.domain}`}
            </p>
          </div>
        </div>

        {/* Right: Scrolled Search Trigger, Favourites, Install, Settings & Refresh */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {showSearchTrigger && onToggleSearchDrawer && (
            <button
              type="button"
              data-testid="sticky-search-trigger"
              onClick={onToggleSearchDrawer}
              aria-expanded={searchDrawerOpen}
              aria-label={
                searchDrawerOpen ? 'Close search bar' : 'Open search bar'
              }
              className={`relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary sm:h-10 sm:w-10 ${
                searchDrawerOpen
                  ? 'border-md-primary/70 bg-md-primary-container text-md-on-primary-container'
                  : 'border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface'
              }`}
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              {hasActiveQuery && !searchDrawerOpen && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-md-primary"
                />
              )}
            </button>
          )}

          {onToggleForYou && (
            <button
              type="button"
              data-testid="foryou-toggle-button"
              onClick={onToggleForYou}
              aria-pressed={showForYou}
              aria-label={showForYou ? 'Exit For You feed' : 'View local For You feed'}
              className={`relative inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary sm:h-10 sm:px-3.5 ${
                showForYou
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                  : 'border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface'
              }`}
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span className="hidden md:inline">For You</span>
            </button>
          )}

          {onToggleFollowing && (
            <button
              type="button"
              data-testid="following-toggle-button"
              onClick={onToggleFollowing}
              aria-pressed={showFollowing}
              aria-label={
                showFollowing
                  ? 'Exit following feed'
                  : `View following feed (${subscriptionsCount})`
              }
              className={`relative inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary sm:h-10 sm:px-3.5 ${
                showFollowing
                  ? 'border-md-primary/70 bg-md-primary-container text-md-on-primary-container'
                  : 'border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface'
              }`}
            >
              <Rss className="h-4 w-4" aria-hidden="true" />
              <span className="hidden md:inline">Following</span>
              {showFollowing && subscriptionsCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums">
                  {subscriptionsCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="favourites-toggle-button"
            onClick={onToggleFavourites}
            aria-pressed={showFavourites}
            aria-label={
              showFavourites
                ? 'Exit favourites view'
                : `View saved favourites (${favouritesCount})`
            }
            className={`relative inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary sm:h-10 sm:px-3.5 ${
              showFavourites
                ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                : 'border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface'
            }`}
          >
            <Heart
              className={`h-4 w-4 ${showFavourites ? 'fill-rose-400 text-rose-400' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden md:inline">Favourites</span>
            {showFavourites && favouritesCount > 0 && (
              <span
                data-testid="favourites-count-badge"
                className="font-mono text-[11px] tabular-nums"
              >
                {favouritesCount}
              </span>
            )}
          </button>

          <PWAInstallButton variant="icon" />

          <button
            type="button"
            data-testid="open-settings-button"
            onClick={onOpenSettings}
            aria-label="Open settings"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-md-outline-variant/60 bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-high hover:text-md-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary transition-colors sm:h-10 sm:w-10"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>

          {!showFavourites && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-label="Refresh feed"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-md-primary-container text-xs font-medium text-md-on-primary-container hover:bg-md-primary-container-hover disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary transition-colors sm:h-10 sm:w-auto sm:px-5 sm:text-sm"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
