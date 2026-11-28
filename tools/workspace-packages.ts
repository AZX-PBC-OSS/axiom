import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isAlias, isScalar, isSeq, parseDocument } from 'yaml';

/**
 * The workspace's package list, read from the file that owns it.
 *
 * `pnpm-workspace.yaml` is the authority for which directories are workspace packages, and each
 * package's `package.json` is the authority for its name. Both the test configuration and the
 * harness-integrity test read this module, so a package added to the workspace is inlined by the
 * configuration and asserted by the test without a second hand-maintained list.
 *
 * The document is parsed by `yaml`; this module reads the parsed `packages` sequence and holds it
 * to the block spelling the harness understands. It refuses an inline flow sequence, an anchor, an
 * alias, a tag or an exclude pattern rather than returning a short list as if it had understood:
 * a harness that silently mis-reads its own authority cannot go red.
 */

/** One workspace package: the directory the workspace names and the name its manifest declares. */
export interface WorkspacePackage {
  /** The package directory relative to the workspace root, with POSIX separators. */
  readonly directory: string;
  /** The `name` field of the package manifest. */
  readonly name: string;
  /** Whether the manifest marks the package private, so it is not published. */
  readonly private: boolean;
}

interface WorkspaceManifest {
  readonly name?: unknown;
  readonly private?: unknown;
}

const WORKSPACE_FILE = 'pnpm-workspace.yaml';

/**
 * One pattern that matches any of `names` as a whole path segment of a module id.
 *
 * A bare specifier (`@azx-pbc/axiom-runtime`), a subpath (`…/lookup`) and a symlinked path
 * (`…/node_modules/@azx-pbc/axiom-runtime/dist/index.js`) all contain the package name as a
 * slash-delimited segment, so all three forms are inlined. A prefix or suffix such as
 * `@azx-pbc/axiom-runtime-extra` is not a segment match.
 */
export function workspacePackagePattern(names: readonly string[]): RegExp {
  if (names.length === 0) throw new Error('no workspace package names to inline');
  const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?:^|/)(?:${escaped.join('|')})(?:$|/)`);
}

/**
 * The `packages:` globs of one `pnpm-workspace.yaml` document, in the order the file states.
 *
 * The YAML grammar is the parser's; this function decides only which spellings the harness can
 * derive from. A comment or a blank line is the parser's business, so neither can end the list
 * early or add an entry.
 */
export function workspaceGlobsFrom(text: string): readonly string[] {
  const document = parseDocument(text);
  const firstError = document.errors[0];
  if (firstError !== undefined) {
    throw new Error(`${WORKSPACE_FILE} is not valid YAML: ${firstError.message}`);
  }
  const packages: unknown = document.get('packages', true);
  if (packages === undefined) throw new Error(`${WORKSPACE_FILE} declares no \`packages\` key`);
  if (!isSeq(packages)) {
    throw new Error(`${WORKSPACE_FILE} declares \`packages\` outside a block sequence`);
  }
  if (packages.flow === true) {
    throw new Error(
      `${WORKSPACE_FILE} declares \`packages\` as a flow sequence; the harness reads the block spelling`,
    );
  }

  const globs: string[] = [];
  for (const item of packages.items) {
    if (isAlias(item)) {
      throw new Error(
        `${WORKSPACE_FILE} uses an exclude, anchor, alias or tag the harness does not read: *${item.source}`,
      );
    }
    if (!isScalar(item) || typeof item.value !== 'string') {
      throw new Error(`${WORKSPACE_FILE} has a \`packages\` entry the harness cannot read`);
    }
    if ((item.tag !== undefined && item.tag !== null) || item.anchor !== undefined) {
      throw new Error(
        `${WORKSPACE_FILE} uses an exclude, anchor, alias or tag the harness does not read: ${item.value === '' ? String(item.tag) : item.value}`,
      );
    }
    if (/^[!&*]/.test(item.value)) {
      throw new Error(
        `${WORKSPACE_FILE} uses an exclude, anchor, alias or tag the harness does not read: ${item.value}`,
      );
    }
    if (item.value === '') {
      throw new Error(`${WORKSPACE_FILE} has an empty \`packages\` entry`);
    }
    globs.push(item.value);
  }

  if (globs.length === 0) throw new Error(`${WORKSPACE_FILE} declares an empty \`packages\` list`);
  return globs;
}

/** Every package manifest the workspace globs name, sorted by directory. */
export function workspacePackages(root: string): readonly WorkspacePackage[] {
  const manifestPath = path.join(root, WORKSPACE_FILE);
  const globs = workspaceGlobsFrom(readFileSync(manifestPath, 'utf8'));
  const directories = new Set<string>();

  for (const glob of globs) {
    for (const found of globSync(glob, { cwd: root })) {
      const absolute = path.resolve(root, found);
      if (!existsSync(path.join(absolute, 'package.json'))) continue;
      if (!statSync(absolute).isDirectory()) continue;
      directories.add(path.relative(root, absolute).split(path.sep).join('/'));
    }
  }

  const packages = [...directories].sort().map((directory): WorkspacePackage => {
    const parsed: unknown = JSON.parse(
      readFileSync(path.join(root, directory, 'package.json'), 'utf8'),
    );
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(`${directory}/package.json is not a JSON object`);
    }
    const manifest = parsed as WorkspaceManifest;
    if (typeof manifest.name !== 'string' || manifest.name === '') {
      throw new Error(`${directory}/package.json declares no name`);
    }
    return { directory, name: manifest.name, private: manifest.private === true };
  });

  const names = new Set<string>();
  for (const entry of packages) {
    if (names.has(entry.name)) {
      throw new Error(`${WORKSPACE_FILE} names the package ${entry.name} more than once`);
    }
    names.add(entry.name);
  }
  return packages;
}
