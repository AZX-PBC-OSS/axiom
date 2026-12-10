import { defineConfig } from 'oxlint';
import type { OxlintConfig, OxlintOverride } from 'oxlint';
import rawLayerPolicy from './tools/layer-policy.json' with { type: 'json' };
// Oxlint loads this file through Node's type stripping, so the sibling helper is named with the
// exact `.ts` specifier Node resolves; the tools themselves import the built `.js` spelling.
import { parseLayerPolicy, readWorkspace } from './tools/layer-policy.ts';
import type { LayerRule, WorkspaceEntry } from './tools/layer-policy.ts';

/**
 * The repository's lint gate.
 *
 * Two things live here that a JSON config cannot express. The first is the workspace ladder:
 * `tools/layer-policy.json` states which sibling package each workspace may depend on, and this
 * file derives one `no-restricted-imports` override per workspace from it, so a source import that
 * crosses a layer fails before the compiler runs. The manifest half of the same policy is
 * `tools/check-layer-manifests.ts`, which a declared-but-never-imported edge cannot escape.
 *
 * The second is the HTML-sink contract. A record value is text, and the render layer hands it to
 * React as a child; no source may write it through `dangerouslySetInnerHTML`, `innerHTML` or a
 * sibling DOM API. `withHtmlSinks` composes those bans into every override that also restricts
 * properties, so a browser-safe floor cannot accidentally replace the sink rule with a narrower
 * list. Tests are the one place the sinks appear: they assign `innerHTML` to assert what React
 * serialised, which is the opposite direction, so the terminal test override relaxes them.
 *
 * Every baseline rule, severity, plugin, ignore pattern and narrowed override is preserved; the
 * derived layer restrictions are added beside them.
 */

type Rules = NonNullable<OxlintOverride['rules']>;

/** One `no-restricted-properties` entry, structurally the rule's own `PropertyDetails`. */
interface RestrictedProperty {
  readonly object?: string;
  readonly property: string;
  readonly message: string;
}

/** One name banned by `no-restricted-globals`, with the reason the refusal prints. */
interface RestrictedGlobal {
  readonly name: string;
  readonly message: string;
}

/** One `no-restricted-imports` pattern. */
interface RestrictedPattern {
  readonly regex?: string;
  readonly group?: readonly string[];
  readonly message: string;
}

/** A DOM API that interprets its argument as markup. */
const HTML_SINK_PROPERTIES: readonly RestrictedProperty[] = [
  {
    property: 'innerHTML',
    message:
      'A record value is text: React escapes it as a child, and innerHTML would interpret it as markup.',
  },
  {
    property: 'outerHTML',
    message:
      'A record value is text: React escapes it as a child, and outerHTML would interpret it as markup.',
  },
  {
    property: 'insertAdjacentHTML',
    message:
      'A record value is text: React escapes it as a child, and insertAdjacentHTML would interpret it as markup.',
  },
  {
    property: 'createContextualFragment',
    message:
      'A record value is text: React escapes it as a child, and a contextual fragment would interpret it as markup.',
  },
  {
    object: 'document',
    property: 'write',
    message:
      'A record value is text: React escapes it as a child, and document.write would interpret it as markup.',
  },
  {
    object: 'document',
    property: 'writeln',
    message:
      'A record value is text: React escapes it as a child, and document.writeln would interpret it as markup.',
  },
];

/**
 * The HTML-sink rules, composed with any property restrictions the caller also needs.
 *
 * The sink entries come first, so a caller that also banned one of these properties would have its
 * own message shadowed rather than shadowing the contract; a caller's list can only add. Every
 * browser-safe override that restricts properties goes through here rather than restating the rule.
 */
function withHtmlSinks(additional: readonly RestrictedProperty[] = []): Rules {
  return {
    'react/no-danger': 'error',
    'no-restricted-properties': ['error', ...HTML_SINK_PROPERTIES, ...additional],
  };
}

