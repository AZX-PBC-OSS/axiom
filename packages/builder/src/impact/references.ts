import { parseExpr, readLayout } from '@azx-pbc/axiom-compiler';
import type { RawLayoutNode } from '@azx-pbc/axiom-compiler';
import { assertNever, collectReadRefs } from '@azx-pbc/axiom-runtime';
import type { AccessOverlayRule, RecordIndex } from '@azx-pbc/axiom-runtime';
import { documentIndex } from '../schema/declarations.js';
import type {
  AuthoringDocument,
  AuthoringField,
  AuthoringRule,
  AuthoringSuggestion,
} from '../schema/document.js';

/**
 * What a draft says about one field, read without compiling it.
 *
 * A builder must answer "what happens if I delete this field?" while the draft is still
 * unfinished, so the answer cannot come from a compiled artifact. It comes from the same walk the
 * compiler's own dependency report uses — the runtime's `collectReadRefs` over `parseExpr` trees —
 * and from the document members that name a field without holding an expression.
 *
 * The report separates the halves because they answer different questions:
 *
 * - `dependencyReads` is expression reads, the half a compiled artifact also reports. Its
 *   rule-sourced entries are exactly what `ruleReads` reports for that rule in an artifact
 *   compiled from the same document, so "safe to delete" cannot disagree with the compiled
 *   dependency report; layout reads and an array's `rowsFrom` reads are reported only here, and
 *   `inspectDeps` carries neither layout reads nor `rowScoped`.
 * - `references` is every non-expression slot that names the field: a rule target, a layout
 *   placement, a signature's bound coverage, an option source's key field, a test case's inputs
 *   and access references, and a natural row key's member.
 * - `messageKeys` is the message keys the declaration itself names. They are cleanup candidates,
 *   not proof of disuse: another declaration or layout node may share a key. They are not
 *   references to the field, so they stay out of `references`.
 * - `unparseable` is every expression slot the draft holds that the parser refused, and every slot
 *   that holds no text at all. Either could read any field, so while this list is non-empty no
 *   field is proven unreferenced: the caller repairs or reads the named slots before deleting.
 *
 * A rule that parses but names an undeclared field is *not* unparseable. The parser does not
 * typecheck, so its path still reports as a read of that name — which is what a typo looks like
 * from here, and is the useful answer while the author is still typing.
 *
 * Cost: one parse and one read walk per expression slot for the whole document, and one layout
 * read, held against the document's identity until the document object changes. A call is a
 * lookup plus a copy of one field's list, so reporting on every field of a large draft shares the
 * one pass instead of walking the document once per field.
 */

/**
 * One expression slot a draft states: the text to read, or the reason it holds no Expr v1 source.
 *
 * A document a host loads is only as well typed as the file it came from, so a slot can hold
 * `null`, a number or an object. A slot is still a slot — naming it unparseable is what keeps the
 * report honest — but it never reaches the parser, which expects text.
 */
export type ExpressionSlot =
  | {
      readonly source: 'rule' | 'layout' | 'field';
      /** The rule's id, the layout node's document path, or the declaring field's id. */
      readonly sourceId: string;
      /** The slot's location in the draft, in the compiler's diagnostic path spelling. */
      readonly path: string;
      readonly sourceText: string;
    }
  | {
      readonly source: 'rule' | 'layout' | 'field';
      readonly sourceId: string;
      readonly path: string;
      /** Why this slot holds no Expr v1 source text. */
      readonly refusal: string;
    };

/** One field read through an expression, with the slot that read it. */
export interface DependencyRead {
  readonly source: 'rule' | 'layout' | 'field';
  /** The rule's id, the layout node's document path, or the declaring field's id. */
  readonly sourceId: string;
  /** The expression slot that read the field. */
  readonly path: string;
  /** Whether the read happened through the rule's own item scope. */
  readonly rowScoped: boolean;
}

