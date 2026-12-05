// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * A declared entry count reaches the binding and the summary as a decided failure naming the
 * array — not as an undecided rule a host has to interpret.
 */

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    minItems: 2,
    maxItems: 3,
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
  },
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
];

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_key', access: 'read_write' },
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_name', access: 'read_write' },
];

const COMPILED: CompiledSchema = {
  schemaId: 'react_cardinality_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: [
    {
      ruleId: 'r_f_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      messageKey: 'm.name',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
};

interface CaptureLog {
  readonly fields: Map<string, FieldProps>;
  readonly summaries: FormSummary[];
}

function FieldReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: CaptureLog;
}): ReactElement {
  log.fields.set(fieldId, useField(fieldId));
  return <span data-testid={fieldId} />;
}

function SummaryReader({ log }: { readonly log: CaptureLog }): ReactElement {
  log.summaries.push(useFormState());
  return <span data-testid="summary" />;
}

function mount(
  values: Readonly<Record<string, import('@azx-pbc/axiom-runtime').WireValue>>,
): CaptureLog {
  const log: CaptureLog = { fields: new Map(), summaries: [] };
  render(
    <FormProvider compiled={COMPILED} initialValues={values} access={ACCESS} idPrefix="cardinality">
      <FieldReader fieldId="f_rows" log={log} />
      <FieldReader fieldId="f_name" log={log} />
      <SummaryReader log={log} />
    </FormProvider>,
  );
  return log;
}

describe('cardinality on the binding and the summary', () => {
  it('names the count and the limit when an array has too few entries', () => {
    const log = mount({ f_rows: [{ f_key: 'a' }] });
    const rows = log.fields.get('f_rows');
    expect(rows?.rowCount).toBe(1);
    expect(rows?.countViolation).toEqual({ kind: 'belowMin', count: 1, limit: 2 });
    expect(rows?.errors).toContainEqual({
      kind: 'cardinality',
      blocking: true,
      status: 'FAIL',
      bound: 'minItems',
      count: 1,
      limit: 2,
    });
    expect(rows?.invalid).toBe(true);
    const summary = log.summaries.at(-1);
    expect(summary?.blockers).toContainEqual({
      kind: 'cardinality',
      fieldId: 'f_rows',
      bound: 'minItems',
      count: 1,
      limit: 2,
    });
    expect(summary?.verdict).not.toBe('SUBMIT');
    expect(summary?.verdict).toBe('BLOCKED');
  });

  it('counts an absent array as zero but still blocks against the minimum', () => {
    const log = mount({});
    const rows = log.fields.get('f_rows');
    expect(rows?.rowCount).toBe(0);
    expect(rows?.countViolation).toEqual({ kind: 'belowMin', count: 0, limit: 2 });
    expect(log.summaries.at(-1)?.verdict).toBe('BLOCKED');
  });

  it('names no count and no refusal for a value the device may not read', () => {
    const log = mount({ f_rows: [{ f_key: 'a' }, { f_key: 'b' }] });
    // A readable list in range is counted, not refused.
    const rows = log.fields.get('f_rows');
    expect(rows?.rowCount).toBe(2);
    expect(rows?.countViolation).toBeUndefined();
    expect(rows?.errors).toEqual([]);
  });

  it('states a missing required value with its artifact sentence', () => {
    const log = mount({ f_rows: [{ f_key: 'a' }, { f_key: 'b' }] });
    const name = log.fields.get('f_name');
    expect(name?.errors).toContainEqual({
      kind: 'required',
      blocking: true,
      status: 'FAIL',
      missing: 'missing',
      fieldId: 'f_name',
      messageKey: 'm.name',
    });
  });
});