/** The four host-capability properties the engine's sources may never read. */
const CLOCK_PROPERTIES: readonly RestrictedProperty[] = [
  {
    object: 'Date',
    property: 'now',
    message: 'Reading the clock would make evaluation non-deterministic; pass instants in.',
  },
  {
    object: 'Math',
    property: 'random',
    message: 'Randomness would make evaluation non-deterministic.',
  },
  {
    object: 'crypto',
    property: 'randomUUID',
    message:
      'Identifiers are minted by the host’s idFactory; the engine never calls a random source.',
  },
  {
    object: 'performance',
    property: 'now',
    message: 'Reading a clock would make evaluation non-deterministic; pass instants in.',
  },
];

/** `node:*` stops at the first slash, so the regex covers prefixed subpaths; `group` names bare. */
const NODE_BUILTIN_NAMES: readonly string[] = [
  '_http_*',
  '_tls_*',
  'assert',
  'assert/*',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'dns/*',
  'domain',
  'events',
  'fs',
  'fs/*',
  'http',
  'http2',
  'https',
  'inspector',
  'inspector/*',
  'module',
  'net',
  'os',
  'path',
  'path/*',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'readline/*',
  'repl',
  'sqlite',
  'stream',
  'stream/*',
  'string_decoder',
  'sys',
  'timers',
  'timers/*',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'util/*',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
];

/** The globals the engine's browser-safe and Hermes-bound sources may never read. */
const BROWSER_GLOBALS: readonly RestrictedGlobal[] = [
  {
    name: 'Intl',
    message: 'The runtime carries its own CLDR data; the host locale database is not consulted.',
  },
  {
    name: 'Date',
    message:
      'Clocks are not available and Date is not part of the data model; pass instants in. This also rejects new Date().',
  },
  {
    name: 'window',
    message: 'DOM globals are unavailable on every target this source ships to.',
  },
  {
    name: 'document',
    message: 'DOM globals are unavailable on every target this source ships to.',
  },
  {
    name: 'process',
    message:
      'Node globals are unavailable; only packages/compiler/src/cli.ts may read the environment.',
  },
  {
    name: 'Buffer',
    message: 'Node globals are unavailable; use TextEncoder/TextDecoder, which Hermes provides.',
  },
  {
    name: 'crypto',
    message:
      'Identifiers are minted by the host’s idFactory and the device may have no crypto global; the engine never calls a random source.',
  },
  {
    name: 'localStorage',
    message: 'Storage belongs to the host; this source ships to Node, browsers and Hermes alike.',
  },
  {
    name: 'navigator',
    message: 'The runtime and the bindings are target-neutral; a host capability is passed in.',
  },
  {
    name: 'globalThis',
    message:
      "globalThis would reach a banned global indirectly (globalThis.process, globalThis['Intl']); name the value you need instead.",
  },
  {
    name: 'global',
    message:
      "Node's alias for the universal object is unavailable in browsers and reaches every banned global indirectly (`global.process`); name the value you need instead.",
  },
  {
    name: 'Function',
    message:
      'Dynamic code evaluation is unavailable; expressions are interpreted over the closed AST.',
  },
  {
    name: 'structuredClone',
    message:
      "structuredClone is a host capability Hermes V1 does not provide; copy through the model's value constructors.",
  },
  {
    name: 'queueMicrotask',
    message:
      "Evaluation order is not the host scheduler's to decide; the engine's work is synchronous.",
  },
  {
    name: 'setTimeout',
    message:
      'A timer is host scheduling over a clock the engine must not read; nothing in an artifact may defer work.',
  },
  {
    name: 'setInterval',
    message:
      'A timer is host scheduling over a clock the engine must not read; nothing in an artifact may defer work.',
  },
  {
    name: 'requestAnimationFrame',
    message: 'Frame scheduling is a host capability; Hermes V1 provides no such global.',
  },
  {
    name: 'WeakRef',
    message:
      "A weakly held target is collected whenever the host decides; the engine's state is passed explicitly and never weakly held.",
  },
  {
    name: 'FinalizationRegistry',
    message:
      'Finalization is nondeterministic and Hermes V1 provides no such global; release resources on their own stated path.',
  },
  {
    name: 'performance',
    message:
      'The performance clock is a clock reading; evaluation is deterministic and never times itself.',
  },
];

