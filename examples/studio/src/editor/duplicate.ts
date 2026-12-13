import type {
  AddFieldSpec,
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringSuggestionOperation,
  AuthoringTestCase,
  EditFieldSpec,
  FieldDeclarationSpec,
  ScalarPrimitive,
  SuggestionSpec,
  TranslationEntry,
} from '@azx-pbc/axiom-builder';
import {
  admitsLocale,
  documentTextLocale,
  layoutIndex,
  optionAvailabilityMessageKey,
  optionMessageKey,
  suggestFieldId,
} from '@azx-pbc/axiom-builder';
import { parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import { assertNever, DATASET_BUILTINS, sha256Hex } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';
import { documentNames } from '../copy.js';
import { declaredFields, fieldById } from './commands.js';

/**
 * Duplicating a question: the one place a copy of a declaration is built.
 *
 * The canvas's Duplicate action is the only caller, and it treats the result as a list of store
 * commands rather than a document edit, so every member the source declares has to be restated
 * here rather than carried on a mutated object.
 */

/** A completed duplicate: what to dispatch, and the row the canvas should select afterwards. */
export interface DuplicatedField {
  readonly commands: readonly AuthoringCommand[];
  readonly fieldId: string;
}

/**
 * `source` with every reference to `from` addressed to `to`, and no other value touched.
 *
 * A condition is Expr v1 source, so text substitution cannot tell a reference from a literal: in
 * `f_q == "f_q"` only the left operand names the question, and rewriting the quoted answer would
 * change what the copy compares. The draft also holds source the author has not finished, so text
 * the parser refuses is carried as it stands rather than guessed at; a copy of a declaration whose
 * condition does not compile yet keeps the author's words, not a worse guess at them.
 */
function renameExpression(source: string, from: string, to: string): string {
  const parsed = parseExpr(source);
  if (!parsed.ok) return source;
  const renamed = renamePaths(parsed.node, from, to, false);
  // Nothing read the source question, so the author's own spelling is kept rather than
  // canonicalised: a copy must not restate a condition it does not change.
  if (renamed === parsed.node) return source;
  const printed = printExpr(renamed);
  // A tree that parsed is inside the budget its printed form is measured against, so a refusal
  // here would be a compiler defect rather than a state of this draft; the original text is
  // still the one the author wrote, so it is kept rather than half-rewritten.
  return printed.ok ? printed.source : source;
}

/**
 * `node` with each path rooted at `from` rooted at `to`, or the same node when nothing names it.
 *
 * Identity is the report of whether a rewrite happened, so the caller can keep the author's
 * spelling for a tree that never referred to the source question. A path names a question by its
 * leading segment, so `f_q` and `f_rows.f_code` both travel while `f_q_other` does not.
 */
function renamePaths(node: ExprNode, from: string, to: string, shadowed: boolean): ExprNode {
  switch (node.kind) {
    case 'literal':
      return node;
    case 'path':
      return shadowed || !(node.path === from || node.path.startsWith(`${from}.`))
        ? node
        : { ...node, path: `${to}${node.path.slice(from.length)}` };
    case 'list': {
      const items = node.items.map((item) => renamePaths(item, from, to, shadowed));
      return items.every((item, index) => item === node.items[index]) ? node : { ...node, items };
    }
    case 'and':
    case 'or':
    case 'coalesce': {
      const args = node.args.map((arg) => renamePaths(arg, from, to, shadowed));
      return args.every((arg, index) => arg === node.args[index]) ? node : { ...node, args };
    }
    case 'call': {
      // The first operand of a table built-in names a dataset rather than reading a question, even
      // though the grammar spells it as a path. A table id may equal a field id, so that operand is
      // the one a rename must not touch; every other argument is read normally.
      const args = node.args.map((arg, index) =>
        index === 0 && DATASET_BUILTINS.has(node.op) ? arg : renamePaths(arg, from, to, shadowed),
      );
      return args.every((arg, index) => arg === node.args[index]) ? node : { ...node, args };
    }
    case 'not': {
      const [inner] = node.args;
      const renamed = renamePaths(inner, from, to, shadowed);
      return renamed === inner ? node : { kind: 'not', args: [renamed] };
    }
    case 'compare': {
      const [left, right] = node.args;
      const renamedLeft = renamePaths(left, from, to, shadowed);
      const renamedRight = renamePaths(right, from, to, shadowed);
      return renamedLeft === left && renamedRight === right
        ? node
        : { kind: 'compare', op: node.op, args: [renamedLeft, renamedRight] };
    }
    case 'if': {
      const [condition, whenTrue, whenFalse] = node.args;
      const renamedCondition = renamePaths(condition, from, to, shadowed);
      const renamedTrue = renamePaths(whenTrue, from, to, shadowed);
      const renamedFalse = renamePaths(whenFalse, from, to, shadowed);
      return renamedCondition === condition &&
        renamedTrue === whenTrue &&
        renamedFalse === whenFalse
        ? node
        : { kind: 'if', args: [renamedCondition, renamedTrue, renamedFalse] };
    }
    case 'comprehension': {
      // A binder may be named for a field; inside its body that name is the element, not a read.
      const source = renamePaths(node.source, from, to, shadowed);
      const bound = shadowed || node.binder.name === from;
      const valueExpr =
        node.valueExpr === undefined ? undefined : renamePaths(node.valueExpr, from, to, bound);
      const predicate =
        node.predicate === undefined ? undefined : renamePaths(node.predicate, from, to, bound);
      if (source === node.source && valueExpr === node.valueExpr && predicate === node.predicate) {
        return node;
      }
      return {
        ...node,
        source,
        ...(valueExpr === undefined ? {} : { valueExpr }),
        ...(predicate === undefined ? {} : { predicate }),
      };
    }
    default:
      return assertNever(node);
  }
}

/** Add every comprehension binder in `node` to `into`. */
function collectBinderNames(node: ExprNode, into: Set<string>): void {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return;
    case 'list':
      for (const item of node.items) collectBinderNames(item, into);
      return;
    case 'and':
    case 'or':
    case 'coalesce':
    case 'call':
    case 'not':
    case 'compare':
    case 'if':
      for (const arg of node.args) collectBinderNames(arg, into);
      return;
    case 'comprehension':
      into.add(node.binder.name);
      collectBinderNames(node.source, into);
      if (node.valueExpr !== undefined) collectBinderNames(node.valueExpr, into);
      if (node.predicate !== undefined) collectBinderNames(node.predicate, into);
      return;
    default:
      return assertNever(node);
  }
}

