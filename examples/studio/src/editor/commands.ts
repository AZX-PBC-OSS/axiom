import type {
  AddFieldSpec,
  AddRecordArraySpec,
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  LayoutPath,
  MemberSpec,
  ScalarPrimitive,
} from '@azx-pbc/axiom-builder';
import { layoutIndex, suggestFieldId } from '@azx-pbc/axiom-builder';
import type { IndexedLayoutNode, LayoutKind } from '@azx-pbc/axiom-builder';
import { MEDIA_EXTENSION_TYPES, canonicalMediaAcceptEntry } from '@azx-pbc/axiom-runtime';
import type { EditorSelection } from './selection.js';
import type { TrayContainerItem, TrayFieldItem, TrayTableItem } from './tray-items.js';
import { memberForColumn, idsTaken } from './table-columns.js';
import type { TableColumnDraft } from './table-columns.js';

/**
 * The commands the structure editor dispatches, and the projections it reads.
 *
 * The canvas never writes a document: it reads the layout through the builder's own index and
 * states an intent as one of the store's commands. Keeping that mapping here rather than in JSX is
 * what makes "move up", "duplicate" and "add a page" testable without a browser, and what keeps a
 * new row action from inventing a second command shape.
 */

/** The text of one message key in `locale`, falling back to the document's default. */
export function messageText(
  document: AuthoringDocument,
  key: string | undefined,
  locale: string,
): string {
  if (key === undefined) return '';
  const entry = document.messages[key];
  return entry?.[locale] ?? entry?.[document.defaultLocale ?? 'en'] ?? key;
}

