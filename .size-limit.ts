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
    // Measured at 2.29 kB gzip plus ~15% growth headroom.
    limit: '2.6 kB',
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
    name: 'runtime-offline-sqlite',
    path: 'packages/runtime/dist/offline-sqlite/index.js',
    gzip: true,
    // Measured at 36.36 kB gzip plus ~15% growth headroom.
    limit: '42 kB',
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
  // The source admission door reaches the compiler's YAML parser, so it is its own evaluated door
  // and reuses the builder-root ceiling rather than inventing a second cap.
  {
    name: 'builder-source',
    path: 'packages/builder/dist/source.js',
    gzip: true,
    limit: '390 kB',
  },
  {
    name: 'door-create-empty',
    path: 'packages/builder/dist/schema/document.js',
    gzip: true,
    limit: '25 kB',
  },
  { name: 'web-root', path: 'packages/web/dist/index.js', gzip: true, limit: '215 kB' },
  { name: 'web-format', path: 'packages/web/dist/format/index.js', gzip: true, limit: '22 kB' },
  // The web copy doors: the aggregate for a page that resolves its language at runtime, then one
  // per language. The two consumer entries measure a *named* import, which is what a tree-shaking
  // bundler actually emits: a form component must not carry the nine catalogues it never reads,
  // and a country-free catalogue must not carry the region table the host opted out of.
  //
  // Each ceiling is that door's measured shipped bytes plus a small growth allowance, rounded up to
  // the whole kB; the aggregate adds extra headroom because it carries all nine and absorbs drift
  // in the machinery they share. The nine doors share one ceiling, set by the heaviest language
  // (Russian, 29.38 kB): a per-language ceiling would be nine numbers that all move whenever a
  // shared sentence changes, and the React package's nine catalogue doors are pinned the same way.
  //
  // A door cannot be much smaller than this: roughly half of a door's gzipped weight is shared
  // machinery (the CLDR cardinal registry, the React runtime, value and timeslot helpers, the
  // runtime's canonical timeslot guard, and small shared nine-locale formatting and value tables
  // such as `format/media-type.ts`, `YES_NO`/`ROW_NOUNS`, and runtime-tag formatting tables)
  // alongside the isolated per-locale catalogue, calendar, and region table.
  //
  // What these ceilings are for: `web-copy` trips on machinery growth or a tenth catalogue; the
  // door entry trips on the regression its line exists to catch, a door shipping a sibling's
  // region table or calendar.
  //
  // Lowering these ceilings further requires splitting the shared machinery: keeping
  // `renderValueText` and the timeslot-clock helpers off the React runtime, addressing the CLDR
  // cardinal registry one locale at a time, and splitting `format/media-type.ts` and the small
  // shared nine-locale value/formatting tables by language.
  { name: 'web-copy', path: 'packages/web/dist/copy.js', gzip: true, limit: '84 kB' },
  { name: 'web-copy-en', path: 'packages/web/dist/copy/en.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-es', path: 'packages/web/dist/copy/es.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-pt', path: 'packages/web/dist/copy/pt.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-fr', path: 'packages/web/dist/copy/fr.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-ar', path: 'packages/web/dist/copy/ar.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-de', path: 'packages/web/dist/copy/de.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-it', path: 'packages/web/dist/copy/it.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-ru', path: 'packages/web/dist/copy/ru.js', gzip: true, limit: '30 kB' },
  { name: 'web-copy-zh', path: 'packages/web/dist/copy/zh.js', gzip: true, limit: '30 kB' },
  {
    name: 'web-consumer-rendered-form',
    path: 'packages/web/dist/index.js',
    import: '{ RenderedForm }',
    gzip: true,
    limit: '130 kB',
  },
  {
    name: 'web-consumer-create-form-copy-de',
    path: 'packages/web/dist/copy/de.js',
    import: '{ createFormCopy }',
    gzip: true,
    // Far enough below the door's ceiling (30 kB) that the German region table reappearing trips
    // this line rather than hiding in the door's headroom: the measured door is 25.87 kB against
    // this entry's 23.30 kB, a 2.6 kB table.
    limit: '24 kB',
  },
  // The browser offline store is a pure IndexedDB door: a host that never renders a form loads
  // it without React, the renderer or a stylesheet. It is measured after the built entry rather
  // than through the renderer's graph, which is the separation the door exists to keep.
  {
    name: 'web-offline',
    path: 'packages/web/dist/offline/index.js',
    gzip: true,
    // Measured at 37.39 kB gzip plus ~15% growth headroom.
    limit: '43 kB',
  },
  {
    name: 'form-builder-root',
    path: 'packages/form-builder/dist/index.js',
    gzip: true,
    limit: '110 kB',
  },
  {
    name: 'axiom-root',
    path: 'packages/axiom/dist/index.js',
    gzip: true,
    // Measured at 216.96 kB gzip with the fixed-offset timeslot projector on the React root,
    // which the umbrella re-exports. The strict UTF-8 decoder ticket raised the ceiling to
    // 216 kB at 215.26 kB measured; about 726 B of the growth beyond that predates the
    // fixed-offset helper, from earlier tickets in the same batch. The ceiling is 217.5 kB.
    limit: '217.5 kB',
  },
  {
    name: 'native-root',
    path: 'packages/native/dist/index.js',
    gzip: true,
    limit: '110 kB',
    ignore: ['react-native'],
  },
  // Covers the nine catalogues plus the base-copy projection registry and canonical runtime timeslot guard.
  { name: 'native-copy', path: 'packages/native/dist/copy.js', gzip: true, limit: '47 kB' },
  // The per-locale copy doors: a host that knows its language carries that language's sentences
  // and marks plus the one catalogue engine, never the eight languages it does not render.
  //
  // Each door is measured at 17.8-20.0 kB gzip, and a door cannot be much smaller: it composes
  // the React package's one-language shared catalogue (`react-copy-de` alone measures 6.88 kB
  // gzip), the renderer's value and timeslot helpers, the runtime's canonical `isTimeslotValue`
  // guard, and the runtime's CLDR cardinal registry that plural selection reads, before any of
  // this package's words arrive. This ceiling is the heaviest language (Russian, 19.96 kB) plus a
  // 1 kB growth allowance, rounded up. The sibling leak these lines guard against is held exactly
  // by the `moduleGraphOf` closure cases in `test/copy-entry-split.test.ts`; the byte ceiling
  // guards machinery growth and a tenth locale.
  { name: 'native-copy-en', path: 'packages/native/dist/copy/en.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-es', path: 'packages/native/dist/copy/es.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-pt', path: 'packages/native/dist/copy/pt.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-fr', path: 'packages/native/dist/copy/fr.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-ar', path: 'packages/native/dist/copy/ar.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-de', path: 'packages/native/dist/copy/de.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-it', path: 'packages/native/dist/copy/it.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-ru', path: 'packages/native/dist/copy/ru.js', gzip: true, limit: '21 kB' },
  { name: 'native-copy-zh', path: 'packages/native/dist/copy/zh.js', gzip: true, limit: '21 kB' },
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
