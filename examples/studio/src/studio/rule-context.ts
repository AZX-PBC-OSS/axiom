import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringSuggestion,
  AuthoredMessage,
  SuggestionSpec,
} from '@azx-pbc/axiom-builder';
import { commandsForRule } from '@azx-pbc/axiom-form-builder';
import type { EmittedRule, RuleCommandOptions } from '@azx-pbc/axiom-form-builder';
import { documentLocales } from './translations.js';

/**
 * The Studio's view of a document, as the package's expression editors and Studio's own
 * suggestion editor read it.
 *
 * The document-bridge helpers (`ruleContextOf`, `readableRulesOf`, `commandsForRule`,
 * `freshRuleId`, `capabilityRuleId`) live in `@azx-pbc/axiom-form-builder` and are re-exported
 * here so the Studio and external hosts share one single source of truth. The remaining helpers
 * below serve the Studio's configurator suggestion rail.
 */

export {
  capabilityRuleId,
  commandsForRule,
  freshRuleId,
  readableRulesOf,
  ruleContextOf,
} from '@azx-pbc/axiom-form-builder';

/** Single-command convenience wrapper over `commandsForRule` for Studio's rule commit handler. */
export function commandForEmittedRule(
  rule: EmittedRule,
  message: string,
  options?: RuleCommandOptions,
): AuthoringCommand {
  return commandsForRule(rule, message, options)[0];
}

/** The text of one message key in `locale`, falling back to the document's default. */
function textOf(document: AuthoringDocument, key: string | undefined, locale: string): string {
  if (key === undefined) return '';
  const entry = document.messages[key];
  return (
    entry?.[locale] ??
    entry?.[document.defaultLocale ?? documentLocales(document)[0] ?? 'en'] ??
    key
  );
}

/**
 * One binding an alternative may write, as the suggestion editor names it.
 *
 * A container is a writable value too, so a record or a whole array appears beside its members.
 * A scalar array also has an element binding, distinguished by `targetId` because both bindings
 * carry the array's `fieldId`. A row member names the nearest table whose row it belongs to.
 */
interface RowAddress {
  readonly kind: 'row' | 'arrayElement';
  /** The nearest table whose row a write names, including one held inside a record. */
  readonly container: { readonly fieldId: string; readonly label: string };
  /** Whether a typed row key is a whole number rather than text. */
  readonly numericRowKey: boolean;
  /** Whether a null or remove write would destroy the row's identity. */
  readonly rowIdentity: boolean;
  /** Whether the author may state a literal row key. */
  readonly allowsLiteralRowKey: boolean;
  /** Whether `current` names this binding's row in the owner being edited. */
  readonly allowsCurrentRow: boolean;
}

/** How one writable binding is addressed: the whole value, a row member, or a scalar element. */
export type SuggestionAddress = { readonly kind: 'whole' } | RowAddress;

export interface SuggestionTarget {
  /** The editor's identity for this binding; a scalar array's element ends in `[]`. */
  readonly targetId: string;
  readonly fieldId: string;
  readonly label: string;
  /** The value domain a write must produce; a scalar element uses the array's item primitive. */
  readonly primitive: AuthoringField['primitive'];
  readonly address: SuggestionAddress;
  /** The expression a new write of this declaration starts from. */
  readonly defaultExpression: string;
}

/**
 * The expression a fresh write to one declaration starts from.
 *
 * The first code of a choice list is the answer an alternative most often names. Everything else
 * starts from `null`, except a row's identity: null or removal would leave that row unaddressable,
 * so a textual key starts from a non-empty string and a numeric key from a safe integer.
 */
function defaultExpressionOf(
  field: AuthoringField,
  rowIdentity = false,
  primitive: AuthoringField['primitive'] = field.primitive,
): string {
  const code = field.options?.[0]?.code;
  if (code !== undefined) return typeof code === 'number' ? String(code) : JSON.stringify(code);
  if (rowIdentity && primitive === 'string') return JSON.stringify('key');
  if (rowIdentity && primitive === 'date') return JSON.stringify('2026-01-01');
  if (rowIdentity && (primitive === 'integer' || primitive === 'decimal')) return '1';
  return 'null';
}

