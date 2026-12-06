import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoredMessage,
  SuggestionSpec,
} from '@azx-pbc/axiom-builder';
import type { DecimalString } from '@azx-pbc/axiom-runtime';
import type { InspectorOutcome } from '@azx-pbc/axiom-form-builder';
import { studioCopy } from '../copy.js';

/**
 * Studio rail command helpers alongside the shared `commandsForInspectorChange` bridge.
 *
 * `commandsForInspectorChange` and `InspectorOutcome` live in `@azx-pbc/axiom-form-builder` and
 * are re-exported here so there is a single source of truth. The Studio-specific rail helpers
 * (`decimalBoundCommands`, `optionAvailabilityCommands`, `ruleSuggestsCommands`) remain below.
 */

export { commandsForInspectorChange } from '@azx-pbc/axiom-form-builder';
export type { InspectorOutcome } from '@azx-pbc/axiom-form-builder';

function generatedDecimalMessage(
  messageKey: string,
  member: 'minimum' | 'maximum',
  locale: string,
): AuthoringCommand {
  return {
    kind: 'setMessageText',
    messageKey,
    locale,
    text: studioCopy(locale).generatedMessages[member],
  };
}

/**
 * The commands one decimal bound edit (`minimum`, `maximum`, or `step`) becomes.
 *
 * Decimal bounds are canonical decimal text in Axiom's restricted JSON, never floating-point
 * numbers, which is why this does not go through the package's `bounds` change. Preserving an
 * existing message key avoids clobbering custom wording when a bound value is adjusted; a newly
 * declared `minimum` or `maximum` mints its generated key and the sentence `locale` states.
 */
export function decimalBoundCommands(
  document: AuthoringDocument,
  field: AuthoringField,
  member: 'minimum' | 'maximum' | 'step',
  value: DecimalString | null,
  locale: string,
): InspectorOutcome {
  if (value === null) {
    const declaration =
      member === 'step'
        ? { step: null }
        : member === 'minimum'
          ? { minimum: null, minimumMessageKey: null }
          : { maximum: null, maximumMessageKey: null };
    return {
      commands: [{ kind: 'setFieldDeclaration', fieldId: field.fieldId, declaration }],
    };
  }
  if (member === 'step') {
    // The rail's step row already refuses a non-positive step where the author types it; this
    // keeps the store's contract at the command boundary too, rather than writing what it refuses.
    if (value.startsWith('-') || value === '0') {
      return { commands: [] };
    }
    return {
      commands: [
        { kind: 'setFieldDeclaration', fieldId: field.fieldId, declaration: { step: value } },
      ],
    };
  }
  const existingKey = member === 'minimum' ? field.minimumMessageKey : field.maximumMessageKey;
  const messageKey = existingKey ?? `${field.fieldId}.${member}`;
  const declaration =
    member === 'minimum'
      ? {
          minimum: value,
          ...(existingKey === undefined ? { minimumMessageKey: messageKey } : {}),
        }
      : {
          maximum: value,
          ...(existingKey === undefined ? { maximumMessageKey: messageKey } : {}),
        };
  const text = document.messages[messageKey]?.[locale];
  return {
    commands: [
      { kind: 'setFieldDeclaration', fieldId: field.fieldId, declaration },
      ...(text === undefined || text === ''
        ? [generatedDecimalMessage(messageKey, member, locale)]
        : []),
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
  /** The sentence a person reads when the choice cannot be kept, or the key already holding it. */
  readonly reason?: AuthoredMessage | undefined;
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
 * metaschema refuses an empty alternatives list and reads an omitted reason as none. A reason
 * the author emptied is absent for the same reason; a reason the draft states as a key is kept,
 * because the sentence it names is written somewhere this panel does not show.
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
  const stated = draft.reason;
  const empty =
    typeof stated === 'string'
      ? stated.trim() === ''
      : stated !== undefined && 'text' in stated && stated.text.trim() === '';
  const reason = stated === undefined || empty ? undefined : stated;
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
