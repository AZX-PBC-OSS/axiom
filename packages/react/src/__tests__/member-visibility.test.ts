import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

/**
 * a `hidden` field is not delivered at all. `f_member` is declared inside
 * the `f_record` record, so it is delivered only through that container's value — and the
 * binding exposes a member as a bindable field (`useField('f_member')` reads and writes
 * through the container). A host that binds a member control and hides the record therefore
 * learns from `visible` whether the control is on the screen at all.
 */
const RECORD_HIDDEN: readonly AccessEntry[] = [
  ...ACCESS.filter((entry) => entry.fieldId !== 'f_member' && entry.fieldId !== 'f_record'),
  { fieldId: 'f_record', access: 'hidden' },
];

function open(access: readonly AccessEntry[]): FormStore {
  return new FormStore({ compiled: SCHEMA, initialValues: INITIAL_VALUES, access }, 'test');
}

describe('a member of a hidden record', () => {
  it('is not on the screen, because nothing about it is delivered', () => {
    const store = open(RECORD_HIDDEN);

    // The container is not delivered, so reading the member through it is refused.
    expect(store.getFieldProps('f_record').visible).toBe(false);
    expect(store.getFieldProps('f_record').value).toBeUndefined();

    const member = store.getFieldProps('f_member');
    expect(member.value).toBeUndefined();
    // A control bound to the member must not be rendered: the record that holds it is
    // hidden, so the member is not on the screen.
    expect(member.visible).toBe(false);
  });

  it('keeps a member of a visible record on the screen', () => {
    const store = open(ACCESS);

    // The guard the repair must not overshoot: only a hidden ancestor hides, and a readable
    // record's member stays visible and delivered.
    expect(store.getFieldProps('f_member').visible).toBe(true);
    expect(store.getFieldProps('f_member').value).toBe('member-one');
  });

  it('hides a hidden scalar member inside a visible record while keeping visible siblings', () => {
    const store = open([
      ...ACCESS.filter((entry) => entry.fieldId !== 'f_member' && entry.fieldId !== 'f_extra'),
      { fieldId: 'f_member', access: 'hidden' },
      { fieldId: 'f_extra', access: 'read_write' },
    ]);

    expect(store.getFieldProps('f_record').visible).toBe(true);
    expect(store.getFieldProps('f_member').visible).toBe(false);
    expect(store.getFieldProps('f_member').value).toBeUndefined();
    expect(store.getFieldProps('f_extra').visible).toBe(true);
  });

  it('reflects per-row hidden access on repeating row member bindings', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: {
          ...INITIAL_VALUES,
          f_rows: [
            { f_row_key: 'row_1', f_row_value: 'visible-row' },
            { f_row_key: 'row_2', f_row_value: 'hidden-row-secret' },
          ],
        },
        access: [
          ...ACCESS,
          { fieldId: 'f_row_key', access: 'read_write' },
          { fieldId: 'f_row_value', access: 'read_write' },
          { fieldId: 'f_row_value', rowKey: 'row_2', access: 'hidden' },
        ],
      },
      'test',
    );

    const visibleRow = store.getFieldProps('f_row_value', 'row_1');
    const hiddenRow = store.getFieldProps('f_row_value', 'row_2');

    expect(visibleRow.visible).toBe(true);
    expect(visibleRow.value).toBe('visible-row');

    expect(hiddenRow.visible).toBe(false);
    expect(hiddenRow.access).toBe('hidden');
    expect(hiddenRow.value).toBeUndefined();
  });
});

describe('per-row hidden failures stay consistent across verdict and summary', () => {
  const VALIDATE_KEY_IS_FIRST: CompiledRule = {
    ruleId: 'r_first_visit_only',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_row_value',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.first_visit_only',
    // Reads the readable natural key so the rule decides on the row whose value is hidden.
    expr: {
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'path', path: '$it.f_row_key' },
        { kind: 'literal', domain: 'string', value: 'row_1' },
      ],
    },
  };

  const VALIDATED_SCHEMA: CompiledSchema = {
    ...SCHEMA,
    rules: [...(SCHEMA.rules ?? []), VALIDATE_KEY_IS_FIRST],
  };

  const ROW_ACCESS: readonly AccessEntry[] = [
    ...ACCESS,
    { fieldId: 'f_row_key', access: 'read_write' },
    { fieldId: 'f_row_value', access: 'read_write' },
  ];

  const ROW_VALUES = {
    f_a: '2',
    f_b: '3',
    f_required: 'present',
    f_rows: [
      { f_row_key: 'row_1', f_row_value: 'ok' },
      { f_row_key: 'row_2', f_row_value: 'bad' },
    ],
  };

  function openValidated(access: readonly AccessEntry[]): FormStore {
    return new FormStore({ compiled: VALIDATED_SCHEMA, initialValues: ROW_VALUES, access }, 'test');
  }

  it('blocks submission and reports the error while the failing row is readable', () => {
    const summary = openValidated(ROW_ACCESS).getFormSummary();
    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.isValid).toBe(false);
    expect(summary.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_first_visit_only',
        fieldId: 'f_row_value',
        rowKey: 'row_2',
        messageKey: 'validate.first_visit_only',
      },
    ]);
    expect(summary.errors.map((error) => error.kind)).toEqual(['validate']);
  });

  it('submits cleanly with no blocker or error when only the failing row is hidden', () => {
    const summary = openValidated([
      ...ROW_ACCESS,
      { fieldId: 'f_row_value', rowKey: 'row_2', access: 'hidden' },
    ]).getFormSummary();
    expect(summary.verdict).toBe('SUBMIT');
    expect(summary.isValid).toBe(true);
    expect(summary.blockers).toEqual([]);
    expect(summary.errors).toEqual([]);
  });
});