/** Every Expr v1 source string a copied declaration can rewrite. */
function copiedExpressionSources(field: CopyableField): readonly string[] {
  const sources = [field.requiredWhen, field.visibleWhen, field.rowsFrom].filter(
    (source): source is string => source !== undefined,
  );
  for (const option of field.options ?? []) {
    if (option.availableWhen !== undefined) sources.push(option.availableWhen);
    sources.push(...Object.values(option.unavailableParams ?? {}));
    for (const suggestion of option.suggests ?? []) {
      for (const operation of suggestion.operations) {
        switch (operation.kind) {
          case 'value':
            sources.push(operation.value);
            break;
          case 'append':
            sources.push(...Object.values(operation.row));
            break;
          case 'null':
          case 'remove':
          case 'removeRow':
            break;
          default:
            return assertNever(operation);
        }
      }
    }
  }
  return sources;
}

/**
 * Keep the copy's id distinct from every binder its expressions already declare.
 *
 * A binder may have the same spelling as a field. If the copy took that name, rewriting a free
 * source reference inside the binder's body would capture it as the element instead. Avoiding the
 * name preserves the author's binder and needs no second alpha-renaming implementation.
 */
function reserveCopiedExpressionBinders(field: CopyableField, taken: Set<string>): void {
  for (const source of copiedExpressionSources(field)) {
    const parsed = parseExpr(source);
    if (parsed.ok) collectBinderNames(parsed.node, taken);
  }
}

/** The text one message key states in the language the copy is written in, and nothing else. */
function statedText(document: AuthoringDocument, key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  const text = document.messages[key]?.[documentTextLocale(document) ?? 'en'];
  return text === undefined || text === '' ? undefined : text;
}

