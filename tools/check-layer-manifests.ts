import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { parseLayerPolicy, readWorkspace } from './layer-policy.js';
import type { LayerPolicy, LayerRule, WorkspaceEntry, WorkspaceFacts } from './layer-policy.js';

/**
 * The manifest half of the layer gate: every installing dependency a workspace declares is held to
 * `tools/layer-policy.json`.
 *
 * `oxlint.config.ts` refuses an import that crosses a layer, but it cannot see a dependency that is
 * declared and never imported. Such an edge still reaches a consumer's `node_modules`, still has to
 * be published in order, and still makes a lower level require a higher one to install. This gate
 * reads the manifests themselves and fails closed on every way a manifest can leave the ladder:
 *
 *   * a package or example with no rung in the policy, and a rung the policy states that no
 *     manifest occupies;
 *   * a dependency, peer or optional dependency on a workspace sibling the rung does not allow;
 *   * a default-component peer of `@azx-pbc/axiom-form-builder` that a host cannot omit;
 *   * a design-system dependency in a published package, in any dependency member;
 *   * a `sideEffects` claim that contradicts what the package's `dist` ships.
 *
 * The last one is the only check that reads build output, because the claim is about the emitted
 * stylesheet: a package that ships CSS cannot say `false` without a bundler dropping the sheet, and
 * a package that claims a stylesheet must have emitted one. Run `pnpm packages:styles` first.
 *
 * The checker is a pure function of the parsed policy and the facts on disk, so its tests plant a
 * defect in a manifest object rather than editing the repository.
 */

/** The manifest members that make another workspace package install or resolve. */
const INSTALLING_MEMBERS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
type InstallingMember = (typeof INSTALLING_MEMBERS)[number];

/** Every member a forbidden design-system dependency can hide in. */
const ALL_MEMBERS = [...INSTALLING_MEMBERS, 'devDependencies'] as const;

const MEMBER_NOUN: Readonly<Record<InstallingMember, string>> = {
  dependencies: 'a required dependency',
  peerDependencies: 'a peer dependency',
  optionalDependencies: 'an optional dependency',
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `@scope/name` a specifier names, whether it carries a subpath or not. */
function packageNameOf(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier);
}

/** The short directory name a rung is registered under. */
function rungKeyOf(directory: string): string {
  return directory.slice(directory.indexOf('/') + 1);
}

function ruleFor(policy: LayerPolicy, entry: WorkspaceEntry): LayerRule | undefined {
  const rules = entry.kind === 'package' ? policy.packages : policy.examples;
  return rules.get(rungKeyOf(entry.directory));
}

function entryByDirectory(workspace: WorkspaceFacts): ReadonlyMap<string, WorkspaceEntry> {
  return new Map(workspace.entries.map((entry) => [entry.directory, entry]));
}

/** The direction a refused edge points, in the words the refusal prints. */
function relationOf(from: LayerRule, to: LayerRule): string {
  if (to.level > from.level) return 'an upward';
  if (to.level === from.level) return 'a sideways';
  return 'a lower-layer this level may not use';
}

/**
 * Whether a rung's `allows` list names this workspace.
 *
 * `allows` names a short directory key, and `web` exists as both the renderer package and the web
 * demo. A package key wins: a published package is what a workspace may depend on, and a demo is a
 * leaf. Without this, a rung that allows `web` would also admit the example that shares the key.
 */
function allowsTarget(policy: LayerPolicy, rule: LayerRule, target: WorkspaceEntry): boolean {
  const key = rungKeyOf(target.directory);
  if (!rule.allows.includes(key)) return false;
  return target.kind === 'package' || !policy.packages.has(key);
}

function allowsAsProse(rule: LayerRule): string {
  return rule.allows.length === 0 ? 'no workspace package' : rule.allows.join(', ');
}

