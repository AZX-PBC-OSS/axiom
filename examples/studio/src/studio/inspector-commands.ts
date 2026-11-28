import type { AuthoringCommand, AuthoringField, SuggestionSpec } from '@azx-pbc/axiom-builder';
import type { DecimalString } from '@azx-pbc/axiom-runtime';
import type { InspectorOutcome } from '@azx-pbc/axiom-form-builder';

/**
 * Studio rail command helpers alongside the shared `commandsForInspectorChange` bridge.
 *
 * `commandsForInspectorChange` and `InspectorOutcome` live in `@azx-pbc/axiom-form-builder` and
 * are re-exported here so there is a single source of truth. The Studio-specific rail helpers
 * (`decimalBoundCommands`, `optionAvailabilityCommands`, `ruleSuggestsCommands`) remain below.
 */

export { commandsForInspectorChange } from '@azx-pbc/axiom-form-builder';
export type { InspectorOutcome } from '@azx-pbc/axiom-form-builder';

const DECIMAL_BOUND_TEXT: Readonly<Record<'minimum' | 'maximum', string>> = {
  minimum: 'This value is too small.',
  maximum: 'This value is too large.',
};

function generatedDecimalMessage(
  fieldId: string,
  member: 'minimum' | 'maximum',
  locale: string,
): AuthoringCommand {
  return {
    kind: 'setMessageText',
    messageKey: `${fieldId}.${member}`,
    locale,
    text: DECIMAL_BOUND_TEXT[member],
  };
}

/**
 * The commands one decimal bound edit (`minimum`, `maximum`, or `step`) becomes.
 *
 * Decimal bounds are canonical decimal text in Axiom's restricted JSON, never floating-point
 * numbers. Preserving an existing message key avoids clobbering custom wording when a bound value
 * is adjusted; a newly declared `minimum` or `maximum` mints its generated key and default text.
 */
export function decimalBoundCommands(
  field: AuthoringField,
  member: 'minimum' | 'maximum' | 'step',
  value: DecimalString,
  locale: string,
): InspectorOutcome {
  if (member === 'step') {
    if (value.startsWith('-') || value === '0') {
      return { commands: [], note: 'A step must be greater than zero.' };
    }
    return {
      commands: [
        { kind: 'setFieldDeclaration', fieldId: field.fieldId, declaration: { step: value } },
      ],
    };
  }
  if (member === 'minimum') {
    if (field.minimumMessageKey !== undefined) {
      return {
        commands: [
          { kind: 'setFieldDeclaration', fieldId: field.fieldId, declaration: { minimum: value } },
        ],
      };
    }
    return {
      commands: [
        {
          kind: 'setFieldDeclaration',
          fieldId: field.fieldId,
          declaration: {
            minimum: value,
            minimumMessageKey: `${field.fieldId}.minimum`,
          },
        },
        generatedDecimalMessage(field.fieldId, 'minimum', locale),
      ],
    };
  }
  if (field.maximumMessageKey !== undefined) {
    return {
      commands: [
        { kind: 'setFieldDeclaration', fieldId: field.fieldId, declaration: { maximum: value } },
      ],
    };
  }
  return {
    commands: [
      {
        kind: 'setFieldDeclaration',
        fieldId: field.fieldId,
        declaration: { maximum: value, maximumMessageKey: `${field.fieldId}.maximum` },
      },
      generatedDecimalMessage(field.fieldId, 'maximum', locale),
    ],
  };
}

/**
 * The availability one option states, as the rail edits it.
 *
 * The condition, the sentence and the alternatives are one declaration in the store, so an edit to
 * any of them restates all three: replacing the condition cannot leave a reason or an alternative
 * attached to a condition the author has already changed.
 */
export interface OptionAvailabilityDraft {
  /** The condition under which the choice may be picked, as Expr v1 source; empty means always. */
  readonly availableWhen: string;
  /** The sentence a person reads when the choice cannot be kept. */
  readonly reason?: string | undefined;
  /** The reason's message arguments, which this host carries through without editing. */
  readonly params?: Readonly<Record<string, string>> | undefined;
  readonly suggests?: readonly SuggestionSpec[] | undefined;
}

/**
 * The one command an option's availability becomes, or the clear that removes it.
 *
 * An empty condition means the choice is always offered, which the store spells as a `null`
 * availability: that clears the reason and the alternatives with the condition they answer.
 * The members that are absent from the draft are absent from the command, because the closed
 * metaschema refuses an empty alternatives list and reads an omitted reason as none.
 */
export function optionAvailabilityCommands(
  fieldId: string,
  code: string | number,
  draft: OptionAvailabilityDraft,
): InspectorOutcome {
  const availableWhen = draft.availableWhen.trim();
  if (availableWhen === '') {
    return {
      commands: [{ kind: 'setOptionAvailability', fieldId, code, availability: null }],
    };
  }
  const reason =
    draft.reason === undefined || draft.reason.trim() === '' ? undefined : draft.reason;
  const suggests = draft.suggests ?? [];
  return {
    commands: [
      {
        kind: 'setOptionAvailability',
        fieldId,
        code,
        availability: {
          availableWhen,
          ...(reason === undefined ? {} : { reason }),
          ...(draft.params === undefined || reason === undefined ? {} : { params: draft.params }),
          ...(suggests.length === 0 ? {} : { suggests }),
        },
      },
    ],
  };
}

/**
 * The one command a rule's alternatives become, or the clear that removes them.
 *
 * The store refuses an empty list, so removing the last alternative is stated as `null`: the rule
 * offers nothing and the artifact carries no member, exactly as it did before one was written.
 */
export function ruleSuggestsCommands(
  ruleId: string,
  suggests: readonly SuggestionSpec[],
): InspectorOutcome {
  return {
    commands: [
      { kind: 'setRuleSuggests', ruleId, suggests: suggests.length === 0 ? null : suggests },
    ],
  };
}
