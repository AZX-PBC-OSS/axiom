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
 * `limitKbFor(measuredBytes)` so a silent ceiling raise cannot pass as a re-seed.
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
 * 8. v0.0.8 release alignment pass: all 26 doors were re-measured live with
 *    `pnpm exec size-limit --json` after the `barcode` control, 9-locale barcode copy, and
 *    responsive native viewport helpers landed. Every door stayed within its ceiling except
 *    `native-projection`, re-measured here (752 to 896 B) for the breakpoint helpers
 *    (`NATIVE_BREAKPOINTS`, `sizeClassForWidth`, `effectiveColumns`) that joined the projection
 *    module; its ceiling derives from the new measurement as always. The global
 *    `SIZE_SEED_COMMIT` / `SIZE_SEED_DATE` advanced to this full-tree measurement; doors whose
 *    ceilings did not move retain their earlier exact seeds.
 */

/**
 * The commit the last full-tree measurement was taken from, door by door.
 *
 * A door whose ceiling did not move then keeps the exact `measuredBytes` of its own earlier seed,
 * so this commit dates the comparison rather than every number below, and a door's live bytes can
 * sit above its seed by work that predates it. The history above dates each re-seed.
 */
export const SIZE_SEED_COMMIT = 'd600a6b';
/** The date of the `SIZE_SEED_COMMIT` measurement. */
export const SIZE_SEED_DATE = '2026-12-02';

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
    measuredBytes: 142_556,
    limitKb: 146.9,
  },
  {
    name: 'runtime-evaluate',
    path: 'packages/runtime/dist/evaluate.js',
    measuredBytes: 112_486,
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
    measuredBytes: 46_056,
    limitKb: 47.5,
  },
  {
    name: 'runtime-testing',
    path: 'packages/runtime/dist/testing.js',
    measuredBytes: 91_942,
    limitKb: 94.8,
  },
  {
    name: 'compiler-root',
    path: 'packages/compiler/dist/index.js',
    measuredBytes: 304_030,
    limitKb: 313.2,
  },
  {
    name: 'compiler-testing',
    path: 'packages/compiler/dist/testing.js',
    measuredBytes: 21_877,
    limitKb: 22.6,
  },
  {
    name: 'react-root',
    path: 'packages/react/dist/index.js',
    measuredBytes: 165_453,
    limitKb: 170.5,
  },
  {
    name: 'door-form-provider',
    path: 'packages/react/dist/FormProvider.js',
    measuredBytes: 155_770,
    limitKb: 160.5,
  },
  {
    name: 'builder-root',
    path: 'packages/builder/dist/index.js',
    measuredBytes: 329_736,
    limitKb: 339.7,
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
    measuredBytes: 171_680,
    limitKb: 176.9,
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
    measuredBytes: 91_649,
    limitKb: 94.4,
  },
  {
    name: 'axiom-root',
    path: 'packages/axiom/dist/index.js',
    measuredBytes: 181_555,
    limitKb: 187.1,
  },
  {
    name: 'native-root',
    path: 'packages/native/dist/index.js',
    ignore: ['react-native'],
    measuredBytes: 81_927,
    limitKb: 84.4,
  },
  {
    name: 'native-copy',
    path: 'packages/native/dist/copy.js',
    measuredBytes: 35_285,
    limitKb: 36.4,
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
    measuredBytes: 164_526,
    limitKb: 169.5,
  },
  {
    name: 'door-parse-expr',
    path: 'packages/compiler/dist/expr/parser.js',
    measuredBytes: 30_026,
    limitKb: 31.0,
  },
  {
    name: 'web-styles',
    path: 'packages/web/dist/styles.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 10_310,
    limitKb: 10.7,
  },
  {
    name: 'web-tokens',
    path: 'packages/web/dist/tokens.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 2_457,
    limitKb: 2.6,
  },
  {
    name: 'form-builder-styles',
    path: 'packages/form-builder/dist/styles.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 5_077,
    limitKb: 5.3,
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
