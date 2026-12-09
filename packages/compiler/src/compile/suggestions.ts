import {
  assertNever,
  canonicalizeRestricted,
  isRecord,
  rowKeyToken,
  rowKeyValue,
} from '@azx-pbc/axiom-runtime';
import { indefiniteArticle } from '../article.js';
import type {
  CompiledField,
  CompiledSuggestion,
  CompiledSuggestionOperation,
  ExprNode,
  ListNode,
  Primitive,
  SuggestedRef,
} from '@azx-pbc/axiom-runtime';
import { constantOf } from '../expr/lint.js';
import { closestNames } from '../expr/suggest.js';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';
import { textAt } from '../document-read.js';
import { compileExpressionSlot } from './expression.js';
import { crossCheckWriterLiteral } from './option-codes.js';
import { isArrayElementTarget, rejectTargetMismatch } from './targets.js';

/**
 * The alternatives a declaration offers, compiled once for every owner that can carry them.
 *
 * A `validate` rule states them on the rule (`RULES-6.1.1`); a declared option states them beside
 * its availability, where they are evaluated only for the code the record holds and only while
 * that code is unavailable (`RULES-7.1.4`). The operations, the refusals and the compiled shape
 * are one contract for both, so they are parsed here and nowhere else: a second walk would let
 * one owner admit an operation the other refuses.
 *
 * The author writes the operations as they write a rule's expression, and the artifact carries
 * data. Every `value` expression compiles through the same slot the rule's own expression does,
 * so it is typed against the document's declarations and reaches the same cross-checks (option
 * codes, signature coverage, the gate-only built-ins). A `labelKey` is presentation, and the
 * message-slot table already holds both owners' label keys to the catalogue.
 */

/** The declaration offering alternatives, so a refusal can name it and a row can be resolved. */
export interface SuggestionOwner {
  /** How a refusal names the owner: ``rule `r_check` `` or ``option `gold` of field `f_plan` ``. */
  readonly description: string;
  /**
   * The array whose row the owner judges, when it judges one: an `item`-scoped rule's array, or
   * the array a field with a declared option sits inside. The reserved `current` row key names a
   * row of this array, and a write to a row member of another array has to state its own key.
   */
  readonly itemFieldId?: string;
}

/** One expression the alternatives carry, so the caller's cross-checks see it. */
interface SuggestionSlot {
  readonly path: string;
  readonly node: ExprNode;
}

/** One compiled suggestion list, and the expression slots it contributes. */
export interface CompiledSuggestions {
  /**
   * The alternatives in the order the author wrote them, or `undefined` when the owner declared
   * none or one of them was refused. A document without alternatives states no member, so its
   * artifact bytes and its `ruleHash` are what they were before alternatives existed.
   */
  readonly suggestions?: readonly CompiledSuggestion[];
  readonly slots: readonly SuggestionSlot[];
}

/** The reserved row key that names the row the owner judged, `RULES-6.1.2`. */
const CURRENT_ROW = 'current';

/** A declared binding one alternative writes: a field, and the row when the field sits in one. */
interface ResolvedBinding {
  readonly field: CompiledField;
  readonly rowKey?: string | number;
  /** The identity two operations of one alternative may not share. */
  readonly key: string;
}

/** Where one operation lives, so a refusal names the member the author can repair. */
interface OperationSite {
  readonly at: string;
  /** How a refusal names the alternative: `alternative 1 of rule \`r_check\``. */
  readonly subject: string;
}

function bindingKey(fieldId: string, rowKey: string | number | undefined): string {
  // The token carries the key's wire type, so the integer `7` and the text `"7"` are two rows
  // and therefore two bindings rather than one.
  return rowKey === undefined ? fieldId : `${fieldId}\u0000${rowKeyToken(rowKey)}`;
}

/** The earlier write this binding collides with, including a literal key the current row can hold. */
function earlierClaim(
  claims: ReadonlyMap<string, number>,
  binding: ResolvedBinding,
): number | undefined {
  const direct = claims.get(binding.key);
  if (direct !== undefined) return direct;
  if (binding.rowKey === undefined) return undefined;
  const fieldId = binding.field.fieldId;
  if (binding.rowKey !== CURRENT_ROW) return claims.get(bindingKey(fieldId, CURRENT_ROW));
  // `current` resolves separately for each failing row, so no literal key on that field is
  // provably disjoint from it. Two such writes would collide on the row carrying that key.
  for (const [key, operationIndex] of claims) {
    if (key.startsWith(`${fieldId}\u0000`)) return operationIndex;
  }
  return undefined;
}

/** The prose a refusal uses for one binding: the field, and the row when there is one. */
function describeBinding(binding: ResolvedBinding): string {
  if (binding.rowKey === undefined) return `field \`${binding.field.fieldId}\``;
  // The wire label keeps the integer `7` and the text `"7"` apart, because they are two rows.
  const row =
    binding.rowKey === CURRENT_ROW
      ? 'the `current` row'
      : `row \`${rowKeyWireLabel(binding.rowKey)}\``;
  return `${row} of field \`${binding.field.fieldId}\``;
}

/** The value a binding must preserve so its row remains addressable. */
interface RowIdentity {
  readonly fieldId: string;
  readonly description: string;
}

