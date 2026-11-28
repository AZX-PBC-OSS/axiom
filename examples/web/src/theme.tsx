import type { ReactElement } from 'react';
import { useEffect, useState } from 'react';

/**
 * The demo's appearance contract.
 *
 * Scheme and density are attributes on the document root; the palette, the type scale and the
 * square shape are the shared token contract and cannot be edited from this panel. One accent
 * and one radius are the system, so there is nothing here to drift from it.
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

/** Paint one theme onto the document root. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.setAttribute('data-ax-scheme', theme.scheme);
  root.setAttribute('data-ax-density', theme.density);
  // A theme saved by an earlier build may have written accent and radius inline; the system is
  // one accent and square corners, so those overrides are removed rather than layered under it.
  root.style.removeProperty('--ax-accent');
  root.style.removeProperty('--ax-accent-hover');
  root.style.removeProperty('--ax-accent-contrast');
  root.style.removeProperty('--ax-accent-soft');
  root.style.removeProperty('--ax-focus-ring');
  root.style.removeProperty('--ax-radius-sm');
  root.style.removeProperty('--ax-radius-md');
  root.style.removeProperty('--ax-radius-lg');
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
    return () => {
      if (previousScheme === null) root.removeAttribute('data-ax-scheme');
      else root.setAttribute('data-ax-scheme', previousScheme);
      if (previousDensity === null) root.removeAttribute('data-ax-density');
      else root.setAttribute('data-ax-density', previousDensity);
    };
  }, []);
  useEffect(() => {
    applyTheme(theme);
    writeTheme(theme);
  }, [theme]);
  return { theme, setTheme };
}

/** The panel that proves the contract: scheme and density, applied live. */
export function ThemePanel({
  theme,
  onChange,
}: {
  readonly theme: Theme;
  readonly onChange: (theme: Theme) => void;
}): ReactElement {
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
        Tokens on the document root. One accent, one shape, two weights.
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
            <code data-token="accent">#2b5cff</code>
          </dd>
        </div>
        <div>
          <dt>
            <code>--ax-focus-ring</code>
          </dt>
          <dd>
            <code data-token="focus-ring">#2b5cff</code>
          </dd>
        </div>
        <div>
          <dt>
            <code>--ax-radius-0</code>
          </dt>
          <dd>
            <code data-token="radius">0px</code>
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
