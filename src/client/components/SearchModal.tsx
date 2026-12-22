import { useEffect, useMemo, useRef } from 'react';
import { Play, Search, X } from 'lucide-react';
import type { CatalogShow } from '../../shared/catalog';

interface SearchModalProps {
  open: boolean;
  query: string;
  placeholder: string;
  shows: CatalogShow[];
  categories: string[];
  onQueryChange: (q: string) => void;
  onSelectCategory: (cat: string) => void;
  onPlayShow: (show: CatalogShow) => void;
  onClose: () => void;
}

export function SearchModal({
  open,
  query,
  placeholder,
  shows,
  categories,
  onQueryChange,
  onSelectCategory,
  onPlayShow,
  onClose,
}: SearchModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return shows.slice(0, 8);
    return shows
      .filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.subtitle.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.episodes.some(
            (ep) =>
              ep.title.toLowerCase().includes(q) ||
              ep.tags.some((t) => t.toLowerCase().includes(q))
          )
      )
      .slice(0, 14);
  }, [query, shows]);

  if (!open) return null;

  return (
    <div className="lm-search-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Search catalog">
      <div className="lm-search-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lm-search-bar">
          <Search size={18} className="lm-search-icon" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={placeholder}
          />
          {query && (
            <button type="button" className="lm-search-clear" onClick={() => onQueryChange('')} aria-label="Clear search">
              Clear
            </button>
          )}
          <button type="button" className="lm-icon-btn" onClick={onClose} aria-label="Close search">
            <X size={18} />
          </button>
        </div>

        <div className="lm-search-cats">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className="lm-cat-pill"
              onClick={() => {
                onSelectCategory(cat);
                onClose();
              }}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="lm-search-results">
          {matches.length > 0 ? (
            matches.map((show) => (
              <button
                key={show.id}
                type="button"
                className="lm-search-result-row"
                onClick={() => {
                  onPlayShow(show);
                  onClose();
                }}
              >
                <img src={show.poster} alt={show.title} loading="lazy" />
                <div className="lm-search-result-meta">
                  <strong>{show.title}</strong>
                  <span>
                    {show.category} • {show.primaryItem.year || show.quality}
                  </span>
                </div>
                <span className="lm-search-play">
                  <Play size={15} fill="currentColor" />
                </span>
              </button>
            ))
          ) : (
            <div className="lm-empty-inline">
              No titles match <strong>&ldquo;{query}&rdquo;</strong>. Try a different keyword.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
