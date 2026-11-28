import { describe, expect, it } from 'vitest';
import { CONTROLS_BY_PRIMITIVE, OPTION_BOUND_CONTROLS, compile } from '@azx-pbc/axiom-compiler';
import type { Control } from '@azx-pbc/axiom-runtime';
import { createAuthoringStore, createEmptySchema, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, ScalarPrimitive } from '@azx-pbc/axiom-builder';
import { OPTION_DOMAIN_CONTROLS } from '../schema/palette.js';

/**
 * The controls that need a declared option domain, and the command that supplies one.
 *
 * The compiler states both halves as `OPTION_BOUND_CONTROLS` and `CHOOSER_CONTROLS`; the builder's
 * set is their union. This suite is the drift gate: for every scalar `(primitive, control)` pair
 * the compiler's matrix admits, a field with that control and no domain must produce the
 * compiler's own `INVALID_CONTROL` exactly when the builder's set contains the control. A
 * compiler change to either vocabulary therefore fails here rather than shipping a builder that
 * commits a field the candidate gate then rejects.
 */

const PRIMITIVES: readonly ScalarPrimitive[] = ['string', 'boolean', 'integer'];

function documentWith(primitive: ScalarPrimitive, control: Control): AuthoringDocument {
  return {
    schemaId: 'option_domain',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f',
        primitive,
        control,
        labelKey: 'field.f',
        ...(primitive === 'money' ? { currency: 'USD', scale: 2 } : {}),
      },
    ],
    layout: [{ kind: 'field', fieldId: 'f' }],
    messages: { 'field.f': { en: 'F' } },
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/** Whether the compiler refuses this pair for stating no domain. */
function compilerRefusesWithoutDomain(primitive: ScalarPrimitive, control: Control): boolean {
  const built = compile(serializeDocument(documentWith(primitive, control)));
  if (built.ok) return false;
  return built.diagnostics.some(
    (diagnostic) =>
      diagnostic.code === 'INVALID_CONTROL' &&
      diagnostic.path === '$.fields[0].control' &&
      /(option domain|explicit scale)/u.test(diagnostic.detail),
  );
}

describe('the option-domain controls', () => {
  it('matches the compiler’s refusal for every scalar control', () => {
    for (const primitive of PRIMITIVES) {
      for (const control of CONTROLS_BY_PRIMITIVE[primitive]) {
        expect(compilerRefusesWithoutDomain(primitive, control), `${primitive}:${control}`).toBe(
          OPTION_DOMAIN_CONTROLS.has(control),
        );
      }
    }
  });

  it('contains every option-bound scale the compiler exports', () => {
    for (const control of OPTION_BOUND_CONTROLS) {
      expect(OPTION_DOMAIN_CONTROLS.has(control)).toBe(true);
    }
  });

  it('refuses addField without a domain with the builder’s own code', () => {
    for (const primitive of PRIMITIVES) {
      for (const control of CONTROLS_BY_PRIMITIVE[primitive]) {
        if (!OPTION_DOMAIN_CONTROLS.has(control)) continue;
        const store = createAuthoringStore(
          createEmptySchema({ schemaId: 'option_domain', defaultLocale: 'en' }),
        );
        const before = store.getState();
        const outcome = store.dispatch({
          kind: 'addField',
          field: { fieldId: 'f', label: 'F', primitive, control },
        });
        expect(outcome, `${primitive}:${control}`).toMatchObject({
          ok: false,
          refusal: { code: 'MISSING_OPTION_DOMAIN', path: '$.fields' },
        });
        if (!outcome.ok) {
          expect(outcome.refusal.detail).toContain('`options`');
          expect(outcome.refusal.repair).toMatch(/^state `options`/u);
        }
        expect(store.getState()).toBe(before);
      }
    }
  });
});
