// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFieldArray, useFormState } from '@azx-pbc/axiom-react';
import type { FieldArray, FieldProps, PublishTrace } from '@azx-pbc/axiom-react';
import {
  ADVANCED_ACCESS,
  ADVANCED_SCHEMA,
  ADVANCED_VALUES,
  advancedRows,
} from './advanced-fixture.js';

afterEach(cleanup);

const ROW_KEYS = advancedRows().map((row) =>
  String((row as Record<string, WireValue>)['f_row_id']),
);
const EDITED = 'r3';

interface CaptureLog {
  readonly renders: Map<string, number>;
  readonly traces: PublishTrace[];
  readonly writes: Map<string, (value: WireValue) => void>;
  /** The writer of each row's natural key, keyed by the address the row held when it was read. */
  readonly keys: Map<string, (value: WireValue) => void>;
  /** The props of each value-identified row's own element binding. */
  readonly tags: Map<string, FieldProps>;
  readonly arrays: Map<string, FieldArray>;
}

function createLog(): CaptureLog {
  return {
    renders: new Map(),
    traces: [],
    writes: new Map(),
    keys: new Map(),
    tags: new Map(),
    arrays: new Map(),
  };
}

function count(log: CaptureLog, key: string): void {
  log.renders.set(key, (log.renders.get(key) ?? 0) + 1);
}

function rendersOf(log: CaptureLog, key: string): number {
  return log.renders.get(key) ?? 0;
}

function RowReader({
  rowKey,
  log,
}: {
  readonly rowKey: string;
  readonly log: CaptureLog;
}): ReactElement {
  const field = useField('f_row_value', rowKey);
  const key = useField('f_row_id', rowKey);
  count(log, rowKey);
  log.writes.set(rowKey, field.setValue);
  log.keys.set(rowKey, key.setValue);
  return (
    <span data-testid={`row-${rowKey}`}>{typeof field.value === 'string' ? field.value : ''}</span>
  );
}

/** One row of a value-identified array: the element's own value is its key. */
function TagReader({
  rowKey,
  log,
}: {
  readonly rowKey: string;
  readonly log: CaptureLog;
}): ReactElement {
  const field = useField('f_tags', rowKey);
  count(log, `tag:${rowKey}`);
  log.tags.set(rowKey, field);
  return <span data-testid={`tag-${rowKey}`} />;
}

/** The list binds the array once and each row binds itself, which is the contract under test. */
function ListReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: CaptureLog;
}): ReactElement {
  const array = useFieldArray(fieldId);
  count(log, `$list:${fieldId}`);
  log.arrays.set(fieldId, array);
  return (
    <div>
      <span data-testid={`order:${fieldId}`}>
        {array.rows.map((row) => String(row.rowKey)).join(',')}
      </span>
      <span data-testid={`mutations:${fieldId}`}>
        {[
          array.mutations.append ? 'append' : '',
          array.mutations.insert ? 'insert' : '',
          array.mutations.remove ? 'remove' : '',
          array.mutations.move ? 'move' : '',
        ]
          .filter((name) => name !== '')
          .join(',')}
      </span>
      {fieldId === 'f_rows'
        ? array.rows.map((row) => (
            <RowReader key={row.renderKey} rowKey={String(row.rowKey)} log={log} />
          ))
        : array.rows.map((row) => (
            <TagReader key={row.renderKey} rowKey={String(row.rowKey)} log={log} />
          ))}
    </div>
  );
}

/** The dirty set, read on the form channel so a value edit cannot re-render the list. */
function SummaryReader(): ReactElement {
  const summary = useFormState();
  return <span data-testid="dirty">{summary.dirtyFields.join(',')}</span>;
}

