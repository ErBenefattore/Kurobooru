import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ImageOff, RefreshCw } from 'lucide-react';
import { resolveDirectCdnImageUrl } from '../utils/authHeader';

// Limit simultaneous multi-MB full-size upgrades so fast previews, videos, and /api/posts
// are never starved behind 6 concurrent 15 MB PNG downloads on HTTP/1.1 localhost proxies.
const MAX_CONCURRENT_FULL_UPGRADES = 3;
let activeFullUpgrades = 0;
const fullUpgradeQueue: Array<() => void> = [];

function enqueueFullUpgrade(grant: () => void): () => void {
  let active = false;
  let cancelled = false;

  const tryStart = () => {
    if (cancelled || active) return;
    if (activeFullUpgrades < MAX_CONCURRENT_FULL_UPGRADES) {
      active = true;
      activeFullUpgrades++;
      grant();
    } else {
      fullUpgradeQueue.push(tryStart);
    }
  };

  tryStart();

  return () => {
    if (cancelled) return;
    cancelled = true;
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
  onImageClick?: () => void;
  onPrefetch?: () => void;
  imageAriaLabel?: string;
  buttonClassName?: string;
  overlay?: ReactNode;
}

export function ResilientImage({
  src,
  fallbackSrc,
  placeholderSrc,
  alt,
  className = '',
  containerClassName = '',
  loadingMinHeightClass = 'min-h-[180px]',
  aspectRatio = null,
  priority = false,
  onImageClick,
  onPrefetch,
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
    pushUnique(src);
    if (fallbackSrc) {
      pushUnique(resolveDirectCdnImageUrl(fallbackSrc));
      pushUnique(fallbackSrc);
    }
    return list;
  }, [src, fallbackSrc]);

  const resolvedPlaceholder = useMemo(
    () => (placeholderSrc ? resolveDirectCdnImageUrl(placeholderSrc) || placeholderSrc : undefined),
    [placeholderSrc]
  );

  const containerRef = useRef<HTMLSpanElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const releaseSlotRef = useRef<(() => void) | null>(null);

  const [candidateIdx, setCandidateIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [placeholderLoaded, setPlaceholderLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const hasStagedPlaceholder = Boolean(
    resolvedPlaceholder && placeholderSrc && placeholderSrc !== src
  );
  const needsStagedUpgrade = hasStagedPlaceholder && !priority;

  const [inView, setInView] = useState(!needsStagedUpgrade);
  const [upgradeReady, setUpgradeReady] = useState(!needsStagedUpgrade);

  const baseSrc = candidates[candidateIdx] || src;
  const activeSrc =
    retryCount > 0
      ? `${src}${src.includes('?') ? '&' : '?'}retry=${retryCount}`
      : baseSrc;

  useEffect(() => {
    setCandidateIdx(0);
    setFailed(false);
    setRetryCount(0);
    setPlaceholderLoaded(false);
    const staged = Boolean(
      resolvedPlaceholder && placeholderSrc && placeholderSrc !== src && !priority
    );
    setInView(!staged);
    setUpgradeReady(!staged);
    const img = imgRef.current;
    if (!staged && img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src, fallbackSrc, placeholderSrc, resolvedPlaceholder, priority]);

  // Only start downloading heavy full-size upgrades when the card is near/in the viewport
  useEffect(() => {
    if (!needsStagedUpgrade || inView) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '260px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [needsStagedUpgrade, inView]);

  // Wait briefly for the fast preview to paint, then acquire one of the 3 full-size upgrade slots
  useEffect(() => {
    if (!needsStagedUpgrade || !inView || loaded || failed) return;
    let fallbackTimer: number | null = null;
    let started = false;

    const requestSlot = () => {
      if (started) return;
      started = true;
      releaseSlotRef.current?.();
      releaseSlotRef.current = enqueueFullUpgrade(() => {
        setUpgradeReady(true);
      });
    };

    if (placeholderLoaded) {
      requestSlot();
    } else {
      fallbackTimer = window.setTimeout(requestSlot, 320);
    }

    return () => {
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
    };
  }, [needsStagedUpgrade, inView, placeholderLoaded, loaded, failed]);

  useEffect(() => {
    return () => {
      releaseSlotRef.current?.();
      releaseSlotRef.current = null;
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
    };
  }, []);

  const releaseUpgradeSlot = () => {
    releaseSlotRef.current?.();
    releaseSlotRef.current = null;
  };

  const handleLoad = () => {
    releaseUpgradeSlot();
    setLoaded(true);
  };

  const handleError = () => {
    if (retryCount === 0 && candidateIdx + 1 < candidates.length) {
      setCandidateIdx((idx) => idx + 1);
      return;
    }
    releaseUpgradeSlot();
    setFailed(true);
    setLoaded(true);
  };

  const handleRetry = () => {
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
    }, 160);
  };

  const cancelPrefetch = () => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const style =
    aspectRatio && aspectRatio > 0.2 && aspectRatio < 5 && !loaded
      ? { aspectRatio: `${aspectRatio}` }
      : undefined;

  const showPlaceholder = Boolean(
    resolvedPlaceholder &&
      resolvedPlaceholder !== activeSrc &&
      placeholderSrc !== src &&
      !loaded &&
      !failed
  );

  if (failed) {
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
          src={resolvedPlaceholder}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
          referrerPolicy="no-referrer"
          aria-hidden="true"
          onLoad={() => setPlaceholderLoaded(true)}
          onError={() => setPlaceholderLoaded(true)}
          className={`${className} ${
            isThumbPlaceholder ? 'scale-[1.01] blur-[3px] opacity-95' : ''
          } transition-opacity duration-200`}
        />
      )}

      {!loaded && (!showPlaceholder || !placeholderLoaded) && (
        <span
          aria-hidden="true"
          className="m3-skeleton absolute inset-0 block"
        />
      )}

      {upgradeReady && (
        <img
          ref={imgRef}
          src={activeSrc}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : needsStagedUpgrade ? 'low' : 'auto'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={handleLoad}
          onError={handleError}
          className={`${className} ${
            showPlaceholder ? 'absolute inset-0 h-full w-full' : ''
          } transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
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
}
