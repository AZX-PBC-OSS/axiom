// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { FormProvider, useField, useForm } from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle } from '@azx-pbc/axiom-react';
import { toWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, WireValue } from '@azx-pbc/axiom-runtime';
import { afterEach, expect, it } from 'vitest';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { admitFixture, evaluateAdmitted } from '@azx-pbc/example-shared/fixtures';
import { RenderedForm } from '@azx-pbc/axiom-web';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';

afterEach(cleanup);

/**
 * A pass triggered on change and a pass triggered on blur state the same record.
 *
 * The bindings are where this contract lives: `setValue` and `onBlur` are the two events a
 * control reports, and the sealed report is what a server receives. Blur adds a *display* fact
 * (the control was visited) and no record fact, so the report bytes must not move.
 */

function admitted(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admission = admitFixture(source);
  if (admission.kind !== 'ready') throw new Error(`${name} was refused`);
  return admission;
}

function wireValues(fixture: AdmittedFixture): Readonly<Record<string, WireValue>> {
  const wire: Record<string, WireValue> = {};
  for (const field of fixture.artifact.fields) {
    const raw = fixture.vector.input.values[field.fieldId];
    if (raw === undefined) continue;
    wire[field.fieldId] = toWireValue(raw, `$.${field.fieldId}`, wireDeclarationOf(field));
  }
  return wire;
}

function accessOf(fixture: AdmittedFixture): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  const visit = (fields: AdmittedFixture['artifact']['fields']): void => {
    for (const field of fields) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fixture.artifact.fields);
  return entries;
}

interface SessionBridge {
  readonly field: () => FieldProps;
  readonly form: () => FormHandle;
}

function mount(fixture: AdmittedFixture, bridge: SessionBridge, hostedAccess = true): void {
  function Capture(): null {
    const field = useField('f_email');
    const form = useForm();
    Object.assign(bridge, { field: () => field, form: () => form });
    return null;
  }
  render(
    <FormProvider
      compiled={fixture.artifact}
      initialValues={wireValues(fixture)}
      {...(hostedAccess ? { access: accessOf(fixture) } : {})}
      env={{ ...fixture.vector.env, lookup: fixture.store }}
      showErrors="touched"
    >
      <Capture />
      <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
    </FormProvider>,
  );
}

/** The canonical report the host produces from the session's submission. */
async function submit(fixture: AdmittedFixture, bridge: SessionBridge): Promise<string> {
  let text = '';
  await act(async () => {
    await bridge.form().handleSubmit((values) => {
      text = evaluateAdmitted(fixture, values);
    });
  });
  return text;
}

it('produces the same report bytes for a change pass and a blur pass', async () => {
  const fixture = admitted('signup');
  const bridge = {} as SessionBridge;
  mount(fixture, bridge);

  await act(async () => {
    bridge.field().setValue('grace@example.com');
  });
  const afterChange = await submit(fixture, bridge);

  await act(async () => {
    bridge.field().onBlur();
  });
  const afterBlur = await submit(fixture, bridge);

  expect(afterChange).not.toBe('');
  expect(afterBlur).toBe(afterChange);
});

it('applies a live access downgrade to the painted control', async () => {
  const fixture = admitted('signup');
  const bridge = {} as SessionBridge;
  mount(fixture, bridge, false);
  const input = document.querySelector('[data-binding="f_email"] input');
  if (!(input instanceof HTMLInputElement)) throw new Error('no painted email input');

  await act(async () => {
    bridge.form().setAccess({ accessVersion: 1, defaultAccess: 'read_write', rules: [] });
  });
  expect(input.disabled).toBe(false);
  await act(async () => {
    bridge.form().setAccess({ accessVersion: 2, defaultAccess: 'read_only', rules: [] });
  });
  // A read-only control stays focusable and copyable: it is announced read-only, not disabled.
  expect(input.disabled).toBe(false);
  expect(input.readOnly).toBe(true);
});

it('keeps the same report when a write changes nothing', async () => {
  const fixture = admitted('signup');
  const bridge = {} as SessionBridge;
  mount(fixture, bridge);

  await act(async () => {
    bridge.field().setValue('grace@example.com');
  });
  const before = await submit(fixture, bridge);

  await act(async () => {
    bridge.field().setValue('grace@example.com');
    bridge.field().onBlur();
  });
  expect(await submit(fixture, bridge)).toBe(before);
});
