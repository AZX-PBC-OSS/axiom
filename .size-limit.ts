import type { SizeLimitConfig } from 'size-limit';

/**
 * The shipped-bytes budget: one entry per published browser- or device-facing door.
 *
 * `size-limit` is the budget gate; `tools/verify-package-size.ts` is the architecture gate that
 * walks the same doors as a module closure. They answer different questions on purpose. This file
 * asks what a consumer's bundler ships after tree-shaking and minification, which is the number a
 * browser first load pays. The graph check asks what Metro instantiates on Hermes, where nothing
 * is dropped, which no bundler number can understate.
 *
 * Policy: every door's ceiling is its recorded `measuredBytes` seed plus 3% headroom, rounded up
 * to 0.1 kB (`1 kB = 1000 B`, matching `size-limit`'s unit). That is enough room for a comment or
 * a renamed local and not enough for an accidental import; a deliberate addition re-measures,
 * updates `measuredBytes` and `SIZE_SEED_COMMIT`, and states its reason in the commit.
 * `test/packaging/size-budget.test.ts` verifies that every door's `limitKb` matches
 * `limitKbFor(measuredBytes)`, so a silent ceiling raise cannot pass as a re-seed, and that every
 * seed sits within 1% of what its door measures live, so a seed that predates the work which grew
 * it cannot pass as a measurement.
 *
 * `packages/compiler/dist/cli.js` is deliberately absent. It is a Node bin importing `node:fs`,
 * `node:util`, and `node:process`, so esbuild cannot bundle it for a browser target, and the bytes
 * it costs a consumer are a process launch rather than a device download. The graph check keeps
 * that one door and its 3% ceiling; forcing it through this tool would measure a number nobody
 * pays. The three stylesheets disable the esbuild plugin for the same reason in reverse: esbuild
 * bundles JavaScript, and a stylesheet measured through it would pay an injected runtime.
 *
 * Chronological re-seed history (oldest to newest):
 *
 * 1. Usability and locale pass: added nine-locale formatting tables, brand accent contrast guard,
 *    dialog/overlay tokens, forced-colours block, refusal remedies, and the standalone `web-format`
 *    door (17.69 kB).
 * 2. Runtime option availability: decided `availableWhen` once per record, access-filtered
 *    alternatives, and held-code readiness blocking.
 * 3. Configurator compiler/builder surface: parsed, checked, and authored `validate` alternatives,
 *    option availability, and shared field-expression dataset-pin walks.
 * 4. Access-relative readiness and capture-panel localisation: added delivery projection, unfilled
 *    input attribution, four readiness dispositions, and nine-locale capture panel copy (`web-root`
 *    moved to 173.6 kB ceiling).
 * 5. Native package (`@azx-pbc/axiom-native`) and `/docs` split: added `native-root` (externalising
 *    `react-native`), `native-copy`, and `native-projection`; moved `example-expression.ts` off
 *    `@azx-pbc/axiom-runtime` root onto `/docs`.
 * 6. Full structured re-seed for the 0.0.1 release (2026-11-28): measured all 26 doors live with
 *    `pnpm exec size-limit --json` on the frozen 8-package release tree (including the promoted
 *    form-builder document-bridge & localization overrides, native runtime theming / component
 *    seams / 9-locale `displayFor` parity, and ReDoS / engine / compiler hardening) and recorded
 *    each door's exact `measuredBytes` seed beside its derived +3% ceiling below.
 * 7. Audio media extensions and inline Web audio: re-measured only `web-styles` (9,928 to
 *    10,310 B) for the `.ax-media-audio` rules. The ceiling is again the measured bytes plus the
 *    same 3% tripwire rather than a chosen number, and the global `SIZE_SEED_COMMIT` /
 *    `SIZE_SEED_DATE` stay at the last full-tree measurement; the assembled workspace re-seed
 *    happens with the release alignment pass.
 * 8. v0.0.8 release alignment pass: all 26 doors were measured live with
 *    `pnpm exec size-limit --json` after the `barcode` control, 9-locale barcode copy, and
 *    responsive native viewport helpers landed. Every door stayed within its ceiling except
 *    `native-projection`, re-measured here (752 to 896 B) for the breakpoint helpers
 *    (`NATIVE_BREAKPOINTS`, `sizeClassForWidth`, `effectiveColumns`) that joined the projection
 *    module; its ceiling derives from the new measurement as always. Doors whose ceilings did
 *    not move kept their earlier exact seeds, so the pass recorded no measurement for them.
 * 9. v0.0.8 remediation re-seed: the full tree was re-measured door by door on the released
 *    commit (with the `.xml` noun row added to the media type tables), and every `measuredBytes`
 *    was set to its door's exact live bytes. Six seeds (`web-root`, `native-root`,
 *    `native-copy`, `web-styles`, `web-tokens`, and `form-builder-styles`) predated the work
 *    that grew them (the barcode stylesheet rules alone added 153 B after `web-styles` was
 *    re-seeded), so those doors had spent most of their 3% tripwire on growth no measurement
 *    recorded while the derivation gate stayed green. `test/packaging/size-budget.test.ts` now
 *    also refuses a seed drifted past 1% of its door's live measurement.
 */

/**
 * The commit the last full-tree measurement was taken from, door by door.
 *
 * Every `measuredBytes` below is that commit's own measurement of its door, so this commit dates
 * every number here rather than only the doors whose ceilings moved. The history above dates each
 * re-seed.
 */
export const SIZE_SEED_COMMIT = '1262f69';
/** The date of the `SIZE_SEED_COMMIT` measurement. */
export const SIZE_SEED_DATE = '2026-12-01';