/** The expression a fresh write to one scalar array element starts from. */
function defaultElementExpressionOf(field: AuthoringField): string {
  return defaultExpressionOf(
    field,
    field.rowKey === undefined,
    field.items?.primitive ?? field.primitive,
  );
}

/** Every declaration a compute or default rule produces, at any depth. */
function computedFieldIds(document: AuthoringDocument): ReadonlySet<string> {
  const written = new Set<string>();
  for (const rule of document.rules ?? []) {
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    const target = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
    if (target !== undefined) written.add(target);
  }
  return written;
}

/** Whether a declaration holds a value a write can address. */
function isWritableTarget(field: AuthoringField, computed: ReadonlySet<string>): boolean {
  return field.primitive !== 'signature_ref' && !computed.has(field.fieldId);
}

/** The nearest enclosing row, which a record passes through to its own members. */
interface RowContext {
  readonly kind: 'row' | 'arrayElement';
  readonly container: RowAddress['container'];
  readonly numericRowKey: boolean;
  /** Assigned keys exist only at run time, so an artifact cannot state one literally. */
  readonly allowsLiteralRowKey: boolean;
  /** The natural key member, or the array itself when its values identify its elements. */
  readonly identityFieldId?: string;
}

/** The declarations and owner scope every target in one projection shares. */
interface TargetProjection {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly itemFieldId: string | undefined;
  readonly computed: ReadonlySet<string>;
}

/** The target-specific members, without the addressing mode the walk supplies. */
interface TargetDraft {
  readonly targetId: string;
  readonly primitive: AuthoringField['primitive'];
  readonly defaultExpression: string;
}

/** One target, omitted when its row cannot be named in the owner's scope. */
function targetOf(
  field: AuthoringField,
  draft: TargetDraft,
  row: RowContext | undefined,
  projection: TargetProjection,
): SuggestionTarget | undefined {
  if (!isWritableTarget(field, projection.computed)) return undefined;
  const allowsCurrentRow = row?.container.fieldId === projection.itemFieldId;
  if (row !== undefined && !row.allowsLiteralRowKey && !allowsCurrentRow) return undefined;
  const address: SuggestionAddress =
    row === undefined
      ? { kind: 'whole' }
      : {
          kind: row.kind,
          container: row.container,
          numericRowKey: row.numericRowKey,
          rowIdentity: row.identityFieldId === field.fieldId,
          allowsLiteralRowKey: row.allowsLiteralRowKey,
          allowsCurrentRow,
        };
  return {
    ...draft,
    fieldId: field.fieldId,
    label: textOf(projection.document, field.labelKey, projection.locale) || field.fieldId,
    address,
  };
}

/** One declaration by id below `fields`, where a natural key may sit inside a record. */
function nestedField(
  fields: readonly AuthoringField[],
  fieldId: string,
): AuthoringField | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    const nested = field.fields === undefined ? undefined : nestedField(field.fields, fieldId);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/**
 * Every binding an alternative may write, in document order.
 *
 * Records are transparent to addressing: their members hold one answer when no table encloses
 * them, and belong to the nearest row when one does. A table inside another table is writable as a
 * member of the outer row, but its own subtree needs two row keys and is not offered. Assigned
 * rows are offered only to an owner on that array, which can name the row as `current`.
 */