/**
 * The commands that file every text one source key states under the copy's own key.
 *
 * A sentence is inherited in every language the document declares, not only the one the copy's
 * own label is written in: a translator's work on the source belongs to the question's meaning,
 * and a copy that dropped it would send the same sentence back for translation. A locale the
 * document does not declare is skipped, because a text filed under it would render nowhere.
 */
function inheritedTexts(
  document: AuthoringDocument,
  sourceKey: string | undefined,
  targetKey: string,
): readonly TranslationEntry[] {
  const entry = sourceKey === undefined ? undefined : document.messages[sourceKey];
  if (entry === undefined) return [];
  return Object.entries(entry)
    .filter(([locale, text]) => text !== '' && admitsLocale(document, locale))
    .map(([locale, text]) => ({ messageKey: targetKey, locale, text }));
}

/**
 * The key a copied alternative is filed under.
 *
 * A store-minted key is `<owner>.suggestion.<slug of the label>`, so keeping the segment under the
 * copy's owner keeps the copy's key canonical and recognisable beside its source. A custom key
 * outside that namespace gets a digest of its whole spelling: slugging alone would merge keys such
 * as `shared.foo_bar` and `shared.foo.bar` into one slot.
 */
function copySuggestionKey(sourceKey: string, sourceOwner: string, copyOwner: string): string {
  const prefix = `${sourceOwner}.suggestion.`;
  return sourceKey.startsWith(prefix)
    ? `${copyOwner}.suggestion.${sourceKey.slice(prefix.length)}`
    : `${copyOwner}.suggestion.value_${sha256Hex(sourceKey).slice(0, 16)}`;
}

/**
 * Whether the Duplicate action applies to one declaration.
 *
 * A record's members are its declaration, so there is nothing to copy underneath it; a layout leaf
 * whose declaration is missing is a draft state with the same answer. This is the cheap question a
 * menu asks on every render, kept beside `duplicateField` so the two cannot disagree.
 */
export function canDuplicate(document: AuthoringDocument, fieldId: string): boolean {
  return copyableField(document, fieldId) !== undefined;
}

/** A declaration a copy can restate: every primitive the action copies, with its domain narrowed. */
type CopyableField = AuthoringField & { readonly primitive: ScalarPrimitive | 'array' };

/** Whether one declaration is a self-contained question this command list can restate. */
function isCopyableField(field: AuthoringField): field is CopyableField {
  // A record array's members are its declaration just as a record's are. `addField` cannot restate
  // that tree, so the action stays unavailable rather than producing a scalar list with no rows.
  return field.primitive !== 'record' && field.fields === undefined;
}

/** The declaration a copy restates, or `undefined` when there is nothing the action can copy. */
function copyableField(document: AuthoringDocument, fieldId: string): CopyableField | undefined {
  const field = fieldById(document, fieldId);
  return field !== undefined && isCopyableField(field) ? field : undefined;
}

/**
 * A deep copy of one question, placed immediately after it under the same container.
 *
 * A copy that drops `required`, the bounds, the help text, a choice's availability or the
 * conditions is weaker than its source and weaker without saying so, so every declaration member
 * that compiles into behaviour travels with the copy. The copy's own message keys are minted from
 * its new id and the source's text is written under them in every language: two questions may
 * share a sentence, but editing one must not edit the other. A slot the source names without
 * stating text keeps that empty slot on the copy, which the compile reports as an unresolved
 * message key on the draft until someone writes it. Conditions are copied with self-references
 * rewritten to the copy; rules that target the source are not copied, because a rule is a separate
 * declaration an author reviews. The question's own label is the one exception to inherited text:
 * it is the author's sentence plus a word this host says, so its translations begin as gaps.
 *
 * The inherited texts travel as one `importTranslations` batch, last, because every key they fill
 * is named by the commands before them and because the store commits one draft change per entry;
 * a copy is then a handful of undo steps rather than one per language.
 */
