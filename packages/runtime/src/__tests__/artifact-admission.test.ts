import { describe, expect, it } from 'vitest';
import { evaluate, readArtifact } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The artifact admission door a device uses instead of casting a rehydrated document.
 *
 * A device cannot ship the compiler (the bundle gate forbids it), so a fixture module loader can
 * only promise JSON. `readArtifact` answers "may this runtime read this document" as data: the
 * receipt facts every evaluation entry already checks, plus the object-shape rule that keeps a
 * value from being an artifact only by inheritance. It is not the metaschema, and the cases below
 * pin that boundary as deliberately as they pin the refusals.
 */

function document(): Record<string, unknown> {
  return {
    schemaId: 'artifact_admission_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'validate.amount',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
  };
}

function admitted(value: unknown): CompiledSchema {
  const outcome = readArtifact(value);
  if (!outcome.ok) {
    throw new Error(
      `expected an admitted artifact, got ${outcome.refusal.path}: ${outcome.refusal.detail}`,
    );
  }
  return outcome.artifact;
}

function refusal(value: unknown): {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
} {
  const outcome = readArtifact(value);
  if (outcome.ok) throw new Error('expected a refusal, got an artifact');
  return outcome.refusal;
}

/** One receipt violation and the member its refusal must name. */
const BROKEN: readonly (readonly [string, Record<string, unknown>, string])[] = [
  ['a foreign Expr version', { exprVersion: 2 }, '$.exprVersion'],
  ['a missing Expr version', { exprVersion: undefined }, '$.exprVersion'],
  ['an Expr version stated as text', { exprVersion: '2' }, '$.exprVersion'],
  ['a missing schemaId', { schemaId: undefined }, '$.schemaId'],
  ['a non-text schemaId', { schemaId: 7 }, '$.schemaId'],
  ['a schemaVersion stated as text', { schemaVersion: '1' }, '$.schemaVersion'],
  ['a fractional schemaVersion', { schemaVersion: 1.5 }, '$.schemaVersion'],
  ['a missing field list', { fields: undefined }, '$.fields'],
  ['fields stated as text', { fields: 'nope' }, '$.fields'],
  ['a field entry that is a number', { fields: [7] }, '$.fields[0]'],
  ['rules stated as text', { rules: 'nope' }, '$.rules'],
  ['a rule entry that is null', { rules: [null] }, '$.rules[0]'],
  ['layout stated as text', { layout: 'nope' }, '$.layout'],
  ['datasets stated as a number', { datasets: 7 }, '$.datasets'],
  ['target outside the two tiers', { target: 'Client' }, '$.target'],
  ['onHide outside the two policies', { onHide: 'exclud' }, '$.onHide'],
  // The report contract states `overlays` with `minItems: 1`, so a composition that applied none
  // is not a report configuration and is refused rather than sealed with no layer named.
  [
    'a composition with no overlay',
    { composition: { baseVersion: 1, overlays: [] } },
    '$.composition',
  ],
];

/** A copy of the document whose `schemaId` is an accessor that must never run. */
function withThrowingAccessor(): Record<string, unknown> {
  const value = { ...document() };
  Object.defineProperty(value, 'schemaId', {
    enumerable: true,
    get: () => {
      throw new Error('the reader invoked an accessor');
    },
  });
  return value;
}

/** A copy of the document carrying a symbol key, which JSON can never produce. */
function withSymbolKey(): Record<string, unknown> {
  const value = { ...document() };
  Object.defineProperty(value, Symbol('extra'), { value: 1, enumerable: true });
  return value;
}

/** A copy of the document with a member the canonical profile does not admit. */
function withNonEnumerableMember(): Record<string, unknown> {
  const value = { ...document() };
  Object.defineProperty(value, 'extra', { value: 1, enumerable: false });
  return value;
}

/** A copy of the document whose prototype is not `Object.prototype`. */
function withForeignPrototype(): Record<string, unknown> {
  const value = { ...document() };
  Object.setPrototypeOf(value, { marker: true });
  return value;
}

