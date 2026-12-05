// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFieldArray } from '@azx-pbc/axiom-react';
import type { FieldArray, FieldProps } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * A row's failure belongs to the row, not to its position.
 *
 * A repeating record is keyed by its natural identity, so a reorder changes the order of the
 * list and not the rows. A rule that failed on `r0` must keep naming `r0` after it moves, and
 * a row that arrives at a removed row's index must start from its own value rather than inherit
 * the failure of the row that used to sit there. The row readers render from `useFieldArray`, as a
 * host's list does, so an appended row gets a control the moment it exists.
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
  ],
};

const ACCESS = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
] as const;

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly lists: Map<string, FieldArray>;
}

function createLog(): Log {
  return { fields: new Map(), lists: new Map() };
}

function RowReader({
  rowKey,
  log,
}: {
  readonly rowKey: string | number;
  readonly log: Log;
}): ReactElement {
  const field = useField('f_row_value', rowKey);
  log.fields.set(field.bindingKey, field);
  return <span data-testid={field.bindingKey} />;
}

function Rows({ log }: { readonly log: Log }): ReactElement {
  const list = useFieldArray('f_rows');
  log.lists.set('current', list);
  return (
    <ul>
      {list.rows.map((row) => (
        <li key={row.bindingKey}>
          <RowReader rowKey={row.rowKey} log={log} />
        </li>
      ))}
    </ul>
  );
}

function mount(): Log {
  const log = createLog();
  render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={{
        f_rows: [
          { f_row_key: 'r0', f_row_value: 'bad' },
          { f_row_key: 'r1', f_row_value: 'ok' },
          { f_row_key: 'r2', f_row_value: 'also-bad' },
        ],
      }}
      access={ACCESS}
    >
      <Rows log={log} />
    </FormProvider>,
  );
  return log;
}

function listOf(log: Log): FieldArray {
  const list = log.lists.get('current');
  if (list === undefined) throw new Error('the array never rendered');
  return list;
}

function rowOf(log: Log, rowKey: string): FieldProps {
  const field = log.fields.get(`f_row_value@string:${rowKey}`);
  if (field === undefined) throw new Error(`row ${rowKey} never rendered`);
  return field;
}

function failing(log: Log): readonly string[] {
  return listOf(log)
    .rows.map((row) => rowOf(log, String(row.rowKey)))
    .filter((field) => field.invalid)
    .map((field) => String(field.rowKey))
    .sort();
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
