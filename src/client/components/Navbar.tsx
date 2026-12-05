import { Film, Sparkles } from 'lucide-react';

interface NavbarProps {
  scrolled: boolean;
  onScrollToSection: (sectionId: string) => void;
}

export function Navbar({ scrolled, onScrollToSection }: NavbarProps) {
  return (
    <header className={`lm-navbar ${scrolled ? 'is-scrolled' : ''}`}>
      <div className="lm-navbar-inner">
        <button
          type="button"
          className="lm-brand"
          onClick={() => onScrollToSection('hero-section')}
        >
          <span className="lm-brand-orb">
            <Sparkles size={15} strokeWidth={2.4} />
          </span>
          <span className="lm-brand-name">LUMINA</span>
        </button>

        <nav className="lm-nav-pills" aria-label="Primary navigation">
          <button type="button" onClick={() => onScrollToSection('player-stage')}>
            Watch
          </button>
          <button type="button" onClick={() => onScrollToSection('scenes-row')}>
            Scenes
          </button>
          <button type="button" onClick={() => onScrollToSection('catalog-row')}>
            Catalog
          </button>
        </nav>

        <button
          type="button"
          className="lm-nav-badge"
          onClick={() => onScrollToSection('player-stage')}
        >
          <Film size={14} />
          <span>Cinema</span>
        </button>
      </div>
    </header>
  );
}