describe('readArtifact', () => {
  it('admits a document this runtime implements, and the admitted artifact evaluates', () => {
    const artifact = admitted(document());
    const report = evaluate(artifact, { values: { f_amount: '1' } });
    expect(report.rules.map((rule) => rule.status)).toEqual(['PASS']);
  });

  it('admits the members the contract leaves optional, when they name their vocabulary', () => {
    const artifact = admitted({ ...document(), target: 'server', onHide: 'exclude' });
    expect(artifact.target).toBe('server');
    expect(artifact.onHide).toBe('exclude');
  });

  it('admits a prototype-less document, which a loader may produce', () => {
    const value = { ...document() };
    Object.setPrototypeOf(value, null);
    expect(admitted(value).schemaId).toBe('artifact_admission_fixture');
  });

  it.each(BROKEN)('refuses %s at the member it names', (_label, patch, path) => {
    const outcome = readArtifact({ ...document(), ...patch });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('ENGINE_ERROR');
    expect(outcome.refusal.path).toBe(path);
    expect(outcome.refusal.detail).not.toBe('');
  });

  it.each([
    ['a number', 7],
    ['null', null],
    ['an array', []],
    ['text', 'artifact'],
    ['nothing', undefined],
  ])('refuses %s as data, without throwing', (_label, value) => {
    expect(() => readArtifact(value)).not.toThrow();
    expect(refusal(value).path).toBe('$');
  });

  it.each([
    ['an accessor member', withThrowingAccessor(), /an accessor property \(schemaId\)/],
    ['a symbol key', withSymbolKey(), /a symbol key/],
    ['a non-enumerable member', withNonEnumerableMember(), /a non-enumerable property \(extra\)/],
    ['an own toJSON method', { ...document(), toJSON: () => ({}) }, /a toJSON method/],
    ['a foreign prototype', withForeignPrototype(), /not a plain object/],
  ])('refuses %s without running its code', (_label, value, detail) => {
    expect(() => readArtifact(value)).not.toThrow();
    const outcome = readArtifact(value);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.path).toBe('$');
    expect(outcome.refusal.detail).toMatch(detail);
  });

  it('refuses a proxy whose own traps throw, rather than letting it escape', () => {
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf: () => {
          throw new Error('a proxy trap reached the caller');
        },
      },
    );
    expect(() => readArtifact(hostile)).not.toThrow();
    expect(readArtifact(hostile).ok).toBe(false);
  });

  it('refuses a composition that states a member the report contract does not declare', () => {
    // `spec/metaschema/report.v1.json` `$defs/compositionReport` carries exactly `baseVersion`
    // and `overlays` behind `unevaluatedProperties: false`. A third member would be copied into
    // the report body and hashed into `reportHash`, so it is refused here rather than sealed.
    const outcome = readArtifact({
      ...document(),
      composition: {
        baseVersion: 1,
        overlays: [{ overlayId: 'tenant', schemaVersion: 2 }],
        extra: 1,
      },
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.path).toBe('$.composition');
    expect(outcome.refusal.detail).toContain('extra');
  });

  it('refuses an unknown root member, because the runtime carries the closed v1 root list', () => {
    // `model/artifact-members.ts` is the runtime's own copy of the root contract, so this door
    // does not need the compiler to have seen the document. A root member a later release adds
    // is refused by this one, naming the spelling rather than evaluating an unknown shape.
    const outcome = readArtifact({ ...document(), primeryGateId: 'r_amount' });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.path).toBe('$.primeryGateId');
    expect(outcome.refusal.detail).toContain('primeryGateId');
    expect(outcome.refusal.detail).toContain('exprVersion 1 does not declare');
  });

  it('refuses every document the evaluator receipt refuses', () => {
    // The door restates the receipt facts for a caller that must branch rather than catch. This
    // matrix is the drift guard: the evaluator throws on each of these, so the door must refuse
    // each of them too.
    for (const [, patch] of BROKEN) {
      const broken = { ...document(), ...patch } as unknown as CompiledSchema;
      expect(readArtifact(broken).ok).toBe(false);
      expect(() => evaluate(broken, { values: {} })).toThrow(/Axiom: the artifact/);
    }
  });

  it('admits a context declaration that is empty-rooted or populated', () => {
    for (const context of [
      { roots: [] },
      { roots: [{ path: 'context.region', primitive: 'string' }] },
    ]) {
      expect(readArtifact({ ...document(), context }).ok).toBe(true);
    }
  });

  describe('malformed context declarations', () => {
    it.each([
      { label: 'context stated as text', patch: { context: 'nope' }, path: '$.context' },
      { label: 'context stated as null', patch: { context: null }, path: '$.context' },
      { label: 'context stated as a list', patch: { context: [] }, path: '$.context' },
      { label: 'context missing roots', patch: { context: {} }, path: '$.context.roots' },
      {
        label: 'context.roots stated as text',
        patch: { context: { roots: 'nope' } },
        path: '$.context.roots',
      },
      {
        label: 'a context root entry that is null',
        patch: { context: { roots: [null] } },
        path: '$.context.roots[0]',
      },
      {
        label: 'a context root entry that is a number',
        patch: { context: { roots: [7] } },
        path: '$.context.roots[0]',
      },
      {
        label: 'a context root entry missing path',
        patch: { context: { roots: [{}] } },
        path: '$.context.roots[0].path',
      },
      {
        label: 'a context root entry with non-string path',
        patch: { context: { roots: [{ path: 7 }] } },
        path: '$.context.roots[0].path',
      },
    ])('refuses $label with ENGINE_ERROR at $path', ({ patch, path }) => {
      const outcome = readArtifact({ ...document(), ...patch });
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.refusal.code).toBe('ENGINE_ERROR');
      expect(outcome.refusal.path).toBe(path);
      expect(outcome.refusal.detail).not.toBe('');
    });

    it('refuses an accessor context whose getter and setter are both absent', () => {
      const withAccessor: Record<string, unknown> = { ...document() };
      // JS accepts this accessor descriptor; the library type excludes it under exact optionals.
      const descriptor = { enumerable: true, get: undefined } as unknown as PropertyDescriptor;
      Object.defineProperty(withAccessor, 'context', descriptor);
      const outcome = readArtifact(withAccessor);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.refusal.path).toBe('$.context');
    });

    it('refuses an accessor or inherited roots member on context without invoking getters', () => {
      let invoked = false;
      const withGetter: Record<string, unknown> = {};
      Object.defineProperty(withGetter, 'roots', {
        enumerable: true,
        get: () => {
          invoked = true;
          return [];
        },
      });
      const getterOutcome = readArtifact({ ...document(), context: withGetter });
      expect(invoked).toBe(false);
      expect(getterOutcome.ok).toBe(false);
      if (!getterOutcome.ok) {
        expect(getterOutcome.refusal.code).toBe('ENGINE_ERROR');
        expect(getterOutcome.refusal.path).toBe('$.context.roots');
      }

      const inherited: Record<string, unknown> = Object.create({
        roots: [{ path: 'context.region', primitive: 'string' }],
      });
      const inheritedOutcome = readArtifact({ ...document(), context: inherited });
      expect(inheritedOutcome.ok).toBe(false);
      if (!inheritedOutcome.ok) {
        expect(inheritedOutcome.refusal.code).toBe('ENGINE_ERROR');
        expect(inheritedOutcome.refusal.path).toBe('$.context.roots');
      }
    });

    it('refuses a proxied context.roots list without invoking its get trap', () => {
      let invoked = false;
      const roots = new Proxy([null] as unknown[], {
        get: () => {
          invoked = true;
          throw new Error('the receipt invoked the array get trap');
        },
      });
      const proxied = readArtifact({ ...document(), context: { roots } });
      expect(invoked).toBe(false);
      expect(proxied.ok).toBe(false);
      if (!proxied.ok) {
        expect(proxied).toEqual(readArtifact({ ...document(), context: { roots: [null] } }));
        expect(proxied.refusal.code).toBe('ENGINE_ERROR');
        expect(proxied.refusal.path).toBe('$.context.roots[0]');
        expect(proxied.refusal.detail).not.toContain('array get trap');
      }
      expect(
        readArtifact({
          ...document(),
          context: { roots: [{ path: 'context.region', primitive: 'string' }] },
        }).ok,
      ).toBe(true);
    });
  });
});