export function suggestionTargetsOf(
  document: AuthoringDocument,
  locale: string,
  itemFieldId?: string,
): readonly SuggestionTarget[] {
  const projection: TargetProjection = {
    document,
    locale,
    itemFieldId,
    computed: computedFieldIds(document),
  };
  const targets: SuggestionTarget[] = [];
  const add = (field: AuthoringField, row: RowContext | undefined, draft: TargetDraft): void => {
    const target = targetOf(field, draft, row, projection);
    if (target !== undefined) targets.push(target);
  };
  const visit = (fields: readonly AuthoringField[], row: RowContext | undefined): void => {
    for (const field of fields) {
      add(field, row, {
        targetId: field.fieldId,
        primitive: field.primitive,
        defaultExpression:
          field.primitive === 'array' || field.primitive === 'record'
            ? 'null'
            : defaultExpressionOf(field, row?.identityFieldId === field.fieldId),
      });
      if (field.primitive === 'array' && field.items !== undefined && row === undefined) {
        const itemPrimitive = field.items.primitive;
        // A value-identified row exists only when its item can be a wire row key. Assigned rows
        // use their manifest instead, so every item domain keeps the `current` element binding.
        const valueCanAddress =
          itemPrimitive === 'string' ||
          itemPrimitive === 'integer' ||
          itemPrimitive === 'decimal' ||
          itemPrimitive === 'date';
        if (field.rowKey !== undefined || valueCanAddress) {
          const elementRow: RowContext = {
            kind: 'arrayElement',
            container: {
              fieldId: field.fieldId,
              label: textOf(document, field.labelKey, locale) || field.fieldId,
            },
            numericRowKey: itemPrimitive === 'integer' || itemPrimitive === 'decimal',
            allowsLiteralRowKey: field.rowKey?.mode !== 'assigned',
            ...(field.rowKey === undefined ? { identityFieldId: field.fieldId } : {}),
          };
          add(field, elementRow, {
            targetId: `${field.fieldId}[]`,
            primitive: itemPrimitive,
            defaultExpression: defaultElementExpressionOf(field),
          });
        }
      }
      if (field.fields === undefined) continue;
      if (field.primitive !== 'array') {
        visit(field.fields, row);
        continue;
      }
      if (row !== undefined) continue;
      const naturalKeyFieldId = field.rowKey?.mode === 'natural' ? field.rowKey.fieldId : undefined;
      const naturalKey =
        naturalKeyFieldId === undefined ? undefined : nestedField(field.fields, naturalKeyFieldId);
      visit(field.fields, {
        kind: 'row',
        container: {
          fieldId: field.fieldId,
          label: textOf(document, field.labelKey, locale) || field.fieldId,
        },
        numericRowKey: naturalKey?.primitive === 'integer',
        allowsLiteralRowKey: field.rowKey?.mode === 'natural',
        ...(naturalKeyFieldId === undefined ? {} : { identityFieldId: naturalKeyFieldId }),
      });
    }
  };
  visit(document.fields, undefined);
  return targets;
}

/**
 * One message as an author states it: the text this language holds, or the key it is filed under.
 *
 * A key is the answer when the language states no text, which is what stops an edit that never
 * touched the sentence from filing the key itself as prose under another language. A rendered
 * label may show the key, and `textOf` is the reader for that: this one answers what a command
 * may state, not what a person may read.
 */
export function authoredMessageOf(
  document: AuthoringDocument,
  key: string | undefined,
  locale: string,
): AuthoredMessage | undefined {
  if (key === undefined) return undefined;
  const text = document.messages[key]?.[locale];
  return text === undefined || text === '' ? { key } : { text };
}

/**
 * The alternatives an author edits, with each label resolved in the language the editor shows.
 *
 * The store keeps a label as a message key so a translated alternative survives a reorder. The
 * editor works in the sentences themselves when this language states them and in the key when it
 * does not; the operations are carried through as they are written, because the compiler's parser
 * is the authority on what each one means.
 */
export function suggestionSpecsOf(
  document: AuthoringDocument,
  suggestions: readonly AuthoringSuggestion[],
  locale: string,
): readonly SuggestionSpec[] {
  return suggestions.map((suggestion) => ({
    label: authoredMessageOf(document, suggestion.labelKey, locale) ?? { key: suggestion.labelKey },
    operations: suggestion.operations,
  }));
}
