import { describe, expect, it } from 'vitest';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type { EvaluationInput } from '@azx-pbc/axiom-runtime';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  fieldOf,
  loadExample,
  resultOf,
} from './support.js';

/**
 * Access read/write, under two answers for the same record.
 *
 * The first answer makes the reference `read_only` and the secret `masked`: both values are in
 * the record, but only the reference may be read, so the read echo holds it and the secret echo
 * is `UNKNOWN`. The second answer grants both fields: the same record now reads and writes.
 */

const example = loadExample('access');
const SECRET = 'SECRET-DO-NOT-LEAK';

describe('the access read/write capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('projects the read-only value and never lets the masked value reach the report', () => {
    const evaluated = evaluateExample(example);
    const state = describeFormState(example.artifact, example.input);

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(resultOf(evaluated.report, 'r_read_echo').value).toBe('REF-VISIBLE-42');
    expect(resultOf(evaluated.report, 'r_secret_echo').status).toBe('UNKNOWN');
    expect(resultOf(evaluated.report, 'r_secret_echo').value).toBeNull();
    expect(evaluated.report.diagnostics).toContainEqual({
      code: 'ACCESS_DENIED',
      severity: 'warn',
      messageKey: 'runtime.access_denied',
      fieldId: 'f_secret',
    });
    expect(canonicalReport(evaluated.report)).not.toContain(SECRET);

    expect(fieldOf(state, 'f_reference').access).toBe('read_only');
    expect(fieldOf(state, 'f_reference').writable).toBe(false);
    expect(fieldOf(state, 'f_secret').access).toBe('masked');
    expect(fieldOf(state, 'f_secret').writable).toBe(false);
    expect(fieldOf(state, 'f_answer').access).toBe('read_write');
    expect(fieldOf(state, 'f_answer').writable).toBe(true);
  });

  it('reads the same secret when the second access answer grants it', () => {
    const granted = example.input.access?.map((entry) =>
      entry.fieldId === 'f_secret' || entry.fieldId === 'f_reference'
        ? { ...entry, access: 'read_write' as const }
        : entry,
    );
    if (granted === undefined) throw new Error('the vector states no access answer');

    const grantedInput: EvaluationInput = {
      values: example.input.values,
      ...(example.input.context === undefined ? {} : { context: example.input.context }),
      access: granted,
    };
    const evaluated = evaluateExample(example, grantedInput);
    const state = describeFormState(example.artifact, grantedInput);

    expect(resultOf(evaluated.report, 'r_read_echo').value).toBe('REF-VISIBLE-42');
    expect(resultOf(evaluated.report, 'r_secret_echo').status).toBe('PASS');
    expect(resultOf(evaluated.report, 'r_secret_echo').value).toBe(SECRET);
    expect(evaluated.report.diagnostics).toEqual([]);
    expect(fieldOf(state, 'f_reference').writable).toBe(true);
  });
});
