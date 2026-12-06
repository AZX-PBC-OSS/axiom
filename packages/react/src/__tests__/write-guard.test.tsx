// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { startTransition, Suspense, use, useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

afterEach(cleanup);

/** A projection that hides `f_a`: the field a write is attempted against. */
const REVOKED: readonly AccessEntry[] = ACCESS.map((entry) =>
  entry.fieldId === 'f_a' ? { fieldId: 'f_a', access: 'hidden' } : entry,
);

/** The fixture with a `signature_ref` field, which no overlay may make user-writable. */
const WITH_SIGNATURE: CompiledSchema = {
  ...SCHEMA,
  fields: [...SCHEMA.fields, { fieldId: 'f_signature', primitive: 'signature_ref' }],
};

const SIGNATURE_ACCESS: readonly AccessEntry[] = [
  ...ACCESS,
  { fieldId: 'f_signature', access: 'read_write' },
];

/**
 * What the committed tree last rendered, recorded in a layout effect.
 *
 * A layout effect runs for a commit and not for a render React discards, so these entries
 * are the committed report projection: a suspended transition that mutates the session
 * during render would be invisible here and would show up as changed bytes or a refused
 * write instead.
 */
interface CaptureLog {
  readonly fields: Map<string, FieldProps>;
}

function createLog(): CaptureLog {
  return { fields: new Map() };
}

/** One control bound to `fieldId`, recording the props its commit rendered. */
function FieldReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: CaptureLog;
}): ReactElement {
  const field = useField(fieldId);
  useLayoutEffect(() => {
    log.fields.set(fieldId, field);
  });
  return <span data-testid={fieldId}>{JSON.stringify(field.value ?? null)}</span>;
}

/** The props the last committed render saw for one field. */
function fieldOf(log: CaptureLog, fieldId: string): FieldProps {
  const field = log.fields.get(fieldId);
  if (field === undefined) throw new Error(`${fieldId} never committed`);
  return field;
}

/** The committed projection of every field, in a stable order, as bytes. */
function committedBytes(log: CaptureLog): string {
  return JSON.stringify(
    [...log.fields.entries()].sort(([left], [right]) => left.localeCompare(right)),
  );
}

/** The refusal `action` threw, so a test can name the structured code. */
function refusedBy(action: () => void): WriteRefusedError {
  try {
    action();
  } catch (error) {
    if (error instanceof WriteRefusedError) return error;
    throw error;
  }
  throw new Error('the store accepted a write it should have refused');
}

interface HarnessProps {
  readonly access: readonly AccessEntry[];
  readonly log: CaptureLog;
  readonly compiled?: CompiledSchema;
  readonly fields?: readonly string[];
}

function Harness({ access, log, compiled = SCHEMA, fields }: HarnessProps): ReactElement {
  return (
    <FormProvider compiled={compiled} initialValues={INITIAL_VALUES} access={access}>
      {(fields ?? ['f_a', 'f_b', 'f_flag', 'f_total']).map((fieldId) => (
        <FieldReader key={fieldId} fieldId={fieldId} log={log} />
      ))}
    </FormProvider>
  );
}

describe('a disabled control', () => {
  it('refuses a user write with DISABLED and leaves the report bytes unchanged', () => {
    const log = createLog();
    render(<Harness access={ACCESS} log={log} />);

    // `f_flag` starts enabled; raising `f_b` to its shutoff range disables it.
    act(() => {
      fieldOf(log, 'f_b').setValue('20');
    });
    const disabled = fieldOf(log, 'f_flag');
    expect(disabled.enabled).toBe(false);
    // The UI and the guard read the same derivation: `enabledAt` is both answers.

    const before = committedBytes(log);
    const refusal = refusedBy(() => {
      disabled.setValue(true);
    });

    expect(refusal.code).toBe('DISABLED');
    expect(refusal.fieldId).toBe('f_flag');
    expect(committedBytes(log)).toBe(before);
    expect(fieldOf(log, 'f_flag')).toBe(disabled);

    // Widening the rule again must not surface a value the refused write never applied.
    act(() => {
      fieldOf(log, 'f_b').setValue('3');
    });
    expect(fieldOf(log, 'f_flag').enabled).toBe(true);
    expect(fieldOf(log, 'f_flag').value).toBeUndefined();
  });
});