/** The natural key or item value whose write can destroy this binding's row identity. */
function rowIdentityOf(
  compilation: Compilation,
  binding: ResolvedBinding,
): RowIdentity | undefined {
  const fieldId = binding.field.fieldId;
  const container = compilation.rowContainers.get(fieldId);
  const rowKey =
    container === undefined ? undefined : compilation.fieldsById.get(container)?.rowKey;
  if (rowKey?.mode === 'natural' && rowKey.fieldId === fieldId) {
    return { fieldId, description: `natural key \`${fieldId}\`` };
  }
  if (
    isArrayElementTarget(compilation, binding.field, binding.rowKey) &&
    binding.field.rowKey === undefined
  ) {
    return { fieldId, description: `value-identified row of \`${fieldId}\`` };
  }
  return undefined;
}

/** A write that would leave a row without an addressable identity. */
function refuseRowIdentityValue(
  compilation: Compilation,
  path: string,
  subject: string,
  identity: RowIdentity,
  action: string,
): undefined {
  refuse(
    compilation,
    'INVALID_ROW_KEY',
    path,
    `${subject} ${action} ${identity.description}; a row key must be a non-empty string or a safe integer so the row remains addressable, so state a valid key value`,
    { repairStated: true },
  );
  return undefined;
}

/** The compiled ref a `value`, `null` or `remove` operation writes. */
function refOf(binding: ResolvedBinding): SuggestedRef {
  return binding.rowKey === undefined
    ? { fieldId: binding.field.fieldId }
    : { fieldId: binding.field.fieldId, rowKey: binding.rowKey };
}

/** The nearest declared names, as the suggestion a refused identifier offers. */
function nearestNames(name: string, candidates: Iterable<string>): readonly string[] {
  return closestNames(name, [...candidates]);
}

/** The clause a refused identifier's detail ends with, offering what the document does declare. */
function didYouMean(name: string, candidates: readonly string[]): string {
  return candidates.length === 0 ? '' : `; did you mean ${candidates.join(' or ')}?`;
}

/**
 * The refusal metadata an identifier carries: the nearest declared names, when any is close.
 *
 * A detail that already asked `did you mean …` must carry the same names structurally, so an
 * editor offers the repair the sentence states rather than parsing English.
 */
function nearestExtra(nearest: readonly string[]): { readonly suggestions?: readonly string[] } {
  return nearest.length === 0 ? {} : { suggestions: nearest };
}

/** The wire type a row key states, so a refusal cannot confuse the integer `7` with `"7"`. */
function rowKeyWireLabel(rowKey: string | number): string {
  return `${typeof rowKey} ${JSON.stringify(rowKey)}`;
}

/** The wire types a row key can carry; the session addresses no row by any other value. */
type RowKeyWireType = 'string' | 'integer';

/** The key domain one array declares, or why a declared primitive supplies no key at all. */
type RowKeyDomain =
  | {
      readonly outcome: 'scalar';
      readonly wireType: RowKeyWireType;
      /** How a refusal names where the domain comes from. */
      readonly source: string;
    }
  | {
      readonly outcome: 'unaddressable';
      /** How a refusal names where the declared primitive comes from. */
      readonly source: string;
      /** The repair an author can act on: replace the array or declare a scalar key. */
      readonly repair: string;
    };

/**
 * The row-key wire type a declared primitive produces, or `undefined` when it produces none.
 *
 * A value-identified row's key is the item value itself and a natural key's key is its member's
 * value, so the primitive's wire form decides it: every text-shaped primitive is a string key and
 * `integer` is a numeric one. A record-shaped primitive (`money`, `quantity`, `duration`,
 * `address`, `coordinate`, `media_ref`, `signature_ref`, `timeslot`, `record`, `array`) and
 * `boolean` carry no scalar value, so no literal key addresses one of their rows.
 */
function rowKeyWireTypeOf(primitive: Primitive): RowKeyWireType | undefined {
  switch (primitive) {
    case 'integer':
      return 'integer';
    case 'string':
    case 'date':
    case 'decimal':
    case 'instant':
    case 'time':
      return 'string';
    case 'boolean':
    case 'money':
    case 'quantity':
    case 'duration':
    case 'address':
    case 'coordinate':
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
    case 'record':
    case 'array':
      return undefined;
  }
}

/**
 * The key domain one array declares, and how a refusal names where the domain comes from.
 *
 * A natural-keyed record array takes the wire type of its declared key member; a value-identified
 * scalar array takes its item domain, because the item value is the row's identity. An array that
 * states neither has no literal-key domain to check.
 */
function rowKeyDomainOf(array: CompiledField): RowKeyDomain | undefined {
  const rowKey = array.rowKey;
  if (rowKey?.mode === 'natural') {
    const member = (array.fields ?? []).find((field) => field.fieldId === rowKey.fieldId);
    if (member === undefined) return undefined;
    const article = indefiniteArticle(member.primitive);
    const source = `whose natural key \`${member.fieldId}\` is ${article} \`${member.primitive}\``;
    const wireType = rowKeyWireTypeOf(member.primitive);
    return wireType === undefined
      ? {
          outcome: 'unaddressable',
          source,
          repair: `${article} \`${member.primitive}\` value carries no scalar key, so declare a \`string\` or \`integer\` member as the key, or declare the array with a \`rowKey\` the session assigns`,
        }
      : { outcome: 'scalar', wireType, source };
  }
  if (rowKey === undefined && array.items !== undefined) {
    const primitive = array.items.primitive;
    const source = `whose item domain is \`${primitive}\``;
    const wireType = rowKeyWireTypeOf(primitive);
    return wireType === undefined
      ? {
          outcome: 'unaddressable',
          source,
          repair: `a \`${primitive}\` item carries no scalar value a row key can name, so declare the array with a \`rowKey\` the session assigns, or choose an array whose items are \`string\` or \`integer\``,
        }
      : { outcome: 'scalar', wireType, source };
  }
  return undefined;
}

