import { Plus, Search, Sparkles, Tv } from 'lucide-react';

interface NavbarProps {
  scrolled: boolean;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onOpenAddModal: () => void;
  onScrollToSection: (sectionId: string) => void;
}

export function Navbar({
  scrolled,
  searchQuery,
  onSearchChange,
  onOpenAddModal,
  onScrollToSection,
}: NavbarProps) {
  return (
    <header className={`cd-navbar ${scrolled ? 'is-scrolled' : ''}`}>
      <div className="cd-navbar-inner">
        <div className="cd-nav-left">
          <button
            type="button"
            className="cd-brand"
            onClick={() => onScrollToSection('hero-section')}
          >
            <span className="cd-brand-mark">
              <Tv size={16} strokeWidth={2.4} />
            </span>
            <span className="cd-brand-text">
              CINE<span className="cd-brand-accent">DRIVE</span>
            </span>
          </button>

          <nav className="cd-nav-links" aria-label="Primary navigation">
            <button type="button" onClick={() => onScrollToSection('hero-section')}>
              Featured
            </button>
            <button type="button" onClick={() => onScrollToSection('player-stage')}>
              Now Playing
            </button>
            <button type="button" onClick={() => onScrollToSection('chapters-row')}>
              Scenes
            </button>
            <button type="button" onClick={() => onScrollToSection('library-row')}>
              Library
            </button>
          </nav>
        </div>

        <div className="cd-nav-right">
          <div className="cd-search-box">
            <Search size={15} className="cd-search-icon" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Filter titles or IDs..."
              aria-label="Filter library"
            />
          </div>

          <button type="button" className="cd-nav-cta" onClick={onOpenAddModal}>
            <Plus size={16} strokeWidth={2.5} />
            <span>Add Drive Link</span>
            <Sparkles size={13} className="cd-hide-sm" />
          </button>
        </div>
      </div>
    </header>
  );
}