/** The kinds of non-expression slot that can name a field. */
export type FieldReferenceKind =
  /** A rule's `fieldId`: the field it targets, or the array an item rule addresses. */
  | 'rule_field'
  /** One entry of a rule's `fieldIds`, the targets a multi-target rule decides. */
  | 'rule_field_ids'
  /** A rule's `targetFieldId`: the row member an item rule writes or constrains. */
  | 'rule_target'
  /** A `defaultCompute` rule's `overrideFieldId`: the companion field it stores overrides in. */
  | 'rule_override'
  /** A field one of a rule's alternatives writes, `RULES-6.1.1`. */
  | 'rule_suggestion'
  /** A field one of an option's alternatives writes, `RULES-7.1.4`. */
  | 'option_suggestion'
  /** A field a rule's embedded test case supplies, redacts, writes or grants access to. */
  | 'rule_case'
  /** A layout node that places the field, or lists it among a summary's fields. */
  | 'layout_field'
  /** One entry of a `signature_capture` field's `covers`. */
  | 'signature_cover'
  /** A `dependsOn` entry, or the source field, of another field's `optionSource`. */
  | 'option_source'
  /** The member a record array's natural `rowKey` names. */
  | 'row_key';

/** One non-expression slot that names the field. */
export interface FieldReference {
  readonly kind: FieldReferenceKind;
  /** The slot's location in the draft, in the compiler's diagnostic path spelling. */
  readonly path: string;
  /** The rule the slot belongs to, for the slots that belong to one. */
  readonly ruleId?: string;
  /** The declaration the slot belongs to, for a slot owned by a field rather than a rule. */
  readonly sourceFieldId?: string;
}

/** One expression slot the parser refused. */
export interface UnparseableExpression {
  readonly source: 'rule' | 'layout' | 'field';
  readonly sourceId: string;
  readonly path: string;
  /** The parser's own reason, kept verbatim so a host shows the author what it said. */
  readonly detail: string;
}

/** The class of value a slot held, named the way a host would say it to an author. */
function heldValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'no value';
  if (Array.isArray(value)) return 'an array';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

/**
 * One slot as the draft holds it: its text, or the reason it states no Expr v1 source.
 *
 * Every slot the walk enumerates passes through here, so a rule member and a layout member cannot
 * disagree about what an unreadable value is — one records the slot, the other never drops it.
 */
function expressionSlot(
  source: 'rule' | 'layout' | 'field',
  sourceId: string,
  path: string,
  value: unknown,
): ExpressionSlot {
  return typeof value === 'string'
    ? { source, sourceId, path, sourceText: value }
    : {
        source,
        sourceId,
        path,
        refusal: `the slot holds ${heldValue(value)} where Expr v1 source belongs`,
      };
}

/** Everything one draft says about one field. */
export interface FieldReferences {
  readonly fieldId: string;
  readonly dependencyReads: readonly DependencyRead[];
  readonly references: readonly FieldReference[];
  readonly messageKeys: readonly string[];
  readonly unparseable: readonly UnparseableExpression[];
}

/**
 * Every expression slot one rule states, in the order the artifact declares them.
 *
 * The slot list is the builder's reading of the authoring document, and it is pinned against the
 * runtime's own `ruleExpressions` by a test: the two must enumerate the same trees for the same
 * rule, so a slot the compiler reads cannot go unreported here. That is why `reasons` is read only
 * for `kind: 'screen'`: the runtime folds another kind's reasons into no expression at all, and a
 * malformed draft that states one reads nothing.
 */
export function ruleExpressionSlots(rule: AuthoringRule, base: string): readonly ExpressionSlot[] {
  const slots: ExpressionSlot[] = [];
  const slot = (path: string, value: unknown): void => {
    slots.push(expressionSlot('rule', rule.ruleId, path, value));
  };
  slot(`${base}.expr`, rule.expr);
  if (rule.referWhen !== undefined) slot(`${base}.referWhen`, rule.referWhen);
  for (const [name, source] of Object.entries(rule.params ?? {})) {
    slot(`${base}.params.${name}`, source);
  }
  for (const [index, reason] of (rule.kind === 'screen' ? (rule.reasons ?? []) : []).entries()) {
    slot(`${base}.reasons[${String(index)}].when`, reason.when);
    for (const [name, source] of Object.entries(reason.params ?? {})) {
      slot(`${base}.reasons[${String(index)}].params.${name}`, source);
    }
  }
  if (rule.gate?.activeWhen !== undefined) slot(`${base}.gate.activeWhen`, rule.gate.activeWhen);
  for (const [index, item] of (rule.gate?.items ?? []).entries()) {
    slot(`${base}.gate.items[${String(index)}].expr`, item.expr);
    for (const [name, source] of Object.entries(item.params ?? {})) {
      slot(`${base}.gate.items[${String(index)}].params.${name}`, source);
    }
  }
  suggestionSlots(rule.suggests ?? [], `${base}.suggests`, slot);
  return slots;
}

