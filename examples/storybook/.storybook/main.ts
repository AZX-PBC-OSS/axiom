import react from '@vitejs/plugin-react';
import type { StorybookConfig } from '@storybook/react-vite';

/**
 * The review surface for Axiom's browser packages.
 *
 * The stories are a private workspace application, not part of any published tarball: they
 * import only the `exports` doors of `@azx-pbc/axiom-*`, exactly as an adopting host does.
 * Storybook and its addons are devDependencies of this package and appear in no published
 * manifest.
 *
 * `@storybook/react-vite` 10.6.8 is the release whose peer ranges name Vite 8 and React 19,
 * so the stories are compiled by the same Vite line the examples build with rather than a
 * second bundler with its own React transform.
 */
const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-a11y', '@storybook/addon-docs'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  async viteFinal(config) {
    return {
      ...config,
      // The same React transform the examples build with (`@vitejs/plugin-react` 6.3 over Vite
      // 8.3), so a story compiles through the JSX pipeline a host uses rather than a second
      // transform with different semantics.
      plugins: [...(config.plugins ?? []), react()],
      // One React and one React DOM in the preview bundle. Workspace symlinks can otherwise
      // give the renderer and the stories different copies, which React 19 reports as a hook
      // failure rather than a resolution mistake.
      resolve: {
        ...config.resolve,
        dedupe: ['react', 'react-dom'],
      },
    };
  },
};

export default config;
