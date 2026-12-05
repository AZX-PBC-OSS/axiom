// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * One value the device may not read until the host widens access, and one it reads throughout:
 * an account number masked until a step-up check resolves, which is `[ACCESS-4.1.1]`'s atomic
 * change of effective access over a record that never moved.
 */
const SCHEMA: CompiledSchema = {
  schemaId: 'react_widened_baseline',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_masked', primitive: 'string', control: 'text' },
    { fieldId: 'f_open', primitive: 'string', control: 'text' },
  ],
  rules: [],
};

const VALUES: Readonly<Record<string, WireValue>> = {
  f_masked: 'STORED-MASKED-VALUE',
  f_open: 'open',
};

const MASKED: readonly AccessEntry[] = [
  { fieldId: 'f_masked', access: 'masked' },
  { fieldId: 'f_open', access: 'read_write' },
];

const WIDENED: readonly AccessEntry[] = [
  { fieldId: 'f_masked', access: 'read_write' },
  { fieldId: 'f_open', access: 'read_write' },
];

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly summaries: FormSummary[];
}

function FieldReader({ log }: { readonly log: Log }): ReactElement {
  log.fields.set('f_masked', useField('f_masked'));
  log.summaries.push(useFormState());
  return <span data-testid="masked" />;
}

function Harness({
  access,
  log,
}: {
  readonly access: readonly AccessEntry[];
  readonly log: Log;
}): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={VALUES} access={access}>
      <FieldReader log={log} />
    </FormProvider>
  );
}

function fieldOf(log: Log): FieldProps {
  const field = log.fields.get('f_masked');
  if (field === undefined) throw new Error('f_masked never rendered');
  return field;
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.at(-1);
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

describe('widening access over a record that never moved', () => {
  it('leaves the record clean', () => {
    const log: Log = { fields: new Map(), summaries: [] };
    const view = render(<Harness access={MASKED} log={log} />);
    expect(fieldOf(log).value).toBeUndefined();
    expect(summaryOf(log).isDirty).toBe(false);

    // The host resolves the step-up check and re-renders with the widened answer. Nothing in
    // the record changed: the value was always there, this device may now read it.
    view.rerender(<Harness access={WIDENED} log={log} />);

    expect(fieldOf(log).value).toBe('STORED-MASKED-VALUE');
    // A value that became readable is not a user edit, so the form a host offers to save is
    // the one it opened with.
    expect(fieldOf(log).dirty).toBe(false);
    expect(summaryOf(log).isDirty).toBe(false);
    expect(summaryOf(log).dirtyFields).toEqual([]);
  });
});
