import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPILE_DIAGNOSTIC_CODES, diagnosticDoc } from '@azx-pbc/axiom-runtime';

/**
 * The undecided-aggregate warning is one catalogue entry, not prose scattered through a
 * compiler. The runtime owns the code, severity and message key; the generated page renders it
 * from `DIAGNOSTICS`, so adding a warning here is what makes it appear in the catalogue.
 *
 * The severity is `warn` on purpose: `compile()` decides `ok` from diagnostics alone, so a
 * warning must never turn into a refusal.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

describe('the undecided-aggregate warning', () => {
  it('is a compile warning in the runtime vocabulary', () => {
    expect(COMPILE_DIAGNOSTIC_CODES).toContain('UNDECIDED_AGGREGATE');
    const doc = diagnosticDoc('UNDECIDED_AGGREGATE');
    expect(doc.stage).toBe('compile');
    expect(doc.severity).toBe('warn');
    expect(doc.messageKey).toBe('compile.undecided_aggregate');
    expect(doc.fix).toContain('minItems: 1');
  });

  it('is listed on the generated diagnostics page from the registry, not by hand', () => {
    const page = readFileSync(path.join(repoRoot, 'docs/expr/diagnostics.md'), 'utf8');
    expect(page).toContain('## Compile warnings');
    expect(page).toContain('### `UNDECIDED_AGGREGATE`');
    expect(page).toContain('`compile.undecided_aggregate`');
  });
});