describe('a signature field', () => {
  it('refuses a user write with ACCESS_DENIED even on read_write access', () => {
    const log = createLog();
    render(
      <Harness
        access={SIGNATURE_ACCESS}
        compiled={WITH_SIGNATURE}
        fields={['f_signature']}
        log={log}
      />,
    );

    const signature = fieldOf(log, 'f_signature');
    expect(signature.access).toBe('read_write');
    expect(signature.enabled).toBe(true);

    const refusal = refusedBy(() => {
      signature.setValue('forged');
    });

    expect(refusal.code).toBe('ACCESS_DENIED');
    expect(fieldOf(log, 'f_signature').value).toBeUndefined();
  });
});

describe('an access refusal', () => {
  it('keeps ACCESS_DENIED rather than claiming the control is disabled', () => {
    const log = createLog();
    render(<Harness access={ACCESS} log={log} />);

    const refusal = refusedBy(() => {
      fieldOf(log, 'f_total').setValue('1');
    });

    expect(refusal.code).toBe('ACCESS_DENIED');
    expect(fieldOf(log, 'f_total').access).toBe('read_only');
    // `read_only` also withholds the write, so `enabled` is false; the refusal still names
    // the access rather than the disabled state.
    expect(fieldOf(log, 'f_total').enabled).toBe(false);
  });
});

/** A resource that never settles, so a transition that suspends on it is never revealed. */
const NEVER: Promise<void> = new Promise(() => undefined);

/** Suspends for good. Mounting it inside a transition is the deterministic abort. */
function Gate(): ReactElement {
  use(NEVER);
  return <span data-testid="gate" />;
}

interface AbortHarnessProps {
  readonly access: readonly AccessEntry[];
  readonly active: boolean;
  readonly log: CaptureLog;
}

function AbortHarness({ access, active, log }: AbortHarnessProps): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={access}>
      <FieldReader fieldId="f_a" log={log} />
      <Suspense fallback={<span data-testid="fallback" />}>{active ? <Gate /> : null}</Suspense>
    </FormProvider>
  );
}

describe('an aborted transition', () => {
  it('leaves the committed report bytes unchanged and a stale write follows committed access', async () => {
    const log = createLog();
    const view = render(<AbortHarness access={ACCESS} active={false} log={log} />);
    const committed = fieldOf(log, 'f_a');
    const before = committedBytes(log);

    // The transition narrows `f_a` and then suspends. React discards the render, so the
    // candidate it previewed must never be committed: the accepted write below proves the
    // committed access is still the wide one.
    await act(async () => {
      startTransition(() => {
        view.rerender(<AbortHarness access={REVOKED} active log={log} />);
      });
    });

    expect(screen.getByTestId('f_a').textContent).toBe('"2"');
    expect(fieldOf(log, 'f_a')).toBe(committed);
    expect(committedBytes(log)).toBe(before);

    act(() => {
      committed.setValue('9');
    });

    // The write was judged by the committed projection, not by the discarded candidate:
    // under the old render-time configure it would have been refused by the hidden field.
    expect(screen.getByTestId('f_a').textContent).toBe('"9"');
    expect(fieldOf(log, 'f_a').value).toBe('9');
    expect(fieldOf(log, 'f_a').access).toBe('read_write');
  });
});

describe('a narrowing access applied in a committed render', () => {
  it('refuses a write issued from props captured before that commit', () => {
    const log = createLog();
    const view = render(<Harness access={ACCESS} log={log} />);
    const stale = fieldOf(log, 'f_a');

    view.rerender(<Harness access={REVOKED} log={log} />);

    expect(fieldOf(log, 'f_a').access).toBe('hidden');
    expect(fieldOf(log, 'f_a').value).toBeUndefined();

    // The callback belongs to the tree that rendered the wide projection; it must still be
    // answered by the committed narrowing, in this same turn.
    const refusal = refusedBy(() => {
      stale.setValue('9');
    });

    expect(refusal.code).toBe('ACCESS_DENIED');
    expect(fieldOf(log, 'f_a').value).toBeUndefined();
  });
});