function Harness({
  log,
  strict,
  readOnlyRows = false,
}: {
  readonly log: CaptureLog;
  readonly strict: boolean;
  /** Whether the host grants only `read_only` on the array, so no structural write may pass. */
  readonly readOnlyRows?: boolean;
}): ReactElement {
  const access = readOnlyRows
    ? ADVANCED_ACCESS.map((entry) =>
        entry.fieldId === 'f_rows' ? { ...entry, access: 'read_only' as const } : entry,
      )
    : ADVANCED_ACCESS;
  const tree = (
    <FormProvider
      compiled={ADVANCED_SCHEMA}
      initialValues={ADVANCED_VALUES}
      access={access}
      onPublish={(trace) => log.traces.push(trace)}
    >
      <SummaryReader />
      <ListReader fieldId="f_rows" log={log} />
      <ListReader fieldId="f_tags" log={log} />
    </FormProvider>
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

function array(log: CaptureLog, fieldId = 'f_rows'): FieldArray {
  const current = log.arrays.get(fieldId);
  if (current === undefined) throw new Error(`${fieldId} never rendered`);
  return current;
}

function order(fieldId = 'f_rows'): string {
  return document.querySelector(`[data-testid="order:${fieldId}"]`)?.textContent ?? '';
}

function lastTrace(log: CaptureLog): PublishTrace {
  const trace = log.traces.at(-1);
  if (trace === undefined) throw new Error('nothing was published');
  return trace;
}

describe.each([false, true])('array render isolation (strict=%s)', (strict) => {
  it('re-renders the edited row and no sibling, and not the list', () => {
    const log = createLog();
    render(<Harness log={log} strict={strict} />);
    const rowsBefore = new Map(ROW_KEYS.map((rowKey) => [rowKey, rendersOf(log, rowKey)]));
    const listBefore = rendersOf(log, '$list:f_rows');

    act(() => {
      const write = log.writes.get(EDITED);
      if (write === undefined) throw new Error('the edited row never rendered');
      write('edited');
    });

    expect(rendersOf(log, EDITED) - (rowsBefore.get(EDITED) ?? 0)).toBeGreaterThan(0);
    for (const rowKey of ROW_KEYS) {
      if (rowKey === EDITED) continue;
      expect(rendersOf(log, rowKey), rowKey).toBe(rowsBefore.get(rowKey));
    }
    // The list subscribes to structure, not to the container's value, so an edit inside it
    // does not re-render the list that holds it.
    expect(rendersOf(log, '$list:f_rows')).toBe(listBefore);
    expect(lastTrace(log).bindings).toEqual([`f_row_value@string:${EDITED}`]);
    expect(lastTrace(log).arrays).toEqual([]);
  });

  it('renders the edited row exactly once in a production render', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    const before = rendersOf(log, EDITED);
    act(() => {
      log.writes.get(EDITED)?.('once');
    });
    expect(rendersOf(log, EDITED) - before).toBe(1);
  });

  it('republishes a renamed row at its new address while the row stays mounted', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    const before = array(log).rows.find((row) => String(row.rowKey) === EDITED);
    if (before === undefined) throw new Error('the edited row never rendered');
    const listBefore = rendersOf(log, '$list:f_rows');

    act(() => {
      log.keys.get(EDITED)?.('renamed');
    });

    const after = array(log).rows.find((row) => String(row.rowKey) === 'renamed');
    if (after === undefined) throw new Error('the renamed row is not in the list');
    // A key edit moves the address the row publishes, so the list has to paint it once — and the
    // identity a host keys the row with, and the control inside it, do not move with the address.
    expect(after).not.toBe(before);
    expect(after.renderKey).toBe(before.renderKey);
    expect(after.bindingKey).toBe('f_rows@string:renamed');
    expect(rendersOf(log, '$list:f_rows')).toBeGreaterThan(listBefore);
    expect(lastTrace(log).arrays).toEqual(['f_rows']);
    expect(order()).toContain('renamed');
    expect(order()).not.toContain(EDITED);
  });
});

