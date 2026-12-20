import { Fragment } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { TableIcon } from './tabletopIcons.jsx';
import './hubs.css';

export const REPO_URL = 'https://github.com/bigintersmind/dicewarsjs';

export const NAV_TABS = [
  { id: 'title', label: 'Battle', icon: 'home' },
  { id: 'arena', label: 'Arena', icon: 'swords' },
  { id: 'tournament', label: 'Tournament', icon: 'trophy' },
  { id: 'onlineLeaderboard', label: 'Leaderboard', icon: 'podium' },
];

export function MenuScreen({ title, subtitle, children, focusTitleOnMount = false }) {
  const titleRef = useRef(null);
  // TopNav owns focus when present. Standalone screens can opt in here.
  useEffect(() => {
    if (focusTitleOnMount) titleRef.current.focus({ preventScroll: true });
  }, []);

  return (
    <main className="hub-main" aria-labelledby="hub-title">
      <div className="hub-page">
        <div className="hub-intro">
          <h1 className="dw-screen-title" id="hub-title" tabIndex={-1} ref={titleRef}>
            {title}
          </h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}

export function TopNav({ active, onNavigate, animate = true }) {
  // The footer button has unmounted. On later tab changes, leave focus alone.
  const activeRef = useRef(null);
  useEffect(() => {
    activeRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <nav className={animate ? 'dw-topnav dw-topnav-drop' : 'dw-topnav'} aria-label="Game screens">
      <div className="dw-topnav-rail">
        {NAV_TABS.map(tab => (
          <button
            key={tab.id}
            type="button"
            className="dw-tab"
            ref={tab.id === active ? activeRef : undefined}
            aria-current={tab.id === active ? 'page' : undefined}
            onClick={tab.id === active ? undefined : () => onNavigate(tab.id)}
          >
            <TableIcon name={tab.icon} />
            {tab.label}
          </button>
        ))}
      </div>
    </nav>
  );
}

export function FooterNav({ onNavigate }) {
  const links = NAV_TABS.filter(tab => tab.id !== 'title');
  return (
    <nav className="dw-footnav" aria-label="More game modes">
      {links.map((tab, i) => (
        <Fragment key={tab.id}>
          {i > 0 && (
            <span className="dw-footnav-sep" aria-hidden="true">
              &middot;
            </span>
          )}
          <button type="button" className="dw-footlink" onClick={() => onNavigate(tab.id)}>
            {tab.label}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}
