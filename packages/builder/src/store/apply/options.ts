/**
 * The option-domain commands: adding, reordering and retiring one option, the availability that
 * decides whether it may be chosen, and the alternative list a rule or an option offers.
 */

import { namedMessageKeyCounts } from '../../i18n/message-slots.js';
import { documentTextLocale } from '../../i18n/text-locale.js';
import type {
  AuthoringDocument,
  AuthoringOption,
  AuthoringSuggestion,
} from '../../schema/document.js';
import {
  authoredField,
  optionAvailabilityMessageKey,
  optionMessageKey,
  suggestionMessageKey,
} from '../../schema/document.js';
import type { SetOptionAvailabilityCommand, SuggestionSpec } from '../commands.js';
import type { PublishedDeclarations } from '../published.js';
import type { AuthoringRefusal } from '../refusals.js';
import { authoringRefusal, boundedOptionDomain, boundedRefusalLabel } from '../refusals.js';
import type { ApplyResult, MintedMessage } from './shared.js';
import {
  collidingKey,
  foreignKeyCollision,
  foreignMessageKey,
  optionAvailabilityMessageKeys,
  optionOwnedMessageKeys,
  refuseAdoptedMessageKey,
  refuseCollision,
  sameCommandMessageKeyCollision,
  withMintedText,
  withoutUnnamedMessages,
} from './message-keys.js';
import { applied, refuse, toAuthoringSuggestionOperation, withUpdatedField } from './shared.js';

/**
 * The refusal a code names that a field's option domain does not declare.
 *
 * The detail states the domain the field does declare, so an author repairing the command reads
 * the codes that exist rather than only the one that does not.
 */
function unknownOption(
  fieldId: string,
  code: string | number,
  options: readonly AuthoringOption[],
): AuthoringRefusal {
  const codeLabel = boundedRefusalLabel(String(code));
  return authoringRefusal(
    'UNKNOWN_OPTION',
    '$.fields',
    options.length === 0
      ? `field \`${fieldId}\` declares no option domain, so it has no option \`${codeLabel}\``
      : `field \`${fieldId}\` declares no option \`${codeLabel}\`; its domain is ${boundedOptionDomain(options)}`,
  );
}

/** One alternative list as a command states it: what the store holds, what it writes, what it claims. */
export interface BuiltSuggestions {
  readonly suggestions: readonly AuthoringSuggestion[];
  readonly written: readonly MintedMessage[];
  /** The keys a textless slot names: nothing is written, but each key is still its owner's claim. */
  readonly claimed: readonly string[];
}

/**
 * One alternative list as the document stores it.
 *
 * Each new label is minted from its text under the owner's own namespace. An unchanged label
 * reuses its prior key, so a translated alternative keeps its sentence through edits and reorder;
 * relabelling one rewrites one entry. A label stated as a key keeps that key and writes nothing: a
 * language this command does not speak may hold the sentence, or nobody has written it yet, and a
 * key named over is the corruption the slot exists to prevent. A prior key another member also
 * names stays theirs: matching its text would claim a shared sentence, and the edit would then
 * refuse it as a foreign key even though the canonical key was free. The operations are the
 * author's expressions as written: the compiler's parser is the authority on what each one means,
 * and the store preserves an unfinished one as draft source.
 *
 * The list is stated by a parsed command, which has already refused an empty one, so nothing here
 * can fail: a refusal this function invented would be a second authority on the same shape.
 */
export function buildSuggestions(
  document: AuthoringDocument,
  specs: readonly SuggestionSpec[],
  owner: string,
  prior: readonly AuthoringSuggestion[],
): BuiltSuggestions {
  const suggestions: AuthoringSuggestion[] = [];
  const written: MintedMessage[] = [];
  const claimed: string[] = [];
  const unmatched = [...prior];
  const locale = documentTextLocale(document);
  const keyCounts = namedMessageKeyCounts(document);
  for (const spec of specs) {
    if (typeof spec.label !== 'string' && 'key' in spec.label) {
      const labelKey = spec.label.key;
      // A slot restated under the key it already holds is the same alternative, so it is not a
      // candidate for another text to reuse.
      const restated = unmatched.findIndex((candidate) => candidate.labelKey === labelKey);
      if (restated !== -1) unmatched.splice(restated, 1);
      claimed.push(labelKey);
      suggestions.push({
        labelKey,
        operations: spec.operations.map(toAuthoringSuggestionOperation),
      });
      continue;
    }
    const text = typeof spec.label === 'string' ? spec.label : spec.label.text;
    // Text is the alternative's identity. Reuse the matching prior key, including one a
    // hand-authored document chose, so an operation edit or reorder carries every translation.
    const matchAt =
      locale === undefined
        ? -1
        : unmatched.findIndex(
            (candidate) =>
              keyCounts.get(candidate.labelKey) === 1 &&
              document.messages[candidate.labelKey]?.[locale] === text,
          );
    const match = matchAt === -1 ? undefined : unmatched.splice(matchAt, 1)[0];
    const labelKey = match?.labelKey ?? suggestionMessageKey(owner, text);
    written.push([labelKey, text]);
    suggestions.push({
      labelKey,
      operations: spec.operations.map(toAuthoringSuggestionOperation),
    });
  }
  return { suggestions, written, claimed };
}

