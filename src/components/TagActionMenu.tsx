import { useEffect, useRef, useState } from 'react';
import { BookOpen, ExternalLink, Loader2, Minus, Plus, Search, X } from 'lucide-react';
import type { BoardAuthMap, TagActionType, TagWikiResponse } from '../types/post';
import { buildAuthHeaders } from '../utils/authHeader';

export interface ActiveTagMenuState {
  tag: string;
  anchorRect: {
    top: number;
    left: number;
    bottom: number;
    right: number;
    width: number;
    height: number;
  };
}

interface TagActionMenuProps {
  menu: ActiveTagMenuState | null;
  siteAuth?: BoardAuthMap;
  onSelectAction: (tag: string, action: TagActionType) => void;
  onClose: () => void;
}

const clientWikiCache = new Map<string, TagWikiResponse>();

export function TagActionMenu({
  menu,
  siteAuth,
  onSelectAction,
  onClose,
}: TagActionMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [wiki, setWiki] = useState<TagWikiResponse | null>(null);
  const [wikiLoading, setWikiLoading] = useState(false);

  useEffect(() => {
    if (!menu) {
      setWiki(null);
      setWikiLoading(false);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleScroll = () => onClose();

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menu, onClose]);

  useEffect(() => {
    if (!menu) return;
    const normTag = menu.tag.trim().toLowerCase().replace(/\s+/g, '_');
    if (!normTag) {
      setWiki(null);
      setWikiLoading(false);
      return;
    }

    const cached = clientWikiCache.get(normTag);
    if (cached) {
      setWiki(cached);
      setWikiLoading(false);
      return;
    }

    let cancelled = false;
    setWiki(null);
    setWikiLoading(true);
    const controller = new AbortController();

    void (async () => {
      try {
        const res = await fetch(
          `/api/tag-wiki?tag=${encodeURIComponent(normTag)}`,
          {
            headers: buildAuthHeaders(siteAuth),
            signal: controller.signal,
          }
        );
        if (!res.ok) throw new Error('wiki failed');
        const data = (await res.json()) as TagWikiResponse;
        if (!cancelled) {
          if (clientWikiCache.size > 200) {
            const first = clientWikiCache.keys().next().value;
            if (first !== undefined) clientWikiCache.delete(first);
          }
          clientWikiCache.set(normTag, data);
          setWiki(data);
        }
      } catch {
        if (!cancelled) {
          setWiki({
            tag: normTag,
            title: normTag,
            summary: '',
            otherNames: [],
            wikiUrl: null,
            found: false,
          });
        }
      } finally {
        if (!cancelled) setWikiLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [menu, siteAuth]);

  if (!menu) return null;

  const menuWidth = 304;
  const estimatedHeight = 320;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  let left = menu.anchorRect.left;
  if (left + menuWidth > vw - 12) {
    left = Math.max(12, vw - menuWidth - 12);
  }
  if (left < 12) left = 12;

  let top = menu.anchorRect.bottom + 8;
  if (top + estimatedHeight > vh - 12) {
    top = Math.max(12, menu.anchorRect.top - estimatedHeight - 8);
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Tag actions for ${menu.tag}`}
      style={{
        top: `${top}px`,
        left: `${left}px`,
        width: `${Math.min(menuWidth, vw - 24)}px`,
        maxHeight: `${Math.max(220, vh - 24)}px`,
      }}
      className="fixed z-[75] overflow-y-auto rounded-[20px] border border-md-outline-variant/60 bg-md-surface-high p-2 shadow-[0_20px_50px_rgba(0,0,0,0.7)]"
    >
      <div className="mb-1 flex items-center justify-between gap-2 border-b border-md-outline-variant/45 px-3 py-2">
        <span className="truncate font-mono text-xs font-medium text-md-primary">
          {menu.tag}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close tag menu"
          className="flex h-6 w-6 items-center justify-center rounded-full text-md-on-surface-variant hover:bg-md-surface-highest hover:text-md-on-surface"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Tag Wiki Preview */}
      <div className="mb-1.5 rounded-xl border border-md-outline-variant/35 bg-md-surface-container/80 px-3 py-2">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-md-on-surface-variant">
            <BookOpen className="h-3 w-3 text-md-primary" aria-hidden="true" />
            <span>Tag Wiki</span>
          </span>
          {wiki?.wikiUrl && (
            <a
              href={wiki.wikiUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-md-primary hover:underline"
            >
              <span>Full wiki</span>
              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
            </a>
          )}
        </div>

        {wikiLoading ? (
          <div className="flex items-center gap-2 py-1 text-[11px] text-md-on-surface-variant">
            <Loader2 className="h-3 w-3 animate-spin text-md-primary" aria-hidden="true" />
            <span>Loading wiki summary…</span>
          </div>
        ) : wiki?.found && wiki.summary ? (
          <div className="space-y-1.5">
            <p className="line-clamp-4 text-[11px] leading-relaxed text-md-on-surface/90">
              {wiki.summary}
            </p>
            {wiki.otherNames.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {wiki.otherNames.slice(0, 4).map((alias) => (
                  <span
                    key={alias}
                    className="rounded-md bg-md-surface-high px-1.5 py-0.5 text-[10px] text-md-on-surface-variant"
                  >
                    {alias}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="text-[11px] italic text-md-on-surface-variant/80">
            No wiki description available for this tag.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-0.5">
        <button
          type="button"
          role="menuitem"
          onClick={() => onSelectAction(menu.tag, 'only')}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-md-on-surface hover:bg-md-surface-highest focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
        >
          <Search
            className="h-4 w-4 shrink-0 text-md-primary"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div>Search ONLY this tag</div>
            <div className="text-[11px] font-normal text-md-on-surface-variant">
              Replace current search query
            </div>
          </div>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => onSelectAction(menu.tag, 'add')}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-md-on-surface hover:bg-md-surface-highest focus-visible:outline-2 focus-visible:outline-md-primary transition-colors"
        >
          <Plus
            className="h-4 w-4 shrink-0 text-md-on-primary-container"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div>Add to current search</div>
            <div className="text-[11px] font-normal text-md-on-surface-variant">
              Combine with active tags
            </div>
          </div>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => onSelectAction(menu.tag, 'exclude')}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-md-on-error-container hover:bg-md-error-container/45 focus-visible:outline-2 focus-visible:outline-md-error transition-colors"
        >
          <Minus
            className="h-4 w-4 shrink-0 text-md-error"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div>Exclude this tag</div>
            <div className="text-[11px] font-normal text-md-error/85">
              Append -{menu.tag} to filter out
            </div>
          </div>
        </button>
      </div>
    </div>
  );
}