/** One manifest's dependency object, or a refused member that is not an object. */
function declaredIn(
  manifest: Readonly<Record<string, unknown>>,
  member: string,
  where: string,
): Readonly<Record<string, unknown>> | string {
  const declared = manifest[member];
  if (declared === undefined) return {};
  if (!isRecord(declared)) return `${where}: ${member} is not a JSON object`;
  return declared;
}

/** Whether one declared member object names a specifier. */
function declares(
  manifest: Readonly<Record<string, unknown>>,
  member: string,
  specifier: string,
): boolean {
  const declared = manifest[member];
  return isRecord(declared) && Object.hasOwn(declared, specifier);
}

function sideEffectsAsProse(value: unknown): string {
  return value === undefined ? 'nothing' : JSON.stringify(value);
}

function sameStrings(actual: readonly unknown[], expected: readonly string[]): boolean {
  return (
    actual.length === expected.length && actual.every((entry, index) => entry === expected[index])
  );
}

/** Every refusal the workspace's manifests produce under one policy. */
export function checkLayerManifests(
  policy: LayerPolicy,
  workspace: WorkspaceFacts,
): readonly string[] {
  const problems: string[] = [];
  const byDirectory = entryByDirectory(workspace);

  // A policy rung with no manifest on disk is stale: the next reader would believe a package
  // exists. The reverse is refused per entry below, so a new package cannot be added silently.
  for (const [kind, rules] of [
    ['packages', policy.packages],
    ['examples', policy.examples],
  ] as const) {
    for (const key of rules.keys()) {
      if (!byDirectory.has(`${kind}/${key}`)) {
        problems.push(
          `tools/layer-policy.json registers ${kind}/${key}, but ${kind}/${key}/package.json does not exist`,
        );
      }
    }
  }

  for (const directory of policy.optionalPeers.keys()) {
    if (!byDirectory.has(directory)) {
      problems.push(
        `tools/layer-policy.json optionalPeers names ${directory}, but ${directory}/package.json does not exist`,
      );
    }
  }

  const names = new Map<string, WorkspaceEntry>();
  for (const entry of workspace.entries) {
    const name = entry.manifest['name'];
    if (typeof name !== 'string' || name === '') {
      problems.push(`${entry.directory}/package.json declares no package name`);
      continue;
    }
    names.set(name, entry);
  }

  for (const entry of workspace.entries) {
    const rule = ruleFor(policy, entry);
    const where = `${entry.directory}/package.json`;
    if (rule === undefined) {
      problems.push(
        `${where} is not registered in tools/layer-policy.json; add ${rungKeyOf(entry.directory)} to ${
          entry.kind === 'package' ? 'packages' : 'examples'
        }.`,
      );
      continue;
    }

    for (const member of INSTALLING_MEMBERS) {
      const declared = declaredIn(entry.manifest, member, where);
      if (typeof declared === 'string') {
        problems.push(declared);
        continue;
      }
      for (const specifier of Object.keys(declared)) {
        const target = names.get(packageNameOf(specifier));
        if (target === undefined) {
          // A host package is the package's own decision and the manifest is where it is reviewed.
          if (specifier.startsWith('@azx-pbc/')) {
            problems.push(
              `${where}: ${member} declares ${specifier}, a workspace package with no manifest in this repository`,
            );
          }
          continue;
        }
        const targetRule = ruleFor(policy, target);
        if (targetRule === undefined) {
          problems.push(
            `${where}: ${member} declares ${target.directory}, a workspace package with no layer rule; register it in tools/layer-policy.json`,
          );
          continue;
        }
        if (allowsTarget(policy, rule, target)) continue;
        problems.push(
          `${where}: ${member} declares ${target.directory} (${targetRule.label}), ${relationOf(rule, targetRule)} dependency; ${rule.label} allows ${allowsAsProse(rule)}`,
        );
      }
    }

    if (entry.kind !== 'package') continue;

    for (const member of ALL_MEMBERS) {
      const declared = declaredIn(entry.manifest, member, where);
      if (typeof declared === 'string') {
        problems.push(declared);
        continue;
      }
      for (const name of Object.keys(declared)) {
        const forbidden = policy.forbiddenDependencies.find((pattern) => pattern.test(name));
        if (forbidden !== undefined) {
          problems.push(
            `${where}: ${member} declares ${name}, which a published package may not depend on (forbidden UI dependency)`,
          );
        }
      }
    }

    for (const [directory, specifiers] of policy.optionalPeers) {
      if (directory !== entry.directory) continue;
      for (const specifier of specifiers) {
        const required = INSTALLING_MEMBERS.filter(
          (member) => member !== 'peerDependencies' && declares(entry.manifest, member, specifier),
        );
        if (required.length > 0) {
          problems.push(
            `${where}: declares ${specifier} under ${required.join(' and ')}, ${MEMBER_NOUN[required[0] ?? 'dependencies']}; a default-component peer must be peerDependencies with peerDependenciesMeta["${specifier}"].optional = true`,
          );
          continue;
        }
        // Absent is the supported shape: the host may bring its own components instead.
        if (!declares(entry.manifest, 'peerDependencies', specifier)) continue;
        const meta = entry.manifest['peerDependenciesMeta'];
        const optional =
          isRecord(meta) && isRecord(meta[specifier]) && meta[specifier]['optional'] === true;
        if (!optional) {
          problems.push(
            `${where}: peerDependencies declares ${specifier} without peerDependenciesMeta["${specifier}"].optional = true; a host that brings its own components could not install the package`,
          );
        }
      }
    }

    const stylesheets = workspace.emittedStylesheets.get(entry.directory) ?? [];
    const declaredSideEffects = entry.manifest['sideEffects'];
    if (declaredSideEffects === false) {
      if (stylesheets.length > 0) {
        problems.push(
          `${where}: declares sideEffects: false, but dist ships ${stylesheets.join(', ')}; a bundler would drop the sheet, so declare ${JSON.stringify(policy.sideEffects.withStylesheets)}`,
        );
      }
    } else if (
      Array.isArray(declaredSideEffects) &&
      sameStrings(declaredSideEffects, policy.sideEffects.withStylesheets)
    ) {
      if (stylesheets.length === 0) {
        problems.push(
          `${where}: declares the stylesheet side effect ${JSON.stringify(policy.sideEffects.withStylesheets)}, but dist carries no emitted .css; run \`pnpm packages:styles\``,
        );
      }
    } else {
      problems.push(
        `${where}: declares sideEffects: ${sideEffectsAsProse(declaredSideEffects)}; a published package may declare false or ${JSON.stringify(policy.sideEffects.withStylesheets)}`,
      );
    }
  }

  return problems;
}

