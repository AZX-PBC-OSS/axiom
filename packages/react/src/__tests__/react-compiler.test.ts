import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { transformSync } from '@babel/core';
import { parse } from '@babel/parser';
import reactCompiler from 'babel-plugin-react-compiler';
import type { LoggerEvent } from 'babel-plugin-react-compiler';
import * as bindings from '@azx-pbc/axiom-react';
import { describe, expect, it } from 'vitest';

/**
 * The library, actually compiled — not merely eligible.
 *
 * Oxlint runs the compiler's validation rules and the examples build with the compiler enabled,
 * which proves the hooks are *eligible*. Eligibility is not compilation: the compiler can bail
 * out of a function and fall back to the code as written, and nothing in the existing gate would
 * notice. So this gate runs the plugin itself over every source module, with its logger attached,
 * and fails on any event other than a success. The failure names the file, the function and the
 * compiler's own reason.
 *
 * It also asserts that every hook and component the package declares was *seen*: a function the
 * compiler never considered is indistinguishable from one it compiled, and a component created
 * inside another is exactly that case.
 *
 * The same file proves the build boundary: the compiler is a build tool here, so the shipped
 * `dist` must import neither the plugin, Babel, nor the runtime helper the compiler emits into
 * compiled code (`react/compiler-runtime`). The examples compile; the library ships source.
 *
 * Both tools are devDependencies of this package rather than the workspace root: a root
 * `@babel/core` joins every importer's peer resolution, and the version a gate picks must not
 * decide which Babel the Expo or Vite lanes build with.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const SOURCE_ROOT = path.join(ROOT, 'packages', 'react', 'src');
const DIST_ROOT = path.join(ROOT, 'packages', 'react', 'dist');

/** One manifest, parsed from the file that owns it. */
function manifestAt(relative: string): Readonly<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${relative} is not a JSON object`);
  }
  return parsed as Readonly<Record<string, unknown>>;
}

/** One named member table of a manifest, or an empty table when it states none. */
function dependencyTable(
  manifest: Readonly<Record<string, unknown>>,
  name: string,
): Readonly<Record<string, string>> {
  const table = manifest[name];
  if (typeof table !== 'object' || table === null || Array.isArray(table)) return {};
  const named: Record<string, string> = {};
  for (const [key, value] of Object.entries(table)) {
    if (typeof value === 'string') named[key] = value;
  }
  return named;
}

/** The syntax the sources use: TypeScript and JSX in the same module. */
const SYNTAX = ['typescript', 'jsx'] as const;

/** A hook is a `use` prefix followed by a capital; a component is a capitalized function. */
function isReactFunction(name: string): boolean {
  return /^use[A-Z0-9]/u.test(name) || /^[A-Z]/u.test(name);
}

interface SourceModule {
  /** Repository-relative, so a failure reads as the file a reader opens. */
  readonly file: string;
  readonly source: string;
}

function modulesUnder(directory: string): readonly SourceModule[] {
  const modules: SourceModule[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      // Tests are consumers of the library, not part of it: they may declare fixtures named
      // like hooks, and compiling them would test the fixture rather than the shipped code.
      if (entry.name === '__tests__') continue;
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!/\.tsx?$/u.test(entry.name)) continue;
      modules.push({
        file: path.relative(ROOT, absolute),
        source: readFileSync(absolute, 'utf8'),
      });
    }
  };
  walk(directory);
  return modules.sort((left, right) => left.file.localeCompare(right.file));
}

interface Candidate {
  readonly name: string;
  readonly line: number;
}

/**
 * Every top-level function a React reader would call a hook or a component.
 *
 * Derived from the syntax rather than a hand list: a new hook is a new obligation the moment it
 * is declared, which is the property the gate is for. `index.ts`'s re-exports are checked
 * separately, because an alias (`export const useForm = useFormHandle`) declares no second body.
 */
function reactFunctionsOf(source: string): readonly Candidate[] {
  const ast = parse(source, { sourceType: 'module', plugins: [...SYNTAX] });
  const candidates: Candidate[] = [];
  for (const statement of ast.program.body) {
    let declaration;
    if (
      statement.type === 'ExportNamedDeclaration' ||
      statement.type === 'ExportDefaultDeclaration'
    ) {
      declaration = statement.declaration;
    } else {
      declaration = statement;
    }
    if (declaration === null || declaration === undefined) continue;
    if (declaration.type === 'FunctionDeclaration') {
      const id = declaration.id;
      if (id === null || id === undefined) continue;
      if (isReactFunction(id.name)) {
        candidates.push({ name: id.name, line: declaration.loc?.start.line ?? 0 });
      }
      continue;
    }
    if (declaration.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== 'Identifier') continue;
      if (
        declarator.init?.type !== 'ArrowFunctionExpression' &&
        declarator.init?.type !== 'FunctionExpression'
      ) {
        continue;
      }
      if (isReactFunction(declarator.id.name)) {
        candidates.push({ name: declarator.id.name, line: declarator.loc?.start.line ?? 0 });
      }
    }
  }
  return candidates;
}

/** The compiler event the logger reports for one module. */
interface LoggedEvent {
  readonly file: string;
  readonly event: LoggerEvent;
}

/**
 * One module's compiler events, computed once.
 *
 * The sweep is CPU-bound and three cases ask the same question of the same source, so compiling
 * each module again per case would triple the gate's cost for no new evidence. The cache is keyed
 * by the repository-relative file, and the transform is pure over the source the module record
 * carries.
 */
const COMPILED = new Map<string, readonly LoggedEvent[]>();

function compile(module: SourceModule): readonly LoggedEvent[] {
  const cached = COMPILED.get(module.file);
  if (cached !== undefined) return cached;
  const logged: LoggedEvent[] = [];
  transformSync(module.source, {
    filename: module.file,
    babelrc: false,
    configFile: false,
    parserOpts: { sourceType: 'module', plugins: [...SYNTAX] },
    plugins: [
      [
        reactCompiler,
        {
          // `none` keeps the logger authoritative: the plugin reports the error and falls back
          // instead of throwing, so this gate can name every failure in one run.
          panicThreshold: 'none',
          logger: {
            logEvent: (_filename: string | null, event: LoggerEvent): void => {
              logged.push({ file: module.file, event });
            },
          },
        },
      ],
    ],
  });
  COMPILED.set(module.file, logged);
  return logged;
}

/**
 * Events that mean the compiler did not compile something it looked at.
 *
 * `Timing` and the auto-deps events are instrumentation, not outcomes, so they are not bailouts;
 * every other non-success kind is, including a diagnostic that retried successfully: the retry
 * is the conservative mode, not the compiler's first answer.
 */
function isBailout(event: LoggerEvent): boolean {
  switch (event.kind) {
    case 'CompileSuccess':
    case 'Timing':
    case 'AutoDepsDecorations':
    case 'AutoDepsEligible':
      return false;
    case 'CompileError':
    case 'CompileDiagnostic':
    case 'CompileSkip':
    case 'PipelineError':
      return true;
  }
}

function reasonOf(event: LoggerEvent): string {
  switch (event.kind) {
    case 'CompileError':
    case 'CompileDiagnostic':
      return event.detail.reason;
    case 'CompileSkip':
      return event.reason;
    case 'PipelineError':
      return event.data;
    default:
      return JSON.stringify(event);
  }
}

function functionNameOf(event: LoggerEvent): string {
  return 'fnName' in event && event.fnName !== null ? event.fnName : '<anonymous>';
}

const MODULES = modulesUnder(SOURCE_ROOT);

describe('the compiler compiles the library', () => {
  it('declares the compiler as a pinned build dependency of this package', () => {
    const manifest = manifestAt('packages/react/package.json');
    expect(dependencyTable(manifest, 'devDependencies')['babel-plugin-react-compiler']).toBe(
      'catalog:',
    );
    // Build-only: no consumer of the published package installs a compiler.
    expect(
      dependencyTable(manifest, 'dependencies')['babel-plugin-react-compiler'],
    ).toBeUndefined();
    expect(
      dependencyTable(manifest, 'peerDependencies')['babel-plugin-react-compiler'],
    ).toBeUndefined();

    const installed = manifestAt(
      'packages/react/node_modules/babel-plugin-react-compiler/package.json',
    );
    const catalog = /^\s+babel-plugin-react-compiler:\s*(\S+)\s*$/mu.exec(
      readFileSync(path.join(ROOT, 'pnpm-workspace.yaml'), 'utf8'),
    );
    expect(catalog?.[1]).toBe(installed['version']);
  });

  it('reports zero bailouts across every source module', () => {
    const bailouts: string[] = [];
    for (const module of MODULES) {
      for (const { event } of compile(module)) {
        if (!isBailout(event)) continue;
        const line = 'fnLoc' in event ? (event.fnLoc?.start.line ?? 0) : 0;
        bailouts.push(
          `${module.file}:${String(line)} ${functionNameOf(event)} — ${event.kind}: ${reasonOf(event)}`,
        );
      }
    }
    expect(bailouts, bailouts.join('\n')).toEqual([]);
  });

  it('compiles every hook and component the sources declare, by name', () => {
    const missing: string[] = [];
    for (const module of MODULES) {
      const candidates = reactFunctionsOf(module.source);
      const compiled = new Set(
        compile(module)
          .filter(({ event }) => event.kind === 'CompileSuccess')
          .map(({ event }) => functionNameOf(event)),
      );
      for (const candidate of candidates) {
        if (!compiled.has(candidate.name)) {
          missing.push(`${module.file}:${String(candidate.line)} ${candidate.name}`);
        }
      }
    }
    expect(missing, `never compiled:\n${missing.join('\n')}`).toEqual([]);
  });

  it('compiles the body behind every exported hook and component', () => {
    const compiled = new Set(
      MODULES.flatMap((module) =>
        compile(module)
          .filter(({ event }) => event.kind === 'CompileSuccess')
          .map(({ event }) => functionNameOf(event)),
      ),
    );
    const unresolved: string[] = [];
    let checked = 0;
    for (const [name, value] of Object.entries(bindings)) {
      if (typeof value !== 'function') continue;
      if (!isReactFunction(name)) continue;
      // A class is a function object too, and `AccessSourceError` is published on purpose. It is
      // not a component, so the compiler owes it no compilation unit.
      if (/^class[\s{]/u.test(Function.prototype.toString.call(value))) continue;
      checked += 1;
      // An alias (`export const useForm = useFormHandle`) publishes a name and declares no body;
      // the body that must compile is the function it points at.
      const body = value.name;
      if (body === '' || !compiled.has(body)) {
        unresolved.push(`${name}${body === name ? '' : ` -> ${body}`}`);
      }
    }
    // A vacuous pass is the failure this gate exists to prevent: if the export surface stopped
    // resolving, `checked` would be zero and every assertion above would be trivially true.
    expect(checked).toBeGreaterThanOrEqual(15);
    expect(unresolved, `exported but never compiled:\n${unresolved.join('\n')}`).toEqual([]);
  });
});

describe('the library build does not carry the compiler', () => {
  /** Every static module specifier a shipped module names. */
  function importedBy(source: string): readonly string[] {
    const ast = parse(source, { sourceType: 'module' });
    return ast.program.body.flatMap((statement) => {
      switch (statement.type) {
        case 'ImportDeclaration':
          return [statement.source.value];
        case 'ExportNamedDeclaration':
        case 'ExportAllDeclaration':
          return statement.source === null || statement.source === undefined
            ? []
            : [statement.source.value];
        default:
          return [];
      }
    });
  }

  function distModules(): readonly string[] {
    const found: string[] = [];
    const walk = (current: string): void => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const absolute = path.join(current, entry.name);
        if (entry.isDirectory()) walk(absolute);
        else if (entry.name.endsWith('.js')) found.push(absolute);
      }
    };
    walk(DIST_ROOT);
    return found;
  }

  it('imports neither Babel, the plugin, nor the compiler runtime', () => {
    const forbidden = /^(?:@babel\/|babel-plugin-react-compiler$|react\/compiler-runtime$)/u;
    const offenders: string[] = [];
    for (const module of distModules()) {
      for (const specifier of importedBy(readFileSync(module, 'utf8'))) {
        if (forbidden.test(specifier)) {
          offenders.push(`${path.relative(ROOT, module)} -> ${specifier}`);
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('declares the compiler nowhere as a runtime dependency', () => {
    const manifest = manifestAt('packages/react/package.json');
    const runtime = [
      ...Object.keys(dependencyTable(manifest, 'dependencies')),
      ...Object.keys(dependencyTable(manifest, 'peerDependencies')),
    ];
    expect(runtime).not.toContain('babel-plugin-react-compiler');
    expect(runtime.filter((name) => name.startsWith('@babel/'))).toEqual([]);
  });
});
