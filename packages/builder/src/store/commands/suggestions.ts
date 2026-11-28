import { assertNever } from '@azx-pbc/axiom-runtime';
import type { AuthoringSuggestedRef } from '../../schema/document.js';
import type { OptionAvailabilitySpec, SuggestionOperationSpec, SuggestionSpec } from './shapes.js';
import type { ParseDraft } from './readers.js';
import {
  describe,
  fail,
  onlyMembers,
  readChoice,
  readExpressionSource,
  readIdentifier,
  readLiteral,
  readParams,
  readRecord,
  readRowKeyValue,
} from './readers.js';

/**
 * The readers for the configurator surface's two authored shapes: an alternative and an option's
 * availability.
 *
 * The shapes are the metaschema's, narrowed exactly: an alternative states a label and at least one
 * operation, and each operation states the members its kind requires and no others. What the store
 * adds is the spelling an author works in — literal text for the label, Expr v1 source for every
 * expression — because the compiler's parser is the one authority on what an expression means.
 * The store preserves an unfinished expression as draft source rather than reinterpreting it.
 */

/**
 * The operation kinds the closed metaschema enumerates, in the order the contract lists them.
 *
 * The metaschema is the authority and this list is the reader's copy of it; the coverage suite
 * reads `$defs.suggestionOperation`'s five `oneOf` consts and fails when the two disagree, which
 * keeps this reader equal to the contract. The compiler's own operation-kind guard is separate and
 * is not reached by that pin.
 */
export const SUGGESTION_OPERATION_KINDS = [
  'value',
  'null',
  'remove',
  'append',
  'removeRow',
] as const;

function readSuggestedRef(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): AuthoringSuggestedRef | undefined {
  const record = readRecord(draftIn, value, path, 'a suggested reference');
  if (record === undefined) return undefined;
  onlyMembers(draftIn, record, ['fieldId', 'rowKey'], path);
  const fieldId = readIdentifier(draftIn, record, 'fieldId', path);
  const rowKey = record['rowKey'];
  const key = rowKey === undefined ? undefined : readRowKeyValue(draftIn, rowKey, `${path}.rowKey`);
  if (fieldId === undefined || draftIn.refusal !== undefined) return undefined;
  return key === undefined ? { fieldId } : { fieldId, rowKey: key };
}

/** The row template an `append` states: one expression per member of the row being added. */
function readRowTemplate(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): Readonly<Record<string, string>> | undefined {
  const template = readRecord(draftIn, value, path, 'a row template');
  if (template === undefined) return undefined;
  if (Object.keys(template).length === 0) {
    return fail(
      draftIn,
      path,
      'a row template states at least one member; an appended row with no members adds nothing',
    );
  }
  const narrowed: [string, string][] = [];
  for (const [member, source] of Object.entries(template)) {
    const read = readExpressionSource(draftIn, source, `${path}.${member}`, member);
    if (read === undefined) return undefined;
    narrowed.push([member, read]);
  }
  return Object.fromEntries(narrowed);
}

function readOperation(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): SuggestionOperationSpec | undefined {
  const record = readRecord(draftIn, value, path, 'a suggestion operation');
  if (record === undefined) return undefined;
  const kind = readChoice(draftIn, record, 'kind', path, SUGGESTION_OPERATION_KINDS);
  if (kind === undefined) return undefined;
  switch (kind) {
    case 'value': {
      onlyMembers(draftIn, record, ['kind', 'ref', 'value'], path);
      const ref = readSuggestedRef(draftIn, record['ref'], `${path}.ref`);
      const expression = readExpressionSource(draftIn, record['value'], `${path}.value`, 'value');
      if (ref === undefined || expression === undefined) return undefined;
      return { kind, ref, value: expression };
    }
    case 'null':
    case 'remove': {
      onlyMembers(draftIn, record, ['kind', 'ref'], path);
      const ref = readSuggestedRef(draftIn, record['ref'], `${path}.ref`);
      return ref === undefined ? undefined : { kind, ref };
    }
    case 'append': {
      onlyMembers(draftIn, record, ['kind', 'fieldId', 'row'], path);
      const fieldId = readIdentifier(draftIn, record, 'fieldId', path);
      const row = readRowTemplate(draftIn, record['row'], `${path}.row`);
      if (fieldId === undefined || row === undefined) return undefined;
      return { kind, fieldId, row };
    }
    case 'removeRow': {
      onlyMembers(draftIn, record, ['kind', 'fieldId', 'rowKey'], path);
      const fieldId = readIdentifier(draftIn, record, 'fieldId', path);
      const rowKey = readRowKeyValue(draftIn, record['rowKey'], `${path}.rowKey`);
      if (fieldId === undefined || rowKey === undefined) return undefined;
      return { kind, fieldId, rowKey };
    }
    default:
      return assertNever(kind);
  }
}