export interface SizeDoorSeed {
  readonly name: string;
  readonly path: string;
  /** Exact gzipped byte count recorded for this door's seed by `size-limit --json`. */
  readonly measuredBytes: number;
  /** Ceiling in kB (1 kB = 1000 B): `measuredBytes * 1.03`, rounded up to 0.1 kB. */
  readonly limitKb: number;
  readonly ignore?: readonly string[];
  readonly disablePlugins?: readonly string[];
}

/** Policy derivation: measured bytes plus 3% headroom, rounded up to 0.1 kB (100 B). */
export function limitKbFor(measuredBytes: number): number {
  return Math.ceil((measuredBytes * 1.03) / 100) / 10;
}

export const SIZE_DOOR_SEEDS: readonly SizeDoorSeed[] = [
  {
    name: 'runtime-root',
    path: 'packages/runtime/dist/index.js',
    measuredBytes: 142_490,
    limitKb: 146.8,
  },
  {
    name: 'runtime-evaluate',
    path: 'packages/runtime/dist/evaluate.js',
    measuredBytes: 112_428,
    limitKb: 115.9,
  },
  {
    name: 'runtime-lookup',
    path: 'packages/runtime/dist/lookup/index.js',
    measuredBytes: 28_186,
    limitKb: 29.1,
  },
  {
    name: 'runtime-cache',
    path: 'packages/runtime/dist/cache/index.js',
    measuredBytes: 23_571,
    limitKb: 24.3,
  },
  {
    name: 'runtime-messages',
    path: 'packages/runtime/dist/expr/messages.js',
    measuredBytes: 19_114,
    limitKb: 19.7,
  },
  {
    name: 'runtime-message-categories',
    path: 'packages/runtime/dist/expr/plural-categories.js',
    measuredBytes: 2_230,
    limitKb: 2.3,
  },
  {
    name: 'runtime-docs',
    path: 'packages/runtime/dist/expr/builtin-docs.js',
    measuredBytes: 45_282,
    limitKb: 46.7,
  },
  {
    name: 'runtime-testing',
    path: 'packages/runtime/dist/testing.js',
    measuredBytes: 91_828,
    limitKb: 94.6,
  },
  {
    name: 'compiler-root',
    path: 'packages/compiler/dist/index.js',
    measuredBytes: 303_989,
    limitKb: 313.2,
  },
  {
    name: 'compiler-testing',
    path: 'packages/compiler/dist/testing.js',
    measuredBytes: 21_882,
    limitKb: 22.6,
  },
  {
    name: 'react-root',
    path: 'packages/react/dist/index.js',
    measuredBytes: 165_401,
    limitKb: 170.4,
  },
  {
    name: 'door-form-provider',
    path: 'packages/react/dist/FormProvider.js',
    measuredBytes: 155_734,
    limitKb: 160.5,
  },
  {
    name: 'builder-root',
    path: 'packages/builder/dist/index.js',
    measuredBytes: 329_689,
    limitKb: 339.6,
  },
  {
    name: 'door-create-empty',
    path: 'packages/builder/dist/schema/document.js',
    measuredBytes: 20_689,
    limitKb: 21.4,
  },
  {
    name: 'web-root',
    path: 'packages/web/dist/index.js',
    measuredBytes: 175_353,
    limitKb: 180.7,
  },
  {
    name: 'web-format',
    path: 'packages/web/dist/format/index.js',
    measuredBytes: 17_938,
    limitKb: 18.5,
  },
  {
    name: 'form-builder-root',
    path: 'packages/form-builder/dist/index.js',
    measuredBytes: 91_545,
    limitKb: 94.3,
  },
  {
    name: 'axiom-root',
    path: 'packages/axiom/dist/index.js',
    measuredBytes: 181_505,
    limitKb: 187.0,
  },
  {
    name: 'native-root',
    path: 'packages/native/dist/index.js',
    ignore: ['react-native'],
    measuredBytes: 83_472,
    limitKb: 86.0,
  },
  {
    name: 'native-copy',
    path: 'packages/native/dist/copy.js',
    measuredBytes: 35_819,
    limitKb: 36.9,
  },
  {
    name: 'native-projection',
    path: 'packages/native/dist/render/native.js',
    measuredBytes: 896,
    limitKb: 1.0,
  },
  {
    name: 'door-compile',
    path: 'packages/compiler/dist/compile.js',
    measuredBytes: 164_502,
    limitKb: 169.5,
  },
  {
    name: 'door-parse-expr',
    path: 'packages/compiler/dist/expr/parser.js',
    measuredBytes: 29_938,
    limitKb: 30.9,
  },
  {
    name: 'web-styles',
    path: 'packages/web/dist/styles.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 10_463,
    limitKb: 10.8,
  },
  {
    name: 'web-tokens',
    path: 'packages/web/dist/tokens.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 2_571,
    limitKb: 2.7,
  },
  {
    name: 'form-builder-styles',
    path: 'packages/form-builder/dist/styles.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 5_294,
    limitKb: 5.5,
  },
];

const checks = SIZE_DOOR_SEEDS.map((seed) => ({
  name: seed.name,
  path: seed.path,
  gzip: true,
  limit: `${seed.limitKb.toFixed(1)} kB`,
  ...(seed.ignore === undefined ? {} : { ignore: [...seed.ignore] }),
  ...(seed.disablePlugins === undefined ? {} : { disablePlugins: [...seed.disablePlugins] }),
})) satisfies SizeLimitConfig;

export default checks;