/** Every declared field, at any depth. */
export function declaredFields(fields: readonly AuthoringField[]): readonly AuthoringField[] {
  const found: AuthoringField[] = [];
  const visit = (entries: readonly AuthoringField[]): void => {
    for (const field of entries) {
      found.push(field);
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return found;
}

/** One declaration by id, at any depth. */
export function fieldById(
  document: AuthoringDocument,
  fieldId: string,
): AuthoringField | undefined {
  return declaredFields(document.fields).find((field) => field.fieldId === fieldId);
}

/** A field's label in `locale`, or its id when the declaration carries no label key. */
export function fieldLabel(
  document: AuthoringDocument,
  field: AuthoringField,
  locale: string,
): string {
  const label = messageText(document, field.labelKey, locale);
  return label === '' ? field.fieldId : label;
}

/**
 * Whether one declaration's choices can state their own availability, `RULES-7.1.1`.
 *
 * An availability answer belongs to one binding, and a binding is a field plus at most one row
 * key. A declaration the record holds once has no row; a member of one top-level table row has
 * that row. A row inside another table's row would need two keys, and so would a table that is
 * itself a member of a row, so the compiler refuses a condition there and this host collects none:
 * a condition nothing could publish is not an edit worth offering.
 */
export function canDeclareAvailability(document: AuthoringDocument, fieldId: string): boolean {
  const found = locationOf(document.fields, fieldId, 0);
  if (found === undefined) return false;
  return found.arrays === 0 || (found.arrays === 1 && !found.isArray);
}

/** The array whose row one declaration belongs to, when its owner has item scope. */
export function rowArrayOf(document: AuthoringDocument, fieldId: string): string | undefined {
  return locationOf(document.fields, fieldId, 0)?.rowArray;
}

/** Where one declaration sits: its array depth, its own shape and its nearest enclosing row. */
function locationOf(
  fields: readonly AuthoringField[],
  fieldId: string,
  arrays: number,
  rowArray?: string,
):
  | {
      readonly arrays: number;
      readonly isArray: boolean;
      readonly rowArray?: string;
    }
  | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) {
      return {
        arrays,
        isArray: field.primitive === 'array',
        ...(rowArray === undefined ? {} : { rowArray }),
      };
    }
    const nested =
      field.fields === undefined
        ? undefined
        : locationOf(
            field.fields,
            fieldId,
            field.primitive === 'array' ? arrays + 1 : arrays,
            field.primitive === 'array' ? field.fieldId : rowArray,
          );
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** Whether a capture's whole accept list names audio, including the model's audio extensions. */
function declaresOnlyAudio(field: AuthoringField): boolean {
  const accept = field.accept;
  if (accept === undefined || accept.length === 0) return false;
  return accept.every((entry) => {
    const canonical = canonicalMediaAcceptEntry(entry);
    const mime =
      canonical !== undefined && canonical.startsWith('.')
        ? MEDIA_EXTENSION_TYPES.get(canonical)
        : canonical;
    return mime?.startsWith('audio/') === true;
  });
}

/** The human name of a field's shape, as the type chip and the read-only type row state it. */
export function fieldTypeLabel(field: AuthoringField): string {
  if (field.primitive === 'array') {
    const items = field.items?.primitive;
    if (items === 'media_ref') return declaresOnlyAudio(field) ? 'Audio' : 'Photos';
    if (field.control === 'multiselect') return 'Multiple choice';
    if (field.control === 'rank') return 'Ranking';
    if (items === undefined) {
      const columns = field.fields?.length ?? 0;
      return `Table · ${String(columns)} column${columns === 1 ? '' : 's'}`;
    }
    return 'List';
  }
  switch (field.primitive) {
    case 'string':
      switch (field.control) {
        case 'textarea':
          return 'Long text';
        case 'email':
          return 'Email';
        case 'phone':
          return 'Phone';
        case 'url':
          return 'Link';
        case 'password':
          return 'Password';
        case 'barcode':
          return 'Barcode';
        case 'select':
        case 'radio':
        case 'combobox':
          return 'Choice';
        default:
          return 'Short text';
      }
    case 'boolean':
      return field.control === 'switch' ? 'Yes / No' : 'Tick box';
    case 'integer':
      if (field.control === 'rating') return 'Rating';
      if (field.control === 'likert') return 'Scale';
      if (field.control === 'percentage') return 'Percentage';
      if (field.control === 'slider') return 'Slider';
      if (field.control === 'select' || field.control === 'radio' || field.control === 'combobox') {
        return 'Choice';
      }
      return 'Whole number';
    case 'decimal':
      if (field.control === 'percentage') return 'Percentage';
      if (field.control === 'slider') return 'Slider';
      return 'Number';
    case 'money':
      return 'Money';
    case 'quantity':
      return 'Quantity';
    case 'duration':
      return 'Duration';
    case 'address':
      return 'Address';
    case 'coordinate':
      return 'Map';
    case 'date':
      return 'Date';
    case 'instant':
      return 'Date and time';
    case 'time':
      return 'Time';
    case 'media_ref':
      return declaresOnlyAudio(field) ? 'Audio' : 'Photo';
    case 'signature_ref':
      return 'Signature';
    case 'timeslot':
      return 'Time window';
    case 'record':
      return 'Record';
  }
}

/** The key two layout paths compare by: the child-index chain, joined. */
export function pathKey(path: LayoutPath): string {
  return path.join('.');
}

/**
 * The key the outline's collapsed set holds for one node: the node's own identity, so a move
 * that renumbers child indexes does not scatter the author's collapsed sections. Only a node
 * with no identity of its own keeps the index path as its key.
 */
export function collapseKey(node: IndexedLayoutNode): string {
  switch (node.kind) {
    case 'section':
      return node.sectionId === undefined
        ? `path:${pathKey(node.path)}`
        : `section:${node.sectionId}`;
    case 'step':
      return node.stepId === undefined ? `path:${pathKey(node.path)}` : `step:${node.stepId}`;
    case 'field':
      return node.fieldId === undefined ? `path:${pathKey(node.path)}` : `field:${node.fieldId}`;
    default:
      return `path:${pathKey(node.path)}`;
  }
}

/** Whether a layout kind can hold children the structure editor draws. */
export function isContainerKind(kind: LayoutKind | 'unknown'): boolean {
  return (
    kind === 'section' ||
    kind === 'group' ||
    kind === 'step' ||
    kind === 'wizard' ||
    kind === 'sop_block'
  );
}

/** The name a container row shows: its authored title, or a name for a titleless container. */
export function containerLabel(
  document: AuthoringDocument,
  node: IndexedLayoutNode,
  locale: string,
): string {
  switch (node.kind) {
    case 'section':
    case 'step':
    case 'sop_block':
    case 'summary_card': {
      const title = messageText(document, node.titleKey, locale);
      return title === '' ? node.kind.replaceAll('_', ' ') : title;
    }
    case 'group':
      return `Group · ${String(node.columns)} column${node.columns === 1 ? '' : 's'}`;
    case 'wizard':
      return `Pages · ${String(node.children.length)}`;
    case 'heading':
    case 'callout': {
      const text = messageText(document, node.textKey, locale);
      return text === '' ? node.kind : text;
    }
    case 'divider':
      return 'Divider';
    case 'field':
      return node.fieldId ?? 'Question';
    case 'unknown':
      return 'Unrecognised block';
  }
}

/** The type chip a container row shows. */
export function containerTypeLabel(node: IndexedLayoutNode): string {
  switch (node.kind) {
    case 'wizard':
      return 'Wizard';
    case 'step':
      return 'Page';
    case 'sop_block':
      return 'SOP';
    case 'summary_card':
      return 'Summary';
    case 'unknown':
      return 'Block';
    default:
      return node.kind.charAt(0).toUpperCase() + node.kind.slice(1);
  }
}

/** One question the tray adds, with the id it will carry so the page can select it. */
export interface AddedField {
  /** The `addField` first, then the declarations the tile states afterwards. */
  readonly commands: readonly AuthoringCommand[];
  readonly fieldId: string;
}

/** Where a new row lands: a container to hold it, a position in that container, and a name. */
export interface InsertionPoint {
  readonly parent: LayoutPath | undefined;
  readonly index: number | undefined;
  /** The sentence a tray heading states, or `undefined` when the row lands at the top level. */
  readonly label: string | undefined;
}

/**
 * Where "add a question" lands, relative to what the canvas has selected.
 *
 * A selected container receives the question inside it. A selected question receives it
 * immediately after that question, in the same container: a form that is a wizard refuses a field
 * at the top level, so "add after the row I am looking at" is the only placement that cannot
 * silently produce an invalid layout. With nothing selected the row is appended at the top level,
 * which is the one case where the author has stated no target.
 */
export function insertionPoint(
  document: AuthoringDocument,
  selection: EditorSelection | undefined,
  locale: string,
): InsertionPoint {
  if (selection?.kind === 'container') {
    const node = layoutIndex(document).nodeAt(selection.path);
    return {
      parent: selection.path,
      index: undefined,
      label: node === undefined ? undefined : `into ${containerLabel(document, node, locale)}`,
    };
  }
  if (selection?.kind === 'field') {
    const placement = layoutIndex(document).placementOf(selection.fieldId);
    if (placement !== undefined) {
      const field = fieldById(document, selection.fieldId);
      return {
        parent: placement.node.parent,
        index: placement.node.index + 1,
        label: field === undefined ? undefined : `after ${fieldLabel(document, field, locale)}`,
      };
    }
  }
  return { parent: undefined, index: undefined, label: undefined };
}

/** The commands one tray tile becomes, placed in `parent` at `index` when one is stated. */
export function addFieldFor(
  item: TrayFieldItem,
  document: AuthoringDocument,
  parent: LayoutPath | undefined,
  index?: number,
): AddedField {
  const taken = declaredFields(document.fields).map((field) => field.fieldId);
  const fieldId = suggestFieldId(item.label, taken);
  const spec = item.spec(item.label);
  const field: AddFieldSpec = {
    ...spec,
    fieldId,
    placement: 'append',
    ...(parent === undefined ? {} : { parent }),
    ...(index === undefined ? {} : { index }),
  };
  return {
    commands: [
      { kind: 'addField', field },
      ...(item.declare === undefined ? [] : item.declare(fieldId)),
    ],
    fieldId,
  };
}

/** A table the sheet added: the commands, and the row the canvas should select afterwards. */
export interface AddedTable {
  readonly commands: readonly AuthoringCommand[];
  readonly fieldId: string;
}

/**
 * The `addRecordArray` one table sheet becomes.
 *
 * A table's `rowKey` is `assigned`: the author names the columns a row holds and this sheet does
 * not ask for one of them to be the identity. A natural key would make one column mandatory, must
 * be unique, and could not be renamed without re-keying recorded rows — a decision for a document
 * that needs stable external keys, not the default a first table should carry. The host mints
 * and keeps the key instead, exactly as it does for a list of text.
 *
 * `addRecordArray` appends inside its parent. Unlike a scalar field it states no index, so a
 * table added while a question is selected lands at the end of that question's container rather
 * than immediately after it. Appending is the store's own placement contract; inventing a move
 * here would run a second command against a document the first may have been refused.
 */
export function addTableFor(
  item: TrayTableItem,
  document: AuthoringDocument,
  name: string,
  columns: readonly TableColumnDraft[],
  parent?: LayoutPath,
): AddedTable {
  const tableName = name.trim() === '' ? item.label : name.trim();
  const declared = declaredFields(document.fields).map((field) => field.fieldId);
  const taken = idsTaken(document, declared, []);
  const fieldId = suggestFieldId(tableName, taken);
  const used = new Set(taken);
  const members = columns.map((column) => {
    const memberId = suggestFieldId(column.name, idsTaken(document, [...used], [fieldId]));
    used.add(memberId);
    return {
      kind: 'field' as const,
      field: memberForColumn(column.type, memberId, column.name),
    };
  });
  const [first, ...rest] = members;
  if (first === undefined) {
    // The sheet enforces one column, so this is a programmer error rather than an author's.
    throw new Error('a table needs at least one column');
  }
  const memberTuple: readonly [MemberSpec, ...MemberSpec[]] = [first, ...rest];
  const spec: AddRecordArraySpec = {
    fieldId,
    label: tableName,
    rowKey: { mode: 'assigned' },
    members: memberTuple,
    placement: 'append',
    ...(parent === undefined ? {} : { parent }),
  };
  return { commands: [{ kind: 'addRecordArray', array: spec }], fieldId };
}

/** The declaration a copy carries: every member a new id can keep without rewriting its messages. */
function copySpec(
  document: AuthoringDocument,
  field: AuthoringField,
  label: string,
): Omit<AddFieldSpec, 'fieldId' | 'placement' | 'parent'> | undefined {
  if (field.primitive === 'record') return undefined;
  const primitive: ScalarPrimitive | 'array' = field.primitive;
  const defaultLocale = document.defaultLocale ?? 'en';
  const options =
    field.options === undefined
      ? undefined
      : field.options.map((option) => ({
          code: option.code,
          label: messageText(document, option.labelKey, defaultLocale),
        }));
  return {
    label,
    primitive,
    ...(field.control === undefined ? {} : { control: field.control }),
    ...(field.items === undefined ? {} : { items: field.items.primitive }),
    ...(field.currency === undefined ? {} : { currency: field.currency }),
    ...(field.scale === undefined ? {} : { scale: field.scale }),
    ...(field.units === undefined ? {} : { units: field.units }),
    ...(field.unit === undefined ? {} : { unit: field.unit }),
    ...(field.step === undefined ? {} : { step: field.step }),
    ...(options === undefined ? {} : { options }),
    ...(field.optionSource === undefined ? {} : { optionSource: field.optionSource }),
    ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
    ...(field.covers === undefined ? {} : { covers: field.covers }),
    ...(field.accept === undefined ? {} : { accept: field.accept }),
    ...(field.minBytes === undefined ? {} : { minBytes: field.minBytes }),
    ...(field.maxBytes === undefined ? {} : { maxBytes: field.maxBytes }),
    ...(field.rowsFrom === undefined ? {} : { rowsFrom: field.rowsFrom }),
    ...(field.annotations === undefined ? {} : { annotations: field.annotations }),
  };
}

/** A completed duplicate: what to dispatch, and the row the canvas should select afterwards. */
export interface DuplicatedField {
  readonly commands: readonly AuthoringCommand[];
  readonly fieldId: string;
}

/** `source` with every whole-token occurrence of `from` rewritten to `to`. */
function renameExpression(source: string, from: string, to: string): string {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return source.replace(new RegExp(`(?<![\\w.])${escaped}(?![\\w.])`, 'gu'), to);
}

/**
 * A deep copy of one question, placed immediately after it under the same container.
 *
 * A copy that drops `required`, the bounds, the help text or the conditions is weaker than its
 * source and weaker without saying so, so every declaration member that compiles into behaviour
 * travels with the copy. The copy's own message keys are minted from its new id and the source's
 * text is written under them: two questions may share a sentence, but editing one must not edit
 * the other. Conditions are copied with self-references rewritten to the copy; rules that target
 * the source are not copied, because a rule is a separate declaration an author reviews.
 */
export function duplicateField(
  document: AuthoringDocument,
  fieldId: string,
): DuplicatedField | undefined {
  const field = fieldById(document, fieldId);
  if (field === undefined) return undefined;
  const placement = layoutIndex(document).placementOf(fieldId);
  const locale = document.defaultLocale ?? 'en';
  const sourceText = (key: string | undefined): string | undefined => {
    if (key === undefined) return undefined;
    const text = messageText(document, key, locale);
    return text === '' ? undefined : text;
  };
  const label = `${fieldLabel(document, field, locale)} copy`;
  const spec = copySpec(document, field, label);
  if (spec === undefined) return undefined;
  const taken = declaredFields(document.fields).map((entry) => entry.fieldId);
  const copyId = suggestFieldId(label, taken);
  const parent = placement?.node.parent;
  const index = placement === undefined ? undefined : placement.node.index + 1;
  const next: AddFieldSpec = {
    ...spec,
    fieldId: copyId,
    placement: 'append',
    ...(parent === undefined ? {} : { parent }),
    ...(index === undefined ? {} : { index }),
  };
  const commands: AuthoringCommand[] = [{ kind: 'addField', field: next }];
  const messages: AuthoringCommand[] = [];
  const declaration: {
    required?: boolean;
    requiredMessageKey?: string;
    requiredWhen?: string;
    visibleWhen?: string;
    minLength?: number;
    maxLength?: number;
    minLengthMessageKey?: string;
    maxLengthMessageKey?: string;
    minItems?: number;
    maxItems?: number;
    minimum?: number | string;
    maximum?: number | string;
    minimumMessageKey?: string;
    maximumMessageKey?: string;
  } = {};
  const carry = (
    member: 'minLength' | 'maxLength' | 'minimum' | 'maximum',
    value: number | string | undefined,
    key: string | undefined,
  ): void => {
    if (value === undefined) return;
    const text = sourceText(key);
    Object.assign(declaration, { [member]: value });
    if (text === undefined) return;
    // A message key is a dotted lower-case identifier; `minLength` as a member is camelCase.
    const nextKey = `${copyId}.${member.toLowerCase()}`;
    Object.assign(declaration, { [`${member}MessageKey`]: nextKey });
    messages.push({ kind: 'setMessageText', messageKey: nextKey, locale, text });
  };
  if (field.required === true) {
    const text = sourceText(field.requiredMessageKey);
    if (text !== undefined) {
      const nextKey = `${copyId}.required`;
      declaration.required = true;
      declaration.requiredMessageKey = nextKey;
      messages.push({ kind: 'setMessageText', messageKey: nextKey, locale, text });
    }
  }
  if (field.requiredWhen !== undefined) {
    declaration.requiredWhen = renameExpression(field.requiredWhen, field.fieldId, copyId);
  }
  if (field.visibleWhen !== undefined) {
    declaration.visibleWhen = renameExpression(field.visibleWhen, field.fieldId, copyId);
  }
  carry('minLength', field.minLength, field.minLengthMessageKey);
  carry('maxLength', field.maxLength, field.maxLengthMessageKey);
  carry('minimum', field.minimum, field.minimumMessageKey);
  carry('maximum', field.maximum, field.maximumMessageKey);
  if (field.minItems !== undefined) declaration.minItems = field.minItems;
  if (field.maxItems !== undefined) declaration.maxItems = field.maxItems;
  if (Object.keys(declaration).length > 0) {
    commands.push({ kind: 'setFieldDeclaration', fieldId: copyId, declaration });
  }
  commands.push(...messages);

  const copyMessages: { descriptionKey?: string; placeholderKey?: string } = {};
  const copies: AuthoringCommand[] = [];
  const helpText = sourceText(field.descriptionKey);
  if (helpText !== undefined) {
    const key = `${copyId}.description`;
    copyMessages.descriptionKey = key;
    copies.push({ kind: 'setMessageText', messageKey: key, locale, text: helpText });
  }
  const placeholderText = sourceText(field.placeholderKey);
  if (placeholderText !== undefined) {
    const key = `${copyId}.placeholder`;
    copyMessages.placeholderKey = key;
    copies.push({ kind: 'setMessageText', messageKey: key, locale, text: placeholderText });
  }
  if (Object.keys(copyMessages).length > 0) {
    // The editField names the keys the texts are filed under, so it lands first.
    commands.push({ kind: 'editField', fieldId: copyId, field: copyMessages }, ...copies);
  }
  return { commands, fieldId: copyId };
}

/** One row move, expressed through the store's own `moveLayoutNode` index contract. */
export function moveField(
  document: AuthoringDocument,
  fieldId: string,
  direction: 'up' | 'down',
): AuthoringCommand | undefined {
  const placement = layoutIndex(document).placementOf(fieldId);
  if (placement === undefined) return undefined;
  const index = placement.path[placement.path.length - 1];
  if (index === undefined) return undefined;
  const parent = placement.path.slice(0, -1);
  return {
    kind: 'moveLayoutNode',
    target: placement.path,
    index: direction === 'up' ? index - 1 : index + 1,
    ...(parent.length === 0 ? {} : { parent }),
  };
}

/** Moves one placed question to the end of `parent`, or to the top level when absent. */
export function moveFieldTo(
  document: AuthoringDocument,
  fieldId: string,
  parent: LayoutPath | undefined,
): AuthoringCommand | undefined {
  const placement = layoutIndex(document).placementOf(fieldId);
  if (placement === undefined) return undefined;
  return {
    kind: 'moveLayoutNode',
    target: placement.path,
    ...(parent === undefined ? {} : { parent }),
  };
}

/** Removes one declaration and every layout leaf that names it. */
export function removeField(fieldId: string): AuthoringCommand {
  return { kind: 'removeField', fieldId };
}

/** Every container a question may be moved into, in document order. */
export function moveDestinations(
  document: AuthoringDocument,
): readonly { readonly path: LayoutPath; readonly label: string }[] {
  const index = layoutIndex(document);
  const locale = document.defaultLocale ?? 'en';
  return index.nodes
    .filter((node) => node.kind !== 'field' && isContainerKind(node.kind))
    .map((node) => ({ path: node.path, label: containerLabel(document, node, locale) }));
}

/** What one layout tile adds: its commands, and the path the new container will occupy. */
export interface AddedContainer {
  readonly commands: readonly AuthoringCommand[];
  readonly path: LayoutPath;
}

/** The message keys and step ids the document already states, at any depth. */
function layoutNames(document: AuthoringDocument): {
  readonly keys: ReadonlySet<string>;
  readonly steps: ReadonlySet<string>;
} {
  const keys = new Set(Object.keys(document.messages));
  const steps = new Set<string>();
  for (const node of layoutIndex(document).nodes) {
    if (node.stepId !== undefined) steps.add(node.stepId);
  }
  return { keys, steps };
}

/** A key not already stated in the catalogue or the layout. */
function freshKey(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let index = 2; ; index += 1) {
    const candidate = `${base}_${String(index)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** One `setMessageText` for a node title the next render reads. */
function titleCommand(key: string, text: string, locale: string): AuthoringCommand {
  return { kind: 'setMessageText', messageKey: key, locale, text };
}

/**
 * The commands one layout tile becomes.
 *
 * Adding a title and writing its text are two commands: the store refuses text filed under a key
 * no declaration, rule or layout node names yet, so the node lands first and the text second.
 */
export function addContainer(
  document: AuthoringDocument,
  item: TrayContainerItem,
  parent: LayoutPath | undefined,
): AddedContainer {
  const locale = document.defaultLocale ?? 'en';
  const index = layoutIndex(document);
  if (item.container === 'group') {
    const at =
      parent === undefined ? document.layout.length : (index.nodeAt(parent)?.children.length ?? 0);
    return {
      commands: [
        {
          kind: 'addLayoutNode',
          node: { kind: 'group', columns: 2, children: [] },
          ...(parent === undefined ? {} : { parent }),
        },
      ],
      path: parent === undefined ? [at] : [...parent, at],
    };
  }
  const names = layoutNames(document);
  if (item.container === 'page') {
    const wizard = index.wizard;
    if (wizard === undefined) {
      const stepId = freshKey('s_page_1', names.steps);
      const titleKey = freshKey('step.page_1.title', names.keys);
      return {
        commands: [
          {
            kind: 'addLayoutNode',
            node: {
              kind: 'wizard',
              children: [{ kind: 'step', stepId, titleKey, children: [] }],
            },
          },
          titleCommand(titleKey, 'Page 1', locale),
        ],
        path: [document.layout.length, 0],
      };
    }
    const stepNumber = wizard.children.filter((child) => child.kind === 'step').length + 1;
    const stepId = freshKey(`s_page_${String(stepNumber)}`, names.steps);
    const titleKey = freshKey(`step.page_${String(stepNumber)}.title`, names.keys);
    const at = wizard.children.length;
    return {
      commands: [
        {
          kind: 'addLayoutNode',
          node: { kind: 'step', stepId, titleKey, children: [] },
          parent: wizard.path,
        },
        titleCommand(titleKey, `Page ${String(stepNumber)}`, locale),
      ],
      path: [...wizard.path, at],
    };
  }
  const sectionNumber = index.nodes.filter((node) => node.kind === 'section').length + 1;
  const titleKey = freshKey(`layout.section_${String(sectionNumber)}.title`, names.keys);
  const at =
    parent === undefined ? document.layout.length : (index.nodeAt(parent)?.children.length ?? 0);
  return {
    commands: [
      {
        kind: 'addLayoutNode',
        node: { kind: 'section', titleKey, children: [] },
        ...(parent === undefined ? {} : { parent }),
      },
      titleCommand(titleKey, `Section ${String(sectionNumber)}`, locale),
    ],
    path: parent === undefined ? [at] : [...parent, at],
  };
}

/** Renames one container by writing its title key, or re-states a group's columns. */
export function setContainerTitle(
  document: AuthoringDocument,
  node: IndexedLayoutNode,
  text: string,
  locale: string,
): AuthoringCommand | undefined {
  if (node.titleKey === undefined) return undefined;
  return titleCommand(node.titleKey, text, locale);
}

/** Narrows one container's column count. */
export function setContainerColumns(node: IndexedLayoutNode, columns: number): AuthoringCommand {
  return { kind: 'setGroupColumns', group: node.path, columns };
}

/** Removes a container and everything below it. */
export function removeContainer(node: IndexedLayoutNode): AuthoringCommand {
  return { kind: 'removeLayoutNode', target: node.path };
}

/**
 * Moves one container among its siblings.
 *
 * The index is read after the node has left its parent, which is the store's contract: a move up
 * names the slot before it and a move down the slot after the next sibling.
 */
export function moveContainer(
  node: IndexedLayoutNode,
  direction: 'up' | 'down',
): AuthoringCommand | undefined {
  const parent = node.parent;
  if (parent === undefined) {
    return {
      kind: 'moveLayoutNode',
      target: node.path,
      index: direction === 'up' ? node.index - 1 : node.index + 1,
    };
  }
  return {
    kind: 'moveLayoutNode',
    target: node.path,
    index: direction === 'up' ? node.index - 1 : node.index + 1,
    parent,
  };
}
