import { describe, expect, it } from 'vitest';
import { bundleProblems, packageOf, type BundleFacts } from '../../bundle-policy.ts';

/**
 * The bundle policy's refusals, planted one at a time.
 *
 * The green run of `verify-bundle` proves the positive direction only: the sample build carries
 * the two headless packages and no forbidden bytes. These cases plant the defects the policy
 * exists to refuse, from a module graph shaped the way Rollup reports one — including the two a
 * text scan cannot see, a reachable `@radix-ui/*` or `lucide-react` module whose name never
 * reaches the minified bytes.
 */

const RUNTIME_MODULE =
  '/repo/node_modules/.pnpm/@azx-pbc+axiom-runtime@1.0.0/node_modules/@azx-pbc/axiom-runtime/dist/index.js';
const REACT_MODULE =
  '/repo/node_modules/.pnpm/@azx-pbc+axiom-react@1.0.0/node_modules/@azx-pbc/axiom-react/dist/index.js';

function facts(overrides: Partial<BundleFacts> = {}): BundleFacts {
  return {
    modules: [RUNTIME_MODULE, REACT_MODULE, '/repo/node_modules/react-dom/index.js'],
    scripts: ['/out/assets/index.js'],
    styles: ['/out/assets/index.css'],
    text: '.mantine-Button{color:red}',
    ...overrides,
  };
}

describe('the package one Rollup module id belongs to', () => {
  it.each([
    ['/repo/node_modules/@radix-ui/react-slot/dist/index.js', '@radix-ui/react-slot'],
    ['/repo/node_modules/lucide-react/dist/esm/index.js', 'lucide-react'],
    [
      '/repo/node_modules/.pnpm/@azx-pbc+axiom-runtime@1.0.0/node_modules/@azx-pbc/axiom-runtime/dist/index.js',
      '@azx-pbc/axiom-runtime',
    ],
    ['/repo/packages/runtime/dist/index.js', '@azx-pbc/axiom-runtime'],
    ['/repo/packages/form-builder/dist/index.js', '@azx-pbc/axiom-form-builder'],
    ['/repo/examples/mantine/src/main.tsx', undefined],
  ])('%s is %s', (moduleId, name) => {
    expect(packageOf(moduleId)).toBe(name);
  });
});

describe('the bundle a custom-UI host may ship', () => {
  it('accepts the sample build the gate runs against', () => {
    expect(bundleProblems(facts())).toEqual([]);
  });

  it('refuses a build that drops the React bindings', () => {
    const problems = bundleProblems(facts({ modules: [RUNTIME_MODULE] }));
    expect(problems).toEqual([expect.stringContaining('does not reach @azx-pbc/axiom-react')]);
  });

  it('refuses a build that drops the headless runtime', () => {
    const problems = bundleProblems(facts({ modules: [REACT_MODULE] }));
    expect(problems).toEqual([expect.stringContaining('does not reach @azx-pbc/axiom-runtime')]);
  });

  it('refuses a reachable Radix primitive no emitted byte names', () => {
    const problems = bundleProblems(
      facts({
        modules: [...facts().modules, '/repo/node_modules/@radix-ui/react-slot/dist/index.js'],
      }),
    );
    expect(problems).toEqual([expect.stringContaining('@radix-ui/react-slot')]);
  });

  it('refuses a reachable icon set no emitted byte names', () => {
    const problems = bundleProblems(
      facts({
        modules: [...facts().modules, '/repo/node_modules/lucide-react/dist/esm/index.js'],
      }),
    );
    expect(problems).toEqual([expect.stringContaining('lucide-react')]);
  });

  it('refuses an Axiom UI package above the host level', () => {
    const problems = bundleProblems(
      facts({
        modules: [...facts().modules, '/repo/packages/web/dist/index.js'],
      }),
    );
    expect(problems.join('\n')).toContain('@azx-pbc/axiom-web');
    expect(problems.join('\n')).toContain('above this host');
  });

  it('refuses an Axiom token sheet in the emitted bytes', () => {
    const problems = bundleProblems(facts({ text: ':root{--ax-color-text:#111}' }));
    expect(problems).toEqual([expect.stringContaining('--ax-')]);
  });

  it('refuses a build that emitted no JavaScript, CSS or module map', () => {
    const problems = bundleProblems({
      modules: [],
      scripts: [],
      styles: [],
      text: '',
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        'the build emitted no JavaScript',
        'the build emitted no CSS',
        'the build emitted no Rollup module map',
      ]),
    );
  });
});
