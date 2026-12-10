import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
// `oxlint.config.ts` is loaded by Node's own type stripping, which resolves the exact `.ts`
// specifier; the rest of `tools/` runs through tsx and imports the built `.js` spelling.
import { workspacePackages } from './workspace-packages.ts';

/**
 * The workspace layer policy: one file states the dependency ladder, and both the linter and the
 * manifest gate read it.
 *
 * `oxlint.config.ts` turns the `allows` list into a per-workspace `no-restricted-imports` rule, so a
 * source import that crosses a layer fails `pnpm lint` in the editor. `tools/check-layer-manifests.ts`
 * holds every manifest's installing dependencies to the same list, so an edge declared but never
 * imported cannot reach a consumer's `node_modules`. One authority means the two gates cannot
 * disagree about which direction the ladder runs.
 *
 * The JSON is untrusted input at this boundary: a typo in a key would otherwise silently widen a
 * layer, so the parser narrows every field and refuses an unknown key rather than skipping it.
 */

/** One rung of the ladder. */
export interface LayerRule {
  /** Position in the ladder, used only to name the direction of a refused edge. */
  readonly level: number;
  /** What this rung is, in the words a refusal prints. */
  readonly label: string;
  /**
   * The workspace rungs this one may depend on, by short directory name.
   *
   * `web` names `@azx-pbc/axiom-web` even though an example of the same name exists: package keys
   * take precedence because a published package is what a workspace depends on, and the demos are
   * leaves.
   */
  readonly allows: readonly string[];
}

/** The `sideEffects` shapes a published package may state. */
export interface SideEffectsPolicy {
  /** The claim for a package whose `dist` ships no stylesheet. */
  readonly withoutStylesheets: false;
  /** The only claim a package whose `dist` ships a stylesheet may make. */
  readonly withStylesheets: readonly string[];
}

/** The parsed policy, ready for a gate to consume. */
export interface LayerPolicy {
  readonly packages: ReadonlyMap<string, LayerRule>;
  readonly examples: ReadonlyMap<string, LayerRule>;
  /**
   * Specifiers that are optional peers of a package, keyed by workspace directory.
   *
   * `@azx-pbc/axiom-web` is the default-component peer reserved for
   * `@azx-pbc/axiom-form-builder`, which does not import it today. A host may bring its own
   * components instead, so the peer need not be declared; if it is, a required dependency, a peer
   * not marked optional, or an optional dependency would all make the host's choice impossible.
   */
  readonly optionalPeers: ReadonlyMap<string, readonly string[]>;
  /** Dependencies no published package may declare, as regular expressions. */
  readonly forbiddenDependencies: readonly RegExp[];
  readonly sideEffects: SideEffectsPolicy;
}

/** One workspace manifest as its own file states it, with the directory it lives in. */
export interface WorkspaceEntry {
  readonly kind: 'package' | 'example';
  /** The workspace directory relative to the repository root, e.g. `packages/runtime`. */
  readonly directory: string;
  readonly manifest: Readonly<Record<string, unknown>>;
}

/** The manifests on disk plus the stylesheets each package's build emitted. */
export interface WorkspaceFacts {
  readonly entries: readonly WorkspaceEntry[];
  /** Emitted `.css` paths under a package's `dist`, keyed by workspace directory. */
  readonly emittedStylesheets: ReadonlyMap<string, readonly string[]>;
}

const POLICY_KEYS = [
  'packages',
  'examples',
  'optionalPeers',
  'forbiddenDependencies',
  'sideEffects',
] as const;

const RULE_KEYS = ['level', 'label', 'allows'] as const;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown, where: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${where} must be a JSON object`);
  return value;
}

function refuseUnknownKeys(
  value: Readonly<Record<string, unknown>>,
  known: readonly string[],
  where: string,
): void {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      throw new Error(`${where} has an unknown key \`${key}\`; known keys: ${known.join(', ')}`);
    }
  }
}

function stringOf(value: unknown, where: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new Error(`${where} must be a non-empty string`);
  }
  return value;
}

function stringArrayOf(value: unknown, where: string): readonly string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`${where} must be an array of strings`);
  }
  return value as readonly string[];
}

