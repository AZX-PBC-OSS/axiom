import '@azx-pbc/axiom-web/tokens.css';
import '@azx-pbc/axiom-web/styles.css';
import '@azx-pbc/axiom-form-builder/styles.css';
import type { Preview } from '@storybook/react-vite';
import './preview.css';

/**
 * Every story paints the packages' own stylesheets, never a Storybook approximation of them.
 *
 * The Axiom sheet is the shipped contract a reviewer is looking at; importing it here means a
 * regression in the tarball's CSS is visible in the review surface, and a story cannot look
 * correct under a second set of rules.
 */
const preview: Preview = {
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
 * Storybook 10 reads the a11y `manual` switch from a global, not from story parameters.
 * Setting it here keeps the addon installed and its panel usable while leaving the iframe idle
 * for `@axe-core/playwright` in the CI sweep.
 */
export const initialGlobals = {
  a11y: { manual: true },
} as const;

export default preview;