/** The React Native renderer's globals: host capabilities are passed through `HostActions`. */
const NATIVE_GLOBALS: readonly RestrictedGlobal[] = [
  {
    name: 'Intl',
    message:
      'The native renderer carries its own nine-locale copy and CLDR data; Intl is not consulted.',
  },
  { name: 'Date', message: 'Clocks are not available in the renderer; pass instants in.' },
  { name: 'window', message: 'DOM globals are unavailable in React Native.' },
  { name: 'document', message: 'DOM globals are unavailable in React Native.' },
  { name: 'process', message: 'Node globals are unavailable in React Native.' },
  { name: 'Buffer', message: 'Node globals are unavailable in React Native.' },
  {
    name: 'crypto',
    message: 'Identifiers are minted by the host; the renderer never calls a random source.',
  },
  { name: 'localStorage', message: 'Storage belongs to the host.' },
  { name: 'navigator', message: 'Host capabilities are passed through HostActions.' },
  {
    name: 'globalThis',
    message: 'Name the value you need directly instead of reading globalThis.',
  },
  { name: 'global', message: 'Name the value you need directly instead of reading global.' },
  { name: 'Function', message: 'Dynamic code evaluation is unavailable.' },
];

/** The CLI's globals: it may read `process` and otherwise stays target-neutral. */
const CLI_GLOBALS: readonly RestrictedGlobal[] = [
  {
    name: 'Intl',
    message: 'The runtime carries its own CLDR data; the host locale database is not consulted.',
  },
  {
    name: 'Date',
    message:
      'Clocks are not available and Date is not part of the data model; pass instants in. This also rejects new Date().',
  },
  { name: 'window', message: 'DOM globals are unavailable on every target this source ships to.' },
  {
    name: 'document',
    message: 'DOM globals are unavailable on every target this source ships to.',
  },
  {
    name: 'Buffer',
    message: 'Node globals are unavailable; use TextEncoder/TextDecoder, which Hermes provides.',
  },
  {
    name: 'crypto',
    message:
      'Identifiers are minted by the host’s idFactory and the device may have no crypto global; the engine never calls a random source.',
  },
  {
    name: 'localStorage',
    message: 'Storage belongs to the host; this source ships to Node, browsers and Hermes alike.',
  },
  {
    name: 'navigator',
    message: 'The runtime and the bindings are target-neutral; a host capability is passed in.',
  },
  {
    name: 'globalThis',
    message:
      "globalThis would reach a banned global indirectly (globalThis.process, globalThis['Intl']); name the value you need instead.",
  },
  {
    name: 'global',
    message:
      "Node's alias for the universal object is unavailable in browsers and reaches every banned global indirectly (`global.process`); name the value you need instead.",
  },
  {
    name: 'Function',
    message:
      'Dynamic code evaluation is unavailable; expressions are interpreted over the closed AST.',
  },
];

/** The package sources whose only execution targets are browsers and Hermes. */
const BROWSER_SAFE_PACKAGES: ReadonlySet<string> = new Set([
  'runtime',
  'compiler',
  'react',
  'builder',
]);

const TEST_FILES: readonly string[] = [
  '**/__tests__/**',
  '**/*.test.{ts,tsx,mts,cts,js,jsx}',
  '**/*.spec.{ts,tsx,mts,cts,js,jsx}',
];

/**
 * Sources a workspace declares beside its `src` tree.
 *
 * The native demo's entry points and benchmark harness sit outside `src`, Storybook's preview
 * config loads the published stylesheets, and the web and Studio demos' Node servers serve their
 * built apps; all of them are shipped or executed by the demo, so the workspace's layer rule covers
 * them exactly as it covers `src`. Build and test configuration at those roots is deliberately
 * absent: it wires a toolchain rather than the example's own surface.
 */
const EXTRA_SOURCE_GLOBS: Readonly<Record<string, readonly string[]>> = {
  'examples/web': ['examples/web/server.ts'],
  'examples/studio': ['examples/studio/server.ts'],
  'examples/mobile-rn-expo': [
    'examples/mobile-rn-expo/App.tsx',
    'examples/mobile-rn-expo/index.js',
    'examples/mobile-rn-expo/bench/**/*.ts',
  ],
  'examples/storybook': ['examples/storybook/.storybook/**/*.{ts,tsx}'],
};

