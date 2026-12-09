import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ImageOff, RefreshCw } from 'lucide-react';
import {
  resolveDirectCdnImageUrl,
  toShardedImageProxyUrl,
} from '../utils/authHeader';

// Limit simultaneous multi-MB full-size upgrades so fast previews, videos, and /api/posts
// are never starved behind concurrent 15 MB PNG downloads on HTTP/1.1 localhost proxies.
// Single shared lookahead observer for all cards (~2 screens ahead) so images start
// fetching & decoding well before scrolling into view, with O(1) observer overhead.
const lookaheadCallbacks = new WeakMap<Element, () => void>();
let sharedLookaheadObserver: IntersectionObserver | null = null;

function observeLookahead(el: Element, onEnter: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onEnter();
    return () => undefined;
  }
  if (!sharedLookaheadObserver) {
    sharedLookaheadObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const cb = lookaheadCallbacks.get(entry.target);
          if (cb) {
            lookaheadCallbacks.delete(entry.target);
            sharedLookaheadObserver?.unobserve(entry.target);
            cb();
          }
        }
      },
      { rootMargin: '1500px 0px' }
    );
  }
  lookaheadCallbacks.set(el, onEnter);
  sharedLookaheadObserver.observe(el);
  return () => {
    lookaheadCallbacks.delete(el);
    sharedLookaheadObserver?.unobserve(el);
  };
}

const MAX_CONCURRENT_FULL_UPGRADES = 6;
const FULL_UPGRADE_WATCHDOG_MS = 12_000;
let activeFullUpgrades = 0;
const fullUpgradeQueue: Array<() => void> = [];