export function duplicateField(
  document: AuthoringDocument,
  fieldId: string,
): DuplicatedField | undefined {
  const field = copyableField(document, fieldId);
  if (field === undefined) return undefined;
  const placement = layoutIndex(document).placementOf(fieldId);
  const sourceLabel = statedText(document, field.labelKey) ?? field.fieldId;
  // The copy's name is content the store files under the document's default language, so the
  // suffix follows that language rather than the page's.
  const label = documentNames(document).copyOf(sourceLabel);
  const spec = copySpec(document, field, label);
  const taken = new Set(declaredFields(document.fields).map((entry) => entry.fieldId));
  reserveCopiedExpressionBinders(field, taken);
  const copyId = suggestFieldId(label, taken);
  const parent = placement?.node.parent;
  const index = placement === undefined ? undefined : placement.node.index + 1;
  const next: AddFieldSpec = {
    ...spec,
    fieldId: copyId,
    placement: 'append',
    ...(parent === undefined ? {} : { parent }),
    ...(index === undefined ? {} : { index }),
    ...(placement === undefined || placement.colSpan === 1 ? {} : { colSpan: placement.colSpan }),
  };
  const copied = copyDeclaration(document, field, copyId);
  const words = copyMetadataCommands(document, field, copyId);
  const availability = copyAvailabilityCommands(document, field, copyId);
  const retiredOptions: AuthoringCommand[] = (field.options ?? []).flatMap((option) =>
    option.deprecated === true
      ? [{ kind: 'deprecateOption' as const, fieldId: copyId, code: option.code }]
      : [],
  );
  const translations: TranslationEntry[] = [
    ...copyOptionLabelTexts(document, field, copyId),
    ...copied.texts,
    ...words.texts,
    ...availability.texts,
  ];
  return {
    commands: [
      { kind: 'addField', field: next },
      // The declaration, the help keys and the availability slots must be named before any text
      // is filed under them, because the store refuses a text whose key nothing declares.
      ...(Object.keys(copied.declaration).length === 0
        ? []
        : [
            {
              kind: 'setFieldDeclaration' as const,
              fieldId: copyId,
              declaration: copied.declaration,
            },
          ]),
      ...words.commands,
      ...availability.commands,
      ...retiredOptions,
      ...(translations.length === 0 ? [] : [{ kind: 'importTranslations' as const, translations }]),
    ],
    fieldId: copyId,
  };
}

/** The declaration a copy carries: every member a new id can keep without rewriting its messages. */
function copySpec(
  document: AuthoringDocument,
  field: CopyableField,
  label: string,
): Omit<AddFieldSpec, 'fieldId' | 'placement' | 'parent'> {
  const primitive: ScalarPrimitive | 'array' = field.primitive;
  const currency = field.currency ?? field.items?.currency;
  const scale = field.scale ?? field.items?.scale;
  const units = field.units ?? field.items?.units;
  const unit = field.unit ?? field.items?.unit;
  const options =
    field.options === undefined
      ? undefined
      : field.options.map((option) => ({
          code: option.code,
          // A choice whose label text the catalogue lacks states its code rather than filing a
          // message key as prose; the inherited languages below then fill what does exist.
          label: statedText(document, option.labelKey) ?? String(option.code),
        }));
  return {
    label,
    primitive,
    ...(field.control === undefined ? {} : { control: field.control }),
    ...(field.items === undefined ? {} : { items: field.items.primitive }),
    ...(currency === undefined ? {} : { currency }),
    ...(scale === undefined ? {} : { scale }),
    ...(units === undefined ? {} : { units }),
    ...(unit === undefined ? {} : { unit }),
    ...(field.step === undefined ? {} : { step: field.step }),
    ...(options === undefined ? {} : { options }),
    ...(field.optionSource === undefined ? {} : { optionSource: field.optionSource }),
    ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
    ...(field.covers === undefined ? {} : { covers: field.covers }),
    ...(field.annotations === undefined ? {} : { annotations: field.annotations }),
  };
}

/** The source's choice labels in the languages the store did not already write with the field. */
function copyOptionLabelTexts(
  document: AuthoringDocument,
  field: AuthoringField,
  copyId: string,
): readonly TranslationEntry[] {
  const written = documentTextLocale(document);
  return (field.options ?? []).flatMap((option) =>
    inheritedTexts(document, option.labelKey, optionMessageKey([copyId], option.code)).filter(
      (text) => text.locale !== written,
    ),
  );
}

