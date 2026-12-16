import React from 'react';
import { Hash, X } from 'lucide-react';

interface TagBarProps {
  tags: ReadonlyArray<{ tag: string; count: number }>;
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
}

export const TagBar: React.FC<TagBarProps> = ({ tags, selectedTag, onSelectTag }) => {
  if (tags.length === 0) return null;

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
      <button
        type="button"
        onClick={() => onSelectTag(null)}
        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
          selectedTag === null
            ? 'accent-badge'
            : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/20 hover:text-zinc-200'
        }`}
      >
        All tags
      </button>

      {tags.map(({ tag, count }) => {
        const active = selectedTag === tag;
        return (
          <button
            key={tag}
            type="button"
            onClick={() => onSelectTag(active ? null : tag)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
              active
                ? 'accent-badge'
                : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20 hover:text-white'
            }`}
          >
            <Hash className="h-3 w-3 opacity-70" />
            <span>{tag}</span>
            <span className="ml-0.5 text-[10px] opacity-65">{count}</span>
            {active && <X className="ml-0.5 h-3 w-3" />}
          </button>
        );
      })}
    </div>
  );
};
