import type { MouseEvent } from 'react';
import { Search } from 'lucide-react';
import type { BoardPost, CategorizedTags } from '../types/post';

interface CategorizedTagListProps {
  post: BoardPost;
  isLoading?: boolean;
  compact?: boolean;
  highlightedTags?: ReadonlySet<string>;
  onTagClick: (tag: string, rect: DOMRect) => void;
}

interface TagSection {
  key: keyof CategorizedTags;
  title: string;
  pillClass: string;
}

// Styled directly after Reference Image 2: Artists (cyan/blue), Series (violet), Characters (emerald), General (neutral), Meta (outlined muted)
const SECTIONS: TagSection[] = [
  {
    key: 'artists',
    title: 'Artists',
    pillClass:
      'border-sky-400/45 bg-sky-500/15 text-sky-300 hover:border-sky-300/85 hover:bg-sky-500/25',
  },
  {
    key: 'copyrights',
    title: 'Series',
    pillClass:
      'border-violet-400/45 bg-violet-500/15 text-violet-300 hover:border-violet-300/85 hover:bg-violet-500/25',
  },
  {
    key: 'characters',
    title: 'Characters',
    pillClass:
      'border-emerald-400/45 bg-emerald-500/15 text-emerald-300 hover:border-emerald-300/85 hover:bg-emerald-500/26',
  },
  {
    key: 'general',
    title: 'General',
    pillClass:
      'border-md-outline-variant/65 bg-md-surface-high text-md-on-surface hover:border-md-primary/70 hover:bg-md-primary-container hover:text-md-on-primary-container',
  },
  {
    key: 'meta',
    title: 'Meta',
    pillClass:
      'border-md-outline/55 bg-transparent text-md-on-surface-variant hover:border-md-on-surface/55 hover:text-md-on-surface',
  },
];

function isTagHighlighted(
  tag: string,
  highlightedTags?: ReadonlySet<string>
): boolean {
  if (!highlightedTags || highlightedTags.size === 0) return false;
  const lower = tag.trim().toLowerCase();
  if (!lower) return false;
  return (
    highlightedTags.has(lower) ||
    highlightedTags.has(lower.replace(/\s+/g, '_')) ||
    highlightedTags.has(lower.replace(/_/g, ' '))
  );
}

export function CategorizedTagList({
  post,
  isLoading = false,
  compact = false,
  highlightedTags,
  onTagClick,
}: CategorizedTagListProps) {
  const handleClick = (e: MouseEvent<HTMLButtonElement>, tag: string) => {
    e.stopPropagation();
    onTagClick(tag, e.currentTarget.getBoundingClientRect());
  };

  if (isLoading && post.tags.length === 0) {
    return (
      <div className="flex flex-wrap gap-1.5 py-1" aria-label="Loading tags">
        {Array.from({ length: 8 }).map((_, i) => (
          <span
            key={i}
            className="m3-skeleton h-5 rounded-full"
            style={{ width: `${48 + (i % 4) * 18}px` }}
          />
        ))}
      </div>
    );
  }

  const rawCategorized: CategorizedTags = post.categorizedTags || {
    artists: [],
    copyrights: [],
    characters: [],
    general: post.tags,
    meta: [],
  };

  // Sort tags neatly within each category (searched matches first, then alphabetical)
  const sortSectionTags = (tags: string[]): string[] => {
    if (tags.length <= 1) return tags;
    return [...tags].sort((a, b) => {
      const am = isTagHighlighted(a, highlightedTags) ? 0 : 1;
      const bm = isTagHighlighted(b, highlightedTags) ? 0 : 1;
      if (am !== bm) return am - bm;
      return a.localeCompare(b);
    });
  };

  const categorized: CategorizedTags = {
    artists: sortSectionTags(rawCategorized.artists),
    copyrights: sortSectionTags(rawCategorized.copyrights),
    characters: sortSectionTags(rawCategorized.characters),
    general: sortSectionTags(rawCategorized.general),
    meta: sortSectionTags(rawCategorized.meta),
  };

  const nonEmptySections = SECTIONS.filter(
    (section) => categorized[section.key].length > 0
  );

  if (nonEmptySections.length === 0) {
    return (
      <p className="text-[11px] text-md-outline">
        No tags listed for this post.
      </p>
    );
  }

  return (
    <div
      data-testid="categorized-tags-list"
      className={`space-y-3 ${
        compact ? 'max-h-64 overflow-y-auto pr-0.5' : ''
      }`}
    >
      {nonEmptySections.map((section) => {
        const items = categorized[section.key];
        return (
          <div key={section.key} data-tag-category={section.key}>
            <h3 className="font-display mb-1.5 text-xs font-bold tracking-tight text-md-on-surface">
              {section.title}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {items.map((tag) => {
                const matched = isTagHighlighted(tag, highlightedTags);
                return (
                  <button
                    key={`${post.uid}-${section.key}-${tag}`}
                    type="button"
                    data-search-match={matched ? 'true' : undefined}
                    onClick={(e) => handleClick(e, tag)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono transition-colors focus-visible:outline-2 focus-visible:outline-md-primary ${
                      compact ? 'text-[11px]' : 'text-xs'
                    } ${
                      matched
                        ? 'border-md-primary bg-md-primary font-semibold text-md-on-primary shadow-sm ring-2 ring-md-primary/35 hover:bg-md-primary-hover'
                        : section.pillClass
                    }`}
                  >
                    {matched && (
                      <Search
                        className="h-2.5 w-2.5 shrink-0 stroke-[2.5]"
                        aria-hidden="true"
                      />
                    )}
                    <span>{tag}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
