import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { REPOSITORY_ROOT } from './helpers.js';

/**
 * What the type system refuses, and what it lets through.
 *
 * The guides warn that `compile()` answers a result union, that a host must branch on `ok`, and
 * that a provider takes one access source. The two `tsc` programs below hold those warnings to
 * the declarations a consumer installs: the first must fail at exactly the three misuses, and the
 * second must compile the documented shape — including `useField('f_note', 1)`, which the types
 * accept and the runtime refuses, so the gap is pinned rather than implied.
 */

const TSC = join(REPOSITORY_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/**
 * A hang guard for the two child `tsc` compilations, never a latency budget.
 *
 * Every assertion below reads what the compiler printed; none compares elapsed time. A cold
 * typecheck of the packed declarations takes seconds on a loaded machine, so the default 5 s
 * per-test budget is a machine-speed claim this suite does not mean to make.
 */
const HANG_GUARD_MS = 60_000;

const created: string[] = [];
afterAll(() => {
  for (const directory of created) rmSync(directory, { recursive: true, force: true });
});

/**
 * One throwaway TypeScript project.
 *
 * The root install declares no React bindings, so the project's `paths` name the packaged
 * declaration files directly. That is still the consumer's surface: `dist/index.d.ts` is the file
 * each manifest's `types` condition publishes, and the compiler is the one the repository's own
 * typecheck uses.
 */
function project(files: Readonly<Record<string, string>>, rootNames: readonly string[]): string {
  const directory = mkdtempSync(join(tmpdir(), 'axiom-usability-'));
  created.push(directory);
  const paths: Record<string, readonly string[]> = {};
  for (const [specifier, target] of [
    ['@azx-pbc/axiom-react', 'packages/react/dist/index.d.ts'],
    ['@azx-pbc/axiom-compiler', 'packages/compiler/dist/index.d.ts'],
    ['@azx-pbc/axiom-runtime', 'packages/runtime/dist/index.d.ts'],
    ['react', 'packages/react/node_modules/@types/react/index.d.ts'],
    ['react/*', 'packages/react/node_modules/@types/react/*'],
  ] as const) {
    paths[specifier] = [relative(directory, join(REPOSITORY_ROOT, target))];
  }
  writeFileSync(
    join(directory, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
          noImplicitOverride: true,
          noPropertyAccessFromIndexSignature: true,
          module: 'nodenext',
          moduleResolution: 'nodenext',
          target: 'es2023',
          lib: ['es2023'],
          jsx: 'react-jsx',
          types: [],
          noEmit: true,
          skipLibCheck: true,
          paths,
        },
        include: [...rootNames],
      },
      null,
      2,
    ),
    'utf8',
  );
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(join(directory, name), source, 'utf8');
  }
  return directory;
}

function typecheck(directory: string): { readonly ok: boolean; readonly output: string } {
  try {
    const output = execFileSync(process.execPath, [TSC, '-p', directory], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { ok: true, output };
  } catch (error) {
    const failure = error as { readonly stdout?: string; readonly stderr?: string };
    return { ok: false, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

const MISUSED = `
import { FormProvider } from '@azx-pbc/axiom-react';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, AccessOverlay, CompiledSchema } from '@azx-pbc/axiom-runtime';

declare const compiled: CompiledSchema;
declare const overlay: AccessOverlay;
declare const access: readonly AccessEntry[];

// The guide's step 3: branch on \`ok\` before evaluating. Skipping it is a type error.
evaluate(compile('{}'), { values: {} }, { tier: 'client' });

// The provider takes the artifact, not the result that may hold a refusal.
FormProvider({ compiled: compile('{}'), initialValues: {} });

// One access source, never both.
FormProvider({ compiled, initialValues: {}, overlay, access });
`;

const DOCUMENTED = `
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, AccessOverlay, CompiledSchema } from '@azx-pbc/axiom-runtime';

declare const compiled: CompiledSchema;
declare const overlay: AccessOverlay;
declare const access: readonly AccessEntry[];

/** The documented branch: a refused document is a list of diagnostics, not a report. */
export function evaluateIfCompiled(result: CompileResult) {
  if (!result.ok) return undefined;
  return evaluate(result.schema, { values: {} }, { tier: 'client' });
}

/** One access source compiles; the flattened projection is the shape a host without roles uses. */
export const projection = FormProvider({ compiled, initialValues: {}, access });
export const resolvedOverlay = FormProvider({ compiled, initialValues: {}, overlay });

/** A binding of one declared field. */
export const field = () => useField('f_note');

/**
 * Accepted by the declarations, refused by the running session: the binding has no artifact in
 * scope, so a row key cannot be checked statically. Pinned here so the gap is stated once.
 */
export const rowOfScalar = () => useField('f_note', 1);
`;

describe('the declarations refuse the misuse the guides warn about', () => {
  it(
    'rejects a compile result passed as an artifact, and two access sources on one provider',
    () => {
      const directory = project({ 'misused.ts': MISUSED }, ['misused.ts']);
      const report = typecheck(directory);
      expect(report.ok).toBe(false);
      const output = report.output.replaceAll(directory, '<project>');

      // Three independent errors, not one: each misuse is reported at its own line.
      expect(output.match(/error TS/g)?.length).toBe(3);
      // The artifact misuse names the arm that was not handled.
      expect(output).toContain(
        "Argument of type 'CompileResult' is not assignable to parameter of type 'CompiledSchema'.",
      );
      expect(output).toContain("Type 'CompileFailure' is missing the following properties");
      // The provider prop has the same fix.
      expect(output).toContain("Type 'CompileResult' is not assignable to type 'CompiledSchema'.");
      // And the provider's props are a union: both sources in one call is not assignable.
      expect(output).toContain("is not assignable to parameter of type 'FormProviderProps'.");
      expect(output).toContain("Types of property 'access' are incompatible.");
    },
    HANG_GUARD_MS,
  );

  it(
    'accepts the documented branch, one access source, and the row-key gap it cannot see',
    () => {
      const directory = project({ 'documented.ts': DOCUMENTED }, ['documented.ts']);
      const report = typecheck(directory);
      expect(report.output).toBe('');
      expect(report.ok).toBe(true);
    },
    HANG_GUARD_MS,
  );
});
