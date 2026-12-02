import type { ReactElement } from 'react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { applyTheme as applyRootTheme } from '@azx-pbc/axiom-web';

/**
 * The demo's appearance contract.
 *
 * Scheme and density are attributes on the document root; the palette, the type scale, the radius
 * scale and the focus-ring geometry are the shared token contract. The panel sets the axes and
 * prints the tokens a host can restate; it does not fork them, so what it shows is what the sheet
 * and any host override actually paint.
 */

export type Scheme = 'light' | 'dark' | 'auto';
export type Density = 'comfortable' | 'compact';

export interface Theme {
  readonly scheme: Scheme;
  readonly density: Density;
}

/** The spacing step each density states; the height of a control never moves. */
export const SPACE_STEPS: Readonly<Record<Density, string>> = {
  comfortable: '24px',
  compact: '16px',
};

export const DEFAULT_THEME: Theme = {
  scheme: 'auto',
  density: 'comfortable',
};

const STORAGE_KEY = 'axiom.example.web.theme';

function isScheme(value: unknown): value is Scheme {
  return value === 'light' || value === 'dark' || value === 'auto';
}

function isDensity(value: unknown): value is Density {
  return value === 'comfortable' || value === 'compact';
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The stored appearance, or the default when storage is empty or unreadable. */
export function readTheme(): Theme {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return DEFAULT_THEME;
  }
  if (raw === null) return DEFAULT_THEME;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_THEME;
  }
  if (!isRecord(parsed)) return DEFAULT_THEME;
  return {
    scheme: isScheme(parsed['scheme']) ? parsed['scheme'] : DEFAULT_THEME.scheme,
    density: isDensity(parsed['density']) ? parsed['density'] : DEFAULT_THEME.density,
  };
}

function writeTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // A browser policy that refuses storage leaves the session themed and the default next time.
  }
}

/**
 * Paint one theme onto the document root.
 *
 * The axes belong to `@azx-pbc/axiom-web`: a second copy here is how this demo came to strip a
 * host's inline `--ax-accent` and `--ax-focus-ring` on every scheme switch. The shared call writes
 * the two attributes and touches nothing else inline.
 */
export function applyTheme(theme: Theme): void {
  applyRootTheme(document.documentElement, { scheme: theme.scheme, density: theme.density });
}

/** The appearance state the application owns. */
export function useTheme(): {
  readonly theme: Theme;
  readonly setTheme: (next: Theme) => void;
} {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    const root = document.documentElement;
    const previousScheme = root.getAttribute('data-ax-scheme');
    const previousDensity = root.getAttribute('data-ax-density');
    const previousDensityMirror = root.getAttribute('data-density');
    return () => {
      if (previousScheme === null) root.removeAttribute('data-ax-scheme');
      else root.setAttribute('data-ax-scheme', previousScheme);
      if (previousDensity === null) root.removeAttribute('data-ax-density');
      else root.setAttribute('data-ax-density', previousDensity);
      if (previousDensityMirror === null) root.removeAttribute('data-density');
      else root.setAttribute('data-density', previousDensityMirror);
    };
  }, []);
  useEffect(() => {
    applyTheme(theme);
    writeTheme(theme);
  }, [theme]);
  return { theme, setTheme };
}

/**
 * The demo's token readout.
 *
 * A panel that prints a literal is wrong the moment the scheme changes or a host restates a token,
 * so the value comes from the document root's own resolution. Precedence: (1) a non-empty inline
 * override on the root wins, because that is what a host's `applyBrandAccent` or its own style
 * write actually paints; (2) otherwise the stylesheet's resolved value when one is available;
 * (3) otherwise the scheme's canonical value, with `auto` resolved through the live system
 * preference. The root is an external mutable source, so it is read through
 * `useSyncExternalStore` rather than during render.
 */
const CANONICAL_TOKENS = {
  '--ax-accent': { light: '#2b5cff', dark: '#6d8bff' },
  '--ax-focus-ring': { light: '#2b5cff', dark: '#6d8bff' },
  '--ax-radius-sm': { light: '4px', dark: '4px' },
} as const;

