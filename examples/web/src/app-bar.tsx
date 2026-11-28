import type { ReactElement, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { HostChrome } from './host-copy';
import { ThemePanel } from './theme';
import type { Theme } from './theme';

/** How wide the form's content may be. The shared renderer owns the value; the bar chooses it. */
export type FormWidth = 'narrow' | 'measure' | 'fill';

const WIDTHS: readonly FormWidth[] = ['narrow', 'measure', 'fill'];

/** The Studio the Builder tab links to; the same port the Studio's own server uses. */
export const STUDIO_URL = 'http://127.0.0.1:5175';

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const update = (): void => {
      setMatches(media.matches);
    };
    update();
    media.addEventListener('change', update);
    return () => {
      media.removeEventListener('change', update);
    };
  }, [query]);
  return matches;
}

/** The three widths, with the authored column count the current form declares. */
function WidthControl({
  width,
  onWidth,
  columns,
  chrome,
}: {
  readonly width: FormWidth;
  readonly onWidth: (width: FormWidth) => void;
  readonly columns: number | undefined;
  readonly chrome: HostChrome;
}): ReactElement {
  const labels: Readonly<Record<FormWidth, string>> = {
    narrow: chrome.widthNarrow,
    measure: chrome.widthMeasure,
    fill: chrome.widthFill,
  };
  return (
    <div className="width-control" data-width-control="">
      <div className="segmented" role="group" aria-label={chrome.widthLabel}>
        {WIDTHS.map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={width === entry}
            data-width-option={entry}
            onClick={() => {
              onWidth(entry);
            }}
          >
            {labels[entry]}
          </button>
        ))}
      </div>
      {columns === undefined ? null : (
        <span className="width-control__caption" data-width-caption="">
          {columns > 1 ? chrome.widthColumns(columns) : chrome.widthSingleColumn}
        </span>
      )}
    </div>
  );
}

/** A sticky application bar: identity, the way back, and the chrome that is not the form. */
export function AppBar({
  title,
  width,
  onWidth,
  theme,
  onTheme,
  studioHref,
  columns,
  onForms,
  settings,
  chrome,
  locale,
}: {
  /** The current form's title, or `undefined` on the gallery. */
  readonly title: string | undefined;
  readonly width: FormWidth;
  readonly onWidth: (width: FormWidth) => void;
  readonly theme: Theme;
  readonly onTheme: (theme: Theme) => void;
  readonly studioHref: string;
  readonly columns: number | undefined;
  /** Leaves the workspace for the gallery without a full page load. */
  readonly onForms?: () => void;
  /** Workspace session controls, rendered inside the Settings disclosure. */
  readonly settings?: ReactNode;
  /** The host chrome for the current locale; every word this bar owns comes from it. */
  readonly chrome: HostChrome;
  /** The reader's locale for the chrome controls; the title stays the document's own. */
  readonly locale: string | undefined;
}): ReactElement {
  const wide = useMediaQuery('(min-width: 900px)');
  return (
    <>
      <a className="skip-link" href="#main-content" lang="en">
        {title === undefined ? 'Skip to the forms' : 'Skip to the form'}
      </a>
      <header className="app-bar" lang="en">
        <div className="app-bar__inner">
          <div className="app-bar__identity">
            <a className="app-bar__wordmark" href="/">
              Axiom
            </a>
            <nav className="app-bar__crumbs" aria-label="Breadcrumb">
              {title === undefined ? (
                <span aria-current="page">Forms</span>
              ) : (
                <>
                  <a
                    className="app-bar__back"
                    data-back-to-fixtures=""
                    href="/"
                    aria-label={chrome.backToForms}
                    title={chrome.backToForms}
                    onClick={(event) => {
                      if (onForms === undefined) return;
                      event.preventDefault();
                      onForms();
                    }}
                  >
                    <span aria-hidden="true">←</span>{' '}
                    <span className="app-bar__back-word">Forms</span>
                  </a>
                  <span className="app-bar__slash" aria-hidden="true">
                    /
                  </span>
                  <span className="app-bar__current" aria-current="page" title={title}>
                    {title}
                  </span>
                </>
              )}
            </nav>
          </div>
          {wide ? (
            <div className="app-bar__tools" lang={locale}>
              <WidthControl width={width} onWidth={onWidth} columns={columns} chrome={chrome} />
              <details className="app-bar__settings">
                <summary>{chrome.settings}</summary>
                <div className="app-bar__panel">
                  {settings}
                  <ThemePanel theme={theme} onChange={onTheme} />
                </div>
              </details>
              <a
                className="app-bar__studio"
                href={studioHref}
                target="_blank"
                rel="noreferrer"
                lang="en"
              >
                Studio
              </a>
            </div>
          ) : (
            <details className="app-bar__overflow" lang={locale}>
              <summary aria-label="Menu">Menu</summary>
              <div className="app-bar__panel">
                <WidthControl width={width} onWidth={onWidth} columns={columns} chrome={chrome} />
                <details className="app-bar__settings">
                  <summary>{chrome.settings}</summary>
                  <div className="app-bar__panel app-bar__panel--nested">
                    {settings}
                    <ThemePanel theme={theme} onChange={onTheme} />
                  </div>
                </details>
                <a
                  className="app-bar__studio"
                  href={studioHref}
                  target="_blank"
                  rel="noreferrer"
                  lang="en"
                >
                  Studio
                </a>
              </div>
            </details>
          )}
        </div>
      </header>
    </>
  );
}

/** The slim product footer: links out, never a second navigation of the corpus. */
export function AppFooter(): ReactElement {
  return (
    <footer className="app-footer" lang="en">
      <p>
        <a href="https://github.com/azx-pbc/axiom/tree/main/docs">Docs</a>
        <span aria-hidden="true"> · </span>
        <a href={STUDIO_URL} target="_blank" rel="noreferrer">
          Studio
        </a>
        <span aria-hidden="true"> · </span>
        <a href="https://github.com/azx-pbc/axiom/blob/main/docs/integration/host-a-form.md">
          Host guide
        </a>
      </p>
      <p>Axiom example. Forms compile here, and submitted records are sealed by the demo server.</p>
    </footer>
  );
}
