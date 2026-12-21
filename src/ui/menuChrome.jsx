import { Fragment } from 'preact';
import { useMountFocus } from './hooks/navigation.js';
import { TableIcon } from './tabletopIcons.jsx';
import './hubs.css';

export const REPO_URL = 'https://github.com/bigintersmind/dicewarsjs';

export const NAV_TABS = [
  { id: 'title', label: 'Battle', icon: 'home' },
  { id: 'arena', label: 'Arena', icon: 'swords' },
  { id: 'tournament', label: 'Tournament', icon: 'trophy' },
  { id: 'onlineLeaderboard', label: 'Leaderboard', icon: 'podium' },
];

const HUB_LINKS = NAV_TABS.filter(tab => tab.id !== 'title');

export function MenuScreen({ title, subtitle, children }) {
  return (
    <main className="hub-main" aria-labelledby="hub-title">
      <div className="hub-page">
        <div className="hub-intro">
          <h1 className="dw-screen-title" id="hub-title">
            {title}
          </h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {children}
        <a
          className="hub-submit"
          href={`${REPO_URL}/blob/master/docs/BOT_GUIDE.md#submitting-your-bot`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Submit a bot on GitHub
          <TableIcon name="external" />
        </a>
      </div>
    </main>
  );
}

export function TopNav({ active, onNavigate, animate = true }) {
  const activeRef = useMountFocus();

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
  return (
    <nav className="dw-footnav" aria-label="More game modes">
      {HUB_LINKS.map((tab, i) => (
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
