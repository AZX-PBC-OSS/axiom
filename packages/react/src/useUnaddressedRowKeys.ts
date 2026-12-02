import { useRef, useState } from 'react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';

/**
 * React keys for the rows of a list the engine holds no row identity for.
 *
 * A list the engine addresses has an identity per row, and `useFieldArray` is always the right
 * source of a key: the session says which row survived a removal. A list it refuses to address has
 * only its values. `media_ref[]` declared inside a repeating record row is the reachable case: its
 * rows would need the parent row as a cursor, so `resolvedAddressing` answers `nested`,
 * `addressRows` states no `addressableRows`, and `fieldFactsOf` refuses the row-less binding
 * `useFieldArray` would request.
 *
 * A key derived from a value alone cannot key such a list correctly: removing one of two identical
 * rows shifts the survivor's occurrence number, so React keeps the element of the row that is gone
 * and unmounts the one still on screen. The list therefore keeps the keys it allocated, and the
 * control states the list it is about to commit: `expectRemoval` or `expectAppend` before the
 * write, in the same event. A render whose values are exactly that list hands each surviving row the
 * key it already had; any other list is keyed from its values, which is what a list without
 * identities has always been keyed by.
 *
 * A refused or superseded write leaves its new plan with no committed list to match. The plan that
 * supplied the on-screen keys is retained as the fallback, including across repeated refusals. A
 * list that matches neither plan is keyed from its values, as an outside write requires.
 */
export interface UnaddressedRowKeys {
  /** One key per value, positionally. */
  readonly keys: readonly string[];
  /** The keys the list will hold once the row at `index` is gone. Call before the write. */
  expectRemoval(index: number): void;
  /** The keys the list will hold once `value` is appended. Call before the write. */
  expectAppend(value: WireValue): void;
}

interface KeyPlan {
  readonly canonicals: readonly string[];
  readonly keys: readonly string[];
}

interface KeyPlanState {
  readonly current: KeyPlan;
  /** The plan that supplied the keys on screen when `current` was stated. */
  readonly previous?: KeyPlan;
}

/** The value-derived keys: a canonical form, then the row's number among rows holding it. */
function derivedKeys(canonicals: readonly string[]): readonly string[] {
  const occurrences = new Map<string, number>();
  return canonicals.map((canonical) => {
    const occurrence = occurrences.get(canonical) ?? 0;
    occurrences.set(canonical, occurrence + 1);
    return `${canonical}#${String(occurrence)}`;
  });
}

function sameCanonicals(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length && left.every((canonical, index) => canonical === right[index])
  );
}

export function useUnaddressedRowKeys(values: readonly WireValue[]): UnaddressedRowKeys {
  const canonicals = values.map((value) => canonicalizeRestricted(value));
  const [plans, setPlans] = useState<KeyPlanState | undefined>(undefined);
  // A row that was appended needs a key no row on screen holds, and a value-derived one can collide
  // with a key a removal kept: appending the second of two identical references would name both
  // rows by the same key. A counter only this list draws from cannot.
  const appended = useRef(0);
  // Reuse a plan only for the exact list it planned. The previous plan is the one that supplied
  // this render's keys, so a refused write cannot displace them with a new, uncommitted plan.
  const matchingPlan =
    plans === undefined
      ? undefined
      : sameCanonicals(plans.current.canonicals, canonicals)
        ? plans.current
        : plans.previous !== undefined && sameCanonicals(plans.previous.canonicals, canonicals)
          ? plans.previous
          : undefined;
  const keys = matchingPlan?.keys ?? derivedKeys(canonicals);
  const previous = matchingPlan === undefined ? {} : { previous: matchingPlan };
  const expectRemoval = (index: number): void => {
    setPlans({
      current: {
        canonicals: canonicals.filter((_, at) => at !== index),
        keys: keys.filter((_, at) => at !== index),
      },
      ...previous,
    });
  };
  const expectAppend = (value: WireValue): void => {
    appended.current += 1;
    const canonical = canonicalizeRestricted(value);
    setPlans({
      current: {
        canonicals: [...canonicals, canonical],
        keys: [...keys, `${canonical}@appended${String(appended.current)}`],
      },
      ...previous,
    });
  };
  return { keys, expectRemoval, expectAppend };
}