/**
 * The expression slots one list of alternatives states.
 *
 * A `value` operation's expression and an `append` row template's members are Expr v1 source in an
 * authored draft, so a field either of them reads is not safe to remove. A `null`, `remove` or
 * `removeRow` operation holds no expression and contributes no slot.
 */
function suggestionSlots(
  suggestions: readonly AuthoringSuggestion[],
  base: string,
  slot: (path: string, value: unknown) => void,
): void {
  for (const [index, suggestion] of suggestions.entries()) {
    for (const [position, operation] of suggestion.operations.entries()) {
      const at = `${base}[${String(index)}].operations[${String(position)}]`;
      switch (operation.kind) {
        case 'value':
          slot(`${at}.value`, operation.value);
          break;
        case 'append':
          for (const [member, source] of Object.entries(operation.row)) {
            slot(`${at}.row.${member}`, source);
          }
          break;
        case 'null':
        case 'remove':
        case 'removeRow':
          break;
        default:
          assertNever(operation);
      }
    }
  }
}

/**
 * Every expression slot the layout states, in declaration order.
 *
 * A chrome node's `visibleWhen`, its message `params` and a summary readout's value are Expr v1
 * source in an authored document, and C11 lets a chrome condition read a declared field, so a
 * field one of them names is not safe to delete either. A member the node does not state is
 * absent rather than unreadable and contributes no slot; a member it states as something other
 * than text is a slot the report names instead of dropping.
 */
function layoutExpressionSlots(
  nodes: readonly RawLayoutNode[],
  slots: ExpressionSlot[] = [],
): readonly ExpressionSlot[] {
  for (const node of nodes) {
    const slot = (path: string, value: unknown): void => {
      if (value === undefined) return;
      slots.push(expressionSlot('layout', node.path, path, value));
    };
    slot(`${node.path}.visibleWhen`, node.visibleWhen);
    for (const [name, source] of Object.entries(node.params ?? {})) {
      slot(`${node.path}.params.${name}`, source);
    }
    for (const [index, readout] of node.readouts.entries()) {
      slot(`${node.path}.readouts[${String(index)}].value`, readout.value);
    }
    layoutExpressionSlots(node.children, slots);
  }
  return slots;
}

/** One field declaration with the location the draft places it at. */
interface PlacedField {
  readonly field: AuthoringField;
  readonly path: string;
  /** The array whose direct row member this is, which puts `$it` in scope for its expressions. */
  readonly itemFieldId?: string;
}

/** Every declaration at any nesting level, with its own `$.fields[…]` path and row scope. */
function placedFields(
  fields: readonly AuthoringField[],
  path: string,
  placed: PlacedField[] = [],
  itemFieldId?: string,
): readonly PlacedField[] {
  for (const [index, field] of fields.entries()) {
    const here = `${path}[${String(index)}]`;
    placed.push({ field, path: here, ...(itemFieldId === undefined ? {} : { itemFieldId }) });
    if (field.fields !== undefined) {
      // Only an array's direct members read `$it` as that array's row. A record nested in the row
      // has members of its own, not the array's direct row scope.
      placedFields(
        field.fields,
        `${here}.fields`,
        placed,
        field.primitive === 'array' ? field.fieldId : undefined,
      );
    }
  }
  return placed;
}

/** The message keys one declaration names, in declaration order, without repeats. */
function declarationMessageKeys(field: AuthoringField): readonly string[] {
  const keys = new Set<string>();
  for (const key of [field.labelKey, field.descriptionKey, field.placeholderKey]) {
    if (key !== undefined) keys.add(key);
  }
  for (const option of field.options ?? []) {
    keys.add(option.labelKey);
    if (option.unavailableMessageKey !== undefined) keys.add(option.unavailableMessageKey);
    if (option.unavailableWithheldMessageKey !== undefined) {
      keys.add(option.unavailableWithheldMessageKey);
    }
    for (const suggestion of option.suggests ?? []) keys.add(suggestion.labelKey);
  }
  return [...keys];
}

/**
 * Every reference a draft holds to one field, and every expression slot it could not read.
 *
 * A field id may sit inside a container — a row member is named by `targetFieldId` in an item
 * rule, by a layout leaf under the array, and by a signature's coverage — so the walk covers the
 * whole declaration tree rather than the top level only.
 *
 * One pass answers every field. The document is immutable by contract and the store rebuilds the
 * declarations a command touched, so the answer is held against the document's identity: the
 * first question parses each slot once and the next five hundred read that answer, rather than
 * parsing the document once per field. An in-place mutation would break the same immutability the
 * history's structural sharing relies on, so it is outside this contract by construction.
 */
