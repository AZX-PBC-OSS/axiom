import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROOT } from './support.js';

/**
 * The rung graph: every package is usable with only the packages below it.
 *
 * The adoption ladder says a consumer at level n installs that level and the levels below it. This
 * file proves the same rule from the *package's* side, where a violation is invisible to a
 * consumer until a bundle grows or an optional peer becomes mandatory:
 *
 * ```
 * runtime  ←  compiler  ←  builder
 * runtime  ←  react     ←  ui     ←  form-builder
 * runtime  ←  react     ←  web    ←  form-builder
 * react + builder + compiler + runtime  ←  form-builder
 * runtime + react (+ ui once it lands)  ←  axiom
 * ```
 *
 * An arrow is the only allowed direction. `builder` may never import React, the hooks package,
 * the UI or the authoring UI; `react` may never import the compiler, builder, UI or authoring UI;
 * `ui` may never import `form-builder`; and `form-builder` may reach `ui` only as an **optional**
 * peer, because a host brings its own kit. `axiom` is the batteries rung: it may compose the two
 * packages below it and the UI when it lands, and never the compiler or either authoring package.
 *
 * Two audits run here:
 *
 * 1. **Source.** Every production `.ts`/`.tsx` under `packages/<rung>/src` is read and parsed. Type-only
 *    imports and re-exports count exactly as value imports do: a declaration file that names a
 *    higher package couples the build and the published types even when no byte runs. Test files
 *    are excluded for the reason `test/packaging/layers.test.ts` excludes `devDependencies`: a
 *    package's own suite may import the compiler to prove what it emits, and that edge never
 *    ships. The exemption is named here rather than silent.
 *
 * 2. **Install.** Every workspace dependency a manifest declares is held to the same graph, so an
 *    edge cannot avoid the source audit by being declared and never imported.
 *
 * Then the two behaviours static analysis cannot prove: the authoring store evaluates a command
 * with React made unresolvable, and the authoring UI imports cleanly with the UI package made
 * unresolvable. Both run in a child Node process with a resolver hook that refuses the forbidden
 * specifier, so a successful import is evidence rather than a coincidence of what is installed.
 */

const RUNGS = [
  'runtime',
  'compiler',
  'builder',
  'react',
  'ui',
  // The parallel web-renderer extraction (`@azx-pbc/axiom-web`) and React Native renderer
  // (`@azx-pbc/axiom-native`). They sit beside `ui` as renderers and are held to the same rule, so
  // neither may import the other, the compiler, or any authoring package.
  'web',
  'native',
  'form-builder',
  'axiom',
] as const;
type Rung = (typeof RUNGS)[number];

/** Whether a sibling package name is one this graph knows. */
function isRung(value: string): value is Rung {
  return (RUNGS as readonly string[]).includes(value);
}

/**
 * The two child processes and the repository-wide parse are a hang guard's work, never a
 * latency budget. The value is far above any observed run, so a loaded machine fails on a real
 * hang instead of on build load.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS, hookTimeout: HANG_GUARD_MS });

/** The only packages each rung may import or install, by workspace directory. */
const ALLOWED: Readonly<Record<Rung, readonly Rung[]>> = {
  runtime: [],
  compiler: ['runtime'],
  builder: ['runtime', 'compiler'],
  react: ['runtime'],
  ui: ['runtime', 'react'],
  web: ['runtime', 'react'],
  native: ['runtime', 'react'],
  // The default components (`web` shipped, `ui` the pinned working name) are allowed only as an
  // optional peer here; the install audit below enforces that shape.
  'form-builder': ['runtime', 'compiler', 'builder', 'react', 'ui', 'web'],
  axiom: ['runtime', 'react', 'web'],
};

/** The rung's position, used only to name the direction of a refused edge in the failure. */
const DEPTH: Readonly<Record<Rung, number>> = {
  runtime: 0,
  compiler: 1,
  react: 1,
  builder: 2,
  ui: 2,
  web: 2,
  native: 2,
  'form-builder': 3,
  axiom: 4,
};