function readSuggestion(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): SuggestionSpec | undefined {
  const record = readRecord(draftIn, value, path, 'an alternative');
  if (record === undefined) return undefined;
  onlyMembers(draftIn, record, ['label', 'operations'], path);
  const label = readLiteral(draftIn, record, 'label', path);
  if (label === undefined) return undefined;
  const raw = record['operations'];
  if (!Array.isArray(raw) || raw.length === 0) {
    return fail(
      draftIn,
      `${path}.operations`,
      'an alternative states at least one operation; the metaschema states `minItems: 1`, because an alternative that writes nothing offers nothing',
    );
  }
  const operations: SuggestionOperationSpec[] = [];
  for (const [index, entry] of raw.entries()) {
    const operation = readOperation(draftIn, entry, `${path}.operations[${String(index)}]`);
    if (operation === undefined) return undefined;
    operations.push(operation);
  }
  return { label, operations };
}

/**
 * The alternatives stated at one member, or `undefined` when the record states none.
 *
 * An empty list is refused rather than read as "none": an author who emptied the list means to
 * remove it, which the command spells `null`, and a document stating `[]` is one the closed
 * metaschema's `minItems` refuses.
 */
export function readSuggestionList(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  member: string,
  path: string,
): readonly SuggestionSpec[] | undefined {
  if (!Object.hasOwn(record, member)) return undefined;
  const value = record[member];
  if (!Array.isArray(value)) {
    return fail(
      draftIn,
      `${path}.${member}`,
      `\`${member}\` is a list of alternatives; received ${describe(value)}`,
    );
  }
  if (value.length === 0) {
    return fail(
      draftIn,
      `${path}.${member}`,
      `\`${member}\` states at least one alternative; the metaschema states \`minItems: 1\``,
    );
  }
  const suggestions: SuggestionSpec[] = [];
  for (const [index, entry] of value.entries()) {
    const suggestion = readSuggestion(draftIn, entry, `${path}.${member}[${String(index)}]`);
    if (suggestion === undefined) return undefined;
    suggestions.push(suggestion);
  }
  return suggestions;
}

/**
 * One declared option's availability, `schema.v1.json` `option`.
 *
 * The condition is required: an availability that states no condition limits nothing, and the
 * reason and the alternatives it may carry are only meaningful beside the condition they answer.
 */
export function readOptionAvailability(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): OptionAvailabilitySpec | undefined {
  const record = readRecord(draftIn, value, path, 'an option availability');
  if (record === undefined) return undefined;
  onlyMembers(draftIn, record, ['availableWhen', 'reason', 'params', 'suggests'], path);
  const availableWhen = readExpressionSource(
    draftIn,
    record['availableWhen'],
    `${path}.availableWhen`,
    'availableWhen',
  );
  const reason = Object.hasOwn(record, 'reason')
    ? readLiteral(draftIn, record, 'reason', path)
    : undefined;
  const params = readParams(draftIn, record, path);
  // Arguments fill one sentence, so an availability that states them states the sentence too. The
  // refusal is at the authored member, beside the text it is missing.
  if (params !== undefined && reason === undefined) {
    return fail(
      draftIn,
      path,
      '`params` states arguments for the sentence an unavailable option shows, so the availability also states `reason`: the text those arguments fill',
    );
  }
  const suggests = readSuggestionList(draftIn, record, 'suggests', path);
  if (availableWhen === undefined || draftIn.refusal !== undefined) return undefined;
  return {
    availableWhen,
    ...(reason === undefined ? {} : { reason }),
    ...(params === undefined ? {} : { params }),
    ...(suggests === undefined ? {} : { suggests }),
  };
}