/** One case's access overlay, with field-based rules addressed to the copy. */
function copyAccessOverlay(
  overlay: NonNullable<AuthoringTestCase['accessOverlay']>,
  from: string,
  to: string,
): NonNullable<AuthoringTestCase['accessOverlay']> {
  return {
    ...overlay,
    ...(overlay.allowMaskedRead === undefined
      ? {}
      : {
          allowMaskedRead: overlay.allowMaskedRead.map((fieldId) =>
            fieldId === from ? to : fieldId,
          ),
        }),
    rules: overlay.rules.map((rule) => {
      let match = rule.match;
      switch (rule.kind) {
        case 'exact':
          if (match === from || match.startsWith(`${from}@`))
            match = `${to}${match.slice(from.length)}`;
          break;
        case 'template':
          if (match === `${from}@*`) match = `${to}@*`;
          break;
        case 'container':
          if (match === from || match === `${from}.*`) match = `${to}${match.slice(from.length)}`;
          break;
        case 'section':
          break;
        default:
          return assertNever(rule.kind);
      }
      return match === rule.match ? rule : { ...rule, match };
    }),
  };
}

/** One evidence list, with values and access references addressed to the copy. */
function copyTestCases(
  cases: readonly AuthoringTestCase[],
  from: string,
  to: string,
): readonly AuthoringTestCase[] {
  return cases.map((testCase) => ({
    ...testCase,
    values: Object.fromEntries(
      Object.entries(testCase.values).map(([fieldId, value]) => [
        fieldId === from ? to : fieldId,
        value,
      ]),
    ),
    ...(testCase.accessOverlay === undefined
      ? {}
      : { accessOverlay: copyAccessOverlay(testCase.accessOverlay, from, to) }),
    ...(testCase.redacted === undefined
      ? {}
      : { redacted: testCase.redacted.map((reference) => rebind(reference, from, to)) }),
    ...(testCase.sessionWrites === undefined
      ? {}
      : { sessionWrites: testCase.sessionWrites.map((reference) => rebind(reference, from, to)) }),
  }));
}