/** Whether a literal row key's wire type is the one the array's key domain declares. */
function rowKeyFitsWireType(rowKey: string | number, wireType: RowKeyWireType): boolean {
  return wireType === 'integer' ? typeof rowKey === 'number' : typeof rowKey === 'string';
}

/** Refuse a literal row key whose wire type the array's key domain cannot hold. */
function refuseRowKeyDomain(
  compilation: Compilation,
  array: CompiledField,
  rowKey: string | number,
  site: OperationSite,
): boolean {
  const domain = rowKeyDomainOf(array);
  if (domain === undefined) return false;
  const names = `${site.subject} names row key \`${rowKeyWireLabel(rowKey)}\` in array \`${array.fieldId}\`, ${domain.source}`;
  if (domain.outcome === 'unaddressable') {
    refuse(compilation, 'INVALID_ROW_KEY', `${site.at}.rowKey`, `${names}; ${domain.repair}`, {
      repairStated: true,
    });
    return true;
  }
  if (rowKeyFitsWireType(rowKey, domain.wireType)) return false;
  refuse(
    compilation,
    'INVALID_ROW_KEY',
    `${site.at}.rowKey`,
    `${names}; a row key is never coerced, so state the key as ${
      domain.wireType === 'string' ? 'a non-empty string' : 'a safe integer'
    }`,
    { expected: domain.wireType, repairStated: true },
  );
  return true;
}

/**
 * Whether a whole-array literal write states rows the runtime could not address.
 *
 * A value-identified array identifies each row by the item value itself and holds each item once;
 * a natural-keyed row is identified by its key member, which must be a key and appear once. A
 * literal that breaks any of those rules is a row the session refuses (`IDENTITY_UNSUPPORTED`,
 * `ROW_KEY_DUPLICATE`), so the compile refuses it here and names the value the author can repair.
 */
function refuseLiteralArrayIdentity(
  compilation: Compilation,
  array: CompiledField,
  node: ListNode,
  path: string,
  subject: string,
): boolean {
  if (array.rowKey === undefined && array.items !== undefined) {
    const seen = new Set<string>();
    for (const item of node.items) {
      if (item.kind !== 'literal') continue;
      // The key is the item's own wire value, so it is read with the predicate the session reads
      // before the value is canonicalised: a null or empty item names no row at all.
      const key = rowKeyValue(item.value);
      if (key === undefined) {
        refuse(
          compilation,
          'INVALID_ROW_KEY',
          path,
          `${subject} writes array \`${array.fieldId}\` with a literal item that is not a row key; a value-identified array identifies each row by its own value, and that value must be a non-empty string or a safe integer, so state such a value for that row`,
          { repairStated: true },
        );
        return true;
      }
      const token = rowKeyToken(key);
      if (seen.has(token)) {
        refuse(
          compilation,
          'INVALID_ROW_KEY',
          path,
          `${subject} writes array \`${array.fieldId}\` with a literal that states \`${canonicalizeRestricted(key)}\` more than once; a value-identified array holds each value at most once, so state each value once`,
          { repairStated: true },
        );
        return true;
      }
      seen.add(token);
    }
  }
  const naturalKey = array.rowKey?.mode === 'natural' ? array.rowKey.fieldId : undefined;
  if (naturalKey !== undefined) {
    const seen = new Set<string>();
    for (const item of node.items) {
      if (item.kind !== 'literal') continue;
      const value: unknown = item.value;
      if (!isRecord(value)) continue;
      if (!Object.hasOwn(value, naturalKey)) {
        refuse(
          compilation,
          'INVALID_ROW_KEY',
          path,
          `${subject} writes array \`${array.fieldId}\` with a literal row that omits its declared natural key \`${naturalKey}\`; a row is identified by that member, so state \`"${naturalKey}": <value>\` in that row`,
          { repairStated: true },
        );
        return true;
      }
      const key = rowKeyValue(value[naturalKey]);
      if (key === undefined) {
        refuse(
          compilation,
          'INVALID_ROW_KEY',
          path,
          `${subject} writes array \`${array.fieldId}\` with a literal row whose natural key \`${naturalKey}\` is not a row key; a row is identified by that member, and it must be a non-empty string or a safe integer, so state such a value in \`"${naturalKey}"\``,
          { repairStated: true },
        );
        return true;
      }
      const token = rowKeyToken(key);
      if (seen.has(token)) {
        refuse(
          compilation,
          'INVALID_ROW_KEY',
          path,
          `${subject} writes array \`${array.fieldId}\` with two literal rows that share the natural key \`${canonicalizeRestricted(key)}\`; a row is identified by that member, so state each key once`,
          { repairStated: true },
        );
        return true;
      }
      seen.add(token);
    }
  }
  return false;
}

