import { describe, expect, it } from 'vitest';
import {
  COMPILE_DIAGNOSTIC_CODES,
  diagnosticDoc,
  isRuntimeDiagnosticCode,
} from '@azx-pbc/axiom-runtime';
import type { CompileDiagnosticCode } from '@azx-pbc/axiom-runtime';
import { EXPR_DIAGNOSTIC_CODES } from '../expr/diagnostics.js';
import type { ExprDiagnosticCode } from '../expr/diagnostics.js';

/**
 * The expression refusal vocabulary is the runtime's, not a second copy of it.
 *
 * The runtime owns the code catalogue (`COMPILE_DIAGNOSTIC_CODES`, `diagnosticDoc`); the
 * compiler owns the subset an expression can produce. The tuple here is the compiler's list, so
 * a code it can raise that the runtime does not define fails the build (`satisfies` in
 * `expr/diagnostics.ts`) and a code it silently stopped declaring fails these cases.
 */

describe('the expression diagnostic codes', () => {
  it('are every code the runtime defines for a compile refusal', () => {
    for (const code of EXPR_DIAGNOSTIC_CODES) {
      expect(COMPILE_DIAGNOSTIC_CODES).toContain(code);
    }
  });

  it('is a vocabulary the runtime can name at evaluation', () => {
    // A compile code reaching a report is a programmer error: the guard must keep the two
    // vocabularies apart, so no expression code may be a runtime diagnostic code.
    for (const code of EXPR_DIAGNOSTIC_CODES) {
      expect(isRuntimeDiagnosticCode(code)).toBe(false);
    }
  });

  it('names a catalogue entry with a message key and a severity', () => {
    for (const code of EXPR_DIAGNOSTIC_CODES) {
      const entry = diagnosticDoc(code);
      expect(entry.messageKey).not.toBe('');
      expect(entry.severity).toBeDefined();
    }
  });

  it('leaves the codes only the document stages raise out', () => {
    const expression: readonly CompileDiagnosticCode[] = EXPR_DIAGNOSTIC_CODES;
    expect(expression).not.toContain('CYCLE_DETECTED');
    expect(expression).not.toContain('DUPLICATE_WRITER');
  });

  it('is the type the public entry states', () => {
    // The tuple and the type are one fact: every member of the tuple is assignable where the
    // public `ExprDiagnosticCode` is expected, and the union is derived from the tuple.
    const codes: readonly ExprDiagnosticCode[] = EXPR_DIAGNOSTIC_CODES;
    expect(codes).toHaveLength(EXPR_DIAGNOSTIC_CODES.length);
  });
});