export function referencesOf(document: AuthoringDocument, fieldId: string): FieldReferences {
  const held = documentReferencesOf(document);
  // Fresh arrays per answer: the index is shared, and the caller's list is the caller's to hold.
  return {
    fieldId,
    dependencyReads: [...(held.dependencyReads.get(fieldId) ?? [])],
    references: [...(held.references.get(fieldId) ?? [])],
    messageKeys: [...(held.messageKeys.get(fieldId) ?? [])],
    unparseable: [...held.unparseable],
  };
}

/** One document's whole read answer, built once and shared by every field's question. */
interface DocumentReferences {
  readonly dependencyReads: ReadonlyMap<string, readonly DependencyRead[]>;
  readonly references: ReadonlyMap<string, readonly FieldReference[]>;
  readonly messageKeys: ReadonlyMap<string, readonly string[]>;
  readonly unparseable: readonly UnparseableExpression[];
}

/** Answers keyed by the document object the walk read. */
const documentReferences = new WeakMap<AuthoringDocument, DocumentReferences>();

/** The expression slots this process has parsed; a measurement hook, never an input. */
let slotParses = 0;

/** The expression slots the impact walk has parsed since the process started. */
export function expressionSlotParses(): number {
  return slotParses;
}

/** Adds one reference to the list keyed by the field it names. */
function pushReference(
  references: Map<string, FieldReference[]>,
  fieldId: string,
  reference: FieldReference,
): void {
  const held = references.get(fieldId);
  if (held === undefined) references.set(fieldId, [reference]);
  else held.push(reference);
}

/** Adds one read to the list keyed by the field it read. */
function pushRead(
  reads: Map<string, DependencyRead[]>,
  fieldId: string,
  read: DependencyRead,
): void {
  const held = reads.get(fieldId);
  if (held === undefined) reads.set(fieldId, [read]);
  else held.push(read);
}

/** Adds one message key to the list the declaration it belongs to names. */
function pushMessageKey(keys: Map<string, string[]>, fieldId: string, key: string): void {
  const held = keys.get(fieldId);
  if (held === undefined) keys.set(fieldId, [key]);
  else held.push(key);
}

/** Reads every slot the draft states, recording each read under the field it read. */
function readSlots(
  slots: readonly ExpressionSlot[],
  itemFieldId: string | undefined,
  index: RecordIndex,
  dependencyReads: Map<string, DependencyRead[]>,
  unparseable: UnparseableExpression[],
): void {
  for (const slot of slots) {
    if ('refusal' in slot) {
      unparseable.push({
        source: slot.source,
        sourceId: slot.sourceId,
        path: slot.path,
        detail: slot.refusal,
      });
      continue;
    }
    slotParses += 1;
    const parsed = parseExpr(slot.sourceText);
    if (!parsed.ok) {
      unparseable.push({
        source: slot.source,
        sourceId: slot.sourceId,
        path: slot.path,
        detail: parsed.diagnostics[0]?.detail ?? 'the expression does not parse',
      });
      continue;
    }
    // One slot at a time rather than one batch per rule: the report names the slot a read came
    // from, and a batch walk merges the slots' reads into one set with no way back.
    for (const read of collectReadRefs([parsed.node], index, itemFieldId).reads) {
      pushRead(dependencyReads, read.fieldId, {
        source: slot.source,
        sourceId: slot.sourceId,
        path: slot.path,
        rowScoped: read.rowScoped,
      });
    }
  }
}

