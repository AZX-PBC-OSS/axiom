// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, FieldRef, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';

/**
 * Review probe: does a binding report a redaction the host adds while the session is open?
 *
 * `redacted` is one of the live `FormProvider` props: "changing `overlay`/`access`, `redacted`,
 * `sessionWrites`, `context`, `env`, `showErrors` or `maskedDisplay` re-derives the session and
 * keeps the values already entered."
 *
 * `PublishedFieldProps.withheld`/`withheldReason` are the members a host reads to paint the
 * "the server withheld this" state, and `FieldProps` states they are "always present on props
 * `useField` returns". The snapshot layer reuses a binding's props object when every fact it
 * compares agrees; this probe asks whether a change that touches only the withholding is one of
 * the facts it compares.
 */

afterEach(cleanup);

const SCHEMA: CompiledSchema = {
  schemaId: 'react_review_redaction_live_fixture',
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

interface Probe {
  readonly fields: FieldProps[];
}

function FieldProbe({ probe }: { readonly probe: Probe }): ReactElement {
  const field = useField('f_secret');
  probe.fields.push(field);
  return (
    <span data-testid="state">{`${String(field.withheld)}|${String(field.withheldReason)}`}</span>
  );
}

function Harness({
  probe,
  redacted,
}: {
  readonly probe: Probe;
  readonly redacted: readonly FieldRef[];
}): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS} redacted={redacted}>
      <FieldProbe probe={probe} />
    </FormProvider>
  );
}

function latest(probe: Probe): FieldProps {
  const field = probe.fields.at(-1);
  if (field === undefined) throw new Error('the binding never rendered');
  return field;
}

describe('a redaction added while the session is open', () => {
  it('is stated by a binding the redaction names at mount', () => {
    const probe: Probe = { fields: [] };
    render(<Harness probe={probe} redacted={[{ fieldId: 'f_secret' }]} />);
    expect(latest(probe).withheld).toBe(true);
    expect(latest(probe).withheldReason).toBe('redacted');
  });

  it('reaches the binding as a withheld value', () => {
    const probe: Probe = { fields: [] };
    const view = render(<Harness probe={probe} redacted={[]} />);
    expect(latest(probe).withheld).toBe(false);

    view.rerender(<Harness probe={probe} redacted={[{ fieldId: 'f_secret' }]} />);

    expect({
      withheld: latest(probe).withheld,
      withheldReason: latest(probe).withheldReason,
      rendered: document.querySelector('[data-testid="state"]')?.textContent ?? '',
    }).toEqual({ withheld: true, withheldReason: 'redacted', rendered: 'true|redacted' });
  });

  it('clears the withheld state when a redaction is removed while mounted', () => {
    const probe: Probe = { fields: [] };
    const view = render(<Harness probe={probe} redacted={[{ fieldId: 'f_secret' }]} />);
    expect(latest(probe).withheld).toBe(true);
    expect(latest(probe).withheldReason).toBe('redacted');

    view.rerender(<Harness probe={probe} redacted={[]} />);

    expect({
      withheld: latest(probe).withheld,
      withheldReason: latest(probe).withheldReason,
      rendered: document.querySelector('[data-testid="state"]')?.textContent ?? '',
    }).toEqual({ withheld: false, withheldReason: undefined, rendered: 'false|undefined' });
  });
});
