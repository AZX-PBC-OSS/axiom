import { describe, expect, it } from 'vitest';
import {
  AUTHORING_REFUSAL_CODES,
  AUTHORING_REFUSAL_REPAIRS,
  authoringRefusal,
} from '@azx-pbc/axiom-builder';

/**
 * Every refusal the authoring store states names a repair.
 *
 * `authoringRefusal` is the single authority the store reports through: it fills the repair from
 * the code, and never spells one at a call site. The codes, the table and the constructor reach
 * this gate through the package's public door, so a host such as Studio reads the same values
 * rather than hand-copying a reason. The test asks the one-row function for every code rather than
 * reading the table the function reads.
 */

/**
 * The action a repair opens with. A row that opens with a noun states a fact, not a repair.
 *
 * The table mixes lower-case fragments and sentence-case sentences, so the test is
 * case-insensitive; the verb still has to be one a person can act on.
 */
const ACTION =
  /^(add|address|break|change|choose|declare|dispatch|enable|fix|give|grant|install|keep|move|name|pass|place|publish|remove|repair|retire|send|state|take|try|use|widen|write)\b/iu;

describe('the authoring refusal repairs', () => {
  it('states a row for every code and no code the union does not define, exactly once', () => {
    // The table is module-internal and the exported tuple is its reader's key list; comparing
    // the two is what keeps a tuple entry from drifting off the closed union in either direction.
    expect([...AUTHORING_REFUSAL_CODES].sort()).toEqual(
      Object.keys(AUTHORING_REFUSAL_REPAIRS).sort(),
    );
    expect(new Set(AUTHORING_REFUSAL_CODES).size).toBe(AUTHORING_REFUSAL_CODES.length);
  });

  it('opens every repair with the action that removes the refusal', () => {
    for (const code of AUTHORING_REFUSAL_CODES) {
      const repair = authoringRefusal(code, '#', 'detail').repair;
      expect(repair, code).toMatch(ACTION);
      expect(repair.length, code).toBeGreaterThan(15);
    }
  });

  it('keeps two codes from printing the same message', () => {
    const repairs = AUTHORING_REFUSAL_CODES.map(
      (code) => authoringRefusal(code, '#', 'detail').repair,
    );
    expect(new Set(repairs).size).toBe(repairs.length);
  });

  it('fills the repair from the code, whatever path and detail the refusal states', () => {
    for (const code of AUTHORING_REFUSAL_CODES) {
      const first = authoringRefusal(code, '#', 'one');
      const second = authoringRefusal(code, '$.fields[0].fieldId', 'two');
      expect(first.repair, code).toBe(second.repair);
      expect(first.code, code).toBe(code);
      expect(first.detail, code).toBe('one');
      expect(second.path, code).toBe('$.fields[0].fieldId');
    }
  });

  it('freezes the exported codes tuple and repairs table against runtime mutation', () => {
    expect(Object.isFrozen(AUTHORING_REFUSAL_CODES)).toBe(true);
    expect(Object.isFrozen(AUTHORING_REFUSAL_REPAIRS)).toBe(true);
    expect(() => {
      Reflect.set(AUTHORING_REFUSAL_REPAIRS, 'UNKNOWN_FIELD', 'mutated');
    }).not.toThrow();
    expect(AUTHORING_REFUSAL_REPAIRS.UNKNOWN_FIELD).not.toBe('mutated');
  });
});