type ReadoutToken = keyof typeof CANONICAL_TOKENS;

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** The system preference, as an external store React can subscribe to. */
function subscribeToSystemScheme(onChange: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => undefined;
  const query = matchMedia(DARK_QUERY);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

function systemPrefersDark(): boolean {
  if (typeof matchMedia !== 'function') return false;
  return matchMedia(DARK_QUERY).matches;
}

/** Whether the active scheme paints the dark palette. */
function resolvesDark(scheme: Scheme, systemDark: boolean): boolean {
  return scheme === 'dark' || (scheme === 'auto' && systemDark);
}

/** The document root's inline tokens and scheme, as an external store. */
function subscribeToRoot(onChange: () => void): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'class', 'data-ax-scheme'],
  });
  return () => {
    observer.disconnect();
  };
}

function canonicalReadout(name: ReadoutToken, dark: boolean): string {
  return dark ? CANONICAL_TOKENS[name].dark : CANONICAL_TOKENS[name].light;
}

/** The token's live value: the host's inline override, else the sheet's, else the canon. */
function readoutOf(name: ReadoutToken, dark: boolean): string {
  const inline = document.documentElement.style.getPropertyValue(name).trim();
  if (inline !== '') return inline;
  const computed = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (computed !== '') return computed;
  return canonicalReadout(name, dark);
}

/** One token's live value, re-read when the root's inline style or scheme changes. */
function useTokenReadout(name: ReadoutToken, dark: boolean): string {
  return useSyncExternalStore(
    subscribeToRoot,
    () => readoutOf(name, dark),
    () => canonicalReadout(name, dark),
  );
}

/** The panel that proves the contract: scheme and density, applied live. */
export function ThemePanel({
  theme,
  onChange,
}: {
  readonly theme: Theme;
  readonly onChange: (theme: Theme) => void;
}): ReactElement {
  const systemDark = useSyncExternalStore(subscribeToSystemScheme, systemPrefersDark, () => false);
  const dark = resolvesDark(theme.scheme, systemDark);
  const accent = useTokenReadout('--ax-accent', dark);
  const focusRing = useTokenReadout('--ax-focus-ring', dark);
  const radius = useTokenReadout('--ax-radius-sm', dark);
  return (
    <section
      className="theme"
      aria-labelledby="theme-title"
      data-theme-panel=""
      data-developer-surface=""
    >
      <p className="theme__title" id="theme-title">
        Appearance
      </p>
      <p className="theme__hint">
        Tokens on the document root. One accent, two weights; a host restates shape and focus
        geometry through the token map.
      </p>
      <div className="field">
        <label htmlFor="theme-scheme">Scheme</label>
        <select
          id="theme-scheme"
          data-theme-scheme=""
          value={theme.scheme}
          onChange={(event) => {
            const value = event.target.value;
            if (isScheme(value)) onChange({ ...theme, scheme: value });
          }}
        >
          <option value="auto">Auto</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
        <code className="field__token">{`data-ax-scheme="${theme.scheme}"`}</code>
      </div>
      <div className="field">
        <label htmlFor="theme-density">Density</label>
        <select
          id="theme-density"
          data-theme-density=""
          value={theme.density}
          onChange={(event) => {
            const value = event.target.value;
            if (isDensity(value)) onChange({ ...theme, density: value });
          }}
        >
          <option value="comfortable">Comfortable</option>
          <option value="compact">Compact</option>
        </select>
        <code className="field__token">{`--ax-space-5: ${SPACE_STEPS[theme.density]}`}</code>
      </div>
      <dl className="theme__tokens">
        <div>
          <dt>
            <code>--ax-accent</code>
          </dt>
          <dd>
            <code data-token="accent">{accent}</code>
          </dd>
        </div>
        <div>
          <dt>
            <code>--ax-focus-ring</code>
          </dt>
          <dd>
            <code data-token="focus-ring">{focusRing}</code>
          </dd>
        </div>
        <div>
          <dt>
            <code>--ax-radius-sm</code>
          </dt>
          <dd>
            <code data-token="radius">{radius}</code>
          </dd>
        </div>
        <div>
          <dt>
            <code>--ax-control-height</code>
          </dt>
          <dd>
            <code data-token="control-height">40px</code>
          </dd>
        </div>
        <div>
          <dt>
            <code>--ax-space-5</code>
          </dt>
          <dd>
            <code data-token="space-5">{SPACE_STEPS[theme.density]}</code>
          </dd>
        </div>
      </dl>
    </section>
  );
}
