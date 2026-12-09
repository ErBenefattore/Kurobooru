import { useEffect, useRef } from 'react';
import { Minus, Plus, Search, X } from 'lucide-react';
import type { BoardAuthMap, TagActionType } from '../types/post';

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

export function TagActionMenu({
  menu,
  onSelectAction,
  onClose,
}: TagActionMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;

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

  if (!menu) return null;

  const menuWidth = 276;
  const estimatedHeight = 220;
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
        maxHeight: `${Math.max(200, vh - 24)}px`,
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
