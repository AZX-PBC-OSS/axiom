// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { useUnaddressedRowKeys } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * The keys of a list the engine addresses no rows for.
 *
 * A list derived from its values cannot key two identical rows apart once one of them is removed,
 * so the control states the list it is about to commit and the survivors keep the keys they had.
 * Every case here is a state that list can reach: a first render, its own removal, a removal the
 * write refused, and a list that changed into something it did not commit.
 */

const FIRST: WireValue = { id: 'm_photo_1', mime: 'image/jpeg' };
const OTHER: WireValue = { id: 'm_photo_2', mime: 'image/jpeg' };

/** The key a value's row is given when nothing planned the list it belongs to. */
function derivedKey(value: WireValue, occurrence = 0): string {
  return `${canonicalizeRestricted(value)}#${String(occurrence)}`;
}

/** Renders the hook's keys, and changes a row the way a control does: plan, then write. */
function List({
  initial,
  commit = true,
}: {
  readonly initial: readonly WireValue[];
  readonly commit?: boolean;
}): ReactElement {
  const [values, setValues] = useState(initial);
  const rowKeys = useUnaddressedRowKeys(values);
  const remove = (index: number): void => {
    rowKeys.expectRemoval(index);
    if (!commit) return;
    setValues(values.filter((_, at) => at !== index));
  };
  const append = (value: WireValue): void => {
    rowKeys.expectAppend(value);
    if (!commit) return;
    setValues([...values, value]);
  };
  return (
    <div>
      {values.map((_value, index) => (
        <span
          data-testid={`row:${String(index)}`}
          data-key={rowKeys.keys[index]}
          key={rowKeys.keys[index]}
        >
          {index}
        </span>
      ))}
      <button type="button" onClick={() => remove(0)}>
        remove first
      </button>
      <button type="button" onClick={() => remove(1)}>
        remove second
      </button>
      <button type="button" onClick={() => append(OTHER)}>
        append other
      </button>
      <button type="button" onClick={() => append(FIRST)}>
        append first
      </button>
      <button type="button" onClick={() => rowKeys.expectAppend(FIRST)}>
        refuse append first
      </button>
      <button type="button" onClick={() => setValues([...values, OTHER])}>
        write from outside
      </button>
    </div>
  );
}

function keysOf(): readonly string[] {
  return [...document.querySelectorAll<HTMLElement>('[data-testid^="row:"]')].map(
    (row) => row.dataset['key'] ?? '',
  );
}

describe('useUnaddressedRowKeys', () => {
  it('keys a list by value, counting repeated references', () => {
    render(<List initial={[FIRST, FIRST, OTHER]} />);
    expect(keysOf()).toEqual([derivedKey(FIRST), derivedKey(FIRST, 1), derivedKey(OTHER)]);
  });

  it('hands the surviving row the key it already had when an earlier duplicate is removed', () => {
    render(<List initial={[FIRST, FIRST]} />);
    const [, later] = keysOf();
    expect(later).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'remove first' }));
    expect(keysOf()).toEqual([later]);
  });

  it('keeps the keys of a list it commits after two removals in a row', () => {
    render(<List initial={[FIRST, FIRST, OTHER]} />);
    const keys = keysOf();
    fireEvent.click(screen.getByRole('button', { name: 'remove first' }));
    expect(keysOf()).toEqual([keys[1], keys[2]]);
    fireEvent.click(screen.getByRole('button', { name: 'remove first' }));
    expect(keysOf()).toEqual([keys[2]]);
  });

  it('derives the keys again after a removal the write never committed', () => {
    render(<List initial={[FIRST, FIRST]} commit={false} />);
    const before = keysOf();
    fireEvent.click(screen.getByRole('button', { name: 'remove first' }));
    // The list is unchanged, so a plan for the shorter list names no row of it: the keys are the
    // ones the unchanged list had.
    expect(keysOf()).toEqual(before);
  });

  it('hands an appended row a key no row on screen holds, and keeps the others', () => {
    render(<List initial={[FIRST, FIRST]} />);
    fireEvent.click(screen.getByRole('button', { name: 'remove first' }));
    const survivors = keysOf();
    expect(survivors).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'append first' }));
    // The appended row holds the same reference as the survivor, so a key derived from the value
    // would name both rows the same key. The survivor keeps its own; the new row gets a distinct one.
    const keys = keysOf();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(survivors[0]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('keeps the last committed keys when an append is refused after a removal', () => {
    render(<List initial={[FIRST, FIRST]} />);
    fireEvent.click(screen.getByRole('button', { name: 'remove first' }));
    const survivors = keysOf();
    expect(survivors).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'refuse append first' }));

    // The append never happened, so its plan must not displace the removal plan that names the
    // surviving row. Falling back to value-derived keys here remounts that row.
    expect(keysOf()).toEqual(survivors);

    // A retry starts from the fallback plan, not from the first refused append. A second refusal
    // must therefore preserve the same survivor too.
    fireEvent.click(screen.getByRole('button', { name: 'refuse append first' }));
    expect(keysOf()).toEqual(survivors);
  });

  it('derives the keys again when the list changes into one it did not commit', () => {
    render(<List initial={[FIRST, FIRST]} />);
    const before = keysOf();
    fireEvent.click(screen.getByRole('button', { name: 'write from outside' }));
    // A write this control did not make states no keys, so the list is keyed from its values: the
    // two rows already on screen keep the keys their values give them, and the new row is third.
    expect(keysOf()).toEqual([...before, derivedKey(OTHER)]);
  });
});
