// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, FieldRef, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';

/**
 * Whether a binding reports a redaction the host adds while the session is open.
 *
 * `redacted` is one of the live `FormProvider` props: "changing `overlay`/`access`, `redacted`,
 * `sessionWrites`, `context`, `env`, `showErrors` or `maskedDisplay` re-derives the session and
 * keeps the values already entered."
 *
 * `PublishedFieldProps.withheld`/`withheldReason` are the members a host reads to paint the
 * "the server withheld this" state, and `FieldProps` states they are "always present on props
 * `useField` returns". The snapshot layer reuses a binding's props object when every fact it
 * compares agrees; this test checks that a change touching only the withholding updates the
 * binding.
 */

afterEach(cleanup);

const SCHEMA: CompiledSchema = {
  schemaId: 'live_redaction_binding_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ],
  messages: {},
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_secret', access: 'read_write' },
  { fieldId: 'f_note', access: 'read_write' },
];

/** The record holds nothing for `f_secret`: there is no value to withhold, only the field. */
const VALUES: Readonly<Record<string, WireValue>> = { f_note: 'hello' };

interface FieldRecorder {
  readonly fields: FieldProps[];
}

function FieldReader({ recorder }: { readonly recorder: FieldRecorder }): ReactElement {
  const field = useField('f_secret');
  recorder.fields.push(field);
  return (
    <span data-testid="state">{`${String(field.withheld)}|${String(field.withheldReason)}`}</span>
  );
}

function Harness({
  recorder,
  redacted,
}: {
  readonly recorder: FieldRecorder;
  readonly redacted: readonly FieldRef[];
}): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS} redacted={redacted}>
      <FieldReader recorder={recorder} />
    </FormProvider>
  );
}

function latest(recorder: FieldRecorder): FieldProps {
  const field = recorder.fields.at(-1);
  if (field === undefined) throw new Error('the binding never rendered');
  return field;
}

describe('a redaction added while the session is open', () => {
  it('is stated by a binding the redaction names at mount', () => {
    const recorder: FieldRecorder = { fields: [] };
    render(<Harness recorder={recorder} redacted={[{ fieldId: 'f_secret' }]} />);
    expect(latest(recorder).withheld).toBe(true);
    expect(latest(recorder).withheldReason).toBe('redacted');
  });

  it('reaches the binding as a withheld value', () => {
    const recorder: FieldRecorder = { fields: [] };
    const view = render(<Harness recorder={recorder} redacted={[]} />);
    expect(latest(recorder).withheld).toBe(false);

    view.rerender(<Harness recorder={recorder} redacted={[{ fieldId: 'f_secret' }]} />);

    expect({
      withheld: latest(recorder).withheld,
      withheldReason: latest(recorder).withheldReason,
      rendered: document.querySelector('[data-testid="state"]')?.textContent ?? '',
    }).toEqual({ withheld: true, withheldReason: 'redacted', rendered: 'true|redacted' });
  });

  it('clears the withheld state when a redaction is removed while mounted', () => {
    const recorder: FieldRecorder = { fields: [] };
    const view = render(<Harness recorder={recorder} redacted={[{ fieldId: 'f_secret' }]} />);
    expect(latest(recorder).withheld).toBe(true);
    expect(latest(recorder).withheldReason).toBe('redacted');

    view.rerender(<Harness recorder={recorder} redacted={[]} />);

    expect({
      withheld: latest(recorder).withheld,
      withheldReason: latest(recorder).withheldReason,
      rendered: document.querySelector('[data-testid="state"]')?.textContent ?? '',
    }).toEqual({ withheld: false, withheldReason: undefined, rendered: 'false|undefined' });
  });
});
