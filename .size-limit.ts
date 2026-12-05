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
 * a renamed local and not enough for an accidental import; a deliberate addition re-measures and
 * updates `measuredBytes`.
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
 *    same 3% tripwire rather than a chosen number, and the global `SIZE_SEED_BASE` /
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
 * 10. v0.0.8 pre-release remediation pass: all 26 doors were re-measured live on the working tree
 *    that carries the localized Web render-error fallback, the shared error-detail formatter, the
 *    media list and capture repairs, the audio decode fallback, the `field.mayWrite` gating, the
 *    responsive viewport precedence, and the article rule; every `measuredBytes` is that pass's
 *    exact number for its door.
 * 11. Render-error state preservation and latest-list capture: re-measured `web-root` (176,558 to
 *    176,682 B) after keeping the Web error boundary mounted across host fallback changes and
 *    reading the committed media list when capture settles; its ceiling derives from the new
 *    measurement as always.
 * 12. Media rows keyed by the session's row identity: re-measured `web-root` (176,682 to 176,800 B)
 *    after the media list took its keys from `useFieldArray` and appended or removed through the
 *    store's structural operations instead of rewriting the whole value, and `native-root`
 *    (84,012 to 84,182 B) after the native row list was split out so it could do the same.
 * 13. Row-bound media lists: re-measured `web-root` (176,800 to 176,940 B) and `native-root`
 *    (84,182 to 84,240 B) after limiting `useFieldArray` to top-level containers and retaining
 *    the row-keyed value path for media lists inside repeating records.
 * 14. Keys for the rows of a list the engine holds no identity for: re-measured `react-root`
 *    (165,570 to 165,765 B), `web-root` (176,940 to 177,197 B), `axiom-root` (181,698 to 181,905
 *    B), `native-root` (84,240 to 84,467 B) and `native-copy` (36,107 to 36,104 B, a comment the
 *    copy door no longer carries) after `useUnaddressedRowKeys` took over the key of a
 *    `media_ref[]` declared inside a repeating record row, including the key of a row a capture
 *    appends to it.
 * 15. Capture completion and stale-removal guards: re-measured `web-root` (177,197 to 177,433 B)
 *    and `native-root` (84,467 to 84,483 B) after retiring late captures, refusing duplicate
 *    in-flight triggers, and keeping a stale removal from deleting a different attachment.
 * 16. Refused-write key plans: re-measured `react-root` (165,765 to 165,825 B), `web-root`
 *    (177,433 to 177,475 B), `axiom-root` (181,905 to 181,929 B), and `native-root` (84,483 to
 *    84,526 B) after retaining the plan that supplied the on-screen keys across refused writes.
 * 17. Redacted-array append guard: re-measured `runtime-root` (142,553 to 142,557 B), `react-root`
 *    (165,883 to 165,888 B), `door-form-provider` (156,002 to 156,006 B), `builder-root` (329,731
 *    to 329,736 B), and `axiom-root` (181,975 to 181,979 B) after keeping a redacted container
 *    withheld when an append cannot prove the server-held list was empty.
 * 18. Customizable shape and distinct status palette: re-measured `web-tokens` (2,571 to 2,756 B)
 *    for the native-aligned radius scale and the focus-ring geometry tokens, `web-styles`
 *    (10,549 to 10,715 B) for the token-driven corners and focus rings, and `form-builder-styles`
 *    (5,294 to 5,466 B) because it inlines the token contract. The seeded range also carries the
 *    distinct semantic status hexes in both schemes. Ceilings derive from the new measurements as
 *    always.
 * 19. Host-owned rule messages and field descriptions: re-measured `form-builder-root` (91,545 to
 *    93,040 B) for the rule template message requirement, the unified host message slot, the
 *    template and condition descriptions, and the touched-aware inline error state. Its ceiling
 *    derives from the new measurement as always.
 * 20. Authoring stylesheet modernization: re-measured `form-builder-styles` (5,466 to 6,909 B) for
 *    the token-driven corners, focus-ring geometry, required marker, invalid borders, the custom
 *    checkbox and its forced-colours state, the active descendant ring, the container-width row
 *    grids, the rule preview message block and the rule-list kind pill. Its ceiling derives from
 *    the new measurement as always.
 * 21. Integration docs and assembled-tree verification pass: re-measured the doors the theming
 *    and rule-builder overhaul shifted on the assembled tree: `form-builder-root` (93,040 to
 *    93,391 B), `web-tokens` (2,756 to 2,774 B), `web-styles` (10,715 to 10,732 B),
 *    `web-root` (177,466 to 177,453 B), and `form-builder-styles` (6,909 to 7,006 B) after
 *    keeping the required marker's generated text out of the accessible name, with a
 *    plain-string `content` fallback beside it for the browsers that cannot parse alternative
 *    text. Every other door measured inside its 1% band, so its earlier exact seed stands.
 *    Ceilings derive from the new measurements as always.
 * 22. Client-safe dataset reader and downstream runtime/React preview APIs: re-measured
 *    `runtime-root` (142,557 to 145,346 B), `runtime-lookup` (28,186 to 31,792 B), and `axiom-root`
 *    (181,979 to 184,810 B).
 * 23. Web scheduler overhaul and downstream contract/accessibility fixes: re-measured `web-root`
 *    (177,453 to 181,114 B) and `web-styles` (10,732 to 11,353 B).
 * 24. Native hardening, localization, timeslot display, and writable `write_only` pass: re-measured
 *    `native-root` (84,518 to 93,056 B), `native-copy` (36,104 to 37,783 B), and
 *    `native-projection` (896 to 901 B).
 * 25. Builder and Studio hardening pass: re-measured `builder-root` (329,736 to 330,862 B),
 *    `form-builder-root` (93,391 to 93,530 B), `compiler-root` (303,989 to 304,051 B), and
 *    `door-compile` (164,502 to 164,589 B). Ceilings derive from the new measurements as always.
 * 26. Live preview as a draft source: re-measured `builder-root` (330,862 to 338,711 B) after
 *    `compilePreview` began stating the declarations, catalogue, rule reads, layout and messages
 *    a form session binds, so a preview handle mounts a `<PreviewFormProvider>` without an
 *    artifact.
 * 27. Cross-package wiring alignment pass: all 26 doors were re-measured live on the assembled
 *    tree carrying the preview source, the provider `valueDisplay` port on both renderers, and
 *    the optional `AddressValue.postalCode`. Every `measuredBytes` is that pass's exact number
 *    for its door. `native-root` (93,056 to 91,368 B) was the only door outside the 1% freshness
 *    band; every other door had drifted by less than that, and recording its live bytes resets
 *    its tripwire against the tree as it now stands. Ceilings derive from the new measurements
 *    as always.
 * 28. Builder optionSource editing, gate-item messageKey handling, RuleBuilder severity/defaultCompute,
 *    and token-free `form-builder-rules` door: re-measured `builder-root` (338,740 to 339,209 B) and
 *    `form-builder-root` (93,715 to 94,275 B), and added `form-builder-rules` (4,162 B) for the
 *    published `./rules.css` asset door. Ceilings derive from the new measurements as always.
 * 29. Assembled v0.0.10 pre-release hardening re-seed: measured all 27 doors live with
 *    `pnpm exec size-limit --json` after landing discriminated session digests, live preview locale
 *    refresh, `useFormRuleTargets`, `useBindingAttempt`, cross-renderer `media_ref` ID redaction,
 *    repeating-row `HostActions` `rowKey` and `PositionCaptureRequest`, non-hex `brandColour`
 *    surface contrast resolution, multiline font-stack overrides, and native `ErrorSummary` row
 *    targeting, `InputChainContext`/`useInputChain`, UTC timeslot parity, and held-booking
 *    retention. Updated `runtime-root` (145,945 B), `runtime-evaluate` (112,770 B), `compiler-root`
 *    (306,508 B), `react-root` (168,076 B), `door-form-provider` (157,802 B), `web-root`
 *    (183,890 B), `axiom-root` (187,269 B), `native-root` (92,667 B), and `native-copy` (38,608 B);
 *    all other 18 doors measured unchanged. Ceilings derive from the new measurements as always.
 */