/** The architecture check against one repository root; the entry point owns printing and exit. */
export function checkWorkspace(root: string): Readonly<{
  message: string;
  problems: readonly string[];
}> {
  const policy = parseLayerPolicy(
    JSON.parse(readFileSync(path.join(root, 'tools', 'layer-policy.json'), 'utf8')),
  );
  const workspace = readWorkspace(root);
  const packages = workspace.entries.filter((entry) => entry.kind === 'package').length;
  const examples = workspace.entries.length - packages;
  return {
    message: `architecture: ${String(packages)} packages and ${String(examples)} examples match tools/layer-policy.json`,
    problems: checkLayerManifests(policy, workspace),
  };
}

if (isEntryPoint(import.meta.url)) {
  const root = repoRootFrom(import.meta.url);
  try {
    const result = checkWorkspace(root);
    if (result.problems.length === 0) {
      console.log(result.message);
    } else {
      for (const problem of result.problems) console.error(`architecture: ${problem}`);
      process.exitCode = 1;
    }
  } catch (error) {
    // A malformed policy or manifest is the gate's failure, and the cause is what the operator
    // repairs; a stack trace would bury it.
    const cause = error instanceof Error ? error.message : String(error);
    console.error(`architecture: ${cause}`);
    process.exitCode = 1;
  }
}