/**
 * One declared binding, narrowed from the operation's `ref` and refused where it is not one a
 * write can address.
 *
 * A `signature_ref` is a captured value rather than one a record supplies, a value a `compute`
 * writer owns is produced by that writer, and a member of an array has no value of its own until
 * a row is named. Each is a write the host could only refuse, so the artifact never states it.
 */
function resolveBinding(
  compilation: Compilation,
  authored: unknown,
  site: OperationSite,
  owner: SuggestionOwner,
): ResolvedBinding | undefined {
  if (!isRecord(authored)) return undefined;
  const fieldId = textAt(authored, 'fieldId');
  if (fieldId === undefined) return undefined;
  const fieldAt = `${site.at}.fieldId`;
  const field = compilation.fieldsById.get(fieldId);
  if (field === undefined) {
    const nearest = nearestNames(fieldId, compilation.fieldsById.keys());
    refuse(
      compilation,
      'UNKNOWN_IDENTIFIER',
      fieldAt,
      `${site.subject} writes field \`${fieldId}\`, which this document does not declare${didYouMean(fieldId, nearest)}; name a declared \`fieldId\`, or add the field first`,
      nearestExtra(nearest),
    );
    return undefined;
  }
  const writer = compilation.computed.writers.get(fieldId);
  if (writer !== undefined) {
    refuse(
      compilation,
      'DUPLICATE_WRITER',
      fieldAt,
      `${site.subject} writes field \`${fieldId}\`, which rule \`${writer.ruleId}\` produces as a \`${writer.kind}\` value; a computed field has one writer, so name a field the record supplies, or remove that ${
        writer.kind === 'defaultCompute' ? 'default' : 'computation'
      }`,
      { repairStated: true },
    );
    return undefined;
  }
  if (field.primitive === 'signature_ref') {
    refuse(
      compilation,
      'SCHEMA_INVALID',
      fieldAt,
      `${site.subject} writes field \`${fieldId}\`, which is a \`signature_ref\`; a signature is captured by the person who signs and never assigned, so name a field the record supplies`,
      { repairStated: true },
    );
    return undefined;
  }
  const container = compilation.rowContainers.get(fieldId);
  // A scalar array is itself the container when one of its elements is addressed. Its `items`
  // declaration supplies the element's type; a record array's members instead name their own
  // enclosing array through `rowContainers`.
  const elementContainer =
    field.primitive === 'array' && field.items !== undefined ? field.fieldId : undefined;
  const rowContainer = container ?? elementContainer;
  // A row of an array that is itself a row member needs two keys to address, and a binding carries
  // one. v1 addresses no row of a nested array, so the write would name a row no host can find.
  const outer = container === undefined ? undefined : compilation.rowContainers.get(container);
  if (container !== undefined && outer !== undefined) {
    refuse(
      compilation,
      'INVALID_RULE_SCOPE',
      fieldAt,
      `${site.subject} writes field \`${fieldId}\`, a member of array \`${container}\`, which sits inside a row of array \`${outer}\`; v1 addresses no row of a nested array, so name a value the record holds once or a member of a top-level array's row`,
      { repairStated: true },
    );
    return undefined;
  }
  const rowKey = authored['rowKey'];
  if (rowKey === undefined) {
    if (container === undefined) return { field, key: fieldId };
    refuse(
      compilation,
      'INVALID_ROW_KEY',
      fieldAt,
      `${site.subject} writes field \`${fieldId}\`, a member of array \`${container}\`; a member holds one value per row, so state the row in \`rowKey\`, or name the value the record holds once`,
      { repairStated: true },
    );
    return undefined;
  }
  if (rowContainer === undefined) {
    refuse(
      compilation,
      'INVALID_ROW_KEY',
      `${site.at}.rowKey`,
      `${site.subject} writes field \`${fieldId}\` with a \`rowKey\`, and \`${fieldId}\` sits inside no array; a value the record holds once belongs to no row, so remove \`rowKey\``,
      { repairStated: true },
    );
    return undefined;
  }
  if (rowKey === CURRENT_ROW) {
    // An item-scoped owner on a nested array is refused by `itemScopeDiagnostics`, and an option
    // on a nested member is refused by `compileOption` before this walk, so no reachable owner
    // reaches `current` for a nested row. The two branches below own every case that can.
    if (owner.itemFieldId === undefined) {
      refuse(
        compilation,
        'INVALID_RULE_SCOPE',
        `${site.at}.rowKey`,
        `${site.subject} names the \`current\` row, which is the row an \`item\`-scoped owner judged, and ${owner.description} addresses no row; state the row's literal key, or address the array \`${rowContainer}\` at \`item\` scope`,
        { repairStated: true },
      );
      return undefined;
    }
    if (owner.itemFieldId !== rowContainer) {
      refuse(
        compilation,
        'INVALID_RULE_SCOPE',
        `${site.at}.rowKey`,
        `${site.subject} names the \`current\` row, which is a row of array \`${owner.itemFieldId}\`, and \`${fieldId}\` is a member of array \`${rowContainer}\`; state the row's literal key, or write a member of \`${owner.itemFieldId}\``,
        { repairStated: true },
      );
      return undefined;
    }
    return { field, rowKey: CURRENT_ROW, key: bindingKey(fieldId, CURRENT_ROW) };
  }
  if (typeof rowKey !== 'string' && typeof rowKey !== 'number') return undefined;
  // An assigned key is produced by the session's `idFactory`, so no literal the author can write
  // names one of its rows; the symbolic row is the only spelling that resolves.
  if (compilation.fieldsById.get(rowContainer)?.rowKey?.mode === 'assigned') {
    refuse(
      compilation,
      'INVALID_ROW_KEY',
      `${site.at}.rowKey`,
      `${site.subject} writes row \`${String(rowKey)}\` of field \`${fieldId}\`, whose array \`${rowContainer}\` assigns its row keys at run time; the artifact cannot name a key the session creates, so write the \`current\` row from an \`item\`-scoped owner on \`${rowContainer}\``,
      { repairStated: true },
    );
    return undefined;
  }
  const rowArray = compilation.fieldsById.get(rowContainer);
  if (rowArray !== undefined && refuseRowKeyDomain(compilation, rowArray, rowKey, site)) {
    return undefined;
  }
  return { field, rowKey, key: bindingKey(fieldId, rowKey) };
}