/** The peers `form-builder` may take optionally: the pinned working name and the shipped package. */
const OPTIONAL_PEER_SPECIFIERS: ReadonlySet<string> = new Set([
  '@azx-pbc/axiom-ui',
  '@azx-pbc/axiom-web',
]);

/** A specifier's package: `@azx-pbc/axiom` is `axiom`, `@azx-pbc/axiom-react/x` is `react`. */
const SIBLING = /^@azx-pbc\/axiom(?:-([a-z][a-z0-9-]*))?(?:\/|$)/u;

/** The rung a sibling specifier resolves to, or `undefined` when it is not a sibling. */
function siblingOf(specifier: string): string | undefined {
  const match = SIBLING.exec(specifier);
  if (match === null) return undefined;
  return match[1] ?? 'axiom';
}

/** One static import or re-export, with the place a reviewer reads it. */
interface SourceEdge {
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
  readonly target: string;
  /** `type` for an `import type` or `export type`, `value` otherwise. */
  readonly kind: 'type' | 'value';
}

/** One declared workspace dependency, and the member that declares it. */
interface InstallEdge {
  readonly directory: Rung;
  readonly file: string;
  readonly specifier: string;
  readonly target: string;
  readonly section: 'dependencies' | 'peerDependencies' | 'optionalDependencies';
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nodeType(node: Readonly<Record<string, unknown>>): string | undefined {
  return typeof node['type'] === 'string' ? node['type'] : undefined;
}

/** The source text of a string literal node, if this node is one. */
function literalOf(value: unknown): string | undefined {
  if (!isRecord(value) || nodeType(value) !== 'StringLiteral') return undefined;
  return typeof value['value'] === 'string' ? value['value'] : undefined;
}

/** The 1-based line a node starts on. */
function lineOf(node: Readonly<Record<string, unknown>>): number {
  const loc = node['loc'];
  if (!isRecord(loc)) return 0;
  const start = loc['start'];
  if (!isRecord(start)) return 0;
  return typeof start['line'] === 'number' ? start['line'] : 0;
}

/**
 * Whether a declaration is type-only.
 *
 * `import type` states it on the declaration; an inline `import { type X }` states it on each
 * specifier. Both are one declaration in the AST, so both are read here.
 */
function declarationKind(node: Readonly<Record<string, unknown>>): 'type' | 'value' {
  if (node['importKind'] === 'type' || node['exportKind'] === 'type') return 'type';
  const specifiers = node['specifiers'];
  if (!Array.isArray(specifiers)) return 'value';
  return specifiers.some((specifier) => isRecord(specifier) && specifier['importKind'] === 'type')
    ? 'type'
    : 'value';
}

/** Every AST node, without following location or comment metadata. */
function walk(node: unknown, visit: (node: Readonly<Record<string, unknown>>) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (!isRecord(node)) return;
  if (nodeType(node) !== undefined) visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (
      key === 'loc' ||
      key === 'start' ||
      key === 'end' ||
      key === 'range' ||
      key === 'leadingComments' ||
      key === 'trailingComments' ||
      key === 'innerComments' ||
      key === 'comments' ||
      key === 'tokens'
    ) {
      continue;
    }
    walk(value, visit);
  }
}

/** The sibling specifiers one source text statically names, type-only included. */
function sourceEdges(relative: string, text: string): readonly SourceEdge[] {
  const plugins: ('typescript' | 'jsx')[] =
    relative.endsWith('.tsx') || relative.endsWith('.jsx') ? ['typescript', 'jsx'] : ['typescript'];
  const ast: unknown = parse(text, {
    sourceType: 'module',
    plugins,
  });
  const edges: SourceEdge[] = [];
  const record = (specifier: string, node: Readonly<Record<string, unknown>>): void => {
    const target = siblingOf(specifier);
    if (target === undefined) return;
    edges.push({
      file: relative,
      line: lineOf(node),
      specifier,
      target,
      kind: declarationKind(node),
    });
  };

  walk(ast, (node) => {
    switch (nodeType(node)) {
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration': {
        const specifier = literalOf(node['source']);
        if (specifier !== undefined) record(specifier, node);
        return;
      }
      case 'TSImportType': {
        const argument = node['argument'];
        const specifier =
          literalOf(argument) ?? (isRecord(argument) ? literalOf(argument['literal']) : undefined);
        if (specifier !== undefined) record(specifier, node);
        return;
      }
      case 'TSExternalModuleReference': {
        const specifier = literalOf(node['expression']);
        if (specifier !== undefined) record(specifier, node);
        return;
      }
      case 'ImportExpression': {
        const specifier = literalOf(node['source']);
        if (specifier !== undefined) record(specifier, node);
        return;
      }
      case 'CallExpression': {
        const callee = node['callee'];
        if (!isRecord(callee) || nodeType(callee) !== 'Import') return;
        const args = node['arguments'];
        if (!Array.isArray(args) || args.length === 0) return;
        const specifier = literalOf(args[0]);
        if (specifier !== undefined) record(specifier, node);
        return;
      }
      default:
        return;
    }
  });
  return edges.sort((left, right) => left.line - right.line);
}