function enqueueFullUpgrade(grant: () => void, highPriority = false): () => void {
  let active = false;
  let cancelled = false;
  let watchdogTimer: number | null = null;

  const release = () => {
    if (cancelled) return;
    cancelled = true;
    if (watchdogTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
    if (active) {
      active = false;
      activeFullUpgrades = Math.max(0, activeFullUpgrades - 1);
      const next = fullUpgradeQueue.shift();
      if (next) next();
    } else {
      const idx = fullUpgradeQueue.indexOf(tryStart);
      if (idx >= 0) fullUpgradeQueue.splice(idx, 1);
    }
  };

  const tryStart = () => {
    if (cancelled || active) return;
    if (activeFullUpgrades < MAX_CONCURRENT_FULL_UPGRADES) {
      active = true;
      activeFullUpgrades++;
      if (typeof window !== 'undefined') {
        watchdogTimer = window.setTimeout(release, FULL_UPGRADE_WATCHDOG_MS);
      }
      grant();
    } else if (highPriority) {
      fullUpgradeQueue.unshift(tryStart);
    } else {
      fullUpgradeQueue.push(tryStart);
    }
  };

  tryStart();

  return release;
}

interface ResilientImageProps {
  src: string;
  fallbackSrc?: string;
  placeholderSrc?: string;
  alt: string;
  className?: string;
  containerClassName?: string;
  loadingMinHeightClass?: string;
  aspectRatio?: number | null;
  priority?: boolean;
  immediate?: boolean;
  onImageClick?: () => void;
  onPrefetch?: () => void;
  onPermanentError?: () => void;
  hideOnPermanentError?: boolean;
  imageAriaLabel?: string;
  buttonClassName?: string;
  overlay?: ReactNode;
}

const AUTO_RETRY_DELAYS_MS = [750, 1850];

export const ResilientImage = memo(function ResilientImage({
  src,
  fallbackSrc,
  placeholderSrc,
  alt,
  className = '',
  containerClassName = '',
  loadingMinHeightClass = 'min-h-[180px]',
  aspectRatio = null,
  priority = false,
  immediate = false,
  onImageClick,
  onPrefetch,
  onPermanentError,
  hideOnPermanentError = false,
  imageAriaLabel,
  buttonClassName = 'relative block w-full text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-md-primary',
  overlay,
}: ResilientImageProps) {
  const candidates = useMemo(() => {
    const list: string[] = [];
    const pushUnique = (u?: string | null) => {
      if (u && !list.includes(u)) list.push(u);
    };
    pushUnique(resolveDirectCdnImageUrl(src));
    pushUnique(toShardedImageProxyUrl(src));
    if (fallbackSrc) {
      pushUnique(resolveDirectCdnImageUrl(fallbackSrc));
      pushUnique(toShardedImageProxyUrl(fallbackSrc));
    }
    return list;
  }, [src, fallbackSrc]);

  const placeholderCandidates = useMemo(() => {
    const list: string[] = [];
    if (!placeholderSrc) return list;
    const direct = resolveDirectCdnImageUrl(placeholderSrc);
    if (direct && !list.includes(direct)) list.push(direct);
    const sharded = toShardedImageProxyUrl(placeholderSrc);
    if (sharded && !list.includes(sharded)) list.push(sharded);
    return list;
  }, [placeholderSrc]);

  const containerRef = useRef<HTMLSpanElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const placeholderImgRef = useRef<HTMLImageElement | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const autoRetryTimerRef = useRef<number | null>(null);
  const releaseSlotRef = useRef<(() => void) | null>(null);
  const loadGenRef = useRef(0);
  const mountedRef = useRef(true);
  const onPermanentErrorRef = useRef(onPermanentError);
  onPermanentErrorRef.current = onPermanentError;
  const reportedPermanentErrorRef = useRef(false);

  const [candidateIdx, setCandidateIdx] = useState(0);
  const [placeholderIdx, setPlaceholderIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [placeholderLoaded, setPlaceholderLoaded] = useState(false);
  const [placeholderFailed, setPlaceholderFailed] = useState(false);
  const [placeholderDismissed, setPlaceholderDismissed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [autoRetryPending, setAutoRetryPending] = useState(false);

  const resolvedPlaceholder = placeholderCandidates[placeholderIdx];

  const hasStagedPlaceholder = Boolean(
    resolvedPlaceholder && placeholderSrc && placeholderSrc !== src
  );
  const needsStagedUpgrade = hasStagedPlaceholder && !immediate;

  const [inView, setInView] = useState(!needsStagedUpgrade || priority);
  const [nearViewport, setNearViewport] = useState(priority || immediate);
  const [upgradeReady, setUpgradeReady] = useState(!needsStagedUpgrade);

  const baseSrc = candidates[candidateIdx] || src;
  const activeSrc =
    retryCount > 0
      ? `${baseSrc}${baseSrc.includes('?') ? '&' : '?'}retry=${retryCount}`
      : baseSrc;

  useEffect(() => {
    loadGenRef.current += 1;
    reportedPermanentErrorRef.current = false;
    if (autoRetryTimerRef.current !== null) {
      window.clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    releaseSlotRef.current?.();
    releaseSlotRef.current = null;
    setCandidateIdx(0);
    setPlaceholderIdx(0);
    setFailed(false);
    setRetryCount(0);
    setAutoRetryPending(false);
    const pImg = placeholderImgRef.current;
    setPlaceholderLoaded(Boolean(pImg && pImg.complete && pImg.naturalWidth > 0));
    setPlaceholderFailed(false);
    setPlaceholderDismissed(false);
    const firstPlaceholder = placeholderCandidates[0];
    const staged = Boolean(
      firstPlaceholder && placeholderSrc && placeholderSrc !== src && !immediate
    );
    setInView(!staged || priority);
    setNearViewport(priority || immediate);
    setUpgradeReady(!staged);
    const img = imgRef.current;
    if (!staged && img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
      setPlaceholderDismissed(true);
    } else {
      setLoaded(false);
    }
  }, [src, fallbackSrc, placeholderSrc, placeholderCandidates, priority, immediate]);

  // Flip loading="eager" ~1500px ahead of the viewport via 1 shared observer
  useEffect(() => {
    if (nearViewport || loaded) return;
    const node = containerRef.current;
    if (!node) return;
    return observeLookahead(node, () => setNearViewport(true));
  }, [nearViewport, loaded]);

  // Only start downloading heavy full-size upgrades when the card is near/in the viewport;
  // if a card scrolls out of view before its slot is granted, release the queued slot.
  useEffect(() => {
    if (!needsStagedUpgrade || upgradeReady || loaded) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const isIntersecting = Boolean(entries[0]?.isIntersecting);
        if (isIntersecting) {
          setInView(true);
        } else {
          setInView(false);
          releaseSlotRef.current?.();
          releaseSlotRef.current = null;
        }
      },
      { rootMargin: '900px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [needsStagedUpgrade, upgradeReady, loaded]);

  // Wait briefly for the fast preview to paint, then acquire one of the full-size upgrade slots
  useEffect(() => {
    if (!needsStagedUpgrade || !inView || upgradeReady || loaded || failed) return;
    let fallbackTimer: number | null = null;
    let started = false;

    const requestSlot = () => {
      if (started) return;
      started = true;
      releaseSlotRef.current?.();
      releaseSlotRef.current = enqueueFullUpgrade(() => {
        setUpgradeReady(true);
      }, priority);
    };

    if (placeholderLoaded) {
      requestSlot();
    } else {
      fallbackTimer = window.setTimeout(requestSlot, 180);
    }

    return () => {
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
    };
  }, [needsStagedUpgrade, inView, upgradeReady, placeholderLoaded, loaded, failed, priority]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseSlotRef.current?.();
      releaseSlotRef.current = null;
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
      if (autoRetryTimerRef.current !== null) {
        window.clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
      }
    };
  }, []);

  const releaseUpgradeSlot = () => {
    releaseSlotRef.current?.();
    releaseSlotRef.current = null;
  };

  const handleLoad = () => {
    const gen = loadGenRef.current;
    const img = imgRef.current;
    const finish = () => {
      if (!mountedRef.current || loadGenRef.current !== gen) return;
      releaseUpgradeSlot();
      setLoaded(true);
    };

    if (hasStagedPlaceholder && img && typeof img.decode === 'function') {
      img.decode().then(finish, finish);
    } else {
      finish();
    }
  };

  const handleError = () => {
    // 1. Cycle through all remaining URL candidates (direct CDN, sharded proxy, fallback preview)
    if (candidateIdx + 1 < candidates.length) {
      setCandidateIdx((idx) => idx + 1);
      return;
    }

    // 2. Silently auto-retry transient load failures before treating as permanently unavailable
    if (retryCount < AUTO_RETRY_DELAYS_MS.length) {
      const delayMs = AUTO_RETRY_DELAYS_MS[retryCount];
      const gen = loadGenRef.current;
      setAutoRetryPending(true);
      if (autoRetryTimerRef.current !== null) {
        window.clearTimeout(autoRetryTimerRef.current);
      }
      autoRetryTimerRef.current = window.setTimeout(() => {
        autoRetryTimerRef.current = null;
        if (!mountedRef.current || loadGenRef.current !== gen) return;
        setAutoRetryPending(false);
        setCandidateIdx(0);
        setUpgradeReady(true);
        setRetryCount((c) => c + 1);
      }, delayMs);
      return;
    }

    // 3. All candidates & auto-retries exhausted -> genuinely unavailable
    releaseUpgradeSlot();
    setAutoRetryPending(false);
    setFailed(true);
    setLoaded(true);
    if (!reportedPermanentErrorRef.current) {
      reportedPermanentErrorRef.current = true;
      onPermanentErrorRef.current?.();
    }
  };

  const handleRetry = () => {
    if (autoRetryTimerRef.current !== null) {
      window.clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    reportedPermanentErrorRef.current = false;
    setAutoRetryPending(false);
    setFailed(false);
    setLoaded(false);
    setCandidateIdx(0);
    setUpgradeReady(true);
    setRetryCount((c) => c + 1);
  };

  const schedulePrefetch = () => {
    if (!onPrefetch) return;
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
    }
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      onPrefetch();
    }, 90);
  };

  const cancelPrefetch = () => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const showPlaceholder = Boolean(
    resolvedPlaceholder &&
      resolvedPlaceholder !== activeSrc &&
      placeholderSrc !== src &&
      !placeholderFailed &&
      !placeholderDismissed &&
      !failed
  );

  // Keep placeholder painted underneath until the decoded full-res image finishes its 200ms fade-in
  useEffect(() => {
    if (!loaded || !showPlaceholder) return;
    const timer = window.setTimeout(() => {
      setPlaceholderDismissed(true);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [loaded, showPlaceholder]);

  const style =
    aspectRatio && aspectRatio > 0.2 && aspectRatio < 5 && (!loaded || showPlaceholder)
      ? { aspectRatio: `${aspectRatio}` }
      : undefined;

  if (failed) {
    if (hideOnPermanentError) {
      return null;
    }
    return (
      <div
        className={`relative overflow-hidden bg-md-surface-low ${containerClassName}`}
      >
        <div className="flex min-h-[180px] flex-col items-center justify-center gap-2 p-6 text-center text-md-outline">
          <ImageOff className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs">Image unavailable</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleRetry();
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-md-surface-high px-3 py-1 text-xs font-medium text-md-on-surface hover:bg-md-surface-highest focus-visible:outline-2 focus-visible:outline-md-primary"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const isThumbPlaceholder = Boolean(
    placeholderSrc && placeholderSrc.includes('mode=thumb')
  );

  const mediaContent = (
    <span
      ref={containerRef}
      style={style}
      className={`relative block overflow-hidden bg-md-surface-low ${
        !loaded && !aspectRatio && !showPlaceholder ? loadingMinHeightClass : ''
      } ${containerClassName}`}
    >
      {showPlaceholder && (
        <img
          ref={placeholderImgRef}
          src={resolvedPlaceholder}
          alt=""
          loading={priority || nearViewport ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding={immediate ? 'sync' : 'async'}
          referrerPolicy="no-referrer"
          aria-hidden="true"
          onLoad={() => setPlaceholderLoaded(true)}
          onError={() => {
            if (placeholderIdx + 1 < placeholderCandidates.length) {
              setPlaceholderIdx((i) => i + 1);
            } else {
              setPlaceholderFailed(true);
              setPlaceholderLoaded(true);
            }
          }}
          className={`${className} ${
            isThumbPlaceholder ? 'scale-[1.01] blur-[3px]' : ''
          } transition-opacity duration-200 ${
            placeholderLoaded ? (isThumbPlaceholder ? 'opacity-95' : 'opacity-100') : 'opacity-0'
          }`}
        />
      )}

      {!loaded && (!showPlaceholder || !placeholderLoaded || placeholderFailed) && (
        <span
          aria-hidden="true"
          className="m3-skeleton absolute inset-0 block"
        />
      )}

      {upgradeReady && !autoRetryPending && (
        <img
          ref={imgRef}
          src={activeSrc}
          alt={loaded ? alt : ''}
          loading={needsStagedUpgrade || priority || nearViewport ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : needsStagedUpgrade ? 'low' : 'auto'}
          decoding={priority && !immediate ? 'sync' : 'async'}
          referrerPolicy="no-referrer"
          onLoad={handleLoad}
          onError={handleError}
          className={`${className} ${
            showPlaceholder ? 'absolute inset-0 h-full w-full' : ''
          } transition-opacity duration-100 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}

      {overlay}
    </span>
  );

  if (onImageClick) {
    return (
      <button
        type="button"
        onClick={onImageClick}
        onPointerDown={() => onPrefetch?.()}
        onMouseEnter={schedulePrefetch}
        onMouseLeave={cancelPrefetch}
        onFocus={onPrefetch}
        aria-label={imageAriaLabel || alt}
        className={buttonClassName}
      >
        {mediaContent}
      </button>
    );
  }

  return mediaContent;
});