/**
 * One array an `append` or `removeRow` operation names, refused where the named field is not an
 * array whose rows a write can address.
 */
function resolveArray(
  compilation: Compilation,
  authored: Record<string, unknown>,
  site: OperationSite,
): CompiledField | undefined {
  const fieldId = textAt(authored, 'fieldId');
  if (fieldId === undefined) return undefined;
  const fieldAt = `${site.at}.fieldId`;
  const field = compilation.fieldsById.get(fieldId);
  if (field === undefined) {
    const nearest = nearestNames(fieldId, compilation.fieldsById.keys());
    refuse(
      compilation,
      'UNKNOWN_IDENTIFIER',
      fieldAt,
      `${site.subject} names array \`${fieldId}\`, which this document does not declare${didYouMean(fieldId, nearest)}; name a declared \`array\` field`,
      nearestExtra(nearest),
    );
    return undefined;
  }
  if (field.primitive !== 'array') {
    refuse(
      compilation,
      'INVALID_RULE_SCOPE',
      fieldAt,
      `${site.subject} acts on the rows of \`${fieldId}\`, which is a \`${field.primitive}\` field; rows are held by an \`array\`, so name the array whose rows this operation changes`,
      { repairStated: true },
    );
    return undefined;
  }
  const writer = compilation.computed.writers.get(fieldId);
  if (writer !== undefined) {
    refuse(
      compilation,
      'DUPLICATE_WRITER',
      fieldAt,
      `${site.subject} changes the rows of field \`${fieldId}\`, which rule \`${writer.ruleId}\` produces as a \`${writer.kind}\` value; a computed array has one writer, so name an array the record supplies, or remove that ${
        writer.kind === 'defaultCompute' ? 'default' : 'computation'
      }`,
      { repairStated: true },
    );
    return undefined;
  }
  const outer = compilation.rowContainers.get(field.fieldId);
  if (outer !== undefined) {
    refuse(
      compilation,
      'INVALID_RULE_SCOPE',
      fieldAt,
      `${site.subject} changes the rows of array \`${field.fieldId}\`, which sits inside a row of array \`${outer}\`; v1 addresses no row of a nested array, so change the rows of a top-level array`,
      { repairStated: true },
    );
    return undefined;
  }
  return field;
}

/** One row-template member, compiled and checked against the member it writes. */
interface CompiledRowMember {
  readonly fieldId: string;
  readonly node: ExprNode;
}

/**
 * The row key one compiled expression states as data.
 *
 * A literal is read directly. Any other expression folds through the compiler's literal folder,
 * so an append writing `1 + 6` names the same natural key as one writing `7`; an expression the
 * folder cannot close is `not-constant` rather than an invalid key, because only a value the
 * compiler can prove is checked here.
 */
type NodeRowKey =
  | { readonly outcome: 'key'; readonly value: string | number }
  | { readonly outcome: 'not-a-key' }
  | { readonly outcome: 'not-constant' };

function nodeRowKey(node: ExprNode): NodeRowKey {
  const constant = node.kind === 'literal' ? { value: node.value } : constantOf(node);
  if (constant === undefined) return { outcome: 'not-constant' };
  const value = rowKeyValue(constant.value);
  return value === undefined ? { outcome: 'not-a-key' } : { outcome: 'key', value };
}

/**
 * The row an `append` adds, compiled member by member.
 *
 * Each member is a declaration of the array's own item declaration, so a template naming a member
 * the row does not carry, writing a computed one, or producing another member's type is refused
 * where the author wrote it. The declared natural key is required: a row without it is a row the
 * artifact cannot identify.
 */