function numberField(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${where} must be a non-negative integer`);
  }
  return value;
}

function ruleOf(value: unknown, where: string): LayerRule {
  const record = recordOf(value, where);
  refuseUnknownKeys(record, RULE_KEYS, where);
  return {
    level: numberField(record['level'], `${where}.level`),
    label: stringOf(record['label'], `${where}.label`),
    allows: stringArrayOf(record['allows'], `${where}.allows`),
  };
}

function ruleMapOf(value: unknown, where: string): ReadonlyMap<string, LayerRule> {
  const record = recordOf(value, where);
  const rules = new Map<string, LayerRule>();
  for (const [key, entry] of Object.entries(record)) {
    rules.set(stringOf(key, `${where} key`), ruleOf(entry, `${where}.${key}`));
  }
  return rules;
}

/**
 * Parses `tools/layer-policy.json` into the validated ladder both gates read.
 *
 * The JSON arrives as an object whose shape TypeScript widened, so the config and the checker hand
 * the parser an `unknown` and get a policy back. A malformed policy fails load, which is the
 * intended fail-closed behaviour: a lint run against a half-read ladder proves nothing.
 */
export function parseLayerPolicy(value: unknown): LayerPolicy {
  const record = recordOf(value, 'tools/layer-policy.json');
  refuseUnknownKeys(record, POLICY_KEYS, 'tools/layer-policy.json');

  const packages = ruleMapOf(record['packages'], 'tools/layer-policy.json: packages');
  const examples = ruleMapOf(record['examples'], 'tools/layer-policy.json: examples');

  // A rung's `allows` names a sibling that must exist, or the refusal it powers would name a
  // directory no manifest occupies.
  const rungKeys = new Set([...packages.keys(), ...examples.keys()]);
  for (const [kind, rules] of [
    ['packages', packages],
    ['examples', examples],
  ] as const) {
    for (const [key, rule] of rules) {
      for (const allowed of rule.allows) {
        if (!rungKeys.has(allowed)) {
          throw new Error(
            `tools/layer-policy.json: ${kind}.${key}.allows names \`${allowed}\`, which is not a registered package or example`,
          );
        }
      }
    }
  }

  const optionalPeers = new Map<string, readonly string[]>();
  const optionalRecord = recordOf(
    record['optionalPeers'],
    'tools/layer-policy.json: optionalPeers',
  );
  for (const [directory, specifiers] of Object.entries(optionalRecord)) {
    const key = rungKeyOf(directory);
    if (!directory.startsWith('packages/') || !packages.has(key)) {
      throw new Error(
        `tools/layer-policy.json: optionalPeers names \`${directory}\`, which is not a registered package`,
      );
    }
    optionalPeers.set(
      stringOf(directory, 'tools/layer-policy.json: optionalPeers key'),
      stringArrayOf(specifiers, `tools/layer-policy.json: optionalPeers["${directory}"]`),
    );
  }

  const forbiddenDependencies = stringArrayOf(
    record['forbiddenDependencies'],
    'tools/layer-policy.json: forbiddenDependencies',
  ).map((pattern) => {
    try {
      return new RegExp(pattern, 'u');
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new Error(
        `tools/layer-policy.json: forbiddenDependencies pattern ${JSON.stringify(pattern)} is not a regular expression: ${cause}`,
      );
    }
  });

  const sideEffectsRecord = recordOf(record['sideEffects'], 'tools/layer-policy.json: sideEffects');
  refuseUnknownKeys(
    sideEffectsRecord,
    ['withoutStylesheets', 'withStylesheets'],
    'tools/layer-policy.json: sideEffects',
  );
  if (sideEffectsRecord['withoutStylesheets'] !== false) {
    throw new Error(
      'tools/layer-policy.json: sideEffects.withoutStylesheets must be false, the only claim a package without a stylesheet may state',
    );
  }
  const withStylesheets = stringArrayOf(
    sideEffectsRecord['withStylesheets'],
    'tools/layer-policy.json: sideEffects.withStylesheets',
  );
  if (withStylesheets.length === 0 || withStylesheets.some((pattern) => pattern === '')) {
    throw new Error(
      'tools/layer-policy.json: sideEffects.withStylesheets must name the pattern a shipped stylesheet matches',
    );
  }

  return {
    packages,
    examples,
    optionalPeers,
    forbiddenDependencies,
    sideEffects: { withoutStylesheets: false, withStylesheets },
  };
}

/** The short directory name a workspace directory is registered under. */
function rungKeyOf(directory: string): string {
  return directory.slice(directory.indexOf('/') + 1);
}

/** Every `.css` file under one directory, relative to it and POSIX-spelled. */
function stylesheetsUnder(directory: string): readonly string[] {
  if (!existsSync(directory)) return [];
  const found: string[] = [];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) continue;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(child);
      else if (entry.name.endsWith('.css')) {
        found.push(path.relative(directory, child).split(path.sep).join('/'));
      }
    }
  }
  return found.sort();
}

function manifestAt(directory: string): Readonly<Record<string, unknown>> {
  const text = readFileSync(path.join(directory, 'package.json'), 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`${directory}/package.json is not valid JSON: ${cause}`);
  }
  return recordOf(parsed, `${directory}/package.json`);
}

/** Every workspace manifest the repository holds, with the stylesheets each package emitted. */
export function readWorkspace(root: string): WorkspaceFacts {
  const entries: WorkspaceEntry[] = [];
  const emittedStylesheets = new Map<string, readonly string[]>();
  for (const pkg of workspacePackages(root)) {
    const [parent] = pkg.directory.split('/');
    const kind = parent === 'packages' ? 'package' : parent === 'examples' ? 'example' : undefined;
    // The policy groups workspaces by the two directories the ladder names. A package the
    // workspace file adds elsewhere has no rung to check, so it is refused rather than ignored.
    if (kind === undefined) {
      throw new Error(
        `${pkg.directory} is a workspace package outside packages/ and examples/, so tools/layer-policy.json has no rung for it`,
      );
    }
    const absolute = path.join(root, pkg.directory);
    entries.push({ kind, directory: pkg.directory, manifest: manifestAt(absolute) });
    if (kind === 'package') {
      emittedStylesheets.set(pkg.directory, stylesheetsUnder(path.join(absolute, 'dist')));
    }
  }
  return { entries, emittedStylesheets };
}
