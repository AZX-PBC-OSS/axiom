import { describe, expect, it } from 'vitest';
import { canonicalHash, sealReport } from '@azx-pbc/axiom-runtime';
import type { EvaluationReport, ReportFacts } from '@azx-pbc/axiom-runtime';
import { readSealedReport } from '@azx-pbc/axiom-runtime/cache';

/**
 * A seal covers every member of the report a reader hands back.
 *
 * `readSealedReport` states the invariant it exists for: "`reportHash` equals the canonical hash
 * of the body without it" and "a successful hash check proves the bytes are the ones the runtime
 * sealed". It rebuilds that body with `body[key] = member`, which is an assignment: for the one
 * member name `Object.prototype` defines an accessor for, the write reaches the inherited setter
 * instead of creating an own member, so the hashed body is not the object the reader returns.
 *
 * The stored text is what a device actually keeps, and `JSON.parse` (like the restricted reader)
 * creates a plain own member for that name, so a report can carry one more member than its seal
 * covers and still verify. Rehashing the admitted report then disagrees with its own digest, which
 * is exactly the evidence a dispute reproduces.
 */
const BODY: ReportFacts = {
  schemaId: 's_sealed',
  schemaVersion: 1,
  exprVersion: 1,
  behaviorHash: 'a'.repeat(64),
  status: 'PASS',
  accessVersion: 1,
  access: [],
  rules: [],
  diagnostics: [],
  lookups: [],
};

/** The report body a caller holds, rebuilt the way the restricted profile would: own members only. */
function bodyOf(report: EvaluationReport): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(report)) {
    if (key === 'reportHash') continue;
    Object.defineProperty(body, key, { value: member, enumerable: true, configurable: true });
  }
  return body;
}

describe('the seal covers the bytes the reader admits', () => {
  it('refuses stored bytes carrying a member its reportHash does not cover', () => {
    const sealed = sealReport(BODY);
    const stored = JSON.stringify(sealed);
    // One member added to the stored text, and the report's own digest left untouched: the
    // member is not part of the body the seal was taken over.
    const rehydrated: unknown = JSON.parse(`{"__proto__":1,${stored.slice(1)}`);
    if (typeof rehydrated !== 'object' || rehydrated === null) {
      throw new Error('the stored report did not read back as an object');
    }
    // `JSON.parse` creates an ordinary own member for this name, so the bytes really do carry it.
    expect(Object.hasOwn(rehydrated, '__proto__')).toBe(true);

    const admission = readSealedReport(rehydrated);
    // The invariant the reader states: the digest it recomputes describes every member it
    // hands back. A member the seal does not cover is a member it must not admit.
    if (admission.ok) {
      expect(canonicalHash(bodyOf(admission.report))).toBe(admission.report.reportHash);
    }
    expect(admission).toMatchObject({ ok: false });
  });

  it('refuses a non-JSON object carrying an own getter without invoking it', () => {
    const sealed = sealReport(BODY);
    let invocations = 0;
    const withGetter: Record<string, unknown> = { ...sealed };
    Object.defineProperty(withGetter, 'status', {
      enumerable: true,
      configurable: true,
      get: () => {
        invocations += 1;
        return 'PASS';
      },
    });

    const admission = readSealedReport(withGetter);
    expect(admission).toMatchObject({ ok: false });
    expect(invocations).toBe(0);
  });

  it('refuses a sealed object carrying a symbol key, non-enumerable property, or custom prototype', () => {
    const sealed = sealReport(BODY);

    const withSymbol: Record<PropertyKey, unknown> = { ...sealed, [Symbol('extra')]: true };
    expect(readSealedReport(withSymbol)).toMatchObject({ ok: false });

    const withHidden: Record<string, unknown> = { ...sealed };
    Object.defineProperty(withHidden, 'hidden', {
      value: 'outside-seal',
      enumerable: false,
      configurable: true,
    });
    expect(readSealedReport(withHidden)).toMatchObject({ ok: false });

    const customProto = Object.assign(Object.create({ inherited: true }), sealed);
    expect(readSealedReport(customProto)).toMatchObject({ ok: false });
  });

  it('returns a clean plain copy detached from caller mutation', () => {
    const sealed = sealReport(BODY);
    const input = { ...sealed, rules: [...sealed.rules] };
    const admission = readSealedReport(input);
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.report).not.toBe(input);
    expect(admission.report.rules).not.toBe(input.rules);
    input.status = 'FAIL';
    expect(admission.report.status).toBe('PASS');
  });

  it('refuses a sealed object missing an own required field even when Object.prototype is polluted', () => {
    const { rules: _omitted, ...withoutRules } = BODY;
    const forged: Record<string, unknown> = {
      ...withoutRules,
      reportHash: canonicalHash(withoutRules),
    };
    Object.defineProperty(Object.prototype, 'rules', {
      value: [],
      configurable: true,
      writable: true,
      enumerable: false,
    });
    try {
      const admission = readSealedReport(forged);
      expect(admission).toMatchObject({
        ok: false,
        refusal: { path: '$.rules' },
      });
    } finally {
      Reflect.deleteProperty(Object.prototype, 'rules');
    }
  });
});
