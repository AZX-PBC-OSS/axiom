import type { AuthoredMessage, SuggestionSpec } from '@azx-pbc/axiom-builder';
import type { InspectorOutcome } from '@azx-pbc/axiom-form-builder';

/**
 * Studio rail command helpers alongside the shared `commandsForInspectorChange` bridge.
 *
 * `commandsForInspectorChange` and `InspectorOutcome` live in `@azx-pbc/axiom-form-builder` and
 * are re-exported here so there is a single source of truth. The Studio-specific rail helpers
 * (`optionAvailabilityCommands`, `ruleSuggestsCommands`) remain below.
 */

export { commandsForInspectorChange } from '@azx-pbc/axiom-form-builder';
export type { InspectorOutcome } from '@azx-pbc/axiom-form-builder';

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
