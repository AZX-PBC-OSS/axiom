import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

function open(): FormStore {
  return new FormStore(
    {
      compiled: HOOKS_SCHEMA,
      initialValues: HOOKS_VALUES,
      access: HOOKS_ACCESS,
    },
    'test',
  );
}

/** A list keyed by a number, so a binding key's wire type can be observed. */
const INTEGER_ROWS_SCHEMA: CompiledSchema = {
  schemaId: 'react_integer_rows_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_no' },
      fields: [
        { fieldId: 'f_no', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
};

const INTEGER_ROWS_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_no', access: 'read_only' },
  { fieldId: 'f_value', access: 'read_write' },
];

describe('a candidate render', () => {
  it('assigns nothing: repeated previews leave the props identity and access version alone', () => {
    const store = open();
    const before = store.getFieldProps('f_name');
    const version = store.accessVersion();

    const first = store.preview({ access: HOOKS_ACCESS });
    const second = store.preview({ access: HOOKS_ACCESS });

    expect(second).toBe(first);
    expect(store.getFieldProps('f_name')).toBe(before);
    expect(store.accessVersion()).toBe(version);
    expect(store.getFieldProps('f_name').access).toBe('read_write');
  });

  it('shows the narrowed access without adopting it', () => {
    const store = open();
    const candidate = store.preview({ access: [{ fieldId: 'f_name', access: 'hidden' }] });

    expect(store.getCandidateFieldProps(candidate, 'f_name').access).toBe('hidden');
    expect(store.getCandidateFieldProps(candidate, 'f_name').value).toBeUndefined();
    expect(store.getFieldProps('f_name').access).toBe('read_write');

    store.commit(candidate);

    expect(store.getFieldProps('f_name').access).toBe('hidden');
    expect(store.accessVersion()).toBe(store.lastPass().accessVersion);
  });

  it('keeps the committed snapshot identity when a candidate read is discarded', () => {
    const store = open();
    const before = store.getFieldProps('f_name');
    const watched = store.getValueState('f_name');
    const candidate = store.preview({ access: [{ fieldId: 'f_name', access: 'hidden' }] });

    expect(store.getCandidateFieldProps(candidate, 'f_name').access).toBe('hidden');
    expect(store.getCandidateValueState(candidate, 'f_name').kind).toBe('withheld');

    expect(store.getFieldProps('f_name')).toBe(before);
    expect(store.getValueState('f_name')).toBe(watched);
  });

  it('keeps the committed form summary identity when a candidate read is discarded', () => {
    const store = open();
    const before = store.getFormSummary();
    expect(before.verdict).not.toBe('SUBMIT');
    const candidate = store.preview({ access: [{ fieldId: 'f_note', access: 'hidden' }] });

    expect(store.getCandidateFormSummary(candidate).verdict).toBe('SUBMIT');

    expect(store.getFormSummary()).toBe(before);
    expect(store.getFormSummary().verdict).not.toBe('SUBMIT');
  });

  it('keeps candidate warnings isolated until commit, then adopts their identity', () => {
    const store = new FormStore(
      {
        compiled: HOOKS_SCHEMA,
        initialValues: { ...HOOKS_VALUES, f_amount: '0' },
        access: HOOKS_ACCESS.map((entry) =>
          entry.fieldId === 'f_name' ? { ...entry, access: 'hidden' as const } : entry,
        ),
      },
      'test',
    );
    const committed = store.getWarnings();
    expect(committed).toEqual([]);
    const candidate = store.preview({ access: HOOKS_ACCESS });

    const previewed = store.getCandidateWarnings(candidate);
    expect(previewed.map((warning) => warning.kind === 'validate' && warning.ruleId)).toEqual([
      'r_name_warn',
    ]);
    expect(store.getWarnings()).toBe(committed);

    expect(store.commit(candidate)).toBe(true);
    expect(store.getWarnings()).toBe(previewed);
  });

  it('keeps the engine’s per-binding snapshot across a sibling write', () => {
    const store = open();
    const handle = store.handle();
    const binding = handle.getField('f_row_value', 'r3');
    expect(Object.isFrozen(binding)).toBe(true);
    expect(handle.getField('f_row_value', 'r3')).toBe(binding);

    store.setValueFor('f_row_value', 'r7')('value-edited');

    expect(handle.getField('f_row_value', 'r3')).toBe(binding);
    store.setValueFor('f_row_value', 'r3')('now-mine');
    expect(handle.getField('f_row_value', 'r3')).not.toBe(binding);
    expect(handle.getField('f_row_value', 'r3').value).toEqual({
      kind: 'value',
      value: 'now-mine',
    });
  });
});

