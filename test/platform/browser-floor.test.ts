import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { describe, expect, it, vi } from 'vitest';

/**
 * The browser and device API floor the packages claim: ES2022, which Hermes V1 implements. The
 * device packages also pin `target` and `lib` to that floor; the browser-safe authoring entries
 * avoid APIs above it.
 *
 * Two proofs, because either alone is a half-answer. A source scan reads the emitted `dist`
 * JavaScript through a real parser and names every use of an API above the floor — comments and
 * strings cannot hide one from an AST. A bare Node process then deletes those APIs, arms the
 * ambient globals as throwing getters, imports each shipped entry and exercises it once, so a
 * use the scan could not see (a dependency's, or a dynamically reached one) still fails.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/**
 * A hang guard for the hostile-host child and the entry checks, never a latency budget. The
 * child executes a shipped entry in a fresh process, so the assertions read what it printed.
 */
vi.setConfig({ testTimeout: 60_000 });
const HOSTILE_ENTRY = path.join(ROOT, 'test/platform/hostile-entry.mjs');

/**
 * Every shipped `dist` a browser may load: the bindings and the runtime beneath them, plus the
 * compiler and authoring store, whose browser-safe entries a studio or server render reaches.
 */
const ENTRY_ROOTS = [
  'packages/runtime/dist',
  'packages/react/dist',
  'packages/native/dist',
  'packages/compiler/dist',
  'packages/builder/dist',
] as const;

/** Static members above the ES2022 floor. `Object.hasOwn` is ES2022, so it is not here. */
const FORBIDDEN_STATICS: ReadonlySet<string> = new Set([
  'Object.groupBy',
  'Array.fromAsync',
  'Promise.withResolvers',
]);

/** Prototype methods above the ES2022 floor. */
const FORBIDDEN_METHODS: ReadonlySet<string> = new Set([
  'toSorted',
  'toReversed',
  'toSpliced',
  'with',
  'isWellFormed',
]);

/** The floor removal the child proves happened, so a pass cannot be vacuous. */
const FLOOR_APIS = [
  'Object.groupBy',
  'Array.fromAsync',
  'Promise.withResolvers',
  'Array.prototype.toSorted',
  'Array.prototype.toReversed',
  'Array.prototype.toSpliced',
  'Array.prototype.with',
  'String.prototype.isWellFormed',
  'structuredClone',
] as const;

/** The ambient names the child arms as throwing getters. */
const AMBIENT_NAMES = [
  'process',
  'Buffer',
  'require',
  '__dirname',
  'global',
  'Intl',
  'navigator',
  'Date.now',
  'Math.random',
] as const;

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly api: string;
}

interface SyntaxNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

interface Located {
  readonly loc?: { readonly start?: { readonly line?: number } } | null;
}

function isSyntaxNode(value: unknown): value is SyntaxNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { readonly type?: unknown }).type === 'string'
  );
}

function lineOf(node: SyntaxNode): number {
  const loc = (node as Located).loc;
  return loc?.start?.line ?? 0;
}

/** Every AST node beneath `root`, without following comment/loc/source-map keys. */
function walk(root: unknown, visit: (node: SyntaxNode) => void): void {
  if (Array.isArray(root)) {
    for (const item of root) walk(item, visit);
    return;
  }
  if (!isSyntaxNode(root)) return;
  visit(root);
  for (const [key, value] of Object.entries(root)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key.endsWith('Comments')) continue;
    walk(value, visit);
  }
}

function identifierName(node: unknown): string | undefined {
  return isSyntaxNode(node) && node.type === 'Identifier' && typeof node['name'] === 'string'
    ? node['name']
    : undefined;
}

function literalText(node: unknown): string | undefined {
  return isSyntaxNode(node) && node.type === 'StringLiteral' && typeof node['value'] === 'string'
    ? node['value']
    : undefined;
}

/** Every API above the floor one module uses, read from its parsed AST. */
function floorFindings(source: string, file: string): readonly Finding[] {
  const parsed: unknown = parse(source, { sourceType: 'module', plugins: [] });
  const findings: Finding[] = [];
  walk(parsed, (node) => {
    if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
      const objectName = identifierName(node['object']);
      const property =
        node['computed'] === true
          ? literalText(node['property'])
          : identifierName(node['property']);
      if (objectName !== undefined && property !== undefined) {
        const name = `${objectName}.${property}`;
        if (FORBIDDEN_STATICS.has(name) || objectName === 'Intl') {
          findings.push({ file, line: lineOf(node), api: name });
        }
      }
      if (property !== undefined && FORBIDDEN_METHODS.has(property)) {
        findings.push({
          file,
          line: lineOf(node),
          api: `${objectName ?? 'expression'}.${property}`,
        });
      }
    }
    if (node.type === 'Identifier' && node['name'] === 'structuredClone') {
      findings.push({ file, line: lineOf(node), api: 'structuredClone' });
    }
    if (
      node.type === 'RegExpLiteral' &&
      typeof node['flags'] === 'string' &&
      node['flags'].includes('v')
    ) {
      findings.push({ file, line: lineOf(node), api: '/…/v (RegExp v flag)' });
    }
  });
  return findings;
}