/** Whether a file is a suite or fixture, which is a devDependency edge rather than a shipped one. */
function isTestSource(relative: string): boolean {
  return (
    relative.includes('/__tests__/') ||
    relative.includes('/__fixtures__/') ||
    /\.(?:test|spec)\.tsx?$/u.test(relative)
  );
}

/** Every production TypeScript source under one package's `src`. */
function sourceFiles(directory: string): readonly string[] {
  const found: string[] = [];
  const walkDirectory = (absolute: string): void => {
    if (!existsSync(absolute)) return;
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const child = path.join(absolute, entry.name);
      if (entry.isDirectory()) walkDirectory(child);
      else if (/\.tsx?$/u.test(entry.name)) {
        const relative = path.relative(ROOT, child).split(path.sep).join('/');
        if (!isTestSource(relative)) found.push(relative);
      }
    }
  };
  walkDirectory(path.join(ROOT, 'packages', directory, 'src'));
  return found.sort();
}

/** The packages present in this workspace, by rung. */
function presentRungs(): readonly Rung[] {
  return RUNGS.filter((rung) => existsSync(path.join(ROOT, 'packages', rung, 'package.json')));
}

/** The source audit: every production file read, every sibling import checked. */
function sourceAudit(): Readonly<{ files: readonly string[]; edges: readonly SourceEdge[] }> {
  const files = presentRungs().flatMap((rung) => sourceFiles(rung));
  const edges = files.flatMap((file) =>
    sourceEdges(file, readFileSync(path.join(ROOT, file), 'utf8')),
  );
  return { files, edges };
}

/** Why one rung may not reach another, or `undefined` when the edge is allowed. */
function refusalOf(from: Rung, to: string): string | undefined {
  if (!isRung(to)) return 'a sibling package with no rung in the graph';
  if (ALLOWED[from].includes(to)) return undefined;
  const fromDepth = DEPTH[from];
  const toDepth = DEPTH[to];
  const direction = toDepth > fromDepth ? 'above' : 'beside';
  return `${direction} ${from}`;
}

/** The rung a file belongs to, from `packages/<rung>/src`. */
function rungOfFile(relative: string): Rung | undefined {
  const match = /^packages\/([^/]+)\/src\//u.exec(relative);
  const directory = match?.[1];
  if (directory === undefined) return undefined;
  return RUNGS.find((rung) => rung === directory);
}

/** The readable refusal for one bad source edge. */
function sourceViolation(edge: SourceEdge): string | undefined {
  const from = rungOfFile(edge.file);
  if (from === undefined) return undefined;
  const refusal = refusalOf(from, edge.target);
  if (refusal === undefined) return undefined;
  const allowed = ALLOWED[from];
  return `${edge.file}:${String(edge.line)}: imports ${edge.target} (${edge.kind === 'type' ? 'type-only' : 'value'}), ${refusal}; ${from} may import ${allowed.length === 0 ? 'no sibling package' : allowed.join(', ')}`;
}