/** The source globs one workspace's rule governs; tests have their own terminal override. */
function sourceGlobs(entry: WorkspaceEntry): readonly string[] {
  const extensions = '{ts,tsx,mts,cts,mjs,cjs,js,jsx}';
  const extra = EXTRA_SOURCE_GLOBS[entry.directory] ?? [];
  return [`${entry.directory}/src/**/*.${extensions}`, ...extra];
}

/** The short rung name a workspace directory is registered under. */
function rungKeyOf(directory: string): string {
  return directory.slice(directory.indexOf('/') + 1);
}

/** A node-built-in ban, with the message the refusal prints. */
function nodeBuiltins(message: string): RestrictedPattern {
  return { regex: '^node:', group: NODE_BUILTIN_NAMES, message };
}

/** A ban on any relative path that reaches into a workspace package's shipped sources. */
function relativePackages(message: string): RestrictedPattern {
  const names = workspace.entries
    .filter((entry) => entry.kind === 'package')
    .map((entry) => rungKeyOf(entry.directory).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  return {
    // Examples spell the root `packages/` segment. A sibling package reached from another package
    // does not, so also refuse parent traversal into its `src` or `dist`; requiring one of those
    // directories keeps an ordinary parent import of a same-named local module legal.
    regex: `(?:^|/)\\.\\./(?:.*/)?packages(?:/|$)|(?:^|/)(?:\\.\\./){2,}(?:${names})/(?:src|dist)(?:/|$)`,
    message,
  };
}

/** A ban on a host renderer, with the message the refusal prints. */
function hostRenderers(names: readonly string[], message: string): RestrictedPattern {
  return { group: names.flatMap((name) => [name, `${name}/*`]), message };
}

/**
 * The layer pattern for one rung.
 *
 * The wildcard bans every workspace specifier, including subpaths; the negations restore the
 * siblings the rung allows. A sibling not yet in the policy is banned by the wildcard, so a new
 * package cannot be imported by accident before its rung is decided.
 */
function layerPattern(rule: LayerRule, allowedNames: readonly string[]): RestrictedPattern {
  return {
    group: ['@azx-pbc/**', ...allowedNames.flatMap((name) => [`!${name}`, `!${name}/**`])],
    message: `${rule.label} may import ${allowedNames.length === 0 ? 'no workspace package' : allowedNames.join(', ')}; this import crosses a layer stated in tools/layer-policy.json.`,
  };
}

/** One pattern as the mutable shape `no-restricted-imports` declares. */
function mutablePattern(pattern: RestrictedPattern): {
  regex?: string;
  group?: string[];
  message: string;
} {
  if (pattern.group === undefined) {
    return pattern.regex === undefined
      ? { message: pattern.message }
      : { regex: pattern.regex, message: pattern.message };
  }
  return pattern.regex === undefined
    ? { group: [...pattern.group], message: pattern.message }
    : { regex: pattern.regex, group: [...pattern.group], message: pattern.message };
}

function noRestrictedImports(patterns: readonly RestrictedPattern[]): Rules {
  return {
    'no-restricted-imports': ['error', { patterns: patterns.map(mutablePattern) }],
  };
}

function noRestrictedGlobals(globals: readonly RestrictedGlobal[]): Rules {
  return { 'no-restricted-globals': ['error', ...globals] };
}

/** The layer rule for one workspace, or a refusal when its directory is not registered. */
function rungNames(policy: ReturnType<typeof parseLayerPolicy>, entry: WorkspaceEntry): LayerRule {
  const rule =
    entry.kind === 'package'
      ? policy.packages.get(rungKeyOf(entry.directory))
      : policy.examples.get(rungKeyOf(entry.directory));
  if (rule === undefined) {
    throw new Error(
      `${entry.directory} has no layer rule; register it in tools/layer-policy.json before linting`,
    );
  }
  return rule;
}

/** The workspace's published name, by rung key. A package wins over an example of the same name. */
function packageNameByRung(
  policy: ReturnType<typeof parseLayerPolicy>,
  entries: readonly WorkspaceEntry[],
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const entry of entries) {
    if (entry.kind !== 'package') continue;
    const name = entry.manifest['name'];
    if (typeof name === 'string') names.set(rungKeyOf(entry.directory), name);
  }
  for (const entry of entries) {
    if (entry.kind !== 'example') continue;
    const key = rungKeyOf(entry.directory);
    const name = entry.manifest['name'];
    if (typeof name === 'string' && !names.has(key)) names.set(key, name);
  }
  // The map's keys are what the rule's `allows` list names, and every allow entry was validated
  // against a registered rung, so a missing name is a policy bug rather than a case to skip.
  for (const [key] of [...policy.packages, ...policy.examples]) {
    if (!names.has(key)) throw new Error(`tools/layer-policy.json: ${key} has no package name`);
  }
  return names;
}

