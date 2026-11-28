import { describe, expect, it } from 'vitest';
import {
  and4,
  andAll,
  asDecimalString,
  DEFERRED,
  isUndetermined,
  liftOutcome,
  not4,
  or4,
  sumDecimals,
  UNKNOWN,
} from '@azx-pbc/axiom-runtime';
import type { Outcome } from '@azx-pbc/axiom-runtime';

const OUTCOMES: readonly Outcome[] = ['PASS', 'DEFERRED', 'UNKNOWN', 'FAIL'];

/** `spec/semantics/expr-v1.md`, transcribed from the normative table. */
const AND_TABLE: Readonly<Record<Outcome, Readonly<Record<Outcome, Outcome>>>> = {
  PASS: { PASS: 'PASS', DEFERRED: 'DEFERRED', UNKNOWN: 'UNKNOWN', FAIL: 'FAIL' },
  DEFERRED: { PASS: 'DEFERRED', DEFERRED: 'DEFERRED', UNKNOWN: 'UNKNOWN', FAIL: 'FAIL' },
  UNKNOWN: { PASS: 'UNKNOWN', DEFERRED: 'UNKNOWN', UNKNOWN: 'UNKNOWN', FAIL: 'FAIL' },
  FAIL: { PASS: 'FAIL', DEFERRED: 'FAIL', UNKNOWN: 'FAIL', FAIL: 'FAIL' },
};

/**, transcribed from the normative table. */
const OR_TABLE: Readonly<Record<Outcome, Readonly<Record<Outcome, Outcome>>>> = {
  PASS: { PASS: 'PASS', DEFERRED: 'PASS', UNKNOWN: 'PASS', FAIL: 'PASS' },
  DEFERRED: { PASS: 'PASS', DEFERRED: 'DEFERRED', UNKNOWN: 'UNKNOWN', FAIL: 'DEFERRED' },
  UNKNOWN: { PASS: 'PASS', DEFERRED: 'UNKNOWN', UNKNOWN: 'UNKNOWN', FAIL: 'UNKNOWN' },
  FAIL: { PASS: 'PASS', DEFERRED: 'DEFERRED', UNKNOWN: 'UNKNOWN', FAIL: 'FAIL' },
};

describe('4x4 outcome lattice', () => {
  it('computes and for all sixteen pairs', () => {
    for (const left of OUTCOMES) {
      for (const right of OUTCOMES) {
        expect(and4(left, right), `${left} and ${right}`).toBe(AND_TABLE[left][right]);
      }
    }
  });

  it('computes or for all sixteen pairs', () => {
    for (const left of OUTCOMES) {
      for (const right of OUTCOMES) {
        expect(or4(left, right), `${left} or ${right}`).toBe(OR_TABLE[left][right]);
      }
    }
  });

  it('flips only the decided outcomes under not', () => {
    expect(not4('PASS')).toBe('FAIL');
    expect(not4('FAIL')).toBe('PASS');
    expect(not4('UNKNOWN')).toBe('UNKNOWN');
    expect(not4('DEFERRED')).toBe('DEFERRED');
  });

  it("holds De Morgan's laws for all sixteen pairs", () => {
    for (const left of OUTCOMES) {
      for (const right of OUTCOMES) {
        expect(not4(and4(left, right)), `not (${left} and ${right})`).toBe(
          or4(not4(left), not4(right)),
        );
        expect(not4(or4(left, right)), `not (${left} or ${right})`).toBe(
          and4(not4(left), not4(right)),
        );
      }
    }
  });

  it('never hides a missing local reading behind a deferred server check', () => {
    expect(and4('UNKNOWN', 'DEFERRED')).toBe('UNKNOWN');
    expect(or4('UNKNOWN', 'DEFERRED')).toBe('UNKNOWN');
  });

  it('is commutative at every pair', () => {
    for (const left of OUTCOMES) {
      for (const right of OUTCOMES) {
        expect(and4(left, right)).toBe(and4(right, left));
        expect(or4(left, right)).toBe(or4(right, left));
      }
    }
  });

  it('treats an empty conjunction as PASS, the identity of and', () => {
    expect(andAll([])).toBe('PASS');
    expect(andAll(['PASS', 'DEFERRED', 'PASS'])).toBe('DEFERRED');
    expect(andAll(['PASS', 'FAIL'])).toBe('FAIL');
  });

  it('lifts booleans and passes the sentinels through', () => {
    expect(liftOutcome(true)).toBe('PASS');
    expect(liftOutcome(false)).toBe('FAIL');
    expect(liftOutcome(UNKNOWN)).toBe('UNKNOWN');
    expect(liftOutcome(DEFERRED)).toBe('DEFERRED');
  });
});

describe('undetermined sentinels', () => {
  it('are frozen singletons rather than strings', () => {
    expect(Object.isFrozen(UNKNOWN)).toBe(true);
    expect(Object.isFrozen(DEFERRED)).toBe(true);
    expect(UNKNOWN).not.toBe(DEFERRED);
    expect(isUndetermined(UNKNOWN)).toBe(true);
    expect(isUndetermined(DEFERRED)).toBe(true);
    expect(isUndetermined('UNKNOWN')).toBe(false);
    expect(isUndetermined({ undetermined: 'UNKNOWN' })).toBe(false);
  });
});

describe('sum', () => {
  it('is zero only for a truly empty list', () => {
    expect(sumDecimals([])).toBe('0');
  });

  it('is undetermined for an absent or undetermined list', () => {
    expect(sumDecimals(UNKNOWN)).toBe(UNKNOWN);
    expect(sumDecimals(DEFERRED)).toBe(DEFERRED);
  });

  it('lets UNKNOWN beat DEFERRED in a non-empty list and never returns a partial sum', () => {
    expect(sumDecimals([asDecimalString('10'), UNKNOWN])).toBe(UNKNOWN);
    expect(sumDecimals([asDecimalString('10'), DEFERRED])).toBe(DEFERRED);
    expect(sumDecimals([DEFERRED, UNKNOWN])).toBe(UNKNOWN);
    expect(sumDecimals([asDecimalString('10'), DEFERRED, asDecimalString('5')])).toBe(DEFERRED);
  });

  it('sums exactly at any magnitude', () => {
    expect(sumDecimals([asDecimalString('1.5'), asDecimalString('2.25')])).toBe('3.75');
    expect(sumDecimals([asDecimalString('0.1'), asDecimalString('0.2')])).toBe('0.3');
    expect(sumDecimals([asDecimalString('9007199254740991'), asDecimalString('1')])).toBe(
      '9007199254740992',
    );
    expect(sumDecimals([asDecimalString('-1.5'), asDecimalString('1.5')])).toBe('0');
  });

  it('refuses an exact result beyond the 34-digit budget instead of rounding it', () => {
    const huge = asDecimalString('9999999999999999999999999999999999');
    expect(() => sumDecimals([huge, huge])).toThrow(/34 significant digits/);
  });
});