/** The readable refusal for one bad install edge, including the optional-peer shape. */
function installViolation(edge: InstallEdge): string | undefined {
  const refusal = refusalOf(edge.directory, edge.target);
  if (refusal !== undefined) {
    return `${edge.file}: declares ${edge.specifier} under ${edge.section}, ${refusal}; ${edge.directory} may install ${ALLOWED[edge.directory].length === 0 ? 'no sibling package' : ALLOWED[edge.directory].join(', ')}`;
  }
  if (edge.target !== 'ui' && edge.target !== 'web') return undefined;
  if (edge.directory !== 'form-builder') return undefined;
  if (
    edge.section === 'peerDependencies' &&
    OPTIONAL_PEER_SPECIFIERS.has(edge.specifier) &&
    optionalPeerDeclared(edge.file, edge.specifier)
  ) {
    return undefined;
  }
  return `${edge.file}: declares ${edge.specifier} under ${edge.section}; form-builder may reach the default components only as an optional peer, so it must be peerDependencies with peerDependenciesMeta["${edge.specifier}"].optional = true`;
}

/** Whether one manifest marks a peer optional for every host. */
function optionalPeerDeclared(relative: string, name: string): boolean {
  const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8'));
  if (!isRecord(parsed)) return false;
  const meta = parsed['peerDependenciesMeta'];
  if (!isRecord(meta)) return false;
  const entry = meta[name];
  return isRecord(entry) && entry['optional'] === true;
}

/** Every workspace dependency every present package declares, across installing members. */
function installAudit(): readonly InstallEdge[] {
  const sections = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
  const edges: InstallEdge[] = [];
  for (const rung of presentRungs()) {
    const file = `packages/${rung}/package.json`;
    const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
    if (!isRecord(parsed)) throw new Error(`${file} is not an object`);
    for (const section of sections) {
      const declared = parsed[section];
      if (declared === undefined) continue;
      if (!isRecord(declared)) throw new Error(`${file}: ${section} is not an object`);
      for (const specifier of Object.keys(declared)) {
        const target = siblingOf(specifier);
        if (target !== undefined) edges.push({ directory: rung, file, specifier, target, section });
      }
    }
  }
  return edges;
}

/** The scratch consumers this file builds; one directory, removed after the run. */
let scratch: string | undefined;

// The directory exists before any case, so a case that calls `runWithRefusal` does not depend on
// another case having been drawn first.
beforeAll(() => {
  scratch = mkdtempSync(path.join(ROOT, '.ladder-graph-'));
});

afterAll(() => {
  if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
});