/**
 * The commit the measured working tree was built on top of, and the date it was measured.
 *
 * A commit cannot name its own tree's measurements, so this is provenance rather than proof: the
 * SHA identifies the base the re-seed was applied to, and `SIZE_SEED_DATE` says when. What proves
 * the numbers are current is not this constant but the live gate: `size-budget.test.ts`
 * re-measures every door through `pnpm exec size-limit --json` and refuses a seed more than 1% away
 * from it, which no stale commit reference can satisfy.
 */
export const SIZE_SEED_BASE = 'ca0f940';
/** The date of the `SIZE_SEED_BASE` measurement. */
export const SIZE_SEED_DATE = '2026-12-05';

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
    measuredBytes: 145_945,
    limitKb: 150.4,
  },
  {
    name: 'runtime-evaluate',
    path: 'packages/runtime/dist/evaluate.js',
    measuredBytes: 112_770,
    limitKb: 116.2,
  },
  {
    name: 'runtime-lookup',
    path: 'packages/runtime/dist/lookup/index.js',
    measuredBytes: 31_889,
    limitKb: 32.9,
  },
  {
    name: 'runtime-cache',
    path: 'packages/runtime/dist/cache/index.js',
    measuredBytes: 23_589,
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
    measuredBytes: 45_300,
    limitKb: 46.7,
  },
  {
    name: 'runtime-testing',
    path: 'packages/runtime/dist/testing.js',
    measuredBytes: 91_996,
    limitKb: 94.8,
  },
  {
    name: 'compiler-root',
    path: 'packages/compiler/dist/index.js',
    measuredBytes: 306_508,
    limitKb: 315.8,
  },
  {
    name: 'compiler-testing',
    path: 'packages/compiler/dist/testing.js',
    measuredBytes: 21_900,
    limitKb: 22.6,
  },
  {
    name: 'react-root',
    path: 'packages/react/dist/index.js',
    measuredBytes: 168_076,
    limitKb: 173.2,
  },
  {
    name: 'door-form-provider',
    path: 'packages/react/dist/FormProvider.js',
    measuredBytes: 157_802,
    limitKb: 162.6,
  },
  {
    name: 'builder-root',
    path: 'packages/builder/dist/index.js',
    measuredBytes: 339_209,
    limitKb: 349.4,
  },
  {
    name: 'door-create-empty',
    path: 'packages/builder/dist/schema/document.js',
    measuredBytes: 20_709,
    limitKb: 21.4,
  },
  {
    name: 'web-root',
    path: 'packages/web/dist/index.js',
    measuredBytes: 183_890,
    limitKb: 189.5,
  },
  {
    name: 'web-format',
    path: 'packages/web/dist/format/index.js',
    measuredBytes: 17_963,
    limitKb: 18.6,
  },
  {
    name: 'form-builder-root',
    path: 'packages/form-builder/dist/index.js',
    measuredBytes: 94_275,
    limitKb: 97.2,
  },
  {
    name: 'axiom-root',
    path: 'packages/axiom/dist/index.js',
    measuredBytes: 187_269,
    limitKb: 192.9,
  },
  {
    name: 'native-root',
    path: 'packages/native/dist/index.js',
    ignore: ['react-native'],
    measuredBytes: 92_667,
    limitKb: 95.5,
  },
  {
    name: 'native-copy',
    path: 'packages/native/dist/copy.js',
    measuredBytes: 38_608,
    limitKb: 39.8,
  },
  {
    name: 'native-projection',
    path: 'packages/native/dist/render/native.js',
    measuredBytes: 901,
    limitKb: 1.0,
  },
  {
    name: 'door-compile',
    path: 'packages/compiler/dist/compile.js',
    measuredBytes: 164_756,
    limitKb: 169.7,
  },
  {
    name: 'door-parse-expr',
    path: 'packages/compiler/dist/expr/parser.js',
    measuredBytes: 30_114,
    limitKb: 31.1,
  },
  {
    name: 'web-styles',
    path: 'packages/web/dist/styles.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 11_374,
    limitKb: 11.8,
  },
  {
    name: 'web-tokens',
    path: 'packages/web/dist/tokens.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 2_793,
    limitKb: 2.9,
  },
  {
    name: 'form-builder-styles',
    path: 'packages/form-builder/dist/styles.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 7_028,
    limitKb: 7.3,
  },
  {
    name: 'form-builder-rules',
    path: 'packages/form-builder/dist/rules.css',
    disablePlugins: ['@size-limit/esbuild'],
    measuredBytes: 4_162,
    limitKb: 4.3,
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
