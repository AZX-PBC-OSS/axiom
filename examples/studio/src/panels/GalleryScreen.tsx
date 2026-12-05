import type { ThemeDensity, ThemeScheme } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { useStudioCopy } from '../copy.js';
import { ALL_STUDIO_FIXTURES } from '../fixtures/index.js';
import type { StudioFixture } from '../fixtures/index.js';
import { MAIN_CONTENT_ID } from '../studio/skip-link.js';
import { TemplateGallery } from '../template-gallery.js';
import type { StudioTemplate } from '../templates.js';

export interface GalleryScreenProps {
  readonly scheme: ThemeScheme;
  readonly density: ThemeDensity;
  readonly onScheme: (next: ThemeScheme) => void;
  readonly onDensity: (next: ThemeDensity) => void;
  readonly onOpenTemplate: (template: StudioTemplate) => void;
  readonly onOpenBlank: () => void;
  readonly onOpenFixture: (fixture: StudioFixture) => void;
}

/**
 * The studio's first-open gallery: masthead settings, starter templates, and sample fixtures.
 */
export function GalleryScreen(props: GalleryScreenProps): ReactElement {
  const copy = useStudioCopy();
  return (
    <>
      <header className="ax-masthead">
        <div className="ax-masthead__brand">
          <p className="ax-eyebrow">Axiom</p>
          <h1>{copy.title}</h1>
          <p className="ax-lede" title={copy.intro}>
            {copy.tagline}
          </p>
        </div>
        <div className="ax-masthead__controls">
          <details className="ax-settings">
            <summary className="ax-settings__summary">{copy.workspace.settings}</summary>
            <div className="ax-settings__panel">
              <label className="ax-switch">
                <span>{copy.workspace.schemeChoice}</span>
                <select
                  className="ax-settings__scheme"
                  value={props.scheme}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value === 'auto' || value === 'light' || value === 'dark') {
                      props.onScheme(value);
                    }
                  }}
                >
                  <option value="auto">{copy.workspace.themeAuto}</option>
                  <option value="light">{copy.workspace.themeLight}</option>
                  <option value="dark">{copy.workspace.themeDark}</option>
                </select>
              </label>
              <label className="ax-switch">
                <input
                  className="ax-switch__input"
                  type="checkbox"
                  checked={props.density === 'compact'}
                  onChange={(event) =>
                    props.onDensity(event.currentTarget.checked ? 'compact' : 'comfortable')
                  }
                />
                <span>{copy.workspace.compactDensitySwitch}</span>
              </label>
            </div>
          </details>
        </div>
      </header>
      <main className="studio-main" id={MAIN_CONTENT_ID} tabIndex={-1} data-scroll-container>
        <TemplateGallery onOpen={props.onOpenTemplate} onBlank={props.onOpenBlank} />
        <nav className="ax-fixtures ax-samples" aria-label={copy.fixturesNav}>
          <p className="ax-eyebrow">{copy.fixturesNav}</p>
          {ALL_STUDIO_FIXTURES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="ax-segment"
              data-fixture={entry.id}
              title={copy.fixture(entry.id)}
              onClick={() => props.onOpenFixture(entry)}
            >
              {copy.fixture(entry.id)}
            </button>
          ))}
        </nav>
      </main>
    </>
  );
}
