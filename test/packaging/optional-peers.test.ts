import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROOT } from './support.js';

/**
 * The two packages that must load without a UI stack.
 *
 * The authoring store is framework-free: a host that renders its own controls subscribes through
 * `getState` and `subscribe`, so the store must evaluate a command with React unresolvable. The
 * authoring UI does not import its optional default-component peer today; if it declares
 * `@azx-pbc/axiom-web` at all, a host may leave it out, so `@azx-pbc/axiom-form-builder` must
 * import cleanly when that specifier cannot resolve.
 *
 * Neither claim is a manifest fact, so neither can be proven by reading a dependency list. Each
 * case runs a child Node process with a resolver hook that refuses the forbidden specifier: a
 * successful import is evidence rather than an accident of what happens to be installed. Each case
 * also runs the refusal against a module that really imports the forbidden specifier, so a hook
 * that silently failed to apply cannot make the positive case pass vacuously.
 */

/** A hang guard for the four child processes, never a latency budget. */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS, hookTimeout: HANG_GUARD_MS });

let scratch: string | undefined;

beforeAll(() => {
  scratch = mkdtempSync(path.join(ROOT, '.optional-peers-'));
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
      `    if (${checks}) throw new Error(\`PEER_REFUSED \${specifier}\`);`,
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

describe('the authoring store is framework-free', () => {
  it('evaluates a command with React unresolvable, and the hook refuses it when imported', () => {
    const refused = [
      'react',
      'react-dom',
      '@azx-pbc/axiom-react',
      '@azx-pbc/axiom-web',
      '@azx-pbc/axiom-form-builder',
    ];
    const store = runWithRefusal(
      'builder',
      refused,
      [
        "import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';",
        "const store = createAuthoringStore(createEmptySchema({ schemaId: 's_builder_graph', defaultLocale: 'en', locales: ['en'] }));",
        "const outcome = store.dispatch({ kind: 'addField', field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' } });",
        'if (!outcome.ok) { console.error(JSON.stringify(outcome.refusal)); process.exit(1); }',
        "console.log('builder-without-react', store.getState().document.fields.length, store.canUndo());",
        '',
      ].join('\n'),
    );

    expect(store.stderr).not.toContain('PEER_REFUSED');
    expect(store.status).toBe(0);
    expect(store.stdout.trim()).toBe('builder-without-react 1 true');

    // The same child process cannot load React, so the hook is live rather than absent.
    const control = runWithRefusal('builder-control', ['react'], "import 'react';\n");
    expect(control.status).not.toBe(0);
    expect(control.stderr).toContain('PEER_REFUSED react');
  });
});

describe('the authoring surfaces survive an absent optional peer', () => {
  it('imports cleanly when the default components are unresolvable, and the hook refuses them', () => {
    const refused = ['@azx-pbc/axiom-web'];
    const formBuilder = runWithRefusal(
      'form-builder',
      refused,
      [
        "import { RuleBuilder } from '@azx-pbc/axiom-form-builder';",
        "console.log('form-builder-without-default-components', typeof RuleBuilder);",
        '',
      ].join('\n'),
    );

    expect(formBuilder.stderr).not.toContain('PEER_REFUSED');
    expect(formBuilder.status).toBe(0);
    expect(formBuilder.stdout.trim()).toBe('form-builder-without-default-components function');

    const control = runWithRefusal(
      'form-builder-control',
      refused,
      "import '@azx-pbc/axiom-web';\n",
    );
    expect(control.status).not.toBe(0);
    expect(control.stderr).toContain('PEER_REFUSED @azx-pbc/axiom-web');
  });
});
