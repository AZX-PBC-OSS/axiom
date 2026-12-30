// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  errorKey,
  seededIdFactory,
  useField,
  useFieldArray,
  useForm,
} from '@azx-pbc/axiom-react';
import type { FieldArray, FieldProps, FormHandle, RowRef } from '@azx-pbc/axiom-react';
import { FormStore } from '../form-store.js';

afterEach(cleanup);

/**
 * A row's failure belongs to the row, not to its position, and its identity belongs to the row,
 * not to its key.
 *
 * A repeating record is keyed by its natural identity, so a reorder changes the order of the
 * list and not the rows. A rule that failed on `r0` must keep naming `r0` after it moves, and
 * a row that arrives at a removed row's index must start from its own value rather than inherit
 * the failure of the row that used to sit there. Editing that natural key in place is the same
 * question one level deeper: the committed address moves on every keystroke, while the row and
 * the controls inside it must stay mounted, keep what the user typed, and keep the writers a
 * handler captured.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_row_identity_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_flag', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_row_ok',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_row_value',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row_ok',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: '$it.f_row_value' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
    {
      // A rule of its own, on a member of its own, so a case that needs a second failure to
      // reason about does not restate what `r_row_ok` says about `f_row_value`.
      ruleId: 'r_row_flag',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_row_flag',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row_flag',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: '$it.f_row_flag' },
          // The value is the flag's operand, so a row whose value the host clears is a row whose
          // rule no longer has an answer to judge the flag against.
          {
            kind: 'coalesce',
            args: [
              { kind: 'path', path: '$it.f_row_value' },
              { kind: 'literal', domain: 'string', value: 'unset' },
            ],
          },
        ],
      },
    },
  ],
};

const ACCESS = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
  { fieldId: 'f_row_flag', access: 'read_write' },
] as const;

const INITIAL: Readonly<Record<string, WireValue>> = {
  f_rows: [
    { f_row_key: 'r0', f_row_value: 'bad', f_row_flag: 'no' },
    { f_row_key: 'r1', f_row_value: 'ok', f_row_flag: 'ok' },
    { f_row_key: 'r2', f_row_value: 'also-bad', f_row_flag: 'also-bad' },
  ],
};

/** The imperative handle, captured beside the tree the way a host's own shell holds it. */
function HandleReader({ log }: { readonly log: Log }): ReactElement {
  log.handles.set('current', useForm());
  return <span />;
}

interface Log {
  readonly fields: Map<string, FieldProps>;
  /** The rendered props of each control, by the mounted lifetime the control's `key` uses. */
  readonly byRender: Map<string, FieldProps>;
  /** The serial each control was given when it mounted; a remount replaces it. */
  readonly serials: Map<string, number>;
  /** The counter those serials are drawn from, so a mount is counted rather than guessed. */
  readonly seq: Map<string, number>;
  readonly lists: Map<string, FieldArray>;
  /** The one entry the provider's `useForm()` handed back, beside the tree that read it. */
  readonly handles: Map<string, FormHandle>;
}

function createLog(): Log {
  return {
    fields: new Map(),
    byRender: new Map(),
    serials: new Map(),
    seq: new Map(),
    lists: new Map(),
    handles: new Map(),
  };
}