/** The declaration members the copy states, and the sentences they inherit. */
function copyDeclaration(
  document: AuthoringDocument,
  field: AuthoringField,
  copyId: string,
): { readonly declaration: FieldDeclarationSpec; readonly texts: readonly TranslationEntry[] } {
  const texts: TranslationEntry[] = [];
  /**
   * The copy's own key for one inherited sentence, with every language filed under it.
   *
   * The segment is the member's lower-case spelling, because a message key is a dotted lower-case
   * identifier while the member that names the slot is camelCase. A source that names a key but
   * states no text keeps the slot on the copy too: the gap belongs to the declaration, and the
   * translation panel reports it there.
   */
  const inherit = (segment: string, sourceKey: string): string => {
    const key = `${copyId}.${segment}`;
    texts.push(...inheritedTexts(document, sourceKey, key));
    return key;
  };
  const hasRequirement = field.required === true || field.requiredWhen !== undefined;
  const declaration: FieldDeclarationSpec = {
    ...(field.required === true ? { required: true } : {}),
    ...(field.requiredWhen === undefined
      ? {}
      : { requiredWhen: renameExpression(field.requiredWhen, field.fieldId, copyId) }),
    ...(hasRequirement && field.requiredMessageKey !== undefined
      ? { requiredMessageKey: inherit('required', field.requiredMessageKey) }
      : {}),
    ...(field.visibleWhen === undefined
      ? {}
      : { visibleWhen: renameExpression(field.visibleWhen, field.fieldId, copyId) }),
    ...(field.minLength === undefined
      ? {}
      : {
          minLength: field.minLength,
          ...(field.minLengthMessageKey === undefined
            ? {}
            : { minLengthMessageKey: inherit('minlength', field.minLengthMessageKey) }),
        }),
    ...(field.maxLength === undefined
      ? {}
      : {
          maxLength: field.maxLength,
          ...(field.maxLengthMessageKey === undefined
            ? {}
            : { maxLengthMessageKey: inherit('maxlength', field.maxLengthMessageKey) }),
        }),
    ...(field.minimum === undefined
      ? {}
      : {
          minimum: field.minimum,
          ...(field.minimumMessageKey === undefined
            ? {}
            : { minimumMessageKey: inherit('minimum', field.minimumMessageKey) }),
        }),
    ...(field.maximum === undefined
      ? {}
      : {
          maximum: field.maximum,
          ...(field.maximumMessageKey === undefined
            ? {}
            : { maximumMessageKey: inherit('maximum', field.maximumMessageKey) }),
        }),
    ...(field.minItems === undefined ? {} : { minItems: field.minItems }),
    ...(field.maxItems === undefined ? {} : { maxItems: field.maxItems }),
    ...(field.accept === undefined ? {} : { accept: field.accept }),
    ...(field.minBytes === undefined ? {} : { minBytes: field.minBytes }),
    ...(field.maxBytes === undefined ? {} : { maxBytes: field.maxBytes }),
    ...(field.rowsFrom === undefined
      ? {}
      : { rowsFrom: renameExpression(field.rowsFrom, field.fieldId, copyId) }),
    ...(field.maxScale === undefined
      ? {}
      : {
          maxScale: field.maxScale,
          ...(field.maxScaleMessageKey === undefined
            ? {}
            : { maxScaleMessageKey: inherit('maxscale', field.maxScaleMessageKey) }),
        }),
    ...(field.requiredTestCases === undefined
      ? {}
      : {
          requiredTestCases: copyTestCases(field.requiredTestCases, field.fieldId, copyId),
        }),
    ...(field.visibleWhenTestCases === undefined
      ? {}
      : {
          visibleWhenTestCases: copyTestCases(field.visibleWhenTestCases, field.fieldId, copyId),
        }),
    ...(field.minimumTestCases === undefined
      ? {}
      : { minimumTestCases: copyTestCases(field.minimumTestCases, field.fieldId, copyId) }),
    ...(field.maximumTestCases === undefined
      ? {}
      : { maximumTestCases: copyTestCases(field.maximumTestCases, field.fieldId, copyId) }),
    ...(field.minLengthTestCases === undefined
      ? {}
      : { minLengthTestCases: copyTestCases(field.minLengthTestCases, field.fieldId, copyId) }),
    ...(field.maxLengthTestCases === undefined
      ? {}
      : { maxLengthTestCases: copyTestCases(field.maxLengthTestCases, field.fieldId, copyId) }),
  };
  return { declaration, texts };
}

/**
 * The availability each of the copy's choices states, as the store's own command.
 *
 * A condition, its reason, its arguments and its alternatives are one declaration in the store, so
 * they travel as one: a copy that kept the condition and dropped the reason would refuse a choice
 * without saying why. Each sentence is stated as the key the copy files it under rather than as
 * text, because a key is what lets the copy inherit every language the source states; the store
 * mints keys from text in the document's own language only.
 */
