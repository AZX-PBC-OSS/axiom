import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN,
  VERIFIED,
  dependencyPinProblems,
  forbiddenProblems,
  verifiedProblems,
} from '../../tools/check-dependency-pins.js';

/**
 * The pinned dependency set's refusals, planted one fact at a time.
 *
 * `pnpm dependencies:check` runs the same functions against the installed tree, where an empty
 * problem list is the only state that passes. These cases exist because the two refusals that
 * matter are the ones no declared range can catch: a version the lockfile names but the tree does
 * not resolve, and a forbidden package that arrived out of band at all.
 */

const DECIMAL = VERIFIED[0];
if (DECIMAL === undefined) throw new Error('the verified dependency list is empty');
const CANONICALIZE = FORBIDDEN[0];
if (CANONICALIZE === undefined) throw new Error('the forbidden dependency list is empty');

describe('a pinned dependency', () => {
  it('accepts the catalogue range and the verified version', () => {
    expect(
      verifiedProblems(DECIMAL, { declaration: 'catalog:', installed: DECIMAL.verified }),
    ).toEqual([]);
  });

  it('reports a downgrade with both versions', () => {
    const problems = verifiedProblems(
      { ...DECIMAL, name: 'canonicalize', verified: '5.1.0', role: 'the version that broke' },
      { declaration: 'catalog:', installed: '4.0.0' },
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('expected 5.1.0');
    expect(problems[0]).toContain('observed 4.0.0');
  });

  it('reports a manifest that pins its own range instead of the catalogue', () => {
    const problems = verifiedProblems(DECIMAL, {
      declaration: '^9.0.0',
      installed: DECIMAL.verified,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('"^9.0.0"');
    expect(problems[0]).toContain('must be "catalog:"');
  });

  it('reports a pinned dependency that is not installed at all', () => {
    const problems = verifiedProblems(DECIMAL, { declaration: 'catalog:', installed: undefined });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('observed not installed');
  });
});

describe('the installed dependency boundary', () => {
  it('reads the installed version and refuses a downgrade the declared range hides', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'axiom-dependency-pins-'));
    const write = (file: string, value: unknown): void => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(value)}\n`, 'utf8');
    };
    try {
      mkdirSync(path.join(root, 'examples'), { recursive: true });
      write(path.join(root, 'package.json'), { name: 'fixture' });
      write(path.join(root, 'pnpm-lock.yaml'), {});
      writeFileSync(
        path.join(root, 'pnpm-workspace.yaml'),
        'packages:\n  - packages/*\n  - examples/*\n  - plugins/*\n',
        'utf8',
      );
      const declarations = new Map<string, Record<string, string>>();
      for (const dependency of VERIFIED) {
        const dependencies = declarations.get(dependency.packageDir) ?? {};
        dependencies[dependency.name] = 'catalog:';
        declarations.set(dependency.packageDir, dependencies);
        write(
          path.join(root, dependency.packageDir, 'node_modules', dependency.name, 'package.json'),
          { name: dependency.name, version: dependency.verified },
        );
      }
      for (const [packageDir, dependencies] of declarations) {
        write(path.join(root, packageDir, 'package.json'), {
          name: `fixture-${packageDir}`,
          dependencies,
        });
      }
      expect(dependencyPinProblems(root)).toEqual([]);

      // The workspace file, not a hard-coded pair of parents, decides which manifests the gate
      // reads. A forbidden declaration under any other registered glob must be visible too.
      write(path.join(root, 'plugins/forbidden/package.json'), {
        name: 'fixture-forbidden',
        dependencies: { canonicalize: '5.1.0' },
      });
      expect(dependencyPinProblems(root).join('\n')).toContain(
        'observed declared in plugins/forbidden/package.json',
      );

      const decimal = VERIFIED.find((dependency) => dependency.name === 'decimal.js');
      if (decimal === undefined) throw new Error('the decimal pin is missing');
      write(path.join(root, decimal.packageDir, 'node_modules', decimal.name, 'package.json'), {
        name: decimal.name,
        version: '10.5.0',
      });
      expect(dependencyPinProblems(root).join('\n')).toContain('decimal.js: expected 10.6.0');
      expect(dependencyPinProblems(root).join('\n')).toContain('observed 10.5.0');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('a forbidden dependency', () => {
  it('accepts a tree that declares, resolves and locks it nowhere', () => {
    expect(
      forbiddenProblems(CANONICALIZE, { declaredIn: [], resolvedIn: [], lockLines: [] }),
    ).toEqual([]);
  });

  it('reports a manifest that declares it, carrying the reason', () => {
    const problems = forbiddenProblems(CANONICALIZE, {
      declaredIn: ['packages/runtime/package.json'],
      resolvedIn: [],
      lockLines: [],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('expected nowhere');
    expect(problems[0]).toContain('observed declared in packages/runtime/package.json');
    expect(problems[0]).toContain('isWellFormed');
    expect(problems[0]).toContain('shielded');
  });

  it('reports a copy an out-of-band link resolves', () => {
    const problems = forbiddenProblems(CANONICALIZE, {
      declaredIn: [],
      resolvedIn: ['packages/runtime', '.'],
      lockLines: [],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('observed resolved for packages/runtime, .');
  });

  it('reports a copy only the lockfile records, with its line', () => {
    const problems = forbiddenProblems(CANONICALIZE, {
      declaredIn: [],
      resolvedIn: [],
      lockLines: ['3417: canonicalize@5.1.0:'],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('observed in pnpm-lock.yaml at 3417: canonicalize@5.1.0:');
  });
});