describe('structural operations', () => {
  it('appends, inserts, removes, moves and move-rows while keeping row identity', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    expect(order()).toBe(ROW_KEYS.join(','));
    expect(document.querySelector('[data-testid="mutations:f_rows"]')?.textContent).toBe(
      'append,insert,remove,move',
    );
    const identities = new Map(array(log).rows.map((row) => [String(row.rowKey), row]));

    act(() => {
      array(log).append({
        f_row_id: 'r20',
        f_row_kind: 'a',
        f_row_choice: 'a',
        f_row_value: 'appended',
      });
    });
    expect(order()).toBe([...ROW_KEYS, 'r20'].join(','));
    expect(document.querySelector('[data-testid="dirty"]')?.textContent).toContain(
      'f_rows@string:r20',
    );

    act(() => {
      array(log).insert(1, {
        f_row_id: 'rx',
        f_row_kind: 'a',
        f_row_choice: 'a',
        f_row_value: 'inserted',
      });
    });
    expect(order()).toBe([ROW_KEYS[0], 'rx', ...ROW_KEYS.slice(1), 'r20'].join(','));

    act(() => {
      array(log).remove('r5');
    });
    expect(order()).toBe(
      [ROW_KEYS[0], 'rx', ...ROW_KEYS.slice(1).filter((key) => key !== 'r5'), 'r20'].join(','),
    );

    act(() => {
      array(log).move(0, 2);
    });
    // The same entries are reordered: every row the record held keeps its object identity, and
    // the rows this test added are named as rows the record never held.
    const movedRows = array(log).rows;
    const baseline = movedRows.filter((row) => identities.has(String(row.rowKey)));
    const added = movedRows.filter((row) => !identities.has(String(row.rowKey)));
    for (const row of baseline) expect(row).toBe(identities.get(String(row.rowKey)));
    expect(added.map((row) => String(row.rowKey)).sort()).toEqual(['r20', 'rx']);
    expect(baseline.length).toBeGreaterThan(0);
    expect(movedRows).toHaveLength(baseline.length + added.length);

    act(() => {
      array(log).moveRow('r10', 0);
    });
    const moved = array(log).rows;
    expect(String(moved[0]?.rowKey)).toBe('r10');
    // A reorder is not an edit: every row that came from the record still holds its value, so
    // only the two rows this test appended are dirty.
    const dirty = (document.querySelector('[data-testid="dirty"]')?.textContent ?? '')
      .split(',')
      .filter((key) => key !== '');
    for (const rowKey of ROW_KEYS) {
      expect(dirty, rowKey).not.toContain(`f_rows@string:${rowKey}`);
    }
    expect(dirty).toContain('f_rows@string:r20');
  });

  it('binds a scalar array by the value keys its rows hold', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    expect(order('f_tags')).toBe('one,two');
    expect(array(log, 'f_tags').rows.map((row) => row.rowKey)).toEqual(['one', 'two']);

    act(() => {
      array(log, 'f_tags').append('three');
    });
    expect(order('f_tags')).toBe('one,two,three');

    act(() => {
      array(log, 'f_tags').remove('one');
    });
    expect(order('f_tags')).toBe('two,three');

    act(() => {
      array(log, 'f_tags').moveRow('three', 0);
    });
    expect(order('f_tags')).toBe('three,two');
  });

  it('keeps a value-identified row mounted while its own value becomes its new key', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    const before = array(log, 'f_tags').rows[0];
    const control = log.tags.get('one');
    if (before === undefined || control === undefined) throw new Error('the tag never rendered');

    act(() => {
      control.setValue('uno');
    });

    const after = array(log, 'f_tags').rows[0];
    if (after === undefined) throw new Error('the tag is gone');
    // The element *is* the key, so writing it moves the row's address while the row it names — and
    // the control the user is typing in — stays the one that is mounted.
    expect(after.rowKey).toBe('uno');
    expect(after.renderKey).toBe(before.renderKey);
    expect(log.tags.get('uno')?.renderKey).toBe(control.renderKey);
    expect(log.tags.get('uno')?.setValue).toBe(control.setValue);
    expect(order('f_tags')).toBe('uno,two');
  });

  it('refuses an element the array’s item declaration cannot carry', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    expect(() => {
      act(() => {
        array(log).append({ f_row_id: 'nope', f_row_value: 1 as unknown as WireValue });
      });
    }).toThrow();
  });

  it('states no mutation the committed access refuses, and the engine agrees', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} readOnlyRows />);
    // The list rendered from committed state, so the empty mutations line is an answer rather
    // than a check that never ran; a read-only container offers no button that would only throw.
    expect(order()).toBe(ROW_KEYS.join(','));
    expect(document.querySelector('[data-testid="mutations:f_rows"]')?.textContent).toBe('');

    expect(() => {
      act(() => {
        array(log).remove('r5');
      });
    }).toThrow(/refused with ACCESS_DENIED/u);
    expect(order()).toBe(ROW_KEYS.join(','));
  });

  it('refuses an array binding on a field that holds no rows', () => {
    function NotAnArray(): ReactElement {
      useFieldArray('f_line');
      return <span />;
    }
    expect(() =>
      render(
        <FormProvider
          compiled={ADVANCED_SCHEMA}
          initialValues={ADVANCED_VALUES}
          access={ADVANCED_ACCESS}
        >
          <NotAnArray />
        </FormProvider>,
      ),
    ).toThrow(/holds no rows, so it has no array binding/u);
  });
});