/** One child process, with a resolver hook that refuses `refused` specifiers. */
function runWithRefusal(
  name: string,
  refused: readonly string[],
  entry: string,
): Readonly<{ status: number | null; stdout: string; stderr: string }> {
  if (scratch === undefined) throw new Error('the scratch directory was not created');
  const preload = path.join(scratch, `${name}.preload.mjs`);
  const program = path.join(scratch, `${name}.mjs`);
  const checks = refused
    .map(
      (specifier) =>
        `specifier === ${JSON.stringify(specifier)} || specifier.startsWith(${JSON.stringify(`${specifier}/`)})`,
    )
    .join(' || ');
  writeFileSync(
    preload,
    [
      "import { registerHooks } from 'node:module';",
      'registerHooks({',
      '  resolve(specifier, context, nextResolve) {',
      `    if (${checks}) throw new Error(\`LADDER_REFUSED \${specifier}\`);`,
      '    return nextResolve(specifier, context);',
      '  },',
      '});',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(program, entry, 'utf8');
  const result = spawnSync(process.execPath, ['--import', preload, program], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: HANG_GUARD_MS,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

describe('the rung graph', () => {
  it('gives every package in the workspace a rung', () => {
    const directories = readdirSync(path.join(ROOT, 'packages'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((directory) => existsSync(path.join(ROOT, 'packages', directory, 'package.json')))
      .sort();
    const unpinned = directories.filter((directory) => !isRung(directory));
    expect(unpinned).toEqual([]);
  });

  it('declares no install edge beside or above a package', () => {
    expect(installAudit().flatMap((edge) => installViolation(edge) ?? [])).toEqual([]);
  });

  it('imports no sibling beside or above it, including type-only imports', () => {
    const { files, edges } = sourceAudit();
    // The audit must have read the tree, not an empty list: the builder alone has dozens of
    // runtime and compiler imports, and a selector that skipped every file would pass the
    // absence check while proving nothing.
    expect(files.length).toBeGreaterThan(50);
    expect(edges.length).toBeGreaterThan(50);
    expect(edges.some((edge) => edge.kind === 'type')).toBe(true);
    expect(edges.flatMap((edge) => sourceViolation(edge) ?? [])).toEqual([]);
    console.log(
      `rung graph: ${String(files.length)} production sources, ${String(edges.length)} sibling imports, no violation`,
    );
  });

  it('refuses a planted type-only import of a package beside or above', () => {
    const planted = sourceEdges(
      'packages/builder/src/__planted.ts',
      "import type { FormProviderProps } from '@azx-pbc/axiom-react';\n",
    );

    expect(planted).toHaveLength(1);
    expect(planted.flatMap((edge) => sourceViolation(edge) ?? [])).toEqual([
      'packages/builder/src/__planted.ts:1: imports react (type-only), beside builder; builder may import runtime, compiler',
    ]);
  });

  it('refuses a planted value import of the authoring surfaces from the default components', () => {
    const planted = sourceEdges(
      'packages/web/src/__planted.tsx',
      "import { RuleBuilder } from '@azx-pbc/axiom-form-builder';\n",
    );

    expect(planted.flatMap((edge) => sourceViolation(edge) ?? [])).toEqual([
      'packages/web/src/__planted.tsx:1: imports form-builder (value), above web; web may import runtime, react',
    ]);
  });

  it('refuses a planted import of web or compiler from the native renderer', () => {
    const planted = sourceEdges(
      'packages/native/src/__planted.tsx',
      "import { RenderedForm } from '@azx-pbc/axiom-web';\nimport { compile } from '@azx-pbc/axiom-compiler';\n",
    );

    expect(planted.flatMap((edge) => sourceViolation(edge) ?? [])).toEqual([
      'packages/native/src/__planted.tsx:1: imports web (value), beside native; native may import runtime, react',
      'packages/native/src/__planted.tsx:2: imports compiler (value), beside native; native may import runtime, react',
    ]);
  });
});

describe('the authoring store is framework-free', () => {
  it('evaluates a command with React unresolvable', () => {
    const result = runWithRefusal(
      'builder',
      [
        'react',
        'react-dom',
        '@azx-pbc/axiom-react',
        '@azx-pbc/axiom-ui',
        '@azx-pbc/axiom-web',
        '@azx-pbc/axiom-form-builder',
      ],
      [
        "import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';",
        "const store = createAuthoringStore(createEmptySchema({ schemaId: 's_builder_graph', defaultLocale: 'en', locales: ['en'] }));",
        "const outcome = store.dispatch({ kind: 'addField', field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' } });",
        'if (!outcome.ok) { console.error(JSON.stringify(outcome.refusal)); process.exit(1); }',
        "console.log('builder-without-react', store.getState().document.fields.length, store.canUndo());",
        '',
      ].join('\n'),
    );

    expect(result.stderr).not.toContain('LADDER_REFUSED');
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('builder-without-react 1 true');
  });

  it('proves the refusal hook is live: the same child process cannot load React', () => {
    const result = runWithRefusal(
      'control',
      ['react'],
      "import 'react';\nconsole.log('loaded');\n",
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('LADDER_REFUSED react');
  });
});

describe('the authoring surfaces survive an absent optional peer', () => {
  it('imports cleanly when the default components are unresolvable', () => {
    const result = runWithRefusal(
      'form-builder',
      ['@azx-pbc/axiom-ui', '@azx-pbc/axiom-web'],
      [
        "import { RuleBuilder } from '@azx-pbc/axiom-form-builder';",
        "console.log('form-builder-without-default-components', typeof RuleBuilder);",
        '',
      ].join('\n'),
    );

    expect(result.stderr).not.toContain('LADDER_REFUSED');
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('form-builder-without-default-components function');
  });

  it('proves the refusal hook is live for the UI specifier', () => {
    const result = runWithRefusal(
      'ui-control',
      ['@azx-pbc/axiom-web'],
      "import '@azx-pbc/axiom-web';\nconsole.log('loaded');\n",
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('LADDER_REFUSED @azx-pbc/axiom-web');
  });
});
