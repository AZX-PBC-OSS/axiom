import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import type { ReactElement } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormWidth } from './app-bar';
import { Landing } from './landing';
import type { LandingAction } from './landing';
import { releaseReceiptState } from './offline/receipt';
import { queryAddress, replaceQuery } from './query';
import { showcaseOf } from './showcase';
import { useTheme } from './theme';
import { Workspace } from './workspace';
import type { TabId } from './view-types';

const FIXTURE_NAMES: readonly string[] = FIXTURES.map((fixture) => fixture.name);

/** The page title of the gallery, which is also what `index.html` ships. */
const GALLERY_TITLE = 'Business process forms — Axiom example';

/**
 * Where the gallery was scrolled to when the reader opened a form.
 *
 * The gallery unmounts for the workspace, so the position lives outside React for the length of
 * one navigation; a session key keeps two tabs independent and a reload honest.
 */
const GALLERY_SCROLL_KEY = 'axiom.example.gallery-scroll';

interface Route {
  readonly name: string;
  readonly tab: TabId;
}

const WIDTHS: readonly FormWidth[] = ['narrow', 'measure', 'fill'];

/** The form width the address bar names, defaulting to the readable column. */
function widthFromLocation(): FormWidth {
  const query = new URLSearchParams(window.location.search);
  const width = query.get('width');
  return WIDTHS.find((entry) => entry === width) ?? 'measure';
}

/** The workspace the address bar names, so a reload and the browser Back keep the page. */
function routeFromLocation(): Route | undefined {
  const query = new URLSearchParams(window.location.search);
  const name = query.get('fixture');
  if (name === null) return undefined;
  const tab = query.get('tab');
  const tabs: readonly TabId[] = [
    'form',
    'capabilities',
    'schema',
    'rules',
    'validation',
    'report',
    'access',
    'builder',
    'records',
  ];
  return {
    name,
    tab: tabs.find((entry) => entry === tab) ?? 'form',
  };
}

/** The tab a card's action opens. */
function tabOf(action: LandingAction): TabId {
  switch (action) {
    case 'form':
      return 'form';
    case 'schema':
      return 'schema';
    case 'report':
      return 'report';
  }
}

/**
 * The gallery offset saved before a form opened, or `0` when storage refuses.
 *
 * Read outside the component so the route effect holds no fallible expression: the React
 * Compiler cannot compile a value block inside a `try` statement, and this read is the only one
 * the effect needs. A browser that refuses storage costs the reader their place, not the
 * navigation.
 */
function savedGalleryScroll(): number {
  try {
    return Number(window.sessionStorage.getItem(GALLERY_SCROLL_KEY) ?? '0');
  } catch {
    return 0;
  }
}

/**
 * The example application: a landing page over the committed corpus, and one workspace per
 * fixture.
 *
 * Nothing here knows a document's shape. The landing page reads each compiled artifact for the
 * capabilities it can honestly claim, and the workspace paints whatever the admitted artifact
 * declares. A principal supplied in the page's query string is the credential the session opens
 * under; the application never chooses one for itself.
 */