function compileRowTemplate(
  compilation: Compilation,
  authored: Record<string, unknown>,
  site: OperationSite,
  array: CompiledField,
  owner: SuggestionOwner,
  slots: SuggestionSlot[],
): readonly CompiledRowMember[] | undefined {
  const template = authored['row'];
  if (!isRecord(template)) return undefined;
  const members = array.fields ?? [];
  const naturalKey = array.rowKey?.mode === 'natural' ? array.rowKey.fieldId : undefined;
  if (members.length === 0) {
    refuse(
      compilation,
      'INVALID_RULE_SCOPE',
      `${site.at}.fieldId`,
      `${site.subject} adds a row to array \`${array.fieldId}\`, whose rows hold one value each rather than row members; a template states the members of a record row, so name an array whose items are records`,
      { repairStated: true },
    );
    return undefined;
  }
  const compiled: CompiledRowMember[] = [];
  let refused = false;
  for (const [memberId, source] of Object.entries(template)) {
    const memberAt = `${site.at}.row.${memberId}`;
    const member = members.find((candidate) => candidate.fieldId === memberId);
    if (member === undefined) {
      const nearest = nearestNames(
        memberId,
        members.map((candidate) => candidate.fieldId),
      );
      refuse(
        compilation,
        'UNKNOWN_IDENTIFIER',
        memberAt,
        `${site.subject} adds a row to array \`${array.fieldId}\` with a value for \`${memberId}\`, which the row does not carry${didYouMean(memberId, nearest)}; name a member of the array's item declaration`,
        nearestExtra(nearest),
      );
      refused = true;
      continue;
    }
    const writer = compilation.computed.writers.get(memberId);
    if (writer !== undefined) {
      refuse(
        compilation,
        'DUPLICATE_WRITER',
        memberAt,
        `${site.subject} adds a row to array \`${array.fieldId}\` with a value for \`${memberId}\`, which rule \`${writer.ruleId}\` produces as a \`${writer.kind}\` value; a computed member has one writer, so leave it out of the row template`,
        { repairStated: true },
      );
      refused = true;
      continue;
    }
    if (member.primitive === 'signature_ref') {
      refuse(
        compilation,
        'SCHEMA_INVALID',
        memberAt,
        `${site.subject} adds a row to array \`${array.fieldId}\` with a value for \`${memberId}\`, which is a \`signature_ref\`; a signature is captured by the person who signs and never assigned, so leave it out of the row template`,
        { repairStated: true },
      );
      refused = true;
      continue;
    }
    const slot = compileExpressionSlot(compilation, source, memberAt, owner.itemFieldId);
    if (slot === undefined) {
      refused = true;
      continue;
    }
    slots.push({ path: memberAt, node: slot.node });
    if (
      rejectTargetMismatch(compilation, memberId, slot.type, memberAt, site.subject) ||
      crossCheckWriterLiteral(compilation, memberId, slot.node, memberAt, site.subject)
    ) {
      refused = true;
      continue;
    }
    // A natural key must be a key the session can address, whether the author wrote it as a
    // literal or as a closed expression that folds to one.
    if (memberId === naturalKey && nodeRowKey(slot.node).outcome === 'not-a-key') {
      refuseRowIdentityValue(
        compilation,
        memberAt,
        site.subject,
        { fieldId: memberId, description: `natural key \`${memberId}\`` },
        'states an invalid value for',
      );
      refused = true;
      continue;
    }
    compiled.push({ fieldId: memberId, node: slot.node });
  }
  // The presence test reads what the author wrote rather than the compiled members: a template
  // that states the key with an expression which did not compile already reports that cause, and
  // a second refusal for the missing key would state a defect the author does not have.
  if (naturalKey !== undefined && !Object.hasOwn(template, naturalKey)) {
    refuse(
      compilation,
      'INVALID_ROW_KEY',
      `${site.at}.row`,
      `${site.subject} adds a row to array \`${array.fieldId}\` whose template omits its declared natural key \`${naturalKey}\`; a row is identified by that member, so state \`"${naturalKey}": <expression>\` in \`row\``,
      { repairStated: true },
    );
    refused = true;
  }
  return refused ? undefined : compiled;
}

/** The refusal a literal row key earns on an array whose keys a literal cannot name. */
function refuseLiteralRowKey(
  compilation: Compilation,
  array: CompiledField,
  rowKey: string | number,
  site: OperationSite,
): undefined {
  const mode = array.rowKey?.mode;
  if (mode === 'assigned') {
    refuse(
      compilation,
      'INVALID_ROW_KEY',
      `${site.at}.rowKey`,
      `${site.subject} removes row \`${String(rowKey)}\` from array \`${array.fieldId}\`, which assigns its row keys at run time; the artifact cannot name a key the session creates, so remove the \`current\` row from an \`item\`-scoped owner on \`${array.fieldId}\``,
      { repairStated: true },
    );
    return undefined;
  }
  refuse(
    compilation,
    'INVALID_ROW_KEY',
    `${site.at}.rowKey`,
    `${site.subject} removes row \`${String(rowKey)}\` from array \`${array.fieldId}\`, which declares no \`rowKey\`, so none of its rows has a key to name; name an array whose rows carry a natural key, or state the row the owner judged as \`current\``,
    { repairStated: true },
  );
  return undefined;
}