/** One control of one row, recording the facts a remount would change. */
function RowReader({
  fieldId,
  rowKey,
  log,
}: {
  readonly fieldId: string;
  readonly rowKey: string | number;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  const [serial] = useState(() => {
    const next = (log.seq.get('mounts') ?? 0) + 1;
    log.seq.set('mounts', next);
    return next;
  });
  log.fields.set(field.bindingKey, field);
  log.byRender.set(`${fieldId}\u0000${field.renderKey}`, field);
  log.serials.set(`${fieldId}\u0000${field.renderKey}`, serial);
  return <span data-testid={field.bindingKey} />;
}

/** The rows of one array, keyed by the identity that survives an in-place edit of their keys. */
function Rows({
  log,
  fieldId = 'f_rows',
  keyFieldId = 'f_row_key',
  valueFieldId = 'f_row_value',
  flagFieldId,
}: {
  readonly log: Log;
  readonly fieldId?: string;
  readonly keyFieldId?: string;
  readonly valueFieldId?: string;
  /** A second member the fixture's own rules read, rendered only when the schema declares one. */
  readonly flagFieldId?: string;
}): ReactElement {
  const list = useFieldArray(fieldId);
  log.lists.set('current', list);
  return (
    <ul>
      {list.rows.map((row) => (
        <li key={row.renderKey} data-render-key={row.renderKey}>
          <RowReader fieldId={keyFieldId} rowKey={row.rowKey} log={log} />
          <RowReader fieldId={valueFieldId} rowKey={row.rowKey} log={log} />
          {flagFieldId === undefined ? null : (
            <RowReader fieldId={flagFieldId} rowKey={row.rowKey} log={log} />
          )}
        </li>
      ))}
    </ul>
  );
}

function mount(values: Readonly<Record<string, WireValue>> = INITIAL): Log {
  const log = createLog();
  render(
    <FormProvider compiled={SCHEMA} initialValues={values} access={ACCESS}>
      <HandleReader log={log} />
      <Rows log={log} flagFieldId="f_row_flag" />
    </FormProvider>,
  );
  return log;
}

function handleOf(log: Log): FormHandle {
  const handle = log.handles.get('current');
  if (handle === undefined) throw new Error('the form handle was never captured');
  return handle;
}

function listOf(log: Log): FieldArray {
  const list = log.lists.get('current');
  if (list === undefined) throw new Error('the array never rendered');
  return list;
}

function rowOf(log: Log, rowKey: string | number): FieldProps {
  const field = log.fields.get(`f_row_value@string:${String(rowKey)}`);
  if (field === undefined) throw new Error(`row ${String(rowKey)} never rendered`);
  return field;
}

/** The control this render paints for one field at one row, by the address it was rendered at. */
function controlOf(log: Log, fieldId: string, rowKey: string | number): FieldProps {
  const token = typeof rowKey === 'number' ? 'number' : 'string';
  const field = log.fields.get(`${fieldId}@${token}:${String(rowKey)}`);
  if (field === undefined) throw new Error(`${fieldId} of row ${String(rowKey)} never rendered`);
  return field;
}

/** The serial the control was given when it mounted; a remount replaces it. */
function serialOf(log: Log, field: FieldProps): number | undefined {
  return log.serials.get(`${field.fieldId}\u0000${field.renderKey}`);
}

function rowRef(log: Log, rowKey: string | number): RowRef {
  const row = listOf(log).rows.find((entry) => entry.rowKey === rowKey);
  if (row === undefined) throw new Error(`row ${String(rowKey)} is not in the list`);
  return row;
}

function failing(log: Log): readonly string[] {
  return listOf(log)
    .rows.map((row) => rowOf(log, String(row.rowKey)))
    .filter((field) => field.invalid)
    .map((field) => String(field.rowKey))
    .sort();
}

/** Rewrites one row's natural key the way a text control does: one write per keystroke. */
function rename(log: Log, from: string, to: string): void {
  const control = controlOf(log, 'f_row_key', from);
  for (const text of keystrokes(to)) {
    act(() => {
      control.setValue(text);
    });
  }
}

/** Every prefix of a key, which is what a user's keystrokes commit. */
function keystrokes(text: string): readonly string[] {
  return text.split('').map((_, index) => text.slice(0, index + 1));
}

describe('a row-scoped failure across a reorder', () => {
  it('keeps each failure on the row it names, never on the index that row left', () => {
    const log = mount();
    expect(failing(log)).toEqual(['r0', 'r2']);
    expect(rowOf(log, 'r1').errors).toEqual([]);

    act(() => {
      listOf(log).move(0, 2);
    });
    // The ordered identities move; the failures move with them.
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r1', 'r2', 'r0']);
    expect(failing(log)).toEqual(['r0', 'r2']);
    expect(rowOf(log, 'r1').errors).toEqual([]);

    act(() => {
      listOf(log).moveRow('r0', 0);
    });
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r0', 'r1', 'r2']);
    expect(failing(log)).toEqual(['r0', 'r2']);
    expect(rowOf(log, 'r0').errors.map((error) => error.kind)).toEqual(['validate']);
    expect(rowOf(log, 'r1').errors).toEqual([]);
  });

  it('does not hand a removed row’s failure to the row that takes its index', () => {
    const log = mount();

    act(() => {
      listOf(log).remove('r0');
    });
    // `r1` moved into index 0 and kept its own (passing) state; `r2` keeps its failure.
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r1', 'r2']);
    expect(rowOf(log, 'r1').errors).toEqual([]);
    expect(rowOf(log, 'r2').errors.map((error) => error.kind)).toEqual(['validate']);
    expect(failing(log)).toEqual(['r2']);
  });

  it('starts an appended row from its own value and keys it afresh', () => {
    const log = mount();

    act(() => {
      listOf(log).append({ f_row_key: 'r3', f_row_value: 'ok' });
    });
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r0', 'r1', 'r2', 'r3']);
    expect(rowOf(log, 'r3').errors).toEqual([]);

    act(() => {
      listOf(log).append({ f_row_key: 'r4', f_row_value: 'bad' });
    });
    // Only the row whose own value fails carries the failure.
    expect(failing(log)).toEqual(['r0', 'r2', 'r4']);
    expect(rowOf(log, 'r3').errors).toEqual([]);
    expect(rowOf(log, 'r4').errors.map((error) => error.kind)).toEqual(['validate']);
  });

  it('gives a row that reuses a removed row’s key its own state, not the removed row’s', () => {
    const log = mount();

    // `r1` passes, and its key is retired with the row.
    act(() => {
      listOf(log).remove('r1');
    });
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r0', 'r2']);

    act(() => {
      listOf(log).append({ f_row_key: 'r1', f_row_value: 'bad' });
    });
    // The same key names a new row, and that row's own value fails.
    expect(rowOf(log, 'r1').errors.map((error) => error.kind)).toEqual(['validate']);
    expect(rowOf(log, 'r1').dirty).toBe(true);
    expect(failing(log)).toEqual(['r0', 'r1', 'r2']);
  });
});

describe('a row-scoped identity across an in-place key edit', () => {
  it('keeps the row, its controls and its writers mounted while the address moves', () => {
    const log = mount();
    const rowBefore = rowRef(log, 'r0');
    const valueBefore = controlOf(log, 'f_row_value', 'r0');
    const serial = serialOf(log, valueBefore);
    const listBefore = listOf(log).rows;

    rename(log, 'r0', 'renamed');

    const rowAfter = rowRef(log, 'renamed');
    // The row is the same mounted row: the identity a host keys it with does not move.
    expect(rowAfter.renderKey).toBe(rowBefore.renderKey);
    expect(listOf(log).rows.map((row) => row.renderKey)).toEqual(
      listBefore.map((row) => row.renderKey),
    );
    // What it publishes tracks the committed address, which did move.
    expect(rowAfter).not.toBe(rowBefore);
    expect(rowAfter.rowKey).toBe('renamed');
    expect(rowAfter.bindingKey).toBe('f_rows@string:renamed');
    expect(rowAfter.rowName).toBe('renamed');

    const valueAfter = controlOf(log, 'f_row_value', 'renamed');
    expect(valueAfter.renderKey).toBe(valueBefore.renderKey);
    expect(valueAfter.setValue).toBe(valueBefore.setValue);
    expect(serialOf(log, valueAfter)).toBe(serial);
    expect(valueAfter.bindingKey).toBe('f_row_value@string:renamed');
    expect(valueAfter.a11y.controlId).not.toBe(valueBefore.a11y.controlId);
    expect(valueAfter.a11y.controlId).toContain('f_row_value%40string%3Arenamed');
    expect(valueAfter.dirty).toBe(valueBefore.dirty);
    expect(Object.isFrozen(rowAfter)).toBe(true);
  });

  it('accepts back-to-back synchronous writes to a captured writer', () => {
    const log = mount();
    const value = controlOf(log, 'f_row_value', 'r0');
    const renamed = controlOf(log, 'f_row_value', 'r1');
    const key = controlOf(log, 'f_row_key', 'r1');

    // The same captured callbacks a handler holds across the commit, from one call stack.
    expect(() => {
      act(() => {
        value.setValue('one');
        key.setValue('s');
        key.setValue('st');
        key.setValue('still-here');
        renamed.setValue('two');
      });
    }).not.toThrow();

    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r0', 'still-here', 'r2']);
    expect(rowOf(log, 'still-here').value).toBe('two');
    expect(rowOf(log, 'r0').value).toBe('one');
  });

  it('keeps a captured non-throwing writer live at the renamed row', () => {
    const log = mount();
    const before = controlOf(log, 'f_row_value', 'r1');
    const attempt = before.trySetValue;
    if (attempt === undefined) throw new Error('the published writer was not present');

    act(() => {
      controlOf(log, 'f_row_key', 'r1').setValue('renamed');
    });

    const moved = controlOf(log, 'f_row_value', 'renamed');
    expect(moved.trySetValue).toBe(attempt);
    act(() => {
      expect(attempt('after-rename').outcome).toBe('committed');
    });
    expect(rowOf(log, 'renamed').value).toBe('after-rename');
  });

  it('keeps an untouched sibling’s visit, paint and provenance across the rename', () => {
    const log = mount();
    act(() => {
      controlOf(log, 'f_row_value', 'r0').onBlur();
      controlOf(log, 'f_row_value', 'r1').onBlur();
    });
    // `r0` fails its own value and is visited, so its failure is painted.
    expect(rowOf(log, 'r0').showError).toBe(true);
    const sibling = rowOf(log, 'r1');
    expect(sibling.touched).toBe(true);

    rename(log, 'r0', 'a');

    const renamed = rowOf(log, 'a');
    expect(renamed.touched).toBe(true);
    expect(renamed.showError).toBe(true);
    // The *value* never moved, so the row it belongs to is still clean: rewriting the key is not
    // an edit of the value the baseline compares against.
    expect(renamed.dirty).toBe(false);
    expect(controlOf(log, 'f_row_key', 'a').dirty).toBe(true);
    // The untouched sibling's props object was not even replaced by another row's rename.
    const after = rowOf(log, 'r1');
    expect(after).toBe(sibling);
    expect(after.touched).toBe(true);
    expect(after.dirty).toBe(false);
    expect(after.showError).toBe(false);
  });

  it('carries a painted failure to the address its row moved to', () => {
    const log = mount();
    // `r0` disagrees with its own value, and visiting the flag paints that disagreement.
    act(() => {
      controlOf(log, 'f_row_flag', 'r0').onBlur();
    });
    expect(controlOf(log, 'f_row_flag', 'r0').showError).toBe(true);

    act(() => {
      // The host clears the value the rule compares the flag against, so the rule is undecided
      // again: `touched` alone would hide the sentence the user has already read.
      handleOf(log).batch([
        { kind: 'null', ref: { fieldId: 'f_row_value', rowKey: 'r0' }, origin: 'system' },
      ]);
    });
    expect(controlOf(log, 'f_row_flag', 'r0').showError).toBe(true);

    rename(log, 'r0', 'renamed');
    // The paint is the row's own, so the address it is published under moves with the row.
    expect(controlOf(log, 'f_row_flag', 'renamed').showError).toBe(true);
  });

  it('keeps a sticky-revealed required failure revealed with the same errorKey across a rename', () => {
    const schema: CompiledSchema = {
      schemaId: 'react_row_identity_sticky_required',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_note_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          messageKey: 'm.required',
        },
      ],
    };
    const access = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_row_key', access: 'read_write' },
      { fieldId: 'f_note', access: 'read_write' },
    ] as const;
    const log = createLog();
    function NoteRows(): ReactElement {
      const list = useFieldArray('f_rows');
      log.lists.set('f_rows', list);
      return (
        <div>
          {list.rows.map((row) => (
            <div key={row.renderKey}>
              <RowReader fieldId="f_row_key" rowKey={row.rowKey} log={log} />
              <RowReader fieldId="f_note" rowKey={row.rowKey} log={log} />
            </div>
          ))}
        </div>
      );
    }
    const page = (showErrors: 'touched' | 'submit'): ReactElement => (
      <FormProvider
        compiled={schema}
        initialValues={{ f_rows: [{ f_row_key: 'r0', f_note: null }] }}
        access={access}
        showErrors={showErrors}
      >
        <HandleReader log={log} />
        <NoteRows />
      </FormProvider>
    );
    const view = render(page('touched'));

    act(() => {
      controlOf(log, 'f_note', 'r0').onBlur();
    });
    const beforeField = controlOf(log, 'f_note', 'r0');
    expect(beforeField.showError).toBe(true);
    const [beforeError] = beforeField.errors;
    if (beforeError === undefined) throw new Error('expected required error before rename');

    // Switch to submit policy without submitting so only sticky-revealed failures stay painted.
    view.rerender(page('submit'));
    expect(controlOf(log, 'f_note', 'r0').showError).toBe(true);

    act(() => {
      controlOf(log, 'f_row_key', 'r0').setValue('renamed');
    });

    const afterField = controlOf(log, 'f_note', 'renamed');
    expect(afterField.showError).toBe(true);
    const [afterError] = afterField.errors;
    if (afterError === undefined) throw new Error('expected required error after rename');
    expect(errorKey(afterError)).toBe(errorKey(beforeError));
  });

  it('carries one user write chain through a rename and reports its provenance at the new key', () => {
    const log = mount();
    const value = controlOf(log, 'f_row_value', 'r1');
    act(() => {
      value.setValue('edited');
    });
    rename(log, 'r1', 'kept');

    const moved = rowOf(log, 'kept');
    expect(moved.value).toBe('edited');
    expect(moved.dirty).toBe(true);
    expect(moved.touched).toBe(true);
    expect(moved.bindingKey).toBe('f_row_value@string:kept');
    // The address the write left names no row any more, so nothing may be published under it.
    expect(listOf(log).rows.map((row) => row.bindingKey)).not.toContain('f_rows@string:r1');
  });
});

