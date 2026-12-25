import { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';

interface LoadMoreBarProps {
  hasMore: boolean;
  loadingMore: boolean;
  loadedCount: number;
  totalCount?: number;
  onLoadMore: () => void;
}

export function LoadMoreBar({
  hasMore,
  loadingMore,
  loadedCount,
  totalCount,
  onLoadMore,
}: LoadMoreBarProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hasMore || loadingMore) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, onLoadMore]);

  if (!hasMore && (!totalCount || totalCount <= loadedCount)) return null;

  return (
    <div
      ref={sentinelRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '10px',
        padding: '22px 12px 12px',
      }}
    >
      {typeof totalCount === 'number' && totalCount > 0 && (
        <span style={{ fontSize: '12px', opacity: 0.68 }}>
          Showing {loadedCount.toLocaleString()} of {totalCount.toLocaleString()} titles
        </span>
      )}
      {hasMore && (
        <button
          type="button"
          className="lm-btn-secondary"
          disabled={loadingMore}
          onClick={onLoadMore}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            minWidth: '150px',
            justifyContent: 'center',
          }}
        >
          {loadingMore ? (
            <>
              <Loader2 size={15} className="lm-spin" />
              Loading...
            </>
          ) : (
            'Load More'
          )}
        </button>
      )}
    </div>
  );
}