/** The row a `removeRow` names: a literal key, or the row an `item`-scoped owner judged. */
function removeRowKey(
  compilation: Compilation,
  array: CompiledField,
  authored: Record<string, unknown>,
  site: OperationSite,
  owner: SuggestionOwner,
): string | number | undefined {
  const rowKey = authored['rowKey'];
  if (rowKey === CURRENT_ROW) {
    if (owner.itemFieldId === undefined) {
      refuse(
        compilation,
        'INVALID_RULE_SCOPE',
        `${site.at}.rowKey`,
        `${site.subject} names the \`current\` row of array \`${array.fieldId}\`, which is the row an \`item\`-scoped owner judged, and ${owner.description} addresses no row; state the row's literal key, or address \`${array.fieldId}\` at \`item\` scope`,
        { repairStated: true },
      );
      return undefined;
    }
    if (owner.itemFieldId !== array.fieldId) {
      refuse(
        compilation,
        'INVALID_RULE_SCOPE',
        `${site.at}.rowKey`,
        `${site.subject} removes the \`current\` row of array \`${array.fieldId}\`, and the \`current\` row is a row of array \`${owner.itemFieldId}\`; remove the row from that array, or state this row's literal key`,
        { repairStated: true },
      );
      return undefined;
    }
    return CURRENT_ROW;
  }
  if (typeof rowKey !== 'string' && typeof rowKey !== 'number') return undefined;
  const valueIdentified = array.rowKey === undefined && array.items !== undefined;
  if (array.rowKey?.mode === 'natural' || valueIdentified) {
    if (refuseRowKeyDomain(compilation, array, rowKey, site)) return undefined;
    return rowKey;
  }
  return refuseLiteralRowKey(compilation, array, rowKey, site);
}

/** The operation kinds the artifact states, in the spelling an author writes. */
type SuggestionOperationKind = CompiledSuggestionOperation['kind'];

/** Whether a string names one of the five operation kinds, so the switch below is exhaustive. */
function isSuggestionOperationKind(value: string | undefined): value is SuggestionOperationKind {
  return (
    value === 'value' ||
    value === 'null' ||
    value === 'remove' ||
    value === 'append' ||
    value === 'removeRow'
  );
}

/** One operation compiled into the artifact shape, or `undefined` when it was refused. */
function compileOperation(
  compilation: Compilation,
  authored: unknown,
  site: OperationSite,
  owner: SuggestionOwner,
  claims: Map<string, number>,
  operationIndex: number,
  slots: SuggestionSlot[],
): CompiledSuggestionOperation | undefined {
  if (!isRecord(authored)) return undefined;
  const kind = textAt(authored, 'kind');
  // The closed metaschema refuses a `kind` outside the five before this walk runs, so an authored
  // document never reaches here. The guard stays as defence in depth for a caller that hands this
  // walk a compiled form: an operation this version does not understand is refused rather than
  // dropped, because an alternative lowered without it would apply a change set the author never
  // wrote.
  if (!isSuggestionOperationKind(kind)) {
    refuse(
      compilation,
      'SCHEMA_INVALID',
      `${site.at}.kind`,
      kind === undefined
        ? `${site.subject} states no operation \`kind\`; name one of \`value\`, \`null\`, \`remove\`, \`append\` or \`removeRow\``
        : `${site.subject} states operation kind \`${kind}\`, which is not one of \`value\`, \`null\`, \`remove\`, \`append\` or \`removeRow\`; name one of those kinds`,
      { repairStated: true },
    );
    return undefined;
  }
  switch (kind) {
    case 'value':
    case 'null':
    case 'remove': {
      const refAt = `${site.at}.ref`;
      const binding = resolveBinding(
        compilation,
        authored['ref'],
        { at: refAt, subject: site.subject },
        owner,
      );
      if (binding === undefined) return undefined;
      const identity = rowIdentityOf(compilation, binding);
      const arrayElement = isArrayElementTarget(compilation, binding.field, binding.rowKey);
      if (identity !== undefined && (kind === 'null' || (kind === 'remove' && !arrayElement))) {
        return refuseRowIdentityValue(
          compilation,
          `${refAt}.fieldId`,
          site.subject,
          identity,
          kind === 'null' ? 'writes null to' : 'removes',
        );
      }
      const earlier = earlierClaim(claims, binding);
      if (earlier !== undefined) {
        refuse(
          compilation,
          'DUPLICATE_WRITER',
          `${refAt}.fieldId`,
          `${site.subject} writes ${describeBinding(binding)} in operation ${String(earlier + 1)} and again in operation ${String(operationIndex + 1)}; two writes to one binding leave the value to their order, so state each binding once`,
          { repairStated: true },
        );
        return undefined;
      }
      claims.set(binding.key, operationIndex);
      if (kind === 'null') return { kind: 'null', ref: refOf(binding) };
      if (kind === 'remove') {
        if (arrayElement) {
          refuse(
            compilation,
            'INVALID_RULE_SCOPE',
            `${refAt}.fieldId`,
            `${site.subject} removes one element of array \`${binding.field.fieldId}\`; an element is a row, so removing it moves the array's identity and must be stated as \`removeRow\` rather than \`remove\``,
            { repairStated: true },
          );
          return undefined;
        }
        return { kind: 'remove', ref: refOf(binding) };
      }
      const valueSlot = compileExpressionSlot(
        compilation,
        authored['value'],
        `${site.at}.value`,
        owner.itemFieldId,
      );
      if (valueSlot === undefined) return undefined;
      slots.push({ path: `${site.at}.value`, node: valueSlot.node });
      // A whole-array literal write bypasses the row-by-row identity rules an `append` states, so
      // it is checked before the type so a literal row with no identity is named as that rather
      // than as the type mismatch its shape also earns. The written field is an array either when
      // it is top level or when it is a member of an outer row; only an array-element target is
      // excluded, because that write addresses one existing element rather than the whole list.
      if (
        binding.field.primitive === 'array' &&
        !isArrayElementTarget(compilation, binding.field, binding.rowKey) &&
        valueSlot.node.kind === 'list' &&
        refuseLiteralArrayIdentity(
          compilation,
          binding.field,
          valueSlot.node,
          `${site.at}.value`,
          site.subject,
        )
      ) {
        return undefined;
      }
      if (
        rejectTargetMismatch(
          compilation,
          binding.field.fieldId,
          valueSlot.type,
          `${site.at}.value`,
          site.subject,
          binding.rowKey,
        ) ||
        crossCheckWriterLiteral(
          compilation,
          binding.field.fieldId,
          valueSlot.node,
          `${site.at}.value`,
          site.subject,
        )
      ) {
        return undefined;
      }
      if (identity !== undefined && nodeRowKey(valueSlot.node).outcome === 'not-a-key') {
        return refuseRowIdentityValue(
          compilation,
          `${site.at}.value`,
          site.subject,
          identity,
          'states an invalid value for',
        );
      }
      return { kind: 'value', ref: refOf(binding), value: valueSlot.node };
    }
    case 'append': {
      const array = resolveArray(compilation, authored, site);
      if (array === undefined) return undefined;
      const row = compileRowTemplate(compilation, authored, site, array, owner, slots);
      if (row === undefined) return undefined;
      const naturalKey = array.rowKey?.mode === 'natural' ? array.rowKey.fieldId : undefined;
      const keyNode = row.find((member) => member.fieldId === naturalKey)?.node;
      const key = keyNode === undefined ? undefined : nodeRowKey(keyNode);
      if (naturalKey !== undefined && key?.outcome === 'key') {
        const binding: ResolvedBinding = {
          field: array,
          rowKey: key.value,
          key: bindingKey(array.fieldId, key.value),
        };
        const earlier = earlierClaim(claims, binding);
        if (earlier !== undefined) {
          refuse(
            compilation,
            'DUPLICATE_WRITER',
            `${site.at}.row.${naturalKey}`,
            `${site.subject} names ${describeBinding(binding)} in operation ${String(earlier + 1)} and again in operation ${String(operationIndex + 1)}; two operations name one binding, so state each binding once`,
            { repairStated: true },
          );
          return undefined;
        }
        claims.set(binding.key, operationIndex);
      }
      return {
        kind: 'append',
        fieldId: array.fieldId,
        row: Object.fromEntries(row.map((member) => [member.fieldId, member.node])),
      };
    }
    case 'removeRow': {
      const array = resolveArray(compilation, authored, site);
      if (array === undefined) return undefined;
      const rowKey = removeRowKey(compilation, array, authored, site, owner);
      if (rowKey === undefined) return undefined;
      const binding: ResolvedBinding = {
        field: array,
        rowKey,
        key: bindingKey(array.fieldId, rowKey),
      };
      const earlier = earlierClaim(claims, binding);
      if (earlier !== undefined) {
        refuse(
          compilation,
          'DUPLICATE_WRITER',
          `${site.at}.rowKey`,
          `${site.subject} names ${describeBinding(binding)} in operation ${String(earlier + 1)} and again in operation ${String(operationIndex + 1)}; two operations name one binding, so state each binding once`,
          { repairStated: true },
        );
        return undefined;
      }
      claims.set(binding.key, operationIndex);
      return { kind: 'removeRow', fieldId: array.fieldId, rowKey };
    }
    default:
      // Every kind is handled above; a sixth arm added to the union fails here at typecheck.
      return assertNever(kind);
  }
}

