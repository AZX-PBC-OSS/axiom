import { AxiomError, WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationEnv,
  FieldRef,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { describe, expect, it, vi } from 'vitest';
import { FormStore } from '../form-store.js';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

interface OpenOptions {
  readonly initialValues?: Readonly<Record<string, WireValue>>;
  readonly access?: readonly AccessEntry[];
  readonly context?: Readonly<Record<string, unknown>>;
  readonly redacted?: readonly FieldRef[];
  readonly sessionWrites?: readonly FieldRef[];
  readonly env?: EvaluationEnv;
}

function open(options: OpenOptions = {}): FormStore {
  return new FormStore(
    {
      compiled: SCHEMA,
      initialValues: options.initialValues ?? INITIAL_VALUES,
      access: options.access ?? ACCESS,
      ...(options.context === undefined ? {} : { context: options.context }),
      ...(options.redacted === undefined ? {} : { redacted: options.redacted }),
      ...(options.sessionWrites === undefined ? {} : { sessionWrites: options.sessionWrites }),
      ...(options.env === undefined ? {} : { env: options.env }),
    },
    'test',
  );
}

/** Runs `action` and returns the write refusal it threw, with the structured code intact. */
function refusal(action: () => void): WriteRefusedError {
  try {
    action();
  } catch (error) {
    if (error instanceof WriteRefusedError) return error;
    throw error;
  }
  throw new Error('the store accepted an operation it should have refused');
}

/** Runs `action` and returns the boundary refusal it threw. */
function axiomRefusal(action: () => void): AxiomError {
  try {
    action();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the store accepted an operation it should have refused');
}

/** The fixture with the named rules replaced, so one case reads only the rules it is about. */
function schemaWith(replaced: readonly string[], rules: readonly CompiledRule[]): CompiledSchema {
  return {
    ...SCHEMA,
    rules: [...(SCHEMA.rules ?? []).filter((rule) => !replaced.includes(rule.ruleId)), ...rules],
  };
}

const FALSE: CompiledRule['expr'] = { kind: 'literal', domain: 'boolean', value: false };

/**
 * A structurally valid stored signature, the shape a capture ceremony stores. The wire parser
 * admits it, so a refusal it provokes is the write guard's and not the parser's.
 */
const storedSignature: WireRecord = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'RESPONDENT',
  signedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 1,
  dataHash: 'a'.repeat(64),
  status: 'CAPTURED',
  coveredTargets: [{ fieldId: 'f_name' }],
};

/**
 * A container holding a `signature_ref` member beside a name, with an overlay that grants every
 * reference a write — the overlay no longer decides whether a user may write a signature.
 */
function signedSchema(
  containerFieldId: string,
  signatureFieldId: string,
  primitive: 'record' | 'array',
): { readonly compiled: CompiledSchema; readonly access: readonly AccessEntry[] } {
  const nameFieldId = `${containerFieldId}_name`;
  const container: CompiledField = {
    fieldId: containerFieldId,
    primitive,
    ...(primitive === 'array' ? { rowKey: { mode: 'natural', fieldId: nameFieldId } } : {}),
    fields: [
      { fieldId: nameFieldId, primitive: 'string', control: 'text' },
      { fieldId: signatureFieldId, primitive: 'signature_ref' },
    ],
  };
  return {
    compiled: { ...SCHEMA, fields: [...SCHEMA.fields, container] },
    access: [
      ...ACCESS,
      { fieldId: containerFieldId, access: 'read_write' },
      { fieldId: nameFieldId, access: 'read_write' },
      { fieldId: signatureFieldId, access: 'read_write' },
    ],
  };
}

describe('a rule naming several fields', () => {
  it('hides every field it names', () => {
    // a `visible` rule decides its whole target list, so the binding must
    // reach a control the rule names but does not name by `fieldId`.
    const store = new FormStore(
      {
        compiled: schemaWith(
          ['r_flag_visible'],
          [
            {
              ruleId: 'r_hides_two',
              kind: 'visible',
              scope: 'record',
              evaluateOn: 'client',
              fieldIds: ['f_flag', 'f_required'],
              expr: FALSE,
            },
          ],
        ),
        initialValues: INITIAL_VALUES,
        access: ACCESS,
      },
      'test',
    );

    expect(store.getFieldProps('f_flag').visible).toBe(false);
    expect(store.getFieldProps('f_required').visible).toBe(false);
    expect(store.getFieldProps('f_a').visible).toBe(true);
  });

  it('disables every field it names', () => {
    const store = new FormStore(
      {
        compiled: schemaWith(
          ['r_flag_enabled'],
          [
            {
              ruleId: 'r_disables_two',
              kind: 'enabled',
              scope: 'record',
              evaluateOn: 'client',
              fieldIds: ['f_flag', 'f_required'],
              expr: FALSE,
            },
          ],
        ),
        initialValues: INITIAL_VALUES,
        access: ACCESS,
      },
      'test',
    );

    expect(store.getFieldProps('f_flag').enabled).toBe(false);
    expect(store.getFieldProps('f_required').enabled).toBe(false);
    expect(store.getFieldProps('f_a').enabled).toBe(true);
  });
});

describe('a rule hiding a container', () => {
  const hidingRecord = (expr: CompiledRule['expr']): FormStore =>
    new FormStore(
      {
        compiled: schemaWith(
          ['r_flag_visible'],
          [
            {
              ruleId: 'r_hides_record',
              kind: 'visible',
              scope: 'field',
              evaluateOn: 'client',
              fieldId: 'f_record',
              expr,
            },
          ],
        ),
        initialValues: INITIAL_VALUES,
        access: ACCESS,
      },
      'test',
    );

  it('takes the members it holds off the screen with it', () => {
    // hiding a container hides what it declares, so a control bound to a
    // member must not render while the record that holds it is hidden.
    const store = hidingRecord(FALSE);

    expect(store.getFieldProps('f_record').visible).toBe(false);
    expect(store.getFieldProps('f_member').visible).toBe(false);
    expect(store.getFieldProps('f_extra').visible).toBe(false);
    expect(store.getFieldProps('f_a').visible).toBe(true);
  });

  it('leaves the members on the screen while the container passes', () => {
    const store = hidingRecord({ kind: 'literal', domain: 'boolean', value: true });

    expect(store.getFieldProps('f_record').visible).toBe(true);
    expect(store.getFieldProps('f_member').visible).toBe(true);
  });

  it('takes a member two levels down off the screen with the container', () => {
    // cascades at any nesting level, so a binding must walk every ancestor
    // rather than the immediate one.
    const nested: CompiledSchema = {
      ...SCHEMA,
      fields: [
        ...SCHEMA.fields,
        {
          fieldId: 'f_outer',
          primitive: 'record',
          fields: [
            { fieldId: 'f_outer_open', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_inner',
              primitive: 'record',
              fields: [{ fieldId: 'f_deep', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
      rules: [
        ...(SCHEMA.rules ?? []).filter((rule) => rule.ruleId !== 'r_flag_visible'),
        {
          ruleId: 'r_hides_outer',
          kind: 'visible',
          scope: 'field',
          evaluateOn: 'client',
          fieldId: 'f_outer',
          expr: FALSE,
        },
      ],
    };
    const store = new FormStore(
      {
        compiled: nested,
        initialValues: { ...INITIAL_VALUES, f_outer: { f_inner: { f_deep: 'deep' } } },
        access: [...ACCESS, { fieldId: 'f_outer', access: 'read_write' }],
      },
      'test',
    );

    expect(store.getFieldProps('f_outer').visible).toBe(false);
    expect(store.getFieldProps('f_deep').visible).toBe(false);
    expect(store.getFieldProps('f_a').visible).toBe(true);
  });
});

describe('field state', () => {
  it('delivers the evaluated state of the initial record', () => {
    const store = open();
    const field = store.getFieldProps('f_a');

    expect(field.value).toBe('2');
    expect(field.access).toBe('read_write');
    expect(field.visible).toBe(true);
    expect(field.enabled).toBe(true);
    expect(field.required).toBe(false);
    expect(field.messages).toEqual([]);
    expect(field.computation).toEqual({ kind: 'none' });
  });

  it('reports the value a compute rule produced, and makes it read-only', () => {
    const store = open();
    const total = store.getFieldProps('f_total');

    expect(total.computation).toEqual({ kind: 'value', value: '5' });
    expect(total.access).toBe('read_only');
    // A user write is refused on `read_only`, so no control may enable
    // one and then discover the refusal after the user typed.
    expect(total.enabled).toBe(false);
  });

  it('withholds every value the projection does not permit', () => {
    const store = open();

    const hidden = store.getFieldProps('f_hidden');
    expect(hidden.access).toBe('hidden');
    expect(hidden.visible).toBe(false);
    expect(hidden.value).toBeUndefined();
    // A value the engine computed for a field the projection hides is data like any other:
    // the control is told it was withheld, never what it was.
    expect(hidden.computation).toEqual({ kind: 'withheld' });

    const stored = store.getFieldProps('f_secret');
    expect(stored.access).toBe('write_only');
    expect(stored.enabled).toBe(true);
    expect(stored.value).toBeUndefined();

    // One masked member withholds the record rather than travelling inside it
    //
    expect(store.getFieldProps('f_guarded').value).toBeUndefined();
  });

  it('delivers a write_only value this session wrote', () => {
    const store = open({ sessionWrites: [{ fieldId: 'f_secret' }] });

    expect(store.getFieldProps('f_secret').value).toBe('stored-secret');
  });

  it('delivers a write_only value the control itself just wrote', () => {
    const store = open();
    expect(store.getFieldProps('f_secret').value).toBeUndefined();

    store.setValueFor('f_secret')('typed-secret');

    // the value written in this session is readable again, which is what
    // keeps the characters the user typed in the control and lets a format check run.
    expect(store.getFieldProps('f_secret').value).toBe('typed-secret');
    // A stored secret no session write touched stays withheld.
    expect(open().getFieldProps('f_secret').value).toBeUndefined();
  });

  it('reads and writes a record member through the container it is declared in', () => {
    const store = open({
      access: [...ACCESS, { fieldId: 'f_member', access: 'read_write' }],
    });
    expect(store.getFieldProps('f_member').value).toBe('member-one');

    store.setValueFor('f_member')('member-two');

    expect(store.getFieldProps('f_member').value).toBe('member-two');
    // The write landed in the record, the member's only home on the wire.
    expect(store.getFieldProps('f_record').value).toEqual({
      f_member: 'member-two',
      f_extra: 'extra-one',
    });
  });

  it('writes a member into a record the host started as the authored empty value', () => {
    const store = open({
      initialValues: { ...INITIAL_VALUES, f_record: null },
      access: [...ACCESS, { fieldId: 'f_member', access: 'read_write' }],
    });
    expect(store.getFieldProps('f_member').value).toBeUndefined();

    store.setValueFor('f_member')('member-two');

    // `null` is the authored empty record, so the write is what makes the
    // record present instead of being refused for a container that "is not a record".
    expect(store.getFieldProps('f_record').value).toEqual({ f_member: 'member-two' });
    expect(store.getFieldProps('f_member').value).toBe('member-two');
  });

  it('withholds a readable record member when a sibling member is unreadable', () => {
    const store = open();
    // The engine refuses the whole container a member is read through
    // so a control bound to the member must not see it either.
    expect(store.getFieldProps('f_guarded_open').value).toBeUndefined();
  });

  it('refuses an item field of an array, whose value needs a row identity', () => {
    const store = open();

    expect(store.getFieldProps('f_rows').value).toEqual([
      { f_row_key: 'row_1', f_row_value: 'row-value' },
    ]);
    expect(() => store.getFieldProps('f_row_value')).toThrow(
      /"f_row_value" is declared inside array "f_rows"/,
    );
    expect(() => store.setValueFor('f_row_value')('row-two')).toThrow(/row binding/);
  });

  it('does not render an item-scoped rule’s per-row result on the container', () => {
    // An item rule answers once per row, so the container has no single field-level
    // answer; attaching one row's result to it would render the last row's message.
    const store = new FormStore(
      {
        compiled: {
          ...SCHEMA,
          rules: [
            ...(SCHEMA.rules ?? []),
            {
              ruleId: 'r_row_value',
              kind: 'validate',
              scope: 'item',
              fieldId: 'f_rows',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'validate.row_value',
              expr: {
                kind: 'compare',
                op: '!=',
                args: [
                  { kind: 'path', path: '$it.f_row_value' },
                  { kind: 'literal', domain: 'string', value: 'row-value' },
                ],
              },
            },
          ],
        },
        initialValues: INITIAL_VALUES,
        access: ACCESS,
      },
      'test',
    );

    const rows = store.getFieldProps('f_rows');
    expect(rows.messages).toEqual([]);
    // The rule did evaluate: its per-row result is in the report, keyed by row.
    expect(rows.value).toEqual([{ f_row_key: 'row_1', f_row_value: 'row-value' }]);
  });

  it('withholds an array container whose rows are restricted per row', () => {
    // one `fieldId@rowKey` entry restricts one item, and the container
    // carries every row — so a field-wide entry beside it cannot re-open the container.
    const store = open({
      access: [...ACCESS, { fieldId: 'f_rows', rowKey: 'row_1', access: 'hidden' }],
    });

    const rows = store.getFieldProps('f_rows');
    expect(rows.access).toBe('hidden');
    expect(rows.visible).toBe(false);
    expect(rows.value).toBeUndefined();
  });

  it('delivers an array container whose per-row entry withholds only the write', () => {
    // a locked row is readable, so nothing the container carries is
    // withheld and the binding delivers it.
    const store = open({
      access: [...ACCESS, { fieldId: 'f_rows', rowKey: 'row_1', access: 'read_only' }],
    });

    const rows = store.getFieldProps('f_rows');
    expect(rows.access).toBe('read_write');
    expect(rows.visible).toBe(true);
    expect(rows.value).toEqual([{ f_row_key: 'row_1', f_row_value: 'row-value' }]);
  });

  it('follows an undetermined rule without hiding the field or claiming it is required', () => {
    const store = open({ initialValues: {} });

    const field = store.getFieldProps('f_a');
    expect(field.value).toBeUndefined();
    // A rule this device cannot decide is reported as undetermined, never as passing.
    expect(field.messages).toEqual([
      {
        ruleId: 'r_a_minimum',
        severity: 'block',
        status: 'UNKNOWN',
        messageKey: 'validate.a_minimum',
        params: { minimum: '1' },
      },
    ]);
    expect(store.getFieldProps('f_flag').visible).toBe(true);
    // An enabled rule that cannot be decided disables the control, while visibility
    // survives undetermined input: the two rules fail in opposite directions
    //
    expect(store.getFieldProps('f_flag').enabled).toBe(false);
    expect(store.getFieldProps('f_flag').access).toBe('read_write');
    expect(store.getFieldProps('f_required').required).toBe(false);
    expect(store.getFieldProps('f_total').computation).toEqual({
      kind: 'undetermined',
      status: 'UNKNOWN',
    });
  });

  it('follows visible, enabled and required rules as values change', () => {
    const store = open();
    expect(store.getFieldProps('f_flag').visible).toBe(false);
    expect(store.getFieldProps('f_flag').enabled).toBe(true);

    store.setValueFor('f_a')('6');
    expect(store.getFieldProps('f_flag').visible).toBe(true);

    store.setValueFor('f_b')('20');
    expect(store.getFieldProps('f_flag').enabled).toBe(false);

    store.setValueFor('f_required')('x');
    expect(store.getFieldProps('f_required').required).toBe(true);
  });

  it('reports a server-tier rule as deferred on the device and decided at the server', () => {
    const deferred = open({ context: { visit_sequence: 1 } }).getFieldProps('f_history');
    expect(deferred.messages).toEqual([
      {
        ruleId: 'r_history_server',
        severity: 'block',
        status: 'DEFERRED',
        messageKey: 'validate.history',
      },
    ]);

    const satisfied = open({
      context: { visit_sequence: 2 },
      env: { tier: 'server' },
    }).getFieldProps('f_history');
    expect(satisfied.messages).toEqual([]);

    const failed = open({
      context: { visit_sequence: 1 },
      env: { tier: 'server' },
    }).getFieldProps('f_history');
    expect(failed.messages).toEqual([
      {
        ruleId: 'r_history_server',
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.history',
      },
    ]);
  });

  it('reports a redacted reading as deferred rather than as a missing one', () => {
    const store = open({ redacted: [{ fieldId: 'f_a' }] });

    expect(store.getFieldProps('f_a').messages).toEqual([
      {
        ruleId: 'r_a_minimum',
        severity: 'block',
        status: 'DEFERRED',
        messageKey: 'validate.a_minimum',
        params: { minimum: '1' },
      },
    ]);
  });
});

describe('snapshot identity', () => {
  it('replaces the snapshot of a changed field and keeps every other one', () => {
    const store = open();
    const beforeA = store.getFieldProps('f_a');
    const beforeB = store.getFieldProps('f_b');
    const beforeSecret = store.getFieldProps('f_secret');

    store.setValueFor('f_a')('6');

    expect(store.getFieldProps('f_a')).not.toBe(beforeA);
    expect(store.getFieldProps('f_a').value).toBe('6');
    expect(store.getFieldProps('f_b')).toBe(beforeB);
    expect(store.getFieldProps('f_secret')).toBe(beforeSecret);
  });

  it('replaces the snapshot of a field whose evaluated state depends on the write', () => {
    const store = open();
    const beforeTotal = store.getFieldProps('f_total');

    store.setValueFor('f_a')('6');

    expect(store.getFieldProps('f_total')).not.toBe(beforeTotal);
    expect(store.getFieldProps('f_total').computation).toEqual({ kind: 'value', value: '9' });
  });

  it('keeps a record value identical across an unrelated write, and replaces it when it changes', () => {
    const store = open({
      access: [...ACCESS, { fieldId: 'f_member', access: 'read_write' }],
    });
    const before = store.getFieldProps('f_record');
    expect(before.value).toEqual({ f_member: 'member-one', f_extra: 'extra-one' });

    store.setValueFor('f_a')('6');
    expect(store.getFieldProps('f_record')).toBe(before);

    store.setValueFor('f_record')({ f_member: 'member-two', f_extra: 'extra-one' });
    const changed = store.getFieldProps('f_record');
    expect(changed).not.toBe(before);
    expect(changed.value).toEqual({ f_member: 'member-two', f_extra: 'extra-one' });
  });

  it('keeps a failing message identical when an unrelated write re-evaluates it', () => {
    const store = open();
    store.setValueFor('f_a')('0');
    const failing = store.getFieldProps('f_a');
    expect(failing.messages).toHaveLength(1);

    store.setValueFor('f_b')('7');

    expect(store.getFieldProps('f_a')).toBe(failing);
  });

  it('keeps a write callback identical across writes', () => {
    const store = open();
    const setValue = store.setValueFor('f_a');
    const before = store.getFieldProps('f_a');

    store.setValueFor('f_a')('6');

    expect(store.setValueFor('f_a')).toBe(setValue);
    expect(store.getFieldProps('f_a').setValue).toBe(before.setValue);
  });

  it('treats a write of the value already held as no change', () => {
    const store = open();
    const before = store.getFieldProps('f_a');
    const listener = vi.fn();
    store.subscribe('f_a', listener);

    store.setValueFor('f_a')('2');

    expect(store.getFieldProps('f_a')).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('subscriptions', () => {
  it('notifies only the fields whose evaluated state changed', () => {
    const store = open();
    // A subscriber reads its snapshot before subscribing, as `useSyncExternalStore` does;
    // a subscriber that never read one is notified instead, because it has seen nothing.
    store.getFieldProps('f_a');
    store.getFieldProps('f_b');
    const a = vi.fn();
    const b = vi.fn();
    store.subscribe('f_a', a);
    store.subscribe('f_b', b);

    store.setValueFor('f_a')('6');

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it('notifies a subscriber that never read a snapshot', () => {
    const store = open();
    const listener = vi.fn();
    store.subscribe('f_b', listener);

    store.setValueFor('f_a')('6');

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops notifying once released, however many times the release runs', () => {
    const store = open();
    const listener = vi.fn();
    const release = store.subscribe('f_a', listener);

    release();
    release();
    store.setValueFor('f_a')('6');

    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves no listener behind after repeated mount and unmount cycles', () => {
    const store = open();
    expect(store.subscriptionCount('f_a')).toBe(0);
    for (let cycle = 0; cycle < 100; cycle += 1) {
      const release = store.subscribe('f_a', (): void => undefined);
      expect(store.subscriptionCount('f_a')).toBe(1);
      release();
      expect(store.subscriptionCount('f_a')).toBe(0);
    }
    const listener = vi.fn();
    store.subscribe('f_a', listener);
    expect(store.subscriptionCount('f_a')).toBe(1);

    store.setValueFor('f_a')('6');

    // One delivery, not one per released subscription: an empty listener set that outlived
    // its last subscriber would accumulate a dead entry per mount.
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('reconfiguration', () => {
  it('re-reads the session when the access projection narrows', () => {
    const store = open();
    const listener = vi.fn();
    store.getFieldProps('f_a');
    store.subscribe('f_a', listener);
    expect(store.getFieldProps('f_a').enabled).toBe(true);

    store.configure({ access: [{ fieldId: 'f_a', access: 'hidden' }] });
    store.publish();

    const field = store.getFieldProps('f_a');
    expect(field.access).toBe('hidden');
    expect(field.visible).toBe(false);
    expect(field.value).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(
      refusal(() => {
        store.setValueFor('f_a')('9');
      }).code,
    ).toBe('ACCESS_DENIED');
  });

  it('keeps the entered values and re-delivers them when access widens again', () => {
    const store = open();
    store.setValueFor('f_a')('8');

    store.configure({ access: [{ fieldId: 'f_a', access: 'read_only' }] });
    expect(store.getFieldProps('f_a').value).toBe('8');
    expect(store.getFieldProps('f_a').enabled).toBe(false);

    store.configure({ access: [...ACCESS] });
    expect(store.getFieldProps('f_a').value).toBe('8');
    expect(store.getFieldProps('f_a').enabled).toBe(true);
  });

  it('forgets a host session write the new inputs no longer list', () => {
    const store = open({ sessionWrites: [{ fieldId: 'f_secret' }] });
    expect(store.getFieldProps('f_secret').value).toBe('stored-secret');

    store.configure({ access: ACCESS });

    expect(store.getFieldProps('f_secret').value).toBeUndefined();
  });

  it('re-evaluates the environment the host now declares', () => {
    const store = open({ context: { visit_sequence: 1 } });
    expect(store.getFieldProps('f_history').messages[0]?.status).toBe('DEFERRED');

    store.configure({ context: { visit_sequence: 1 }, env: { tier: 'server' } });

    expect(store.getFieldProps('f_history').messages[0]?.status).toBe('FAIL');
  });

  it('publishes only the fields whose evaluated state the new inputs changed', () => {
    const store = open();
    store.getFieldProps('f_a');
    store.getFieldProps('f_b');
    const a = vi.fn();
    const b = vi.fn();
    store.subscribe('f_a', a);
    store.subscribe('f_b', b);

    store.configure({
      access: ACCESS.map((entry) =>
        entry.fieldId === 'f_a' ? { fieldId: 'f_a', access: 'hidden' } : entry,
      ),
    });
    store.publish();

    // A host that narrows one field's access must not re-render every control in the form.
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it('delivers a reconfigured projection only when it is published', () => {
    const store = open();
    const listener = vi.fn();
    store.getFieldProps('f_a');
    store.subscribe('f_a', listener);

    // A provider applies the inputs it is rendering with *during* that render, where
    // notifying another component is illegal, so applying them is silent by contract.
    store.configure({ access: [{ fieldId: 'f_a', access: 'hidden' }] });
    expect(listener).not.toHaveBeenCalled();

    store.publish();

    expect(listener).toHaveBeenCalledTimes(1);
    // Publishing again with nothing changed delivers nothing.
    store.publish();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does no work when the inputs are the same objects', () => {
    const store = open();
    const listener = vi.fn();
    // A subscriber reads its snapshot before subscribing, as `useSyncExternalStore` does.
    store.getFieldProps('f_a');
    store.subscribe('f_a', listener);

    store.configure({ access: ACCESS });
    store.publish();

    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves the session untouched when the new access projection is refused', () => {
    const store = open();
    const before = store.getFieldProps('f_a');
    const listener = vi.fn();
    store.subscribe('f_a', listener);

    expect(() =>
      store.configure({ access: [{ fieldId: 'f_a', access: 'sometimes' } as never] }),
    ).toThrow(AxiomError);
    store.publish();

    // The refused call applied nothing: the same snapshot object, the same report and no
    // listener woken by a projection the host never successfully installed.
    expect(store.getFieldProps('f_a')).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(store.getFieldProps('f_a').value).toBe('2');
    // The old projection is still the one a user write is judged by.
    store.setValueFor('f_a')('9');
    expect(store.getFieldProps('f_a').value).toBe('9');
  });

  it('leaves the session untouched when the new redacted list is refused', () => {
    // This input passes the field indexing and fails in the evaluation after it, so a store
    // that committed as it went would be left holding only half of the new inputs.
    const store = open();
    const before = store.getFieldProps('f_a');

    expect(() => store.configure({ redacted: [{ rowKey: 'r_1' } as never] })).toThrow(AxiomError);

    expect(store.getFieldProps('f_a')).toBe(before);
    // Nothing the refused redaction would have changed leaked into the session: an omitted
    // `access` would have widened every field, and the stored secret stays withheld.
    expect(store.getFieldProps('f_a').access).toBe('read_write');
    expect(store.getFieldProps('f_secret').value).toBeUndefined();
  });
});

describe('the candidate boundary', () => {
  it('leaves the committed props untouched until the candidate is committed', () => {
    const store = open();
    const before = store.getFieldProps('f_a');

    const candidate = store.preview({ access: [{ fieldId: 'f_a', access: 'hidden' }] });

    // A preview is a view, not a mutation: the committed snapshot is the same object and
    // still answers with the committed access.
    expect(store.getFieldProps('f_a')).toBe(before);
    expect(store.getFieldProps('f_a').access).toBe('read_write');
    expect(store.getCandidateFieldProps(candidate, 'f_a').access).toBe('hidden');

    store.commit(candidate);

    expect(store.getFieldProps('f_a').access).toBe('hidden');
    expect(store.getFieldProps('f_a').value).toBeUndefined();
  });

  it('returns the same candidate for the same inputs', () => {
    const store = open();
    const narrowed: readonly AccessEntry[] = [{ fieldId: 'f_a', access: 'hidden' }];

    const first = store.preview({ access: narrowed });

    expect(store.preview({ access: narrowed })).toBe(first);
  });

  it('refuses to commit a candidate a newer preview superseded', () => {
    const store = open();
    const stale = store.preview({ access: [{ fieldId: 'f_a', access: 'hidden' }] });
    // A later render with the committed inputs replaces the preview, as a synchronously
    // committed render does when a transition is in flight.
    store.preview({ access: ACCESS });

    store.commit(stale);

    // The abandoned candidate committed nothing: the committed session is still the wide one.
    expect(store.getFieldProps('f_a').access).toBe('read_write');
    expect(store.getFieldProps('f_a').value).toBe('2');
  });
});

describe('refusals', () => {
  it('refuses a user write the access projection does not permit', () => {
    const store = open();

    const readOnly = refusal(() => {
      store.setValueFor('f_total')('1');
    });
    expect(readOnly.code).toBe('ACCESS_DENIED');
    expect(readOnly.fieldId).toBe('f_total');

    expect(
      refusal(() => {
        store.setValueFor('f_hidden')('x');
      }).code,
    ).toBe('ACCESS_DENIED');
  });

  it('refuses a written value that does not match the declared primitive', () => {
    const store = open();

    const invalid = refusal(() => {
      store.setValueFor('f_a')('not-a-decimal');
    });
    // The boundary parse that refused it stays attached as the cause.
    expect(invalid.code).toBe('INVALID_VALUE');
    const cause: unknown = invalid.cause;
    if (!(cause instanceof AxiomError)) throw new Error('the boundary diagnostic was not kept');
    expect(cause.path).toBe('$.values.f_a');

    // The control's throwing entry point and `handle.setValue` answer the same write with the
    // same code; the test above would pass if the handle still called it `ENGINE_ERROR`.
    expect(store.handle().setValue('f_a', 'not-a-decimal')).toMatchObject({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      fieldId: 'f_a',
    });
  });

  it('refuses initial values that do not match the artifact', () => {
    const invalid = axiomRefusal(() => {
      open({ initialValues: { f_flag: 'true' } });
    });
    // The runtime names this case precisely: a value it was handed is not of the type the
    // artifact's own declaration states, so the caller can branch on the cause rather than on a
    // blanket engine error.
    expect(invalid.code).toBe('LATE_BOUND_TYPE_MISMATCH');
  });

  it('refuses undeclared and undefined initial values instead of silently dropping them', () => {
    expect(axiomRefusal(() => open({ initialValues: { f_typo: 'draft' } })).path).toBe(
      '$.values.f_typo',
    );
    expect(axiomRefusal(() => open({ initialValues: { f_flag: undefined as never } })).path).toBe(
      '$.values.f_flag',
    );

    const store = open();
    expect(() => store.handle().reset({ f_typo: 'draft' })).toThrow(/undeclared field/);
    expect(store.getFieldProps('f_a').value).toBe('2');
  });

  it('refuses an initial value placed where the artifact cannot read it back', () => {
    // A record member lives inside its container and an item field has no field-level
    // value, so a value under either key would be dropped and later exported as if the
    // user had never entered it.
    expect(
      axiomRefusal(() => {
        open({ initialValues: { ...INITIAL_VALUES, f_member: 'outside-its-record' } });
      }).path,
    ).toBe('f_member');
    expect(
      axiomRefusal(() => {
        open({ initialValues: { ...INITIAL_VALUES, f_row_value: 'outside-its-row' } });
      }).path,
    ).toBe('f_row_value');
  });

  it('refuses a record write that would carry a signature the user did not capture', () => {
    // A signature is a member of the record that holds it, so the container's value is the only
    // way a write reaches it: the record a user writes must not become the way around
    // `[ACCESS-1.2.4]`'s denial, which no overlay may lift.
    const signed = signedSchema('f_signed', 'f_signed_mark', 'record');
    const store = new FormStore(
      {
        compiled: signed.compiled,
        initialValues: {
          ...INITIAL_VALUES,
          f_signed: { f_signed_name: 'Ada', f_signed_mark: storedSignature },
        },
        access: signed.access,
      },
      'test',
    );
    const before = store.getFieldProps('f_signed').value;

    const refused = refusal(() => {
      store.setValueFor('f_signed')({
        f_signed_name: 'Mallory',
        f_signed_mark: { ...storedSignature, id: 'sig_2' },
      });
    });
    expect(refused.code).toBe('ACCESS_DENIED');
    // The write named the record, so the refusal names it rather than the member.
    expect(refused.fieldId).toBe('f_signed');
    // The refusal committed nothing: the signature the record already held is the one it has.
    expect(store.getFieldProps('f_signed').value).toEqual(before);
  });

  it('keeps writing a record that declares a signature it neither holds nor carries', () => {
    // The counterpart boundary: the rule bites where a signature value is at stake, so a record
    // whose signature has not been captured yet is still writable — the capture ceremony writes
    // it later, from `system` origin.
    const signed = signedSchema('f_signed', 'f_signed_mark', 'record');
    const store = new FormStore(
      {
        compiled: signed.compiled,
        initialValues: INITIAL_VALUES,
        access: signed.access,
      },
      'test',
    );

    store.setValueFor('f_signed')({ f_signed_name: 'Ada' });

    expect(store.getFieldProps('f_signed').value).toEqual({ f_signed_name: 'Ada' });
  });

  it('still writes a signed record one member at a time', () => {
    // The expressible path a host uses instead of a container write: a member's own setter
    // rewrites the container around the member, so the captured signature survives it.
    const signed = signedSchema('f_signed', 'f_signed_mark', 'record');
    const store = new FormStore(
      {
        compiled: signed.compiled,
        initialValues: {
          ...INITIAL_VALUES,
          f_signed: { f_signed_name: 'Ada', f_signed_mark: storedSignature },
        },
        access: signed.access,
      },
      'test',
    );

    store.setValueFor('f_signed_name')('Ada Lovelace');

    expect(store.getFieldProps('f_signed').value).toEqual({
      f_signed_name: 'Ada Lovelace',
      f_signed_mark: storedSignature,
    });
  });

  it('refuses a record write that would drop a signature the value does not carry', () => {
    // The likelier real flow: a record control that cannot render the captured signature sends
    // the record without it, and replacing the container would destroy the signature. Dropping a
    // `signature_ref` is a user write to it just as surely as setting one.
    const signed = signedSchema('f_signed', 'f_signed_mark', 'record');
    const store = new FormStore(
      {
        compiled: signed.compiled,
        initialValues: {
          ...INITIAL_VALUES,
          f_signed: { f_signed_name: 'Ada', f_signed_mark: storedSignature },
        },
        access: signed.access,
      },
      'test',
    );
    const before = store.getFieldProps('f_signed').value;

    const refused = refusal(() => {
      store.setValueFor('f_signed')({ f_signed_name: 'Mallory' });
    });
    expect(refused.code).toBe('ACCESS_DENIED');
    expect(refused.fieldId).toBe('f_signed');
    expect(store.getFieldProps('f_signed').value).toEqual(before);
  });

  it('refuses an array write that would carry a signature in one of its rows', () => {
    // A signature per signer row is the shape `[MODEL-2.1.9]` supports, and an array's value is
    // its rows, so the row walk reaches the same denial the record walk does.
    const signed = signedSchema('f_signers', 'f_signer_mark', 'array');
    const store = new FormStore(
      {
        compiled: signed.compiled,
        initialValues: INITIAL_VALUES,
        access: signed.access,
      },
      'test',
    );

    const refused = refusal(() => {
      store.setValueFor('f_signers')([{ f_signers_name: 'Ada', f_signer_mark: storedSignature }]);
    });
    expect(refused.code).toBe('ACCESS_DENIED');
    expect(refused.fieldId).toBe('f_signers');
  });

  it('names a field the artifact does not declare instead of defaulting it', () => {
    const store = open();

    expect(() => store.getFieldProps('f_missing')).toThrow(
      /"f_missing" is not a field of schema react_binding_fixture/,
    );
    expect(() => store.subscribe('f_missing', (): void => undefined)).toThrow(
      /is not a field of schema/,
    );
  });
});