const layerPolicy = parseLayerPolicy(rawLayerPolicy);
const workspace = readWorkspace(import.meta.dirname);
const workspaceNames = packageNameByRung(layerPolicy, workspace.entries);

/** The manifest entry for one workspace directory. */
function workspaceEntry(directory: string): WorkspaceEntry {
  const entry = workspace.entries.find((candidate) => candidate.directory === directory);
  if (entry === undefined) {
    throw new Error(
      `${directory}/package.json does not exist; the lint config cannot derive its layer`,
    );
  }
  return entry;
}

/** The published name a rung key names. */
function workspaceNameOf(key: string): string {
  const name = workspaceNames.get(key);
  if (name === undefined) {
    throw new Error(`tools/layer-policy.json: ${key} has no registered package name`);
  }
  return name;
}

/** The derived override for one workspace: its layer rule, plus the floor its target needs. */
function workspaceOverride(entry: WorkspaceEntry): OxlintOverride {
  const rule = rungNames(layerPolicy, entry);
  const allowed = rule.allows.map((key) => {
    const name = workspaceNames.get(key);
    if (name === undefined) {
      throw new Error(
        `tools/layer-policy.json: ${entry.directory} allows ${key}, which is unknown`,
      );
    }
    return name;
  });
  const key = rungKeyOf(entry.directory);
  const patterns: RestrictedPattern[] = [];
  const rules: Rules = {};
  if (BROWSER_SAFE_PACKAGES.has(key)) {
    patterns.push(
      nodeBuiltins(
        'This source runs unmodified in browsers and on Hermes, so Node built-ins are unavailable. Only packages/compiler/src/cli.ts may touch Node.',
      ),
    );
    // A host renderer would make one build Web-only or native-only. The bindings may import
    // React itself but render nothing; every other browser-safe package may not reach React at all,
    // because that would make the runtime or the compiler a React consumer.
    patterns.push(
      hostRenderers(
        key === 'react' ? ['react-dom', 'react-native'] : ['react', 'react-dom', 'react-native'],
        key === 'react'
          ? 'The bindings render no DOM and no native component, so the Web renderer and React Native are not dependencies; the host renders what useField returns.'
          : 'The runtime, the compiler and the authoring store are target-neutral; a host renderer would make one build Web-only or native-only.',
      ),
    );
    Object.assign(rules, noRestrictedGlobals(BROWSER_GLOBALS));
    Object.assign(rules, withHtmlSinks(CLOCK_PROPERTIES));
  } else if (key === 'native') {
    patterns.push(
      nodeBuiltins('@azx-pbc/axiom-native runs on Hermes and must not import Node built-ins.'),
    );
    patterns.push(
      hostRenderers(
        ['react-dom'],
        '@azx-pbc/axiom-native renders React Native components and must not import react-dom.',
      ),
    );
    Object.assign(rules, noRestrictedGlobals(NATIVE_GLOBALS));
    Object.assign(rules, withHtmlSinks());
  } else {
    Object.assign(rules, withHtmlSinks());
  }
  patterns.push(layerPattern(rule, allowed));
  patterns.push(
    relativePackages(
      `${rule.label} imports workspace packages through their published entries, not relative paths into packages/.`,
    ),
  );
  Object.assign(rules, noRestrictedImports(patterns));
  return {
    files: [...sourceGlobs(entry)],
    // Studio's existing public-entry contract covers its tests too: a test that reaches into a
    // package's internals proves nothing about the surface the application consumes. Other package
    // and example tests may deliberately exercise internal modules.
    excludeFiles: entry.directory === 'examples/studio' ? [] : [...TEST_FILES],
    rules,
  };
}

