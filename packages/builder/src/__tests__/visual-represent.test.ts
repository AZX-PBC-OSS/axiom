import { describe, expect, it } from 'vitest';
import { documentIndex, representVisual } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, VisualExpr } from '@azx-pbc/axiom-builder';

/**
 * Which throw `representVisual` translates, and which it lets through.
 *
 * One throw is the author's: the canonicaliser refuses a form the type admits but the restricted
 * profile cannot carry, and that refusal is an `AxiomError`. Every other throw while the form is
 * read is this process's fault — a host proxy whose read throws is the reachable one — and it must
 * leave the public door as itself, so the bug is visible instead of arriving as `non_canonical` on
 * a form that is not the problem.
 */

const DOCUMENT: AuthoringDocument = {
  schemaId: 'visual_represent_form',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_int', primitive: 'integer', control: 'integer' }],
  layout: [],
  messages: {},
};

const INDEX = documentIndex(DOCUMENT);

/** A form this draft declares, so the comparison is reached with nothing out of scope. */
function inScopeForm(): VisualExpr {
  return {
    kind: 'comparison',
    op: '>',
    left: { kind: 'path', path: 'f_int' },
    right: { kind: 'literal', domain: 'integer', value: 1 },
  };
}

describe('a throw that is not the canonicaliser’s refusal', () => {
  it('propagates a host fault raised while the form is read instead of reporting non_canonical', () => {
    // A host may hold the form behind a proxy — a reactive store, a draft library — whose trap
    // throws once its state is revoked or has expired. The canonicaliser's descriptor read is
    // where it meets one, and a fault there is this process's, not the author's form's.
    const hostFault = new Error('host bug');
    const held = Object.assign(inScopeForm(), { x: 1 });
    const hostile = new Proxy(held, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'x') throw hostFault;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });

    expect(() => representVisual(hostile, INDEX, undefined)).toThrow(hostFault);
  });
});

describe('a value the restricted profile refuses', () => {
  it('reports a class instance the type admits by structure as `non_canonical`', () => {
    class HostileForm {
      readonly kind = 'capability' as const;
      readonly cap = 'reviewer';
    }

    const instance: VisualExpr = new HostileForm();

    expect(representVisual(instance, INDEX, undefined)).toEqual({
      ok: false,
      refusal: {
        reason: 'non_canonical',
        detail:
          'the form is not canonical JSON: restricted JSON refuses an instance of HostileForm at $',
      },
    });
  });

  it('reports an own accessor as `non_canonical`, refused by descriptor without invoking it', () => {
    // The profile's object rule refuses an accessor by its descriptor, so the getter never runs
    // and its throw is never the value's to report. This is the profile refusal's own case: the
    // reason and the detail are the canonicaliser's, unchanged.
    let reads = 0;
    const hostile = inScopeForm();
    Object.defineProperty(hostile, 'x', {
      enumerable: true,
      get(): never {
        reads += 1;
        throw new Error('host bug');
      },
    });

    expect(representVisual(hostile, INDEX, undefined)).toEqual({
      ok: false,
      refusal: {
        reason: 'non_canonical',
        detail:
          'the form is not canonical JSON: restricted JSON refuses an accessor property (x) at $',
      },
    });
    expect(reads).toBe(0);
  });

  it('reports an `undefined` member as `non_canonical` with the canonicaliser’s message', () => {
    // `extra: undefined` is the shape a spread or a compiled form can leave behind: the type
    // admits it, the profile refuses it, and the detail a host reports is that refusal verbatim.
    const hostile: VisualExpr = Object.assign({ kind: 'capability', cap: 'reviewer' } as const, {
      extra: undefined,
    });

    expect(representVisual(hostile, INDEX, undefined)).toEqual({
      ok: false,
      refusal: {
        reason: 'non_canonical',
        detail: 'the form is not canonical JSON: restricted JSON refuses undefined at $.extra',
      },
    });
  });
});

describe('a value the profile can read but this draft cannot place', () => {
  it('still returns `out_of_scope` for a path the draft declares nothing for', () => {
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '>',
      left: { kind: 'path', path: 'f_absent' },
      right: { kind: 'literal', domain: 'integer', value: 1 },
    };

    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'out_of_scope' },
    });
  });
});
