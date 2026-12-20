// @vitest-environment jsdom
/**
 * Mode rail (TopNav) + title footer row (FooterNav) tests
 *
 * The top tab bar across the hub screens (Battle / Arena / Tournament /
 * Leaderboard) that replaced the per-screen BACK buttons, and its footer-row
 * counterpart on the title screen (#182: the landing page demotes the
 * bot-author screens to footer material and carries no rail). Covers both
 * components' contracts (order, the onNavigate callback, and the rail's
 * aria-current + mount focus) and the
 * App wiring: rail on every hub screen but the title, footer row on the title,
 * each routing to the right controller method; neither in the game flow.
 *
 * Also the route-change focus convention (#189) where it crosses this chrome:
 * the rail → title hop, which unmounts the rail, and MenuScreen's opt-in
 * headline fallback, which must stay off so it can't outrun the rail's focus.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { TopNav, FooterNav, MenuScreen, NAV_TABS } from '../../src/ui/menuChrome.jsx';
import { App, NAV_METHODS } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { ATTRACT_SCREENS } from '../../src/controller/TitleAttractMode.js';

let container;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  render(null, container);
  container.remove();
  container = null;
  vi.unstubAllGlobals();
});

const tabs = () => [...container.querySelectorAll('.dw-tab')];
const tab = label => tabs().find(b => b.textContent === label);
const rail = () => container.querySelector('nav[aria-label="Game screens"]');
const footerNav = () => container.querySelector('nav[aria-label="More game modes"]');
const footLinks = () => [...container.querySelectorAll('.dw-footlink')];
const footLink = label => footLinks().find(b => b.textContent === label);

describe('TopNav', () => {
  it('renders the four hub tabs in rail order, Battle first', () => {
    render(h(TopNav, { active: 'title', onNavigate: vi.fn() }), container);
    expect(tabs().map(b => b.textContent)).toEqual([
      'Battle',
      'Arena',
      'Tournament',
      'Leaderboard',
    ]);
  });

  it('marks only the active tab with aria-current="page"', () => {
    render(h(TopNav, { active: 'arena', onNavigate: vi.fn() }), container);
    expect(tab('Arena').getAttribute('aria-current')).toBe('page');
    tabs()
      .filter(b => b !== tab('Arena'))
      .forEach(b => expect(b.hasAttribute('aria-current')).toBe(false));
  });

  it('reports the tapped screen id through onNavigate', () => {
    const onNavigate = vi.fn();
    render(h(TopNav, { active: 'title', onNavigate }), container);
    tab('Leaderboard').click();
    expect(onNavigate).toHaveBeenCalledWith('onlineLeaderboard');
  });

  it('ignores taps on the already-active tab', () => {
    const onNavigate = vi.fn();
    render(h(TopNav, { active: 'title', onNavigate }), container);
    tab('Battle').click();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  // The rail mounts on the title → hub trip, and the footer link the user just
  // activated unmounted with the title (#182), dropping focus to <body>.
  it('moves focus onto the current tab when it mounts', () => {
    act(() => {
      render(h(TopNav, { active: 'arena', onNavigate: vi.fn() }), container);
    });
    expect(document.activeElement).toBe(tab('Arena'));
  });

  it('leaves focus alone when the active tab changes on a mounted rail', () => {
    const onNavigate = vi.fn();
    act(() => {
      render(h(TopNav, { active: 'arena', onNavigate }), container);
    });
    // Park focus somewhere the rail didn't put it, the way a user would.
    const scratch = document.createElement('button');
    container.appendChild(scratch);
    scratch.focus();

    act(() => {
      render(h(TopNav, { active: 'tournament', onNavigate }), container);
    });
    expect(document.activeElement).not.toBe(tab('Tournament'));
    scratch.remove();
  });

  it('shows the live backdrop on every rail destination except the illustrated title', () => {
    expect(ATTRACT_SCREENS).toEqual(NAV_TABS.filter(t => t.id !== 'title').map(t => t.id));
  });
});

describe('FooterNav (#182)', () => {
  it('lists the non-Battle hub screens in rail order — Battle is the screen it sits on', () => {
    render(h(FooterNav, { onNavigate: vi.fn() }), container);
    expect(footLinks().map(b => b.textContent)).toEqual(['Arena', 'Tournament', 'Leaderboard']);
    // Same source list as the rail, so a new hub screen shows up in both.
    expect(footLinks().map(b => b.textContent)).toEqual(
      NAV_TABS.filter(t => t.id !== 'title').map(t => t.label)
    );
  });

  it('reports the tapped screen id through onNavigate', () => {
    const onNavigate = vi.fn();
    render(h(FooterNav, { onNavigate }), container);
    footLink('Tournament').click();
    expect(onNavigate).toHaveBeenCalledWith('tournament');
  });

  it('is a labelled nav landmark whose separators are hidden from assistive tech', () => {
    render(h(FooterNav, { onNavigate: vi.fn() }), container);
    expect(footerNav()).toBeTruthy();
    const seps = [...footerNav().querySelectorAll('[aria-hidden="true"]')];
    // Derived, not 2: a new hub screen should fail the label assertion above,
    // not this one as well.
    expect(seps).toHaveLength(footLinks().length - 1);
    // Nothing focusable but the three links.
    expect(footerNav().querySelectorAll('button, a')).toHaveLength(3);
  });
});

describe('App mode-rail wiring', () => {
  /*
   * The default controller is inert — every method is a bare spy, so the store
   * never leaves `screen` and the chrome stays mounted for repeated taps.
   * `makeOverrides` (given the store) is for the cases that need a navigation
   * to actually land on the next screen.
   */
  function renderAppAt(screen, makeOverrides = () => ({})) {
    const store = createGameStore();
    store.setState({ screen });
    const controller = {
      goToTitle: vi.fn(),
      goToArena: vi.fn(),
      goToTournament: vi.fn(),
      goToOnlineLeaderboard: vi.fn(),
      goToReplay: vi.fn(),
      ...makeOverrides(store),
    };
    act(() => {
      render(h(App, { store, controller }), container);
    });
    return { store, controller };
  }

  // The rail is each hub screen's only exit (BACK buttons are gone), so its
  // presence on every hub screen but the title is load-bearing: an id drift
  // between store.screen and NAV_TABS would silently strand the user.
  it.each(NAV_TABS.filter(t => t.id !== 'title'))(
    'mounts the rail on the $id screen with $label current',
    async ({ id, label }) => {
      // onlineLeaderboard fetches on mount; give it a fast, settled failure.
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve({ ok: false, status: 503 }))
      );
      renderAppAt(id);

      // The rail lives outside the screen boundary, so it's present immediately
      // — even while a lazy screen chunk is still loading.
      expect(rail()).toBeTruthy();
      expect(tab(label).getAttribute('aria-current')).toBe('page');
      // …and the footer row is the title's alone.
      expect(footerNav()).toBeNull();

      // Let the lazy Arena/Tournament chunks (and the leaderboard fetch) settle
      // before teardown so nothing resolves into an unmounted tree.
      if (id === 'arena' || id === 'tournament') {
        await vi.waitFor(() => expect(container.textContent).not.toContain('Loading'), {
          timeout: 5000,
        });
      } else {
        await act(async () => {});
      }
    }
  );

  // A new hub tab with no NAV_METHODS entry is
  // `controller[undefined]()` on the first click.
  it('has a controller method for every hub tab (NAV_METHODS covers NAV_TABS)', () => {
    expect(NAV_TABS.map(t => t.id).filter(id => !(id in NAV_METHODS))).toEqual([]);
  });

  // #182: the landing page's scan (and tab) path is setup → Preview map; the
  // bot-author screens are reached from the footer, not a rail above the
  // setup. Battle is not offered — it is the screen you are on.
  it('carries the footer row instead of the rail on the title screen', () => {
    renderAppAt('title');
    expect(rail()).toBeNull();
    expect(footerNav()).toBeTruthy();
    expect(footLinks().map(b => b.textContent)).toEqual(['Arena', 'Tournament', 'Leaderboard']);
  });

  it('routes each footer link to its controller navigation method', () => {
    const { controller } = renderAppAt('title');
    act(() => footLink('Arena').click());
    expect(controller.goToArena).toHaveBeenCalledTimes(1);
    // The mock controller never moves the store off 'title', so the footer
    // is still mounted — each tap exercises another route.
    act(() => footLink('Tournament').click());
    expect(controller.goToTournament).toHaveBeenCalledTimes(1);
    act(() => footLink('Leaderboard').click());
    expect(controller.goToOnlineLeaderboard).toHaveBeenCalledTimes(1);
    expect(controller.goToTitle).not.toHaveBeenCalled();
  });

  // The rail on the other hub screens is how you get back to Battle.
  it('routes each rail tab to its controller navigation method', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 503 }))
    );
    const { controller } = renderAppAt('onlineLeaderboard');
    act(() => tab('Battle').click());
    expect(controller.goToTitle).toHaveBeenCalledTimes(1);
    // The mock controller never moves the store off the leaderboard, so the
    // rail is still mounted with Leaderboard active — each tap exercises
    // another route.
    act(() => tab('Arena').click());
    expect(controller.goToArena).toHaveBeenCalledTimes(1);
    act(() => tab('Tournament').click());
    expect(controller.goToTournament).toHaveBeenCalledTimes(1);
    await act(async () => {});
  });

  it('keeps both out of the game flow (map preview renders neither)', () => {
    renderAppAt('mapPreview');
    expect(rail()).toBeNull();
    expect(footerNav()).toBeNull();
  });

  /*
   * #189: the hub → title hop is the one rail navigation that unmounts the
   * rail (the title carries FooterNav instead, #182), taking the focused tab
   * with it. The end-to-end shape matters here — TitleScreen's mount focus has
   * to survive TopNav's teardown — so drive it through App rather than the
   * components in isolation.
   */
  it('lands focus on Preview map when the rail navigates back to the title', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 503 }))
    );
    renderAppAt('onlineLeaderboard', store => ({
      goToTitle: vi.fn(() => store.setState({ screen: 'title' })),
    }));

    act(() => tab('Battle').click());

    // The rail is gone, so TopNav (and the tab that had focus) unmounted.
    expect(rail()).toBeNull();
    const start = [...container.querySelectorAll('button')].find(
      b => b.textContent === 'Preview map'
    );
    expect(start).toBeTruthy();
    expect(document.activeElement).toBe(start);

    // Settle the leaderboard fetch this render kicked off before teardown.
    await act(async () => {});
  });

  // The other side of that convention: on a rail screen the rail owns focus.
  // MenuScreen's headline fallback is opt-in precisely so it can't take it.
  it('leaves focus on the rail tab, not the screen headline, on a hub screen', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 503 }))
    );
    renderAppAt('onlineLeaderboard');

    expect(document.activeElement).toBe(tab('Leaderboard'));
    await act(async () => {});
  });
});