describe('a compound batch', () => {
  it('carries a member write issued before the rename that follows it in one batch', () => {
    const log = mount();
    const before = rowRef(log, 'r0');

    act(() => {
      handleOf(log).batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'r0' },
          value: 'mine',
          origin: 'user',
        },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'r0' },
          value: 'renamed',
          origin: 'user',
        },
      ]);
    });

    // The write was issued against `r0`; the batch then moved that row to `renamed`. The visit and
    // the provenance belong to the row that moved, not to the address it left.
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['renamed', 'r1', 'r2']);
    const moved = rowOf(log, 'renamed');
    expect(moved.value).toBe('mine');
    expect(moved.dirty).toBe(true);
    expect(moved.touched).toBe(true);
    expect(rowRef(log, 'renamed').renderKey).toBe(before.renderKey);
    const touched = handleOf(log).getState().touchedFields;
    expect(touched).toContain('f_row_value@string:renamed');
    expect(touched).not.toContain('f_row_value@string:r0');
  });

  it('carries a member write issued after the rename that precedes it in one batch', () => {
    const log = mount();
    const before = rowRef(log, 'r0');

    act(() => {
      handleOf(log).batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'r0' },
          value: 'renamed',
          origin: 'user',
        },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'renamed' },
          value: 'mine',
          origin: 'user',
        },
      ]);
    });

    const moved = rowOf(log, 'renamed');
    expect(moved.value).toBe('mine');
    expect(moved.dirty).toBe(true);
    expect(moved.touched).toBe(true);
    expect(rowRef(log, 'renamed').renderKey).toBe(before.renderKey);
    expect(handleOf(log).getState().touchedFields).toContain('f_row_value@string:renamed');
  });

  it('does not invent a visit for a no-op member write after a rename', () => {
    const log = mount();

    act(() => {
      handleOf(log).batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'r1' },
          value: 'renamed',
          origin: 'user',
        },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'renamed' },
          value: 'ok',
          origin: 'user',
        },
      ]);
    });

    expect(rowOf(log, 'renamed').value).toBe('ok');
    expect(rowOf(log, 'renamed').touched).toBe(false);
    expect(handleOf(log).getState().touchedFields).not.toContain('f_row_value@string:renamed');
  });

  it('marks a member write to a row appended earlier in the same batch', () => {
    const log = mount();

    act(() => {
      handleOf(log).batch([
        {
          kind: 'append',
          fieldId: 'f_rows',
          value: { f_row_key: 'fresh', f_row_value: 'opening' },
          origin: 'user',
        },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'fresh' },
          value: 'mine',
          origin: 'user',
        },
      ]);
    });

    expect(rowOf(log, 'fresh').value).toBe('mine');
    expect(rowOf(log, 'fresh').touched).toBe(true);
    expect(handleOf(log).getState().touchedFields).toContain('f_row_value@string:fresh');
  });

  it('marks a member write to an assigned row inserted earlier in the same change set', () => {
    const assignedSchema: CompiledSchema = {
      schemaId: 'react_row_identity_assigned_insert',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
        },
      ],
      rules: [],
    };
    const store = new FormStore(
      {
        compiled: assignedSchema,
        initialValues: { f_rows: [{ f_qty: 1 }, { f_qty: 2 }] },
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_qty', access: 'read_write' },
        ],
        idFactory: seededIdFactory('test'),
      },
      'test',
    );
    // Insert mints the third id from the seeded factory so the same change set can write to it.
    const proposal = store.handle().propose([
      { kind: 'insert', fieldId: 'f_rows', index: 0, value: { f_qty: 5 }, origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'test_3' }, value: 7, origin: 'user' },
    ]);
    expect(proposal.outcome).toBe('proposed');
    if (proposal.outcome !== 'proposed') return;
    const applied = store.handle().applyProposal(proposal);
    expect(applied.outcome).toBe('committed');
    expect(store.getFieldProps('f_qty', 'test_3').value).toBe(7);
    expect(store.getFieldProps('f_qty', 'test_3').touched).toBe(true);
    expect(store.handle().getState().touchedFields).toContain('f_qty@string:test_3');
  });

  it('marks a member write to a row a container replacement introduced earlier in the batch', () => {
    const log = mount();

    act(() => {
      handleOf(log).batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_rows' },
          value: [
            { f_row_key: 'r0', f_row_value: 'bad' },
            { f_row_key: 'r1', f_row_value: 'ok' },
            { f_row_key: 'r2', f_row_value: 'also-bad' },
            { f_row_key: 'fresh', f_row_value: 'opening' },
          ],
          origin: 'user',
        },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'fresh' },
          value: 'mine',
          origin: 'user',
        },
      ]);
    });

    expect(rowOf(log, 'fresh').value).toBe('mine');
    expect(rowOf(log, 'fresh').touched).toBe(true);
    expect(handleOf(log).getState().touchedFields).toContain('f_row_value@string:fresh');
  });

  it('migrates a chain of renames once, to the final address', () => {
    const log = mount();
    const rowBefore = rowRef(log, 'r0');
    const control = controlOf(log, 'f_row_value', 'r0');

    act(() => {
      control.setValue('mine');
      listOf(log).insert(3, { f_row_key: 'spare', f_row_value: 'ok' });
    });
    const listed = listOf(log).rows.map((row) => String(row.rowKey));
    expect(listed).toEqual(['r0', 'r1', 'r2', 'spare']);

    act(() => {
      // One batch: `r0 -> b -> c`, so the row's identity moves once and no intermediate
      // address is ever published.
      handleOf(log).batch([
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r0' }, value: 'b', origin: 'user' },
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'b' }, value: 'c', origin: 'user' },
      ]);
    });
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['c', 'r1', 'r2', 'spare']);
    expect(rowRef(log, 'c').renderKey).toBe(rowBefore.renderKey);
    expect(rowOf(log, 'c').value).toBe('mine');
    expect(rowOf(log, 'c').touched).toBe(true);
  });

  it('treats a round trip as no rename at all', () => {
    const log = mount();
    const rowBefore = rowRef(log, 'r0');
    const value = controlOf(log, 'f_row_value', 'r0');
    act(() => {
      value.setValue('mine');
    });
    const serial = serialOf(log, value);

    act(() => {
      handleOf(log).batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'r0' },
          value: 'away',
          origin: 'user',
        },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'away' },
          value: 'r0',
          origin: 'user',
        },
      ]);
    });

    expect(rowRef(log, 'r0').renderKey).toBe(rowBefore.renderKey);
    expect(serialOf(log, controlOf(log, 'f_row_value', 'r0'))).toBe(serial);
    expect(rowOf(log, 'r0').value).toBe('mine');
    expect(rowOf(log, 'r0').dirty).toBe(true);
  });

  it('swaps three rows in one batch without handing one row another’s state', () => {
    const log = mount();
    const identities = new Map(listOf(log).rows.map((row) => [String(row.rowKey), row.renderKey]));
    act(() => {
      // Three distinct values so each row's state is identifiable afterwards.
      controlOf(log, 'f_row_value', 'r0').setValue('zero');
      controlOf(log, 'f_row_value', 'r1').setValue('one');
      controlOf(log, 'f_row_value', 'r2').setValue('two');
    });

    const handle = handleOf(log);
    act(() => {
      handle.batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'r0' },
          value: 'tmp',
          origin: 'user',
        },
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r1' }, value: 'r0', origin: 'user' },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'tmp' },
          value: 'r1',
          origin: 'user',
        },
      ]);
    });

    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r1', 'r0', 'r2']);
    expect(rowRef(log, 'r1').renderKey).toBe(identities.get('r0'));
    expect(rowRef(log, 'r0').renderKey).toBe(identities.get('r1'));
    expect(rowOf(log, 'r1').value).toBe('zero');
    expect(rowOf(log, 'r0').value).toBe('one');
    expect(rowOf(log, 'r2').value).toBe('two');
  });

  it('reuses a removed row’s key for a renamed row without lending it that row’s state', () => {
    const log = mount();
    const identities = new Map(listOf(log).rows.map((row) => [String(row.rowKey), row.renderKey]));
    act(() => {
      // The row being removed holds a state of its own, so reusing its key is visibly not a
      // re-use of its history.
      controlOf(log, 'f_row_value', 'r2').setValue('two');
    });
    const handle = handleOf(log);
    act(() => {
      handle.batch([
        { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r2', origin: 'user' },
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r0' }, value: 'r2', origin: 'user' },
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r1' }, value: 'r0', origin: 'user' },
      ]);
    });

    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r2', 'r0']);
    // Retirement runs before migration, so the row that moved into `r2` takes the identity of the
    // row that moved, not the identity the removed row left behind.
    expect(rowRef(log, 'r2').renderKey).toBe(identities.get('r0'));
    expect(rowRef(log, 'r0').renderKey).toBe(identities.get('r1'));
    expect(rowOf(log, 'r2').value).toBe('bad');
    expect(rowOf(log, 'r2').dirty).toBe(false);
    expect(rowOf(log, 'r0').value).toBe('ok');
  });

  it('reads a post-rename write’s before value from its row, not the key’s prior occupant', () => {
    const log = mount();

    act(() => {
      handleOf(log).batch([
        { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r2', origin: 'user' },
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r0' }, value: 'r2', origin: 'user' },
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r1' }, value: 'r0', origin: 'user' },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'r0' },
          value: 'bad',
          origin: 'user',
        },
      ]);
    });

    // The row now at r0 held `ok` before the batch. Its write to `bad` is a real edit even though
    // the row that occupied r0 when the batch opened already held `bad`.
    expect(rowOf(log, 'r0').value).toBe('bad');
    expect(rowOf(log, 'r0').touched).toBe(true);
    expect(handleOf(log).getState().touchedFields).toContain('f_row_value@string:r0');
  });

  it('keeps a moved-lineage before value off the key’s prior occupant in a long list', () => {
    // Twelve rows, so the retained pre-commit snapshot is indexed rather than scanned. The write
    // names the address a rename freed in the same batch; its before value belongs to the row
    // that moved into it, which the snapshot addresses somewhere else.
    const rows = Array.from(
      { length: 12 },
      (_, index): WireValue => ({
        f_row_key: `r${String(index)}`,
        f_row_value: index === 0 ? 'bad' : 'ok',
        f_row_flag: 'ok',
      }),
    );
    const log = mount({ f_rows: rows });

    act(() => {
      handleOf(log).batch([
        { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r11', origin: 'user' },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'r0' },
          value: 'r11',
          origin: 'user',
        },
        { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r1' }, value: 'r0', origin: 'user' },
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'r0' },
          value: 'bad',
          origin: 'user',
        },
      ]);
    });

    // The row now at r0 held `ok`; only the row that occupied r0 when the batch opened held
    // `bad`. Reading the prior value at the write's own address would call this no edit at all.
    expect(rowOf(log, 'r0').value).toBe('bad');
    expect(rowOf(log, 'r0').touched).toBe(true);
    expect(handleOf(log).getState().touchedFields).toContain('f_row_value@string:r0');
  });

  it('gives a re-appended key a fresh identity rather than the removed row’s', () => {
    const log = mount();
    const removedRow = rowRef(log, 'r1');
    const removed = controlOf(log, 'f_row_value', 'r1');
    act(() => {
      listOf(log).remove('r1');
      listOf(log).append({ f_row_key: 'r1', f_row_value: 'ok' });
    });
    const reused = controlOf(log, 'f_row_value', 'r1');
    expect(rowRef(log, 'r1').renderKey).not.toBe(removedRow.renderKey);
    expect(reused.renderKey).not.toBe(removed.renderKey);
    expect(serialOf(log, reused)).not.toBe(serialOf(log, removed));
  });

  it('does not lend a removed row’s write to a fresh row reusing its key', () => {
    const log = mount();
    const removed = rowRef(log, 'r1');

    act(() => {
      handleOf(log).batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_row_value', rowKey: 'r1' },
          value: 'discarded',
          origin: 'user',
        },
        { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r1', origin: 'user' },
        {
          kind: 'append',
          fieldId: 'f_rows',
          value: { f_row_key: 'r1', f_row_value: 'fresh' },
          origin: 'user',
        },
      ]);
    });

    const fresh = rowOf(log, 'r1');
    expect(fresh.value).toBe('fresh');
    expect(fresh.touched).toBe(false);
    expect(fresh.showError).toBe(false);
    expect(rowRef(log, 'r1').renderKey).not.toBe(removed.renderKey);
    expect(handleOf(log).getState().touchedFields).not.toContain('f_row_value@string:r1');
  });

  it('mints a fresh row when a container boundary removes and re-adds its key', () => {
    const log = mount();
    const removed = rowRef(log, 'r1');
    act(() => {
      controlOf(log, 'f_row_value', 'r1').setValue('discarded');
    });

    act(() => {
      handleOf(log).batch([
        { kind: 'value', ref: { fieldId: 'f_rows' }, value: [], origin: 'user' },
        {
          kind: 'append',
          fieldId: 'f_rows',
          value: { f_row_key: 'r1', f_row_value: 'fresh' },
          origin: 'user',
        },
      ]);
    });

    const fresh = rowOf(log, 'r1');
    expect(fresh.value).toBe('fresh');
    expect(fresh.touched).toBe(false);
    expect(rowRef(log, 'r1').renderKey).not.toBe(removed.renderKey);
  });

  it('seals a rename a whole-list replace commits over', () => {
    const log = mount();
    const sealed = rowRef(log, 'r0');
    const kept = rowRef(log, 'r1');
    const values: WireValue[] = [
      { f_row_key: 'r0', f_row_value: 'ok' },
      { f_row_key: 'r1', f_row_value: 'ok' },
      { f_row_key: 'r2', f_row_value: 'bad' },
    ];
    act(() => {
      // One commit that renames `r0` and then replaces the whole list.
      handleOf(log).batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_row_key', rowKey: 'r0' },
          value: 'gone',
          origin: 'user',
        },
        { kind: 'value', ref: { fieldId: 'f_rows' }, value: values, origin: 'user' },
      ]);
    });
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r0', 'r1', 'r2']);
    // A surviving key keeps its mounted identity across a replace; the renamed row's old
    // address was sealed with the boundary and does not come back wearing its handle.
    expect(rowRef(log, 'r1').renderKey).toBe(kept.renderKey);
    expect(rowRef(log, 'r0').renderKey).not.toBe(sealed.renderKey);
    expect(failing(log)).toEqual(['r2']);
  });

  it('keeps a renamed row’s identity and visit when a whole-list replace preserves its new key', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: INITIAL, access: ACCESS },
      'test',
    );
    const before = store.getFieldProps('f_row_value', 'r0').renderKey;
    store.setValueFor('f_row_value', 'r0')('mine');
    store.blurFor('f_row_value', 'r0')();
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(true);

    const outcome = store.handle().batch([
      { kind: 'value', ref: { fieldId: 'f_row_key', rowKey: 'r0' }, value: 'x', origin: 'user' },
      {
        kind: 'value',
        ref: { fieldId: 'f_rows' },
        value: [
          { f_row_key: 'x', f_row_value: 'mine', f_row_flag: 'no' },
          { f_row_key: 'r1', f_row_value: 'ok', f_row_flag: 'ok' },
        ],
        origin: 'user',
      },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(store.handle().getField('f_rows').addressableRows).toEqual(['x', 'r1']);
    expect(store.getFieldProps('f_row_value', 'x').renderKey).toBe(before);
    expect(store.getFieldProps('f_row_value', 'x').touched).toBe(true);
    expect(store.handle().getState().touchedFields).toContain('f_row_value@string:x');
    expect(store.handle().getState().touchedFields).not.toContain('f_row_value@string:r0');
  });

  it('returns clean refusals without throwing for undeclared fields and unaddressed rows', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: INITIAL, access: ACCESS },
      'test',
    );
    const undeclared = store
      .handle()
      .batch([{ kind: 'value', ref: { fieldId: 'f_nonexistent' }, value: 'x', origin: 'user' }]);
    expect(undeclared).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED' });

    const unaddressed = store.handle().batch([
      {
        kind: 'value',
        ref: { fieldId: 'f_row_value', rowKey: 'missing' },
        value: 'x',
        origin: 'user',
      },
    ]);
    expect(unaddressed).toMatchObject({ outcome: 'refused' });
  });

  it('does not revive a renamed row’s old identity when its key is appended after an access boundary', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_rows: [{ f_row_key: 'r0', f_row_value: 'opening' }] },
        overlay: { accessVersion: 0, defaultAccess: 'read_write', rules: [] },
      },
      'test',
    );
    const before = store.getArrayView('f_rows').rows[0];
    if (before === undefined) throw new Error('the opening row never rendered');
    store.setValueFor('f_row_value', 'r0')('mine');
    store.blurFor('f_row_value', 'r0')();
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(true);

    const renamed = store.handle().batch([
      {
        kind: 'value',
        ref: { fieldId: 'f_row_key', rowKey: 'r0' },
        value: 'renamed',
        origin: 'user',
      },
      {
        kind: 'access',
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows', access: 'hidden' }],
        },
      },
    ]);
    expect(renamed).toMatchObject({ outcome: 'committed' });
    expect(
      store.handle().batch([
        {
          kind: 'access',
          overlay: { accessVersion: 3, defaultAccess: 'read_write', rules: [] },
        },
      ]).outcome,
    ).toBe('committed');

    store.arrayControls('f_rows').append({ f_row_key: 'r0', f_row_value: 'fresh' });

    const appended = store.getArrayView('f_rows').rows.find((row) => row.rowKey === 'r0');
    // Hiding the renamed row made the final committed projection unaddressable, but it did not
    // undo the rename. Retiring its old handle stops a later row at the old key inheriting it.
    expect(appended?.renderKey).not.toBe(before.renderKey);
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(false);
    expect(store.getFieldProps('f_row_value', 'r0').value).toBe('fresh');
  });

  it('does not reuse a hidden row’s identity when a container boundary replaces it while unsubscribed', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_rows: [{ f_row_key: 'r0', f_row_value: 'opening' }] },
        overlay: { accessVersion: 0, defaultAccess: 'read_write', rules: [] },
      },
      'test',
    );
    const before = store.getArrayView('f_rows').rows[0];
    if (before === undefined) throw new Error('the opening row never rendered');
    store.setValueFor('f_row_value', 'r0')('mine');
    store.blurFor('f_row_value', 'r0')();
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(true);

    // No array subscription prunes the handle when access hides the list. The committed container
    // write itself therefore has to remember and retire the row it replaces.
    store.handle().batch([
      {
        kind: 'access',
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows', access: 'hidden' }],
        },
      },
    ]);
    const replaced = store.handle().batch([
      { kind: 'value', ref: { fieldId: 'f_rows' }, value: [], origin: 'system' },
      {
        kind: 'append',
        fieldId: 'f_rows',
        value: { f_row_key: 'r0', f_row_value: 'fresh' },
        origin: 'system',
      },
    ]);
    expect(replaced).toMatchObject({ outcome: 'committed' });
    store.handle().batch([
      {
        kind: 'access',
        overlay: { accessVersion: 3, defaultAccess: 'read_write', rules: [] },
      },
    ]);

    const appended = store.getArrayView('f_rows').rows.find((row) => row.rowKey === 'r0');
    expect(appended?.renderKey).not.toBe(before.renderKey);
    expect(store.getFieldProps('f_row_value', 'r0').touched).toBe(false);
    expect(store.getFieldProps('f_row_value', 'r0').value).toBe('fresh');
  });

  it('keeps surviving rows through an enclosing record write and restarts a dropped key', () => {
    const schema: CompiledSchema = {
      schemaId: 'react_row_identity_enclosing_record',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_section',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_rows',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_row_key' },
              fields: [
                { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
                { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
              ],
            },
          ],
        },
      ],
      rules: [],
    };
    const access = [
      { fieldId: 'f_section', access: 'read_write' },
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_row_key', access: 'read_write' },
      { fieldId: 'f_row_value', access: 'read_write' },
    ] as const;
    const log = createLog();
    render(
      <FormProvider
        compiled={schema}
        initialValues={{
          f_section: {
            f_rows: [
              { f_row_key: 'r0', f_row_value: 'zero' },
              { f_row_key: 'r1', f_row_value: 'one' },
            ],
          },
        }}
        access={access}
      >
        <HandleReader log={log} />
        <Rows log={log} />
      </FormProvider>,
    );
    const surviving = rowRef(log, 'r0');
    const dropped = rowRef(log, 'r1');
    act(() => {
      controlOf(log, 'f_row_value', 'r0').setValue('mine');
      controlOf(log, 'f_row_value', 'r0').onBlur();
    });

    act(() => {
      handleOf(log).setValue('f_section', {
        f_rows: [{ f_row_key: 'r0', f_row_value: 'zero' }],
      });
    });

    // The enclosing record replaced the array, not just the array control's own value. A key
    // that survives keeps its mounted identity, baseline and visit; the dropped key leaves.
    expect(rowRef(log, 'r0').renderKey).toBe(surviving.renderKey);
    expect(rowOf(log, 'r0').dirty).toBe(false);
    expect(rowOf(log, 'r0').touched).toBe(true);
    expect(listOf(log).rows.map((row) => row.rowKey)).toEqual(['r0']);

    act(() => {
      handleOf(log).setValue('f_section', {
        f_rows: [
          { f_row_key: 'r0', f_row_value: 'zero' },
          { f_row_key: 'r1', f_row_value: 'fresh' },
        ],
      });
    });

    expect(rowRef(log, 'r0').renderKey).toBe(surviving.renderKey);
    expect(rowRef(log, 'r1').renderKey).not.toBe(dropped.renderKey);
    expect(rowOf(log, 'r1').touched).toBe(false);
    expect(rowOf(log, 'r1').dirty).toBe(true);
  });

  it('mints a fresh identity for a whole-row natural-record write that changes its key', () => {
    const log = mount();
    const before = rowRef(log, 'r1');
    const handle = handleOf(log);
    act(() => {
      handle.setValue('f_rows', { f_row_key: 'moved', f_row_value: 'ok' }, 'r1');
    });
    expect(listOf(log).rows.map((row) => String(row.rowKey))).toEqual(['r0', 'moved', 'r2']);
    // A whole-row write replaces the record wholesale rather than editing the key control in
    // place, so the session does not fabricate a migrated identity for the row it became.
    expect(rowRef(log, 'moved').renderKey).not.toBe(before.renderKey);
  });
});