/** The availability members one option states, as the store holds them. */
type OptionAvailability = Partial<
  Pick<
    AuthoringOption,
    | 'availableWhen'
    | 'unavailableMessageKey'
    | 'unavailableParams'
    | 'unavailableWithheldMessageKey'
    | 'suggests'
  >
>;

/** One declared option with its availability replaced by `availability`, identity and label kept. */
function optionWithAvailability(
  option: AuthoringOption,
  availability: OptionAvailability,
): AuthoringOption {
  return {
    code: option.code,
    labelKey: option.labelKey,
    ...(option.deprecated === undefined ? {} : { deprecated: option.deprecated }),
    ...availability,
  };
}

/**
 * One declared option's availability stated, replaced or cleared, `RULES-7.1.3`.
 *
 * The option keeps its code and its label: they are its identity, and a record, a rule or a
 * signature names the code. Whether an option may be chosen is what a device evaluates, so a
 * published declaration states its availability in a new edition instead.
 */
export function setOptionAvailabilityIn(
  document: AuthoringDocument,
  command: SetOptionAvailabilityCommand,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, command.fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  const options = declaration.field.options ?? [];
  const option = options.find((declared) => declared.code === command.code);
  if (option === undefined) {
    return { ok: false, refusal: unknownOption(command.fieldId, command.code, options) };
  }
  if (published.fields.has(command.fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${command.fieldId}\` is published; a device already reads which of its options are available, so change availability in a new edition`,
    );
  }
  const spec = command.availability;
  const written: MintedMessage[] = [];
  const claimed: string[] = [];
  const adoptionClaims: string[] = [];
  let availability: OptionAvailability = {};
  if (spec !== null) {
    if (spec.withheldMessageKey !== undefined) {
      claimed.push(spec.withheldMessageKey);
      if (spec.withheldMessageKey !== option.unavailableWithheldMessageKey) {
        adoptionClaims.push(spec.withheldMessageKey);
      }
    }
    const keyCounts = namedMessageKeyCounts(document);
    const priorReasonKey = option.unavailableMessageKey;
    const reason = spec.reason;
    let reasonKey: string | undefined;
    if (reason === undefined) {
      reasonKey = undefined;
    } else if (typeof reason !== 'string' && 'key' in reason) {
      reasonKey = reason.key;
      claimed.push(reasonKey);
      adoptionClaims.push(reasonKey);
    } else {
      // The option's reason is one stable slot. Reuse its imported key so an edit keeps every
      // translation; a key another member also names is theirs, so this option moves to the
      // canonical key rather than rewrite their sentence.
      reasonKey =
        priorReasonKey !== undefined && keyCounts.get(priorReasonKey) === 1
          ? priorReasonKey
          : optionAvailabilityMessageKey(declaration.trail, command.code);
      written.push([reasonKey, typeof reason === 'string' ? reason : reason.text]);
    }
    const built =
      spec.suggests === undefined
        ? undefined
        : buildSuggestions(
            document,
            spec.suggests,
            optionMessageKey(declaration.trail, command.code),
            option.suggests ?? [],
          );
    if (built !== undefined) {
      written.push(...built.written);
      claimed.push(...built.claimed);
      adoptionClaims.push(...built.claimed);
    }
    availability = {
      availableWhen: spec.availableWhen,
      ...(reasonKey === undefined ? {} : { unavailableMessageKey: reasonKey }),
      ...(spec.params === undefined ? {} : { unavailableParams: spec.params }),
      ...(spec.withheldMessageKey === undefined
        ? {}
        : { unavailableWithheldMessageKey: spec.withheldMessageKey }),
      ...(built === undefined ? {} : { suggests: built.suggestions }),
    };
  }
  // A textless slot writes nothing, so the collision check below cannot see it. Its key is still a
  // claim: adopting another member's slot would render that member's sentence here and let the next
  // availability edit rewrite it. The option's own availability keys are its to restate, and an
  // unchanged alternate is retained rather than adopted again when another option shares its text.
  const adopted = foreignMessageKey(
    document,
    optionAvailabilityMessageKeys(option),
    adoptionClaims,
  );
  if (adopted !== undefined) return refuseAdoptedMessageKey(document, adopted, '$.fields');
  const sameCommand = sameCommandMessageKeyCollision(written, claimed);
  if (sameCommand !== undefined) return refuseCollision(sameCommand, '$.fields');
  // Availability keys this option already owns are not a collision, but its label is not being
  // edited. Even a shared prior key stays protected when the label still names it.
  const allowed = new Set(
    optionAvailabilityMessageKeys(option).filter((key) => key !== option.labelKey),
  );
  const collision = foreignKeyCollision(document, written, allowed);
  if (collision !== undefined) return refuseCollision(collision, '$.fields');
  const fields = withUpdatedField(document, command.fieldId, (field) => ({
    ...field,
    options: (field.options ?? []).map((declared) =>
      declared.code === command.code ? optionWithAvailability(declared, availability) : declared,
    ),
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  const messages = withMintedText(document, written);
  if (!messages.ok) return messages;
  const nextDocument: AuthoringDocument = { ...document, fields, messages: messages.messages };
  // A key this option no longer names is dropped, so clearing an availability leaves no sentence
  // behind; a key another declaration still names stays.
  const next = {
    ...nextDocument,
    messages: withoutUnnamedMessages(nextDocument, optionOwnedMessageKeys(option)),
  };
  // A restated availability can be byte-identical, for example when the editor trims outer
  // condition whitespace. The command returns the rebuilt tree and `applyCommand` hands back the
  // current document when nothing moved, so a content-keyed preview keeps its artifact too.
  return applied(next);
}

export function addOptionToDocument(
  document: AuthoringDocument,
  fieldId: string,
  code: string | number,
  label: string,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  const primitive = declaration.field.primitive;
  const holdsOptions =
    primitive === 'string' ||
    primitive === 'integer' ||
    primitive === 'boolean' ||
    primitive === 'duration' ||
    primitive === 'array';
  if (!holdsOptions) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `field \`${fieldId}\` holds \`${primitive}\` values, so it declares no option domain`,
    );
  }
  if (declaration.field.rowKey !== undefined) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `array \`${fieldId}\` is identified by its \`rowKey\`, so its rows are values rather than an option domain; declare the domain when the array is added`,
    );
  }
  const optionHolder = primitive === 'array' ? declaration.field.items?.primitive : primitive;
  if (
    optionHolder === 'duration' &&
    (typeof code !== 'number' || !Number.isSafeInteger(code) || code <= 0)
  ) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `a \`duration\` option code is a positive whole amount; received \`${boundedRefusalLabel(String(code))}\`, and the declaration states the unit, so the code states only the amount`,
    );
  }
  if (published.fields.has(fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${fieldId}\` is published; its options are part of what a device reads, so it cannot gain one`,
    );
  }
  if ((declaration.field.options ?? []).some((option) => option.code === code)) {
    return refuse(
      'DUPLICATE_ID',
      '$.fields',
      `field \`${fieldId}\` already declares option \`${boundedRefusalLabel(String(code))}\``,
    );
  }
  const key = optionMessageKey(declaration.trail, code);
  const minted: readonly MintedMessage[] = [[key, label]];
  const collision = collidingKey(document, minted);
  if (collision !== undefined) return refuseCollision(collision, '$.fields');
  const fields = withUpdatedField(document, fieldId, (field) => ({
    ...field,
    options: [...(field.options ?? []), { code, labelKey: key }],
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  const messages = withMintedText(document, minted);
  if (!messages.ok) return messages;
  return applied({ ...document, fields, messages: messages.messages });
}

/**
 * Moves one option within its field's domain.
 *
 * The declaration keeps its identity, its codes and its labels; only the order of the members
 * changes, because presentation order is not part of a value. A code the domain does not declare
 * is refused rather than inserted, and the index is clamped as the layout move clamps its own.
 */
export function moveOptionIn(
  document: AuthoringDocument,
  fieldId: string,
  code: string | number,
  index: number,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  const options = declaration.field.options ?? [];
  const from = options.findIndex((option) => option.code === code);
  if (from === -1) {
    return { ok: false, refusal: unknownOption(fieldId, code, options) };
  }
  if (published.fields.has(fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${fieldId}\` is published; its option domain is what a device reads a value against, so a published order is a new edition rather than an in-place move`,
    );
  }
  const at = Math.min(Math.max(index, 0), options.length - 1);
  const moved = options[from];
  if (moved === undefined) {
    return refuse('UNKNOWN_OPTION', '$.fields', `field \`${fieldId}\` has no option to move`);
  }
  const without = options.filter((_option, position) => position !== from);
  const reordered = [...without.slice(0, at), moved, ...without.slice(at)];
  const fields = withUpdatedField(document, fieldId, (field) => ({
    ...field,
    options: reordered,
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  return applied({ ...document, fields });
}

export function deprecateOptionIn(
  document: AuthoringDocument,
  fieldId: string,
  code: string | number,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  const options = declaration.field.options ?? [];
  const option = options.find((declared) => declared.code === code);
  if (option === undefined) {
    return { ok: false, refusal: unknownOption(fieldId, code, options) };
  }
  if (option.deprecated === true) {
    return refuse(
      'ALREADY_DEPRECATED',
      '$.fields',
      `option \`${boundedRefusalLabel(String(code))}\` of field \`${fieldId}\` is already deprecated`,
    );
  }
  if (published.fields.has(fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${fieldId}\` is published; its option domain is what a device reads a value against, so a published option is retired by a new edition rather than rewritten`,
    );
  }
  const fields = withUpdatedField(document, fieldId, (field) => ({
    ...field,
    options: (field.options ?? []).map((declared) =>
      declared.code === code ? { ...declared, deprecated: true } : declared,
    ),
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  return applied({ ...document, fields });
}