/*
 * The generic route-change focus fallback for a screen with no obvious primary
 * control (#189). Off unless asked for — see the App-level pin above, which is
 * what would break if it ever defaulted on.
 */
describe('MenuScreen headline focus (#189)', () => {
  const heading = () => container.querySelector('h1.dw-screen-title');

  it('takes focus onto the headline when focusTitleOnMount is set', () => {
    act(() => {
      render(h(MenuScreen, { title: 'X', focusTitleOnMount: true }), container);
    });
    expect(document.activeElement).toBe(heading());
  });

  it('leaves focus where it was by default', () => {
    act(() => {
      render(h(MenuScreen, { title: 'X' }), container);
    });
    expect(heading()).toBeTruthy();
    expect(document.activeElement).not.toBe(heading());
    expect(document.activeElement).toBe(document.body);
  });

  // Focusable programmatically, but never in the tab order.
  it('keeps the headline out of the tab order', () => {
    act(() => {
      render(h(MenuScreen, { title: 'X' }), container);
    });
    expect(heading().getAttribute('tabindex')).toBe('-1');
  });
});

describe('Tabletop navigation', () => {
  it('uses accessible text and a decorative icon for each destination', () => {
    render(h(TopNav, { active: 'arena', onNavigate: vi.fn() }), container);
    for (const item of tabs()) {
      expect(item.querySelector('svg[aria-hidden="true"] path').getAttribute('d')).toBeTruthy();
      expect(item.textContent.trim()).toBeTruthy();
    }
  });

  it('skips the entrance animation for reduced motion', () => {
    render(h(TopNav, { active: 'arena', animate: false }), container);
    expect(rail().classList.contains('dw-topnav-drop')).toBe(false);
  });

  it('keeps the navigation mounted when changing competitions', () => {
    render(h(TopNav, { active: 'arena' }), container);
    const first = rail();
    render(h(TopNav, { active: 'tournament' }), container);
    expect(rail()).toBe(first);
    expect(rail().querySelector('[aria-current]').textContent).toBe('Tournament');
  });
});