describe('a discarded candidate', () => {
  it('leaves the submission projection and the access version byte-identical', () => {
    const store = open();
    const exported = JSON.stringify(store.exportSubmission());
    const version = store.accessVersion();

    // A render that suspends after this preview never commits it, so nothing it derived is in
    // force: the projection and the version are the committed ones.
    const candidate = store.preview({ access: [{ fieldId: 'f_name', access: 'hidden' }] });
    expect(store.getCandidateFieldProps(candidate, 'f_name').access).toBe('hidden');

    expect(JSON.stringify(store.exportSubmission())).toBe(exported);
    expect(store.accessVersion()).toBe(version);
    expect(store.getFieldProps('f_name').access).toBe('read_write');
  });

  it('does not change controlled-prop precedence until the candidate commits', () => {
    const store = open();

    // This render removes the access prop, but React discards it. The committed prop therefore
    // remains the access authority, and an imperative call must still yield to it.
    store.preview({});
    store.handle().setAccess({
      accessVersion: 9,
      defaultAccess: 'read_only',
      rules: [{ kind: 'exact', match: 'f_name', access: 'hidden' }],
    });

    expect(store.getFieldProps('f_name').access).toBe('read_write');
  });

  it('commits control ownership even when the prop spells the imperative input already in force', () => {
    const store = new FormStore({ compiled: HOOKS_SCHEMA, initialValues: HOOKS_VALUES }, 'test');
    const overlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] } as const;
    store.handle().setAccess(overlay);

    // The host takes control with the very same overlay. No evaluation input moves, but the
    // ownership fact does: a later imperative call must yield to the prop.
    store.commit(store.preview({ overlay }));
    store.handle().setAccess({
      accessVersion: 2,
      defaultAccess: 'read_only',
      rules: [{ kind: 'exact', match: 'f_name', access: 'hidden' }],
    });

    expect(store.getFieldProps('f_name').access).toBe('read_write');
  });

  it('gives one binding a stable signature until its props are replaced', () => {
    const store = open();
    const before = store.getFieldProps('f_name');
    store.setValueFor('f_note')('an unrelated write');
    expect(store.getFieldProps('f_name').signature).toBe(before.signature);
    store.setValueFor('f_name')('Ada Lovelace');
    expect(store.getFieldProps('f_name').signature).not.toBe(before.signature);
  });
});

describe('a candidate read of rows', () => {
  it('mints no row identity, so an abandoned render leaves nothing behind', () => {
    const store = open();
    const committed = store.getArrayView('f_rows');
    const retained = store.retainedBindings().rowRefs;
    expect(retained).toBe(committed.rows.length);

    // A render that narrows access and is then discarded: its rows carry an identity derived from
    // the address they hold, and not one handle is minted for it.
    const candidate = store.preview({ access: [{ fieldId: 'f_rows', access: 'read_only' }] });
    const previewed = store.getCandidateArrayView(candidate, 'f_rows');
    expect(previewed.rows.map((row) => row.rowKey)).toEqual(
      committed.rows.map((row) => row.rowKey),
    );
    expect(store.retainedBindings().rowRefs).toBe(retained);
    // The committed rows still publish the identities they already had.
    expect(store.getArrayView('f_rows')).toBe(committed);
  });

  it('keeps a control’s identity when a candidate’s newly addressable row is later renamed', () => {
    const store = new FormStore(
      {
        compiled: HOOKS_SCHEMA,
        initialValues: HOOKS_VALUES,
        access: HOOKS_ACCESS.map((entry) =>
          entry.fieldId === 'f_row_key' ? { ...entry, access: 'masked' as const } : entry,
        ),
      },
      'test',
    );
    expect(store.getArrayView('f_rows').rows).toEqual([]);
    const access = HOOKS_ACCESS.map((entry) =>
      entry.fieldId === 'f_row_key' ? { ...entry, access: 'read_write' as const } : entry,
    );

    const candidate = store.preview({ access });
    expect(store.getCandidateArrayView(candidate, 'f_rows').rows).not.toEqual([]);
    expect(store.getCandidateFieldProps(candidate, 'f_row_value', 'r0').value).toBe('value-0');
    expect(store.retainedBindings().rowRefs).toBe(0);
    expect(store.commit(candidate)).toBe(true);
    store.publish();

    // The committed list mints the identity its candidate could not. The control must pick up that
    // same lifetime now, rather than retaining its address fallback until the first key edit.
    expect(store.getArrayView('f_rows').rows).not.toEqual([]);
    const mounted = store.getFieldProps('f_row_value', 'r0');
    store.setValueFor('f_row_key', 'r0')('renamed');
    expect(store.getFieldProps('f_row_value', 'renamed').renderKey).toBe(mounted.renderKey);
  });
});

