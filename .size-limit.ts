import type { SizeLimitConfig } from 'size-limit';

/**
 * Upper-bound shipped-bytes ceilings for each published browser- or device-facing door.
 *
 * `pnpm size:check` enforces these gzipped bundle ceilings (`1 kB = 1000 B`) to catch accidental
 * dependency leaks or large bundle regressions without failing routine changes or size reductions.
 * `tools/verify-package-size.ts` complements this by checking the static workspace module graph
 * and the Node CLI bin (`packages/compiler/dist/cli.js`), which esbuild cannot bundle for a
 * browser target. Stylesheet doors disable the esbuild plugin so CSS is measured directly without
 * an injected JS runtime.
 */
const checks = [
  { name: 'runtime-root', path: 'packages/runtime/dist/index.js', gzip: true, limit: '170 kB' },
  {
    name: 'runtime-evaluate',
    path: 'packages/runtime/dist/evaluate.js',
    gzip: true,
    limit: '130 kB',
  },
  {
    name: 'runtime-describe',
    path: 'packages/runtime/dist/describe/index.js',
    gzip: true,
    limit: '2 kB',
  },
  {
    name: 'runtime-lookup',
    path: 'packages/runtime/dist/lookup/index.js',
    gzip: true,
    limit: '38 kB',
  },
  {
    name: 'runtime-cache',
    path: 'packages/runtime/dist/cache/index.js',
    gzip: true,
    limit: '28 kB',
  },
  {
    name: 'runtime-messages',
    path: 'packages/runtime/dist/expr/messages.js',
    gzip: true,
    limit: '23 kB',
  },
  {
    name: 'runtime-message-categories',
    path: 'packages/runtime/dist/expr/plural-categories.js',
    gzip: true,
    limit: '3 kB',
  },
  {
    name: 'runtime-docs',
    path: 'packages/runtime/dist/expr/builtin-docs.js',
    gzip: true,
    limit: '55 kB',
  },
  {
    name: 'runtime-testing',
    path: 'packages/runtime/dist/testing.js',
    gzip: true,
    limit: '110 kB',
  },
  { name: 'compiler-root', path: 'packages/compiler/dist/index.js', gzip: true, limit: '355 kB' },
  {
    name: 'compiler-testing',
    path: 'packages/compiler/dist/testing.js',
    gzip: true,
    limit: '26 kB',
  },
  { name: 'react-root', path: 'packages/react/dist/index.js', gzip: true, limit: '195 kB' },
  {
    name: 'react-copy',
    path: 'packages/react/dist/copy.js',
    gzip: true,
    limit: '25 kB',
  },
  // The per-locale copy doors: a host that states one language pays for one language. The
  // mechanics door carries the locale-free helpers and no sentence table at all.
  {
    name: 'react-copy-mechanics',
    path: 'packages/react/dist/copy/mechanics.js',
    gzip: true,
    limit: '6 kB',
  },
  { name: 'react-copy-en', path: 'packages/react/dist/copy/en.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-es', path: 'packages/react/dist/copy/es.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-pt', path: 'packages/react/dist/copy/pt.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-fr', path: 'packages/react/dist/copy/fr.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-ar', path: 'packages/react/dist/copy/ar.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-de', path: 'packages/react/dist/copy/de.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-it', path: 'packages/react/dist/copy/it.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-ru', path: 'packages/react/dist/copy/ru.js', gzip: true, limit: '9 kB' },
  { name: 'react-copy-zh', path: 'packages/react/dist/copy/zh.js', gzip: true, limit: '9 kB' },
  {
    name: 'door-form-provider',
    path: 'packages/react/dist/FormProvider.js',
    gzip: true,
    limit: '185 kB',
  },
  { name: 'builder-root', path: 'packages/builder/dist/index.js', gzip: true, limit: '390 kB' },
  {
    name: 'door-create-empty',
    path: 'packages/builder/dist/schema/document.js',
    gzip: true,
    limit: '25 kB',
  },
  { name: 'web-root', path: 'packages/web/dist/index.js', gzip: true, limit: '215 kB' },
  { name: 'web-format', path: 'packages/web/dist/format/index.js', gzip: true, limit: '22 kB' },
  {
    name: 'form-builder-root',
    path: 'packages/form-builder/dist/index.js',
    gzip: true,
    limit: '110 kB',
  },
  { name: 'axiom-root', path: 'packages/axiom/dist/index.js', gzip: true, limit: '215 kB' },
  {
    name: 'native-root',
    path: 'packages/native/dist/index.js',
    gzip: true,
    limit: '110 kB',
    ignore: ['react-native'],
  },
  { name: 'native-copy', path: 'packages/native/dist/copy.js', gzip: true, limit: '46 kB' },
  {
    name: 'native-projection',
    path: 'packages/native/dist/render/native.js',
    gzip: true,
    limit: '2 kB',
  },
  { name: 'door-compile', path: 'packages/compiler/dist/compile.js', gzip: true, limit: '190 kB' },
  {
    name: 'door-parse-expr',
    path: 'packages/compiler/dist/expr/parser.js',
    gzip: true,
    limit: '36 kB',
  },
  {
    name: 'web-styles',
    path: 'packages/web/dist/styles.css',
    gzip: true,
    limit: '14 kB',
    disablePlugins: ['@size-limit/esbuild'],
  },
  {
    name: 'web-tokens',
    path: 'packages/web/dist/tokens.css',
    gzip: true,
    limit: '4 kB',
    disablePlugins: ['@size-limit/esbuild'],
  },
  {
    name: 'form-builder-styles',
    path: 'packages/form-builder/dist/styles.css',
    gzip: true,
    limit: '9 kB',
    disablePlugins: ['@size-limit/esbuild'],
  },
  {
    name: 'form-builder-rules',
    path: 'packages/form-builder/dist/rules.css',
    gzip: true,
    limit: '6 kB',
    disablePlugins: ['@size-limit/esbuild'],
  },
] satisfies SizeLimitConfig;

export default checks;