/** The overrides the policy derives, in a stable order so the config loads identically. */
const workspaceOverrides: OxlintOverride[] = workspace.entries.map(workspaceOverride);

const config: OxlintConfig = {
  categories: {
    correctness: 'error',
  },
  // Oxlint's walk honours `.gitignore`, so the generated trees are listed there once rather than
  // repeated here; `pnpm lint` passes no path, so that walk is what runs. These two entries stay
  // because the files are tracked: a `.gitignore` rule cannot exclude a tracked file.
  ignorePatterns: [
    'packages/compiler/src/schema/schema-v1.generated.ts',
    'packages/runtime/src/model/members.generated.ts',
  ],
  // Naming `plugins` replaces oxlint's default set, and `typescript` is in that default set: an
  // array without it silently disables every `typescript/*` rule, including the ones named below,
  // so the plugin is listed explicitly here.
  plugins: ['import', 'vitest', 'react', 'typescript'],
  options: {
    // Type awareness stays on: seventeen of the twenty TypeScript rules below answer from a
    // resolved type, so without it they would be configured but silent — the same hole as a
    // plugin that is not listed. `oxlint-tsgolint` is a devDependency for this reason.
    typeAware: true,
    denyWarnings: true,
    reportUnusedDisableDirectives: 'error',
  },
  rules: {
    // `ignoreTypes: false` closes the cycle an `import type` can form: a declaration file that
    // names a higher package couples the published types even when no byte runs.
    'import/no-cycle': ['error', { ignoreTypes: false }],
    'no-console': 'error',
    'vitest/no-disabled-tests': 'error',
    'vitest/no-focused-tests': 'error',
    // Vitest accepts a message as expect's second argument, and a guard-shaped test may assert
    // inside a branch. These defaults are opinion, not correctness; only the focus/skip bans matter.
    'vitest/no-conditional-expect': 'off',
    'vitest/require-mock-type-parameters': 'off',
    'vitest/require-to-throw-message': 'off',
    'vitest/valid-expect': 'off',
    // React Compiler compliance. The `react` plugin brings the compiler's correctness rules
    // (purity, immutability, refs, set-state-in-render/effect, static-components, use-memo,
    // preserve-manual-memoization, and the rest); these are the rules the compiler relies on
    // to decide a component is safe to memoise. A violation means the compiler would skip it.
    'react/rules-of-hooks': 'error',
    'react/hooks': 'error',
    'react/unsupported-syntax': 'error',
    'react/rule-suppression': 'error',
    'react/exhaustive-effect-dependencies': 'error',
    'react/no-deriving-state-in-effects': 'error',
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-new-func': 'error',
    // The HTML-sink contract applies everywhere a source could reach a DOM; the browser-safe
    // overrides below compose these entries rather than replacing them.
    'react/no-danger': 'error',
    'no-restricted-properties': ['error', ...HTML_SINK_PROPERTIES],

    // TypeScript, the twenty rules the gate runs. Seventeen resolve a type, which is why
    // `typeAware` is on above; all twenty report genuine defects in code this repository writes
    // (including dropped promises, misused async callbacks, non-Error throws, invalid `+`
    // operands, unsafe `any` flows, deprecated API calls, and unsorted comparators).
    'typescript/ban-ts-comment': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/no-this-alias': 'error',
    'typescript/no-duplicate-type-constituents': 'error',
    'typescript/no-redundant-type-constituents': 'error',
    'typescript/no-useless-default-assignment': 'error',
    'typescript/await-thenable': 'error',
    'typescript/no-floating-promises': 'error',
    'typescript/no-misused-promises': 'error',
    'typescript/only-throw-error': 'error',
    'typescript/restrict-plus-operands': 'error',

    // The nine type-aware families that read resolved types most deeply. They run at `error` on
    // production, example, and TypeScript test-helper sources; the terminal override below relaxes
    // the eight that answer to test-only idioms in test/spec files and plain-JS worker scripts.
    // `require-array-sort-compare` runs with its default `ignoreStringArrays: true` and stays
    // global everywhere except `examples/*/metro.config.js` because a default numeric or object
    // sort is a real defect wherever it runs.
    'typescript/no-base-to-string': 'error',
    'typescript/no-deprecated': 'error',
    'typescript/no-unsafe-argument': 'error',
    'typescript/no-unsafe-assignment': 'error',
    'typescript/no-unsafe-call': 'error',
    'typescript/no-unsafe-member-access': 'error',
    'typescript/no-unsafe-return': 'error',
    'typescript/require-array-sort-compare': 'error',
    'typescript/unbound-method': 'error',
  },
  overrides: [
    {
      // Console output is a tool's or a test's interface.
      files: ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx', 'test/**', 'examples/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // The TypeScript type-error pin asserts compile failures with `@ts-expect-error`: the
      // runtime contract suite and the `test/types` type-gate lane each pin an illegal state a
      // widened type would make expressible, and an unused directive then fails `tsc`.
      files: ['packages/runtime/src/__tests__/types.test.ts', 'test/types/**'],
      rules: {
        'typescript/ban-ts-comment': [
          'error',
          {
            'ts-expect-error': 'allow-with-description',
            'ts-ignore': true,
            'ts-nocheck': true,
            'ts-check': false,
          },
        ],
      },
    },
    {
      // Tooling and the CLI are Node programs whose interface is stdout.
      files: ['tools/**', 'packages/compiler/src/cli.ts', 'packages/compiler/src/cli/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // The two Hermes-inlined tool modules are part of the bundle, so the browser-safe floor
      // applies to them as to package sources. The native example's mounted-device lane runs in
      // Node, so it may use Node built-ins but still not a DOM sink that would interpret a value.
      files: [
        'tools/hermes-corpus.ts',
        'tools/doc-examples.ts',
        'examples/mobile-rn-expo/e2e/**/*.{ts,tsx,mts,cts,js,jsx}',
      ],
      rules: {
        ...noRestrictedImports([
          nodeBuiltins(
            'This source runs unmodified in browsers and on Hermes, so Node built-ins are unavailable. Only packages/compiler/src/cli.ts may touch Node.',
          ),
          {
            group: [
              workspaceNameOf('compiler'),
              `${workspaceNameOf('compiler')}/**`,
              workspaceNameOf('builder'),
              `${workspaceNameOf('builder')}/**`,
            ],
            message:
              'The document is what a client consumer hands the runtime; build-time packages never enter a shipped bundle.',
          },
          hostRenderers(
            ['react-dom', 'react-native'],
            'These modules run on every target; a host renderer would make one build Web-only or native-only.',
          ),
        ]),
        ...noRestrictedGlobals(BROWSER_GLOBALS),
        ...withHtmlSinks(CLOCK_PROPERTIES),
      },
    },
    ...workspaceOverrides,
    {
      // The bin entry and its `cli/` modules are the only sources that run only in Node, so
      // importing built-ins is their job. The narrowing is exactly that and no wider: the host
      // conditions and the compiler's own subpaths stay banned (the CLI is not a client and
      // cannot import itself), and every banned global except `process` stays banned. An
      // override that switched the rule off would let `react-native`, `globalThis` or `crypto`
      // into the one subtree whose whole purpose is the Node boundary.
      files: ['packages/compiler/src/cli.ts', 'packages/compiler/src/cli/**/*.ts'],
      rules: {
        ...noRestrictedImports([
          layerPattern(
            rungNames(layerPolicy, workspaceEntry('packages/compiler')),
            rungNames(layerPolicy, workspaceEntry('packages/compiler')).allows.map(workspaceNameOf),
          ),
          hostRenderers(
            ['react', 'react-dom', 'react-native'],
            'The CLI renders nothing and depends on neither React nor its bindings.',
          ),
          relativePackages(
            'The CLI imports workspace packages through their published entries, not relative paths into packages/.',
          ),
        ]),
        ...noRestrictedGlobals(CLI_GLOBALS),
      },
    },
    {
      // The review surface ships nothing, but a story module that imported the compiler or the
      // authoring store would put build-time code in the Storybook bundle. The fixtures may depend
      // on them; the stories themselves must render only what a host receives.
      files: ['examples/storybook/src/**/*.stories.{ts,tsx,mts,cts,mjs,cjs,js,jsx}'],
      rules: noRestrictedImports([
        layerPattern(
          rungNames(layerPolicy, workspaceEntry('examples/storybook')),
          rungNames(layerPolicy, workspaceEntry('examples/storybook')).allows.map(workspaceNameOf),
        ),
        {
          group: [
            workspaceNameOf('compiler'),
            `${workspaceNameOf('compiler')}/**`,
            workspaceNameOf('builder'),
            `${workspaceNameOf('builder')}/**`,
          ],
          message:
            'A story renders the published surface a host receives; the compiler and the authoring store are build-time dependencies, so their fixtures live outside the stories.',
        },
        relativePackages(
          'A story imports workspace packages through their published entries, not relative paths into packages/.',
        ),
      ]),
    },
    {
      // Metro's configuration is CommonJS that the bundler loads with `require`, and it
      // sits outside every TypeScript project on purpose: the app project has no Node
      // globals, so a Node-typed program for this file would leak them into the app. The
      // type-aware rules have no program to answer from here; every other rule still runs.
      files: ['examples/*/metro.config.js'],
      rules: {
        'typescript/no-base-to-string': 'off',
        'typescript/no-deprecated': 'off',
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-return': 'off',
        'typescript/require-array-sort-compare': 'off',
        'typescript/unbound-method': 'off',
      },
    },
    {
      // A module reference in a type position (`type X = import('…')`) couples the declaration
      // without naming an import, and a comment cannot tell it from a string. Production sources
      // spell it as an `import type`; tests may reach for the inline form while mocking.
      files: [
        'packages/**/*.{ts,tsx,mts,cts,js,jsx}',
        'examples/**/*.{ts,tsx,mts,cts,js,jsx}',
        'tools/**/*.ts',
        '*.ts',
      ],
      excludeFiles: [...TEST_FILES],
      rules: {
        'typescript/consistent-type-imports': ['error', { disallowTypeAnnotations: true }],
      },
    },
    {
      // Terminal override: tests may reach for `any`-typed fixtures, call methods off a mocked
      // object, or stringify diagnostics, so the eight families that police those idioms are
      // relaxed here and nowhere else. `require-array-sort-compare` (with its default
      // `ignoreStringArrays: true`) is deliberately absent — it is relaxed only in
      // `examples/*/metro.config.js` — because a comparator-less non-string sort is a real defect
      // in a test too. All TypeScript support helpers under `test/` and the e2e helper modules
      // (`journeys.ts`, `contrast-audit.ts`, `serve.ts`, `inspection.ts`) match no glob here and
      // hold the production floor; `test/**/*.mjs` covers only the plain untyped Node worker
      // scripts (`test/platform/hostile-entry.mjs`, `test/assurance/offline-evaluation-worker.mjs`)
      // that sit outside every TypeScript project.
      // Tests assign `innerHTML` to read what React serialised, so the sink rules relax with the
      // rest of the test-only idioms.
      files: [
        '**/__tests__/**',
        '**/*.test.{ts,tsx,mts,cts,js,jsx}',
        '**/*.spec.{ts,tsx,mts,cts,js,jsx}',
        'test/**/*.mjs',
      ],
      rules: {
        'typescript/no-base-to-string': 'off',
        'typescript/no-deprecated': 'off',
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-return': 'off',
        'typescript/unbound-method': 'off',
        'react/no-danger': 'off',
        'no-restricted-properties': 'off',
        'typescript/consistent-type-imports': 'off',
      },
    },
  ],
};

export default defineConfig(config);