function javascriptFiles(directory: string): readonly string[] {
  const found: string[] = [];
  const walkDirectory = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walkDirectory(file);
      else if (entry.isFile() && entry.name.endsWith('.js')) found.push(file);
    }
  };
  walkDirectory(directory);
  return found;
}

function shippedFindings(): readonly Finding[] {
  return ENTRY_ROOTS.flatMap((root) =>
    javascriptFiles(path.join(ROOT, root)).flatMap((file) =>
      floorFindings(readFileSync(file, 'utf8'), path.relative(ROOT, file)),
    ),
  );
}

interface HostileResult {
  readonly ok: boolean;
  readonly entry: string;
  readonly removed: readonly string[];
  readonly armed: readonly string[];
  readonly doors?: readonly string[];
  readonly error?: string;
  readonly stack?: string;
  readonly html?: string;
  readonly status?: string;
  readonly canonical?: string;
}

function hostile(kind: 'runtime' | 'react'): HostileResult {
  const child = spawnSync(process.execPath, [HOSTILE_ENTRY, ROOT, kind], {
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production' },
    timeout: 60_000,
  });
  expect(child.status, child.stderr).toBe(0);
  const parsed: unknown = JSON.parse(child.stdout.trim());
  if (typeof parsed !== 'object' || parsed === null) throw new Error('the child printed no record');
  return parsed as HostileResult;
}

function report(findings: readonly Finding[]): string {
  return findings.map((finding) => `${finding.file}:${finding.line} ${finding.api}`).join('\n');
}

describe('the emitted dist stays inside the ES2022 floor', () => {
  it('uses no API above the floor', () => {
    const findings = shippedFindings();
    expect(findings, report(findings)).toEqual([]);
  });

  it('is found by the scanner when it is present', () => {
    // The scanner's own proof: each API the floor excludes must be named, and the ES2022
    // `Object.hasOwn` the runtime does use must not be.
    const findings = floorFindings(
      [
        'Object.groupBy(xs, fn);',
        'Array.fromAsync(xs);',
        'Promise.withResolvers();',
        'xs.toSorted();',
        'xs.toReversed();',
        'xs.toSpliced(0, 1);',
        'xs.with(0, 1);',
        "'x'.isWellFormed();",
        'structuredClone(value);',
        'new Intl.NumberFormat();',
        'const pattern = /a/v;',
        "Object.hasOwn(object, 'key');",
      ].join('\n'),
      'planted.js',
    );
    expect(findings.map((finding) => finding.api)).toEqual([
      'Object.groupBy',
      'Array.fromAsync',
      'Promise.withResolvers',
      'xs.toSorted',
      'xs.toReversed',
      'xs.toSpliced',
      'xs.with',
      'expression.isWellFormed',
      'structuredClone',
      'Intl.NumberFormat',
      '/…/v (RegExp v flag)',
    ]);
  });
});

describe('each shipped entry loads with the floor removed and ambient globals armed', () => {
  it.each(['runtime', 'react'] as const)('%s', (kind) => {
    const result = hostile(kind);

    // The deletion and the arming happened before the entry was imported: without this the
    // pass could come from a child that never removed anything.
    expect(result.removed).toEqual(FLOOR_APIS);
    expect(result.armed).toEqual(AMBIENT_NAMES);
    expect(result.ok, result.stack ?? result.error).toBe(true);

    if (kind === 'runtime') {
      // Every published runtime door is imported under the hostile globals, not only the root.
      expect(result.doors?.map((door) => door.split(':')[0])).toEqual([
        'runtime',
        'evaluate',
        'describe',
        'lookup',
        'cache',
        'messages',
        'categories',
        'docs',
      ]);
      expect(result.status).toBe('PASS');
      expect(result.canonical).toBe('{"a":[true,null,"x"],"b":1}');
    } else {
      expect(result.html).toContain('>2<');
    }
  });
});
