import { describe, expect, it } from 'vitest';
import type { Primitive } from '@azx-pbc/axiom-runtime';
import {
  defaultOperatorFor,
  defaultValidationDraft,
  validationExpression,
} from '@azx-pbc/axiom-form-builder';
import type { RuleField } from '@azx-pbc/axiom-form-builder';

/**
 * Every primitive the palette can declare, so a check can be authored on any of them.
 *
 * The model's registry is `Primitive` in `@azx-pbc/axiom-runtime`; this list is the palette's
 * `SCALAR_PRIMITIVES` plus the two containers, and it is what the validation editor has to cover.
 */
const PRIMITIVES = [
  'string',
  'boolean',
  'integer',
  'decimal',
  'money',
  'quantity',
  'duration',
  'date',
  'instant',
  'time',
  'media_ref',
  'signature_ref',
  'timeslot',
  'address',
  'coordinate',
  'record',
  'array',
] as const satisfies readonly Primitive[];

function fieldOf(primitive: Primitive): RuleField {
  return {
    fieldId: 'f_subject',
    label: 'Subject',
    primitive,
    ...(primitive === 'money' ? { currency: 'AUD', scale: 2 } : {}),
  };
}

describe('the operators one primitive is offered', () => {
  it.each(PRIMITIVES)('offers presence, and builds it, for %s', (primitive) => {
    const field = fieldOf(primitive);
    // Presence is the one operator every declaration can carry: `empty()` takes any operand, and
    // a field with no operator at all cannot be checked from this editor.
    const operator = defaultOperatorFor(field);
    expect(operator).toBe('is_empty');
    const built = validationExpression(defaultValidationDraft(field.fieldId, operator), {
      fields: [field],
    });
    expect(built.ok).toBe(true);
  });
});