export function App({ principal }: { readonly principal?: string } = {}): ReactElement {
  const [route, setRoute] = useState<Route | undefined>(routeFromLocation);
  const [width, setWidth] = useState<FormWidth>(widthFromLocation);
  const { theme, setTheme } = useTheme();
  const routeRef = useRef(route);
  const firstPaint = useRef(true);
  const source =
    route === undefined ? undefined : FIXTURES.find((fixture) => fixture.name === route.name);
  const activeFixture = source?.name;
  const previousFixtureRef = useRef(activeFixture);
  useLayoutEffect(() => {
    // Leaving a workspace releases its page-lifetime receipt state. The layout effect commits
    // before any observer microtask can attach the destination, and a StrictMode remount sees
    // the same fixture so it does not release the record that is still open.
    const previous = previousFixtureRef.current;
    previousFixtureRef.current = activeFixture;
    if (previous !== undefined && previous !== activeFixture) releaseReceiptState(previous);
  }, [activeFixture]);
  useEffect(() => {
    // The browser's own scroll restoration lands on the *document* offset of the page you left,
    // which is the workspace's, not the gallery's. This page restores the gallery deliberately.
    const previous =
      'scrollRestoration' in window.history ? window.history.scrollRestoration : undefined;
    if (previous !== undefined) window.history.scrollRestoration = 'manual';
    return () => {
      if (previous !== undefined) window.history.scrollRestoration = previous;
    };
  }, []);
  useEffect(() => {
    const saveGallery = (): void => {
      if (routeRef.current !== undefined) return;
      try {
        window.sessionStorage.setItem(GALLERY_SCROLL_KEY, String(window.scrollY));
      } catch {
        // A browser that refuses storage costs the reader their place, not the navigation.
      }
    };
    const onPop = (): void => {
      saveGallery();
      setRoute(routeFromLocation());
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
    };
  }, []);
  /**
   * A route change is a page change: the title says where the reader is, focus moves into the
   * new view, and the gallery keeps the place it was left at.
   */
  useEffect(() => {
    const previous = routeRef.current;
    routeRef.current = route;
    if (firstPaint.current) {
      firstPaint.current = false;
      return;
    }
    document.title =
      route === undefined ? GALLERY_TITLE : `${showcaseOf(route.name).title} — Axiom example`;
    const main = document.getElementById('main-content');
    main?.focus({ preventScroll: true });
    let cancelRestore: (() => void) | undefined;
    if (route === undefined) {
      const saved = savedGalleryScroll();
      let inner = 0;
      const outer = window.requestAnimationFrame(() => {
        // Two frames: the gallery's cards have been committed by the first, and the second is
        // after their layout, so the document is tall enough for the saved offset.
        inner = window.requestAnimationFrame(() => {
          window.scrollTo(0, Number.isFinite(saved) ? Math.max(0, saved) : 0);
        });
      });
      // The saved offset belongs to the gallery. Leaving it again before both frames drain
      // would land it on whatever form opens next, so the cleanup cancels whichever of the
      // two frames is still pending; `inner` is 0 until the outer frame schedules it, and
      // cancelling frame 0 is a no-op.
      cancelRestore = () => {
        window.cancelAnimationFrame(outer);
        window.cancelAnimationFrame(inner);
      };
    } else if (previous === undefined) {
      // A form always opens at its own top, not at the offset the gallery was read at.
      window.scrollTo(0, 0);
    }
    return cancelRestore;
  }, [route]);
  const go = (next: Route | undefined): void => {
    if (route === undefined && next !== undefined) {
      try {
        window.sessionStorage.setItem(GALLERY_SCROLL_KEY, String(window.scrollY));
      } catch {
        // See above: storage is a convenience, never the navigation.
      }
    }
    setRoute(next);
    const url = queryAddress((query) => {
      // A receipt belongs to the record being left, not to the page being opened.
      query.delete('receipt');
      if (next === undefined) {
        query.delete('fixture');
        query.delete('tab');
      } else {
        query.set('fixture', next.name);
        query.set('tab', next.tab);
      }
      query.set('width', width);
      // A principal the reader switched to is a fact of the open session; the mount-time prop
      // is only the fallback for a page whose address states none.
      if (principal !== undefined && !query.has('principal')) query.set('principal', principal);
    });
    window.history.pushState(next === undefined ? {} : next, '', url);
  };
  const changeWidth = (next: FormWidth): void => {
    setWidth(next);
    // The width is a view of the same page, not a navigation: replace so Back still leaves the
    // workspace for the gallery rather than stepping through each width. Only the width moves;
    // the tab, principal and receipt the page is showing stay in the address bar.
    replaceQuery((query) => query.set('width', next));
  };
  const open = (name: string, action: LandingAction): void => {
    go({ name, tab: tabOf(action) });
  };
  if (route === undefined)
    return (
      <Landing onOpen={open} theme={theme} onTheme={setTheme} width={width} onWidth={changeWidth} />
    );
  if (source === undefined)
    return (
      <Landing onOpen={open} theme={theme} onTheme={setTheme} width={width} onWidth={changeWidth} />
    );
  return (
    <Workspace
      key={source.name}
      source={source}
      initialTab={route.tab}
      principal={principal}
      fixtureNames={FIXTURE_NAMES}
      theme={theme}
      onTheme={setTheme}
      width={width}
      onWidth={changeWidth}
      onBack={() => {
        go(undefined);
      }}
      onSwitchFixture={(name) => {
        go({ name, tab: 'form' });
      }}
    />
  );
}