/** Builds, or returns, one document's whole read answer. */
function documentReferencesOf(document: AuthoringDocument): DocumentReferences {
  const cached = documentReferences.get(document);
  if (cached !== undefined) return cached;

  const index = documentIndex(document);
  const dependencyReads = new Map<string, DependencyRead[]>();
  const references = new Map<string, FieldReference[]>();
  const messageKeys = new Map<string, string[]>();
  const unparseable: UnparseableExpression[] = [];
  const add = (target: string, reference: FieldReference): void =>
    pushReference(references, target, reference);

  for (const [position, rule] of (document.rules ?? []).entries()) {
    const base = `$.rules[${String(position)}]`;
    readSlots(
      ruleExpressionSlots(rule, base),
      rule.scope === 'item' ? rule.fieldId : undefined,
      index,
      dependencyReads,
      unparseable,
    );
    addRuleFieldReferences(rule, base, add);
  }

  const layout = readLayout(document);
  readSlots(layoutExpressionSlots(layout), undefined, index, dependencyReads, unparseable);
  addLayoutFieldReferences(layout, add);

  for (const { field, path, itemFieldId } of placedFields(document.fields, '$.fields')) {
    addDeclarationFieldReferences(field, path, add);
    // An array's `rowsFrom` is Expr v1 source in an authored draft, so a field it reads is not
    // safe to remove either. It evaluates in the array's scope rather than an item's, so the read
    // is not row-scoped.
    if (field.rowsFrom !== undefined) {
      readSlots(
        [expressionSlot('field', field.fieldId, `${path}.rowsFrom`, field.rowsFrom)],
        undefined,
        index,
        dependencyReads,
        unparseable,
      );
    }
    // An option's availability and the alternatives it offers are authored source too, so a read
    // through one is a read the author cannot delete the field behind.
    for (const [position, option] of (field.options ?? []).entries()) {
      const at = `${path}.options[${String(position)}]`;
      const slots: ExpressionSlot[] = [];
      const slot = (slotPath: string, value: unknown): void => {
        slots.push(expressionSlot('field', field.fieldId, slotPath, value));
      };
      if (option.availableWhen !== undefined) slot(`${at}.availableWhen`, option.availableWhen);
      for (const [name, source] of Object.entries(option.unavailableParams ?? {})) {
        slot(`${at}.unavailableParams.${name}`, source);
      }
      suggestionSlots(option.suggests ?? [], `${at}.suggests`, slot);
      readSlots(slots, itemFieldId, index, dependencyReads, unparseable);
    }
    // A declaration's conditions compile into rules, but the authored draft holds the source on
    // the declaration. A field a `visibleWhen`/`requiredWhen` reads is as dependent as a field a
    // declared rule reads; omitting these slots let a remove leave `UNKNOWN_IDENTIFIER` behind.
    for (const member of ['visibleWhen', 'requiredWhen'] as const) {
      const source = field[member];
      if (source === undefined) continue;
      readSlots(
        [expressionSlot('field', field.fieldId, `${path}.${member}`, source)],
        itemFieldId,
        index,
        dependencyReads,
        unparseable,
      );
    }
    for (const key of declarationMessageKeys(field)) {
      pushMessageKey(messageKeys, field.fieldId, key);
    }
  }

  const built: DocumentReferences = { dependencyReads, references, messageKeys, unparseable };
  documentReferences.set(document, built);
  return built;
}

/**
 * The field one access rule's match names, or `undefined` for a section rule.
 *
 * A match spells three ways: the exact id, `id.*` for a container, and `id@…` for a row or a
 * template. None of the three is a second field id, so the reference belongs to the base the
 * match starts with — which is the id a delete question asks about.
 */
function accessMatchFieldId(rule: AccessOverlayRule): string | undefined {
  if (rule.kind === 'section') return undefined;
  const at = rule.match.indexOf('@');
  const base = at === -1 ? rule.match : rule.match.slice(0, at);
  return base.endsWith('.*') ? base.slice(0, -2) : base;
}

/** One reference a rule member states, filed under the field it names. */
function ruleReference(
  rule: AuthoringRule,
  kind: FieldReferenceKind,
  path: string,
): FieldReference {
  return { kind, path, ruleId: rule.ruleId };
}

