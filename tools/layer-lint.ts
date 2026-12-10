import type { OxlintOverride } from 'oxlint';
import type { LayerPolicy, LayerRule, WorkspaceEntry } from './layer-policy.ts';

/**
 * Pure derivation of per-workspace Oxlint layer rules from `tools/layer-policy.json`.
 *
 * `oxlint.config.ts` imports this module directly under Node's type stripping (hence the `.ts`
 * specifier on `./layer-policy.ts`), and `test/packaging/layer-lint.test.ts` exercises both these
 * pure helpers and a real `oxlint` CLI run against the derived config.
 */

export type Rules = NonNullable<OxlintOverride['rules']>;

/** One `no-restricted-properties` entry, structurally the rule's own `PropertyDetails`. */
export interface RestrictedProperty {
  readonly object?: string;
  readonly property: string;
  readonly message: string;
}

/** One name banned by `no-restricted-globals`, with the reason the refusal prints. */
export interface RestrictedGlobal {
  readonly name: string;
  readonly message: string;
}

/** One `no-restricted-imports` pattern. */
export interface RestrictedPattern {
  readonly regex?: string;
  readonly group?: readonly string[];
  readonly message: string;
}

/** Policy inputs shared by `oxlint.config.ts` when deriving per-workspace overrides. */
export interface WorkspaceLintOptions {
  readonly browserSafePackages: ReadonlySet<string>;
  readonly browserGlobals: readonly RestrictedGlobal[];
  readonly nativeGlobals: readonly RestrictedGlobal[];
  readonly clockProperties: readonly RestrictedProperty[];
  readonly extraSourceGlobs: Readonly<Record<string, readonly string[]>>;
  readonly testFiles: readonly string[];
  readonly nodeBuiltinNames: readonly string[];
  readonly withHtmlSinks: (additional?: readonly RestrictedProperty[]) => Rules;
}

/** The short rung name a workspace directory is registered under. */
export function rungKeyOf(directory: string): string {
  return directory.slice(directory.indexOf('/') + 1);
}

/** The source globs one workspace's rule governs; tests have their own terminal override. */
function sourceGlobs(
  entry: WorkspaceEntry,
  extraSourceGlobs: Readonly<Record<string, readonly string[]>>,
): readonly string[] {
  const extensions = '{ts,tsx,mts,cts,mjs,cjs,js,jsx}';
  const extra = extraSourceGlobs[entry.directory] ?? [];
  return [`${entry.directory}/src/**/*.${extensions}`, ...extra];
}

/** A node-built-in ban, with the message the refusal prints. */
export function nodeBuiltins(names: readonly string[], message: string): RestrictedPattern {
  return { regex: '^node:', group: names, message };
}

/** A ban on any relative path that reaches into a workspace package's shipped sources. */
export function relativePackagesPattern(
  entries: readonly WorkspaceEntry[],
  message: string,
): RestrictedPattern {
  const names = entries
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
export function hostRenderers(names: readonly string[], message: string): RestrictedPattern {
  return { group: names.flatMap((name) => [name, `${name}/*`]), message };
}

/**
 * The layer pattern for one rung.
 *
 * The wildcard bans every workspace specifier, including subpaths; the negations restore the
 * siblings the rung allows. A sibling not yet in the policy is banned by the wildcard, so a new
 * package cannot be imported by accident before its rung is decided.
 */
export function layerPattern(rule: LayerRule, allowedNames: readonly string[]): RestrictedPattern {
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

export function noRestrictedImports(patterns: readonly RestrictedPattern[]): Rules {
  return {
    'no-restricted-imports': ['error', { patterns: patterns.map(mutablePattern) }],
  };
}

export function noRestrictedGlobals(globals: readonly RestrictedGlobal[]): Rules {
  return { 'no-restricted-globals': ['error', ...globals] };
}

/** The layer rule for one workspace, or a refusal when its directory is not registered. */
export function rungRule(policy: LayerPolicy, entry: WorkspaceEntry): LayerRule {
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
export function packageNameByRung(
  policy: LayerPolicy,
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

/** Derives every per-workspace Oxlint override from the validated policy and workspace manifests. */
export function buildWorkspaceOverrides(
  policy: LayerPolicy,
  entries: readonly WorkspaceEntry[],
  options: WorkspaceLintOptions,
): OxlintOverride[] {
  const workspaceNames = packageNameByRung(policy, entries);
  return entries.map((entry): OxlintOverride => {
    const rule = rungRule(policy, entry);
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
    if (options.browserSafePackages.has(key)) {
      patterns.push(
        nodeBuiltins(
          options.nodeBuiltinNames,
          'This source runs unmodified in browsers and on Hermes, so Node built-ins are unavailable. Only packages/compiler/src/cli.ts may touch Node.',
        ),
      );
      // A host renderer would make one build Web-only or native-only. The bindings may import
      // React itself but render nothing; every other browser-safe package may not reach React at
      // all, because that would make the runtime or the compiler a React consumer.
      patterns.push(
        hostRenderers(
          key === 'react' ? ['react-dom', 'react-native'] : ['react', 'react-dom', 'react-native'],
          key === 'react'
            ? 'The bindings render no DOM and no native component, so the Web renderer and React Native are not dependencies; the host renders what useField returns.'
            : 'The runtime, the compiler and the authoring store are target-neutral; a host renderer would make one build Web-only or native-only.',
        ),
      );
      Object.assign(rules, noRestrictedGlobals(options.browserGlobals));
      Object.assign(rules, options.withHtmlSinks(options.clockProperties));
    } else if (key === 'native') {
      patterns.push(
        nodeBuiltins(
          options.nodeBuiltinNames,
          '@azx-pbc/axiom-native runs on Hermes and must not import Node built-ins.',
        ),
      );
      patterns.push(
        hostRenderers(
          ['react-dom'],
          '@azx-pbc/axiom-native renders React Native components and must not import react-dom.',
        ),
      );
      Object.assign(rules, noRestrictedGlobals(options.nativeGlobals));
      Object.assign(rules, options.withHtmlSinks());
    } else {
      Object.assign(rules, options.withHtmlSinks());
    }
    patterns.push(layerPattern(rule, allowed));
    patterns.push(
      relativePackagesPattern(
        entries,
        `${rule.label} imports workspace packages through their published entries, not relative paths into packages/.`,
      ),
    );
    Object.assign(rules, noRestrictedImports(patterns));
    return {
      files: [...sourceGlobs(entry, options.extraSourceGlobs)],
      // Studio's existing public-entry contract covers its tests too: a test that reaches into a
      // package's internals proves nothing about the surface the application consumes. Other
      // package and example tests may deliberately exercise internal modules.
      excludeFiles: entry.directory === 'examples/studio' ? [] : [...options.testFiles],
      rules,
    };
  });
}
