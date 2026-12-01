import '@azx-pbc/axiom-web/tokens.css';
import '@azx-pbc/axiom-web/styles.css';
import '@azx-pbc/axiom-form-builder/styles.css';
import type { Preview } from '@storybook/react-vite';
import type { ReactElement, ReactNode } from 'react';
import { useEffect } from 'react';
import './preview.css';

/**
 * Every story paints the packages' own stylesheets, never a Storybook approximation of them.
 *
 * The Axiom sheet is the shipped contract a reviewer is looking at; importing it here means a
 * regression in the tarball's CSS is visible in the review surface, and a story cannot look
 * correct under a second set of rules.
 */

/** The schemes the toolbar offers; `auto` is what the system asks for. */
const SCHEMES = ['auto', 'light', 'dark'] as const;

/** A toolbar answer as one of the three schemes, defaulting to `auto` for anything else. */
function schemeOf(globals: Readonly<Record<string, unknown>>): string {
  const chosen = globals['scheme'];
  return typeof chosen === 'string' && (SCHEMES as readonly string[]).includes(chosen)
    ? chosen
    : 'auto';
}

/**
 * Paints one scheme over the preview document, and restores what was there on unmount.
 *
 * The preview runs in its own iframe, so its `<html>` is this decorator's to write: without it a
 * story can only be reviewed in whatever scheme the reviewer's system happens to use, and an axe
 * sweep in dark mode is impossible.
 */
function SchemeScope({ scheme, children }: { scheme: string; children: ReactNode }): ReactElement {
  useEffect(() => {
    const root = globalThis.document.documentElement;
    const previous = root.getAttribute('data-ax-scheme');
    root.setAttribute('data-ax-scheme', scheme);
    return () => {
      if (previous === null) root.removeAttribute('data-ax-scheme');
      else root.setAttribute('data-ax-scheme', previous);
    };
  }, [scheme]);
  return <>{children}</>;
}

const preview: Preview = {
  decorators: [
    (Story, context) => (
      <SchemeScope scheme={schemeOf(context.globals)}>
        <Story />
      </SchemeScope>
    ),
  ],
  parameters: {
    controls: { expanded: true, matchers: { color: /(background|color)$/iu, date: /Date$/iu } },
    // The addon panel can run axe on demand. The automated run is off in `initialGlobals`
    // below because the Playwright sweep is the gate that runs axe over every built story; two
    // axe runs in one iframe collide, and the addon's report is not the artifact CI reads.
    a11y: { test: 'error' },
    options: {
      storySort: {
        order: ['Overview', 'Controls', 'Layouts', 'Capabilities', 'Authoring', 'Reference host'],
      },
    },
    layout: 'padded',
  },
};

/**
 * The scheme switch, as a preview toolbar item.
 *
 * Storybook 10 reads it from `globalTypes`; the decorator above is what paints the answer, so a
 * reviewer can inspect and axe-test every story in light, dark and system-following mode.
 */
export const globalTypes = {
  scheme: {
    description: 'The colour scheme the preview paints',
    toolbar: {
      title: 'Scheme',
      icon: 'mirror',
      items: [
        { value: 'auto', title: 'System' },
        { value: 'light', title: 'Light' },
        { value: 'dark', title: 'Dark' },
      ],
      dynamicTitle: true,
    },
  },
} as const;

/**
 * Storybook 10 reads the a11y `manual` switch from a global, not from story parameters.
 * Setting it here keeps the addon installed and its panel usable while leaving the iframe idle
 * for `@axe-core/playwright` in the CI sweep.
 */
export const initialGlobals = {
  scheme: 'auto',
  a11y: { manual: true },
} as const;

export default preview;