/** Files the rule members that name a field without holding an expression. */
function addRuleFieldReferences(
  rule: AuthoringRule,
  base: string,
  add: (fieldId: string, reference: FieldReference) => void,
): void {
  if (rule.fieldId !== undefined)
    add(rule.fieldId, ruleReference(rule, 'rule_field', `${base}.fieldId`));
  for (const [index, target] of (rule.fieldIds ?? []).entries()) {
    add(target, ruleReference(rule, 'rule_field_ids', `${base}.fieldIds[${String(index)}]`));
  }
  if (rule.targetFieldId !== undefined) {
    add(rule.targetFieldId, ruleReference(rule, 'rule_target', `${base}.targetFieldId`));
  }
  if (rule.overrideFieldId !== undefined) {
    add(rule.overrideFieldId, ruleReference(rule, 'rule_override', `${base}.overrideFieldId`));
  }
  for (const [index, testCase] of (rule.testCases ?? []).entries()) {
    const at = `${base}.testCases[${String(index)}]`;
    for (const key of Object.keys(testCase.values ?? {})) {
      add(key, ruleReference(rule, 'rule_case', `${at}.values.${key}`));
    }
    for (const member of ['redacted', 'sessionWrites'] as const) {
      for (const [refIndex, reference] of (testCase[member] ?? []).entries()) {
        add(
          reference.fieldId,
          ruleReference(rule, 'rule_case', `${at}.${member}[${String(refIndex)}].fieldId`),
        );
      }
    }
    const overlay = testCase.accessOverlay;
    for (const [allowIndex, allowed] of (overlay?.allowMaskedRead ?? []).entries()) {
      add(
        allowed,
        ruleReference(
          rule,
          'rule_case',
          `${at}.accessOverlay.allowMaskedRead[${String(allowIndex)}]`,
        ),
      );
    }
    for (const [ruleIndex, accessRule] of (overlay?.rules ?? []).entries()) {
      const named = accessMatchFieldId(accessRule);
      if (named === undefined) continue;
      add(
        named,
        ruleReference(rule, 'rule_case', `${at}.accessOverlay.rules[${String(ruleIndex)}].match`),
      );
    }
  }
  addSuggestionReferences(
    rule.suggests ?? [],
    `${base}.suggests`,
    'rule_suggestion',
    add,
    rule.ruleId,
  );
}

/** Files the fields one list of alternatives writes, including each member an append template states. */
function addSuggestionReferences(
  suggestions: readonly AuthoringSuggestion[],
  base: string,
  kind: 'rule_suggestion' | 'option_suggestion',
  add: (fieldId: string, reference: FieldReference) => void,
  ruleId?: string,
  sourceFieldId?: string,
): void {
  const reference = (path: string): FieldReference => ({
    kind,
    path,
    ...(ruleId === undefined ? {} : { ruleId }),
    ...(sourceFieldId === undefined ? {} : { sourceFieldId }),
  });
  for (const [index, suggestion] of suggestions.entries()) {
    for (const [position, operation] of suggestion.operations.entries()) {
      const at = `${base}[${String(index)}].operations[${String(position)}]`;
      switch (operation.kind) {
        case 'value':
        case 'null':
        case 'remove':
          add(operation.ref.fieldId, reference(`${at}.ref.fieldId`));
          break;
        case 'append':
          add(operation.fieldId, reference(`${at}.fieldId`));
          for (const member of Object.keys(operation.row)) {
            add(member, reference(`${at}.row.${member}`));
          }
          break;
        case 'removeRow':
          add(operation.fieldId, reference(`${at}.fieldId`));
          break;
        default:
          assertNever(operation);
      }
    }
  }
}

/** Files the layout slots that place or list a field. */
function addLayoutFieldReferences(
  nodes: readonly RawLayoutNode[],
  add: (fieldId: string, reference: FieldReference) => void,
): void {
  const visit = (node: RawLayoutNode): void => {
    if (node.fieldId !== undefined) {
      add(node.fieldId, { kind: 'layout_field', path: `${node.path}.fieldId` });
    }
    for (const [index, name] of node.fields.entries()) {
      add(name, { kind: 'layout_field', path: `${node.path}.fields[${String(index)}]` });
    }
    for (const child of node.children) visit(child);
  };
  for (const node of nodes) visit(node);
}

/** Files the declaration members that name another field. */
function addDeclarationFieldReferences(
  field: AuthoringField,
  path: string,
  add: (fieldId: string, reference: FieldReference) => void,
): void {
  if (field.rowKey?.mode === 'natural' && field.rowKey.fieldId !== undefined) {
    add(field.rowKey.fieldId, { kind: 'row_key', path: `${path}.rowKey.fieldId` });
  }
  for (const [index, covered] of (field.covers ?? []).entries()) {
    add(covered, { kind: 'signature_cover', path: `${path}.covers[${String(index)}]` });
  }
  const optionSource = field.optionSource;
  if (optionSource?.kind === 'field') {
    add(optionSource.fieldId, { kind: 'option_source', path: `${path}.optionSource.fieldId` });
  }
  if (optionSource?.kind === 'host') {
    for (const [index, depended] of (optionSource.dependsOn ?? []).entries()) {
      add(depended, {
        kind: 'option_source',
        path: `${path}.optionSource.dependsOn[${String(index)}]`,
      });
    }
  }
  for (const [index, option] of (field.options ?? []).entries()) {
    addSuggestionReferences(
      option.suggests ?? [],
      `${path}.options[${String(index)}].suggests`,
      'option_suggestion',
      add,
      undefined,
      field.fieldId,
    );
  }
}