describe('owned snapshots', () => {
  it('deep-freezes each derived failure, not only the array that carries it', () => {
    const store = open();
    const field = store.getFieldProps('f_note');
    const [error] = field.errors;
    if (error === undefined) throw new Error('the required failure was not derived');

    expect(Object.isFrozen(field)).toBe(true);
    expect(Object.isFrozen(field.errors)).toBe(true);
    expect(Object.isFrozen(error)).toBe(true);
    expect(Reflect.set(error, 'blocking', false)).toBe(false);
  });
});

describe('row bindings', () => {
  it('keys a binding by the row’s wire-typed identity', () => {
    const store = open();
    store.setValueFor('f_row_value', 'r1')('one');
    store.setValueFor('f_row_value', 'r2')('two');

    const dirty = store.getFormSummary().dirtyFields;
    expect(dirty).toContain('f_row_value@string:r1');
    expect(dirty).toContain('f_row_value@string:r2');
    // The text row "r1" and the text row "r2" are two bindings, never one.
    expect(store.getFieldProps('f_row_value', 'r1').value).toBe('one');
    expect(store.getFieldProps('f_row_value', 'r2').value).toBe('two');
  });

  it('keeps an integer row key apart from its text spelling', () => {
    // `[IDENT-4.1.3]`: a binding key carries the row key's wire type. An array keyed by a number
    // therefore addresses `1`, and `"1"` names no row at all rather than collapsing onto it —
    // the spelling that would share a cache entry, a baseline and a summary key with it.
    const store = new FormStore(
      {
        compiled: INTEGER_ROWS_SCHEMA,
        initialValues: {
          f_rows: [
            { f_no: 1, f_value: 'one' },
            { f_no: 2, f_value: 'two' },
          ],
        },
        access: INTEGER_ROWS_ACCESS,
      },
      'test',
    );

    expect(store.getFieldProps('f_value', 1).bindingKey).toBe('f_value@number:1');
    expect(store.getFieldProps('f_value', 1).value).toBe('one');
    expect(() => store.getFieldProps('f_value', '1')).toThrow(/no row 1/);

    store.setValueFor('f_value', 1)('edited');

    expect(store.getFieldProps('f_value', 1).dirty).toBe(true);
    expect(store.getFieldProps('f_value', 2).dirty).toBe(false);
    expect(store.getFormSummary().dirtyFields).toEqual([
      'f_rows',
      'f_rows@number:1',
      'f_value@number:1',
    ]);
  });

  it('refuses a row key the array does not address', () => {
    const store = open();

    expect(() => store.getFieldProps('f_row_value', 'r99')).toThrow(/r99/);
    expect(() => store.getFieldProps('f_name', 'r1')).toThrow(/holds no rows/);
  });

  it('marks only the blurred row touched', () => {
    const store = open();
    store.setValueFor('f_row_value', 'r3')('edited');
    const pass = store.lastPass();
    store.blurFor('f_row_value', 'r3')();
    store.blurFor('f_row_key', 'r4')();

    // A blur evaluates nothing: the engine's last pass is the write's, unchanged.
    expect(store.lastPass()).toBe(pass);

    // `f_row_key` is read_only, so its blur is a no-op: the user could not use the control.
    expect(store.getFormSummary().touchedFields).toEqual(['f_row_value@string:r3']);
  });

  it('omits a touched binding from the visible summary when access hides it', () => {
    const store = open();
    store.blurFor('f_name')();
    expect(store.getFormSummary().touchedFields).toEqual(['f_name']);

    store.configure({
      access: HOOKS_ACCESS.map((entry) =>
        entry.fieldId === 'f_name' ? { fieldId: 'f_name', access: 'hidden' } : entry,
      ),
    });

    expect(store.getFormSummary().touchedFields).toEqual([]);
  });
});