/** The imperative handle of the mounted form, which a host reaches through its provider. */

describe('a numeric and a text natural key', () => {
  it.each([
    { label: 'integer', member: 'integer', from: 1, to: 12, token: 'number' },
    { label: 'text', member: 'string', from: '1', to: '12', token: 'string' },
  ])(
    'keeps the $label row mounted while the committed token keeps its wire type',
    ({ member, from, to, token }) => {
      const schema: CompiledSchema = {
        schemaId: `react_row_identity_${member}`,
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_nums',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_no' },
            fields: [
              { fieldId: 'f_no', primitive: member === 'integer' ? 'integer' : 'string' },
              { fieldId: 'f_label', primitive: 'string', control: 'text' },
            ],
          },
        ],
        rules: [],
      };
      const access = [
        { fieldId: 'f_nums', access: 'read_write' },
        { fieldId: 'f_no', access: 'read_write' },
        { fieldId: 'f_label', access: 'read_write' },
      ] as const;
      const log = createLog();

      render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_nums: [{ f_no: from, f_label: 'kept' }] }}
          access={access}
        >
          <Rows log={log} fieldId="f_nums" keyFieldId="f_no" valueFieldId="f_label" />
        </FormProvider>,
      );

      const list = log.lists.get('current');
      const row = list?.rows[0];
      if (list === undefined || row === undefined) throw new Error('the row never rendered');
      const control = log.fields.get(
        `f_label@${typeof from === 'number' ? 'number' : 'string'}:${String(from)}`,
      );
      if (control === undefined) throw new Error('the label control never rendered');
      act(() => {
        control.setValue('mine');
      });

      const writer = controlOf(log, 'f_no', from).setValue;
      act(() => {
        writer(to);
      });

      const after = log.lists.get('current')?.rows[0];
      expect(after?.rowKey).toBe(to);
      expect(after?.renderKey).toBe(row.renderKey);
      expect(String(after?.bindingKey)).toContain(`${token}:`);
      expect(controlOf(log, 'f_label', to).renderKey).toBe(control.renderKey);
      expect(controlOf(log, 'f_label', to).value).toBe('mine');
    },
  );
});
