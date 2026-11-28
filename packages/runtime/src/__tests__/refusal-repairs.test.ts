import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  COMPILE_DIAGNOSTIC_CODES,
  DIAGNOSTICS,
  RUNTIME_DIAGNOSTIC_CODES,
  SESSION_REFUSAL_CODES,
  SESSION_REFUSAL_REPAIRS,
  WRITE_REFUSAL_CODES,
  WRITE_REFUSAL_REPAIRS,
  SessionRefusedError,
  WriteRefusedError,
  diagnosticDoc,
  refusalOf,
  sessionRefusalRepair,
  writeRefusalRepair,
} from '@azx-pbc/axiom-runtime';
import type { DiagnosticCode, SessionRefusal, WriteRefusal } from '@azx-pbc/axiom-runtime';

/**
 * Every runtime refusal names the repair a caller can act on.
 *
 * The diagnostic catalogue is already `Record<DiagnosticCode, …>`, so a code cannot be added
 * without a row; this gate adds the part the type cannot state — that the row's `fix` opens
 * with an action, that the message key is carried rather than invented per locale, and that
 * two codes cannot print identical advice. The write and session vocabularies were prose-free
 * before this gate: their error messages named the code and the field, and nothing else.
 */

/** The action a repair opens with. A row that opens with a noun states a fact, not a repair. */
const ACTION =
  /^(Add|Address|Break|Change|Choose|Compare|Convert|Correct|Declare|Designate|Enable|Fix|Give|Grant|Install|Keep|Move|Name|Pass|Read|Record|Re-read|Remove|Rewrite|Split|Take|Use|Write)\b/u;

/** Every code a report or a thrown refusal can carry. */
const DIAGNOSTIC_CODES: readonly DiagnosticCode[] = [
  ...RUNTIME_DIAGNOSTIC_CODES,
  ...COMPILE_DIAGNOSTIC_CODES,
];

/** One write refusal of each code, with no value to leak. */
function writeRefusal(code: (typeof WRITE_REFUSAL_CODES)[number]): WriteRefusal {
  return { outcome: 'refused', code, origin: 'user', fieldId: 'f_note' };
}

/** One session refusal of each code, with no value to leak. */
function sessionRefusal(code: (typeof SESSION_REFUSAL_CODES)[number]): SessionRefusal {
  return { outcome: 'refused', code, fieldId: 'f_note' };
}

describe('the runtime diagnostic catalogue', () => {
  it('documents every code the two tuples define', () => {
    expect(DIAGNOSTICS.map((doc) => doc.code).sort()).toEqual([...DIAGNOSTIC_CODES].sort());
  });

  it('opens every fix with the action that removes the finding', () => {
    for (const code of DIAGNOSTIC_CODES) {
      expect(diagnosticDoc(code).fix, code).toMatch(ACTION);
      expect(diagnosticDoc(code).fix.length, code).toBeGreaterThan(20);
    }
  });

  it('carries one message key per code, so a host renders rather than guesses', () => {
    const keys = DIAGNOSTIC_CODES.map((code) => diagnosticDoc(code).messageKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^(compile|runtime)\.[a-z_]+$/u);
  });

  it('keeps two codes from printing the same advice', () => {
    const fixes = DIAGNOSTIC_CODES.map((code) => diagnosticDoc(code).fix);
    expect(new Set(fixes).size).toBe(fixes.length);
  });

  it('reads ACCESS_DENIED differently on a read, a write and a session', () => {
    const repairs = [
      diagnosticDoc('ACCESS_DENIED').fix,
      writeRefusalRepair('ACCESS_DENIED'),
      sessionRefusalRepair('ACCESS_DENIED'),
    ];
    expect(new Set(repairs).size).toBe(repairs.length);
  });

  it('gives a thrown error and a boundary refusal the same gated repair', () => {
    for (const code of DIAGNOSTIC_CODES) {
      const refusal = refusalOf(new AxiomError(code, 'the runtime refused this input', '$.values'));
      expect(refusal.code).toBe(code);
      expect(refusal.path).toBe('$.values');
      expect(diagnosticDoc(refusal.code).fix).toMatch(ACTION);
    }
  });
});

describe('the write refusal vocabulary', () => {
  it('states a distinct repair for every code', () => {
    expect(WRITE_REFUSAL_CODES.length).toBe(Object.keys(WRITE_REFUSAL_REPAIRS).length);
    const repairs = WRITE_REFUSAL_CODES.map((code) => writeRefusalRepair(code));
    for (const [index, repair] of repairs.entries()) {
      expect(repair, WRITE_REFUSAL_CODES[index]).toMatch(ACTION);
    }
    expect(new Set(repairs).size).toBe(repairs.length);
  });

  it('prints the repair beside the code and never the value', () => {
    const error = new WriteRefusedError(writeRefusal('DISABLED'));
    expect(error.message).toContain('DISABLED');
    expect(error.message).toContain('Enable the control first');
  });
});

describe('the session refusal vocabulary', () => {
  it('states a distinct repair for every code', () => {
    expect(SESSION_REFUSAL_CODES.length).toBe(Object.keys(SESSION_REFUSAL_REPAIRS).length);
    const repairs = SESSION_REFUSAL_CODES.map((code) => sessionRefusalRepair(code));
    for (const [index, repair] of repairs.entries()) {
      expect(repair, SESSION_REFUSAL_CODES[index]).toMatch(ACTION);
    }
    expect(new Set(repairs).size).toBe(repairs.length);
  });

  it('prints the repair beside the code and the addressed field', () => {
    const error = new SessionRefusedError(sessionRefusal('ROW_KEY_DUPLICATE'));
    expect(error.message).toContain('ROW_KEY_DUPLICATE');
    expect(error.message).toContain('f_note');
    expect(error.message).toContain('Give each row a unique key');
  });
});