/**
 * Every alternative one owner declares, compiled for the artifact.
 *
 * `at` is the member that holds the list, e.g. `$.rules[0].suggests`, so a refusal names the
 * alternative and the operation the author can repair.
 */
export function compileSuggestions(
  compilation: Compilation,
  authored: unknown,
  at: string,
  owner: SuggestionOwner,
): CompiledSuggestions {
  const slots: SuggestionSlot[] = [];
  if (!Array.isArray(authored)) return { slots };
  const suggestions: CompiledSuggestion[] = [];
  let refused = false;
  authored.forEach((entry, suggestionIndex) => {
    if (!isRecord(entry)) return;
    const labelKey = textAt(entry, 'labelKey');
    const operations = entry['operations'];
    if (labelKey === undefined || !Array.isArray(operations)) return;
    const subject = `alternative ${String(suggestionIndex + 1)} of ${owner.description}`;
    const claims = new Map<string, number>();
    const compiled: CompiledSuggestionOperation[] = [];
    let alternativeRefused = false;
    operations.forEach((operation, operationIndex) => {
      const site: OperationSite = {
        at: `${at}[${String(suggestionIndex)}].operations[${String(operationIndex)}]`,
        subject,
      };
      const value = compileOperation(
        compilation,
        operation,
        site,
        owner,
        claims,
        operationIndex,
        slots,
      );
      if (value === undefined) {
        alternativeRefused = true;
        return;
      }
      compiled.push(value);
    });
    if (alternativeRefused || compiled.length === 0) {
      refused = true;
      return;
    }
    suggestions.push({ labelKey, operations: compiled });
  });
  return refused ? { slots } : { suggestions, slots };
}