function copyAvailabilityCommands(
  document: AuthoringDocument,
  field: AuthoringField,
  copyId: string,
): { readonly commands: readonly AuthoringCommand[]; readonly texts: readonly TranslationEntry[] } {
  const commands: AuthoringCommand[] = [];
  const texts: TranslationEntry[] = [];
  for (const option of field.options ?? []) {
    if (option.availableWhen === undefined) continue;
    const owner = optionMessageKey([copyId], option.code);
    const reasonKey = optionAvailabilityMessageKey([copyId], option.code);
    const usedSuggestionKeys = new Set<string>();
    const suggests = (option.suggests ?? []).map((suggestion): SuggestionSpec => {
      const base = copySuggestionKey(suggestion.labelKey, option.labelKey, owner);
      let labelKey = base;
      let disambiguator = 2;
      // A hand-authored source may share one slot between alternatives. The copy separates those
      // slots so editing one alternative cannot rewrite its sibling.
      while (usedSuggestionKeys.has(labelKey)) {
        labelKey = `${base}_${String(disambiguator)}`;
        disambiguator += 1;
      }
      usedSuggestionKeys.add(labelKey);
      texts.push(...inheritedTexts(document, suggestion.labelKey, labelKey));
      return {
        label: { key: labelKey },
        operations: suggestion.operations.map((operation) =>
          copyOperation(operation, field.fieldId, copyId),
        ),
      };
    });
    if (option.unavailableMessageKey !== undefined) {
      texts.push(...inheritedTexts(document, option.unavailableMessageKey, reasonKey));
    }
    // The alternate replaces the sentence and arguments the copy restates, so it moves with them
    // and keeps every language the source filed under it.
    const withheldKey = `${reasonKey}.withheld`;
    if (option.unavailableWithheldMessageKey !== undefined) {
      texts.push(...inheritedTexts(document, option.unavailableWithheldMessageKey, withheldKey));
    }
    const params =
      option.unavailableParams === undefined || option.unavailableMessageKey === undefined
        ? undefined
        : Object.fromEntries(
            Object.entries(option.unavailableParams).map(([name, source]) => [
              name,
              renameExpression(source, field.fieldId, copyId),
            ]),
          );
    commands.push({
      kind: 'setOptionAvailability',
      fieldId: copyId,
      code: option.code,
      availability: {
        availableWhen: renameExpression(option.availableWhen, field.fieldId, copyId),
        ...(option.unavailableMessageKey === undefined ? {} : { reason: { key: reasonKey } }),
        ...(params === undefined ? {} : { params }),
        ...(option.unavailableWithheldMessageKey === undefined
          ? {}
          : { withheldMessageKey: withheldKey }),
        ...(suggests.length === 0 ? {} : { suggests }),
      },
    });
  }
  return { commands, texts };
}

/** One write an alternative performs, bound to the copy where it named the source. */
function copyOperation(
  operation: AuthoringSuggestionOperation,
  from: string,
  to: string,
): AuthoringSuggestionOperation {
  switch (operation.kind) {
    case 'value':
      return {
        kind: 'value',
        ref: rebind(operation.ref, from, to),
        value: renameExpression(operation.value, from, to),
      };
    case 'null':
      return { kind: 'null', ref: rebind(operation.ref, from, to) };
    case 'remove':
      return { kind: 'remove', ref: rebind(operation.ref, from, to) };
    case 'append':
      return {
        kind: 'append',
        fieldId: operation.fieldId === from ? to : operation.fieldId,
        row: Object.fromEntries(
          Object.entries(operation.row).map(([member, source]) => [
            member,
            renameExpression(source, from, to),
          ]),
        ),
      };
    case 'removeRow':
      // A row key is the row's own wire value, not an expression, so only the array it names moves.
      return {
        kind: 'removeRow',
        fieldId: operation.fieldId === from ? to : operation.fieldId,
        rowKey: operation.rowKey,
      };
    default:
      return assertNever(operation);
  }
}

/** One binding, addressed to the copy when it named the source. */
function rebind<Binding extends { readonly fieldId: string }>(
  binding: Binding,
  from: string,
  to: string,
): Binding {
  return binding.fieldId === from ? { ...binding, fieldId: to } : binding;
}

/** The copy's own help and placeholder keys, its hiding policy, and the words they inherit. */
function copyMetadataCommands(
  document: AuthoringDocument,
  field: AuthoringField,
  copyId: string,
): { readonly commands: readonly AuthoringCommand[]; readonly texts: readonly TranslationEntry[] } {
  const texts: TranslationEntry[] = [];
  const inherit = (sourceKey: string, segment: string): string => {
    const key = `${copyId}.${segment}`;
    texts.push(...inheritedTexts(document, sourceKey, key));
    return key;
  };
  const words: EditFieldSpec = {
    ...(field.descriptionKey === undefined
      ? {}
      : { descriptionKey: inherit(field.descriptionKey, 'description') }),
    ...(field.placeholderKey === undefined
      ? {}
      : { placeholderKey: inherit(field.placeholderKey, 'placeholder') }),
    ...(field.onHide === undefined ? {} : { onHide: field.onHide }),
  };
  return {
    commands:
      Object.keys(words).length === 0 ? [] : [{ kind: 'editField', fieldId: copyId, field: words }],
    texts,
  };
}
