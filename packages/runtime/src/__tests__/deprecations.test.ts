import { describe, expect, it } from 'vitest';
import { BUILTIN_OPERATORS, DEPRECATED_BUILTINS, diagnosticDoc } from '@azx-pbc/axiom-runtime';

/**
 * The deprecation registry is the one source of the compiler warning and the documentation
 * marker. A name outside the closed operator set fails typecheck; this case pins the registry
 * invariants a reviewer cannot see from the type — every entry names a callable built-in and
 * carries advice — and the catalogue severity is `warn`, so the warning never becomes a refusal.
 *
 * That `tools/gen-expr-docs.ts` renders the registry is proved beside the generator, in
 * `test/gen-expr-docs.test.ts`.
 */

describe('deprecated built-ins', () => {
  it('names only callable built-ins and carries advice for each', () => {
    const closed = new Set<string>(BUILTIN_OPERATORS);
    expect(DEPRECATED_BUILTINS.length).toBeGreaterThan(0);
    for (const entry of DEPRECATED_BUILTINS) {
      expect(closed.has(entry.name), entry.name).toBe(true);
      expect(entry.replacement.length, entry.name).toBeGreaterThan(10);
      expect(entry.reason.length, entry.name).toBeGreaterThan(10);
      expect(entry.since, entry.name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('is a warning in the catalogue, not a compile refusal', () => {
    expect(diagnosticDoc('DEPRECATED_BUILTIN').severity).toBe('warn');
    expect(diagnosticDoc('DEPRECATED_BUILTIN').stage).toBe('compile');
  });
});
