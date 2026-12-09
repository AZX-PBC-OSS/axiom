import { declaredRuleOrigins } from '@azx-pbc/axiom-compiler';
import type { DeclaredRuleOrigin } from '@azx-pbc/axiom-compiler';
import { assertNever, isRecord, toContextRootKey } from '@azx-pbc/axiom-runtime';
import type {
  ContextRoot,
  Control,
  FieldRef,
  OptionSource,
  RuleKind,
} from '@azx-pbc/axiom-runtime';
import type {
  AuthoringCatalogue,
  AuthoringField,
  AuthoringDatasetReference,
  AuthoringDocument,
  AuthoringGate,
  AuthoringGateItem,
  AuthoringItem,
  AuthoringLayoutNode,
  AuthoringOption,
  AuthoringRowKey,
  AuthoringRule,
  AuthoringScreenReason,
  AuthoringSuggestedRef,
  AuthoringSuggestion,
  AuthoringSuggestionOperation,
  AuthoringTestCase,
  AuthoredField,
} from '../schema/document.js';
import {
  admitsLocale,
  authoredField,
  declaredMembers,
  fieldDeclarationMessageKeys,
  fieldMessageKey,
  gateItemMessageKey,
  optionAvailabilityMessageKey,
  optionMessageKey,
  ruleMessageKey,
  screenReasonMessageKey,
  suggestionMessageKey,
  titleMessageKey,
  undeclaredLocaleDetail,
} from '../schema/document.js';
import { namedMessageKeyCounts, namedMessageKeys } from '../i18n/message-slots.js';
import { documentTextLocale } from '../i18n/text-locale.js';
import { importTranslations } from '../i18n/translations.js';
import type {
  AddFieldSpec,
  AddRecordArrayCommand,
  AddRuleCommand,
  AddRuleTestCaseCommand,
  AuthoringCommand,
  ContextRootSpec,
  DatasetPinSpec,
  EditFieldSpec,
  FieldDeclarationSpec,
  FieldRefSpec,
  ItemDeclarationSpec,
  LayoutPath,
  MemberSpec,
  MoveLayoutNodeCommand,
  OptionSourceSpec,
  PlaceFieldCommand,
  RowKeySpec,
  SetOptionAvailabilityCommand,
  SetPrimaryCommand,
  SetRuleExprCommand,
  SetRuleNoteCommand,
  SetSignatureCoversCommand,
  SuggestedRefSpec,
  SuggestionOperationSpec,
  SuggestionSpec,
  TestCaseSpec,
} from './commands.js';
import type { AuthoringRefusal } from './refusals.js';
import { authoringRefusal, boundedOptionDomain, boundedRefusalLabel } from './refusals.js';
import type { RuleExpression } from '../visual/vocabulary.js';
import { representVisual } from '../visual/represent.js';
import { documentIndex } from '../schema/declarations.js';
import { OPTION_DOMAIN_CONTROLS } from '../schema/palette.js';
import { referencesOf } from '../impact/references.js';
import type { PublishedDeclarations } from './published.js';
import { unchanged } from './unchanged.js';
import type {
  EditRuleCommand,
  EditRuleSpec,
  FieldPrimitiveSpec,
  GateEditSpec,
  RemoveFieldCommand,
  SetFieldPrimitiveCommand,
} from './commands.js';

/**
 * Applying one command to one document.
 *
 * Each command is a pure rewrite: the document that comes back is a new tree that shares every
 * untouched subtree with the one before it, and the undo chain therefore shares them too. The
 * checks that decide a command's own intent live here — a duplicate id, a published declaration,
 * a field the document does not declare — while the checks that decide whether the *result* is a
 * document a compiler admits belong to the candidate gate beside this module.
 */

/** One field whose `colSpan` was narrowed to fit its group's new column count. */
export interface ClampedField {
  readonly fieldId: string;
  /** The span the field stated before the clamp. */
  readonly from: number;
  /** The span it states now. */
  readonly to: number;
}

/** The document a command produced, and every span the store had to narrow. */
interface AppliedCommand {
  readonly document: AuthoringDocument;
  readonly clamped: readonly ClampedField[];
}

export type ApplyResult =
  | { readonly ok: true; readonly applied: AppliedCommand }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function refuse(code: AuthoringRefusal['code'], path: string, detail: string): ApplyResult {
  return { ok: false, refusal: authoringRefusal(code, path, detail) };
}

function applied(document: AuthoringDocument, clamped: readonly ClampedField[] = []): ApplyResult {
  return { ok: true, applied: { document, clamped } };
}

/** The members that make a control's domain explicit: `options`, or a host `optionSource`. */
interface DomainBearing {
  readonly control?: Control | undefined;
  readonly options?: readonly unknown[] | undefined;
  readonly optionSource?: unknown;
}

/** Strips explicit `undefined` from a command option source before it enters the document. */
function toOptionSource(spec: OptionSourceSpec): OptionSource {
  if (spec.kind === 'field') return { kind: 'field', fieldId: spec.fieldId };
  return {
    kind: 'host',
    sourceId: spec.sourceId,
    ...(spec.dependsOn === undefined ? {} : { dependsOn: spec.dependsOn }),
  };
}

/** Strips explicit `undefined` from a command row key before it enters the document. */
function toAuthoringRowKey(spec: RowKeySpec): AuthoringRowKey {
  return spec.fieldId === undefined
    ? { mode: spec.mode }
    : { mode: spec.mode, fieldId: spec.fieldId };
}

/** Strips explicit `undefined` from a command item declaration before it enters the document. */
function toAuthoringItem(spec: ItemDeclarationSpec): AuthoringItem {
  return {
    primitive: spec.primitive,
    ...(spec.currency === undefined ? {} : { currency: spec.currency }),
    ...(spec.scale === undefined ? {} : { scale: spec.scale }),
    ...(spec.units === undefined ? {} : { units: spec.units }),
    ...(spec.unit === undefined ? {} : { unit: spec.unit }),
  };
}

/** Strips explicit `undefined` from a command context root before it enters the document. */
function toContextRoot(spec: ContextRootSpec): ContextRoot {
  return {
    path: spec.path,
    primitive: spec.primitive,
    ...(spec.nullability === undefined ? {} : { nullability: spec.nullability }),
    ...(spec.items === undefined ? {} : { items: toAuthoringItem(spec.items) }),
    ...(spec.currency === undefined ? {} : { currency: spec.currency }),
    ...(spec.scale === undefined ? {} : { scale: spec.scale }),
    ...(spec.units === undefined ? {} : { units: spec.units }),
    ...(spec.unit === undefined ? {} : { unit: spec.unit }),
  };
}

function toAuthoringSuggestedRef(ref: SuggestedRefSpec): AuthoringSuggestedRef {
  return ref.rowKey === undefined
    ? { fieldId: ref.fieldId }
    : { fieldId: ref.fieldId, rowKey: ref.rowKey };
}

/** Strips explicit `undefined` from a command suggestion operation before it enters the document. */
function toAuthoringSuggestionOperation(
  spec: SuggestionOperationSpec,
): AuthoringSuggestionOperation {
  switch (spec.kind) {
    case 'value':
      return { kind: 'value', ref: toAuthoringSuggestedRef(spec.ref), value: spec.value };
    case 'null':
      return { kind: 'null', ref: toAuthoringSuggestedRef(spec.ref) };
    case 'remove':
      return { kind: 'remove', ref: toAuthoringSuggestedRef(spec.ref) };
    case 'append':
      return { kind: 'append', fieldId: spec.fieldId, row: spec.row };
    case 'removeRow':
      return { kind: 'removeRow', fieldId: spec.fieldId, rowKey: spec.rowKey };
    default:
      return assertNever(spec);
  }
}

function toFieldRef(ref: FieldRefSpec): FieldRef {
  return ref.rowKey === undefined
    ? { fieldId: ref.fieldId }
    : { fieldId: ref.fieldId, rowKey: ref.rowKey };
}

/** Strips explicit `undefined` from a command test case before it enters the document. */
function toAuthoringTestCase(spec: TestCaseSpec): AuthoringTestCase {
  const accessOverlay =
    spec.accessOverlay === undefined
      ? undefined
      : {
          accessVersion: spec.accessOverlay.accessVersion,
          ...(spec.accessOverlay.defaultAccess === undefined
            ? {}
            : { defaultAccess: spec.accessOverlay.defaultAccess }),
          ...(spec.accessOverlay.allowMaskedRead === undefined
            ? {}
            : { allowMaskedRead: spec.accessOverlay.allowMaskedRead }),
          rules: spec.accessOverlay.rules,
        };
  return {
    caseId: spec.caseId,
    expected: spec.expected,
    values: spec.values,
    ...(spec.context === undefined ? {} : { context: spec.context }),
    ...(spec.redacted === undefined ? {} : { redacted: spec.redacted.map(toFieldRef) }),
    ...(spec.sessionWrites === undefined
      ? {}
      : { sessionWrites: spec.sessionWrites.map(toFieldRef) }),
    ...(accessOverlay === undefined ? {} : { accessOverlay }),
    ...(spec.recordDate === undefined ? {} : { recordDate: spec.recordDate }),
    ...(spec.capabilities === undefined ? {} : { capabilities: spec.capabilities }),
    ...(spec.tier === undefined ? {} : { tier: spec.tier }),
  };
}

function toAuthoringTestCases(specs: readonly TestCaseSpec[]): readonly AuthoringTestCase[] {
  return specs.map(toAuthoringTestCase);
}

/**
 * Why a declaration's control has nothing to offer, or `undefined` when it has a domain.
 *
 * A chooser asks the user to pick one of a declared set, and a rating or Likert scale reads its
 * point count from the same domain; without a domain the control renders nothing the user can
 * choose. The compiler refuses such a document, so the store refuses the command that would build
 * one — at the command, with a repair that says which member to state, rather than letting the
 * candidate gate report a compile code the author did not write.
 */
function missingOptionDomain(fieldId: string, spec: DomainBearing): AuthoringRefusal | undefined {
  const control = spec.control;
  if (control === undefined) return undefined;
  if (!OPTION_DOMAIN_CONTROLS.has(control)) return undefined;
  if ((spec.options?.length ?? 0) > 0 || spec.optionSource !== undefined) return undefined;
  return authoringRefusal(
    'MISSING_OPTION_DOMAIN',
    '$.fields',
    `field \`${fieldId}\` declares control \`${control}\`, which offers a declared domain, but states neither \`options\` nor \`optionSource\`; add the field with the options it offers`,
  );
}

/** The first member of a container tree whose control states no domain. */
function memberDomainRefusal(members: readonly MemberSpec[]): AuthoringRefusal | undefined {
  for (const member of members) {
    if (member.kind === 'field') {
      const refusal = missingOptionDomain(member.field.fieldId, member.field);
      if (refusal !== undefined) return refusal;
      continue;
    }
    const nested = memberDomainRefusal(member.members);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** One message the rewrite mints, as a key and the text written in `defaultLocale`. */
type MintedMessage = readonly [key: string, text: string];

interface BuiltMember {
  readonly field: AuthoringField;
  readonly messages: readonly MintedMessage[];
}

/**
 * A record declaration and its members' minted messages.
 *
 * `buildMember` and `addField` both author a record, so both build it here: the members are
 * built against the record's own trail and the record carries no label of its own, because what
 * a reader sees is its members' labels.
 */
function recordFromSpec(
  recordId: string,
  members: readonly MemberSpec[],
  trail: readonly string[],
): BuiltMember {
  const built = members.map((member) => buildMember(member, [...trail, recordId]));
  return {
    field: {
      fieldId: recordId,
      primitive: 'record',
      fields: built.map((entry) => entry.field),
    },
    messages: built.flatMap((entry) => entry.messages),
  };
}

/** The presentation bounds a declaration states, with the keys and texts their rules raise. */
interface BoundMembers {
  readonly minimum?: number | string;
  readonly maximum?: number | string;
  readonly minimumMessageKey?: string;
  readonly maximumMessageKey?: string;
}

/**
 * A declaration's value bounds, with the sentence each raises minted under the field's own key.
 *
 * A bound is presentation copy *and* the validate rule it compiles to, so the metaschema requires
 * its sentence wherever the bound is stated. The store mints `field.<trail>.minimum` and
 * `field.<trail>.maximum` from the field's trail exactly as it mints a label from `label`, so a
 * caller states the author's words without deriving a key from an id it may not know.
 */
function boundMembers(
  spec: AddFieldSpec,
  key: string,
): { readonly bound: BoundMembers; readonly messages: readonly MintedMessage[] } {
  const messages: MintedMessage[] = [];
  const bound: { -readonly [Member in keyof BoundMembers]: BoundMembers[Member] } = {};
  const minimumKey = `${key}.minimum`;
  if (spec.minimum !== undefined) {
    bound.minimum = spec.minimum;
    if (spec.minimumMessage !== undefined) {
      bound.minimumMessageKey = minimumKey;
      messages.push([minimumKey, spec.minimumMessage]);
    }
  }
  const maximumKey = `${key}.maximum`;
  if (spec.maximum !== undefined) {
    bound.maximum = spec.maximum;
    if (spec.maximumMessage !== undefined) {
      bound.maximumMessageKey = maximumKey;
      messages.push([maximumKey, spec.maximumMessage]);
    }
  }
  return { bound, messages };
}

/**
 * A built declaration and its messages, with a domain carried to the item where it belongs: a
 * `money`, `quantity` or `duration` array states its currency, scale, units or unit on the item
 * declaration, because every element shares one domain.
 */
function fieldFromSpec(spec: AddFieldSpec, trail: readonly string[]): BuiltMember {
  if (spec.primitive === 'record') {
    // A record states its own label like every other declaration `addField` authors; what it
    // shows a reader is its members' labels, and a container title is the author's choice. A
    // domain it states travels with it so the metaschema gets to refuse it.
    const built = recordFromSpec(spec.fieldId, spec.members ?? [], trail);
    const key = fieldMessageKey([...trail, spec.fieldId]);
    const { bound, messages } = boundMembers(spec, key);
    return {
      field: {
        ...built.field,
        labelKey: key,
        ...(spec.currency === undefined ? {} : { currency: spec.currency }),
        ...(spec.scale === undefined ? {} : { scale: spec.scale }),
        ...(spec.units === undefined ? {} : { units: spec.units }),
        ...(spec.unit === undefined ? {} : { unit: spec.unit }),
        ...(spec.step === undefined ? {} : { step: spec.step }),
        ...bound,
        ...(spec.covers === undefined ? {} : { covers: spec.covers }),
      },
      messages: [[key, spec.label], ...messages, ...built.messages],
    };
  }
  const ownTrail = [...trail, spec.fieldId];
  const key = fieldMessageKey(ownTrail);
  const itemHoldsMoney = spec.items === 'money';
  const itemHoldsQuantity = spec.items === 'quantity';
  const itemHoldsDuration = spec.items === 'duration';
  const item =
    spec.items === undefined
      ? undefined
      : {
          primitive: spec.items,
          ...(itemHoldsMoney && spec.currency !== undefined ? { currency: spec.currency } : {}),
          ...(itemHoldsMoney && spec.scale !== undefined ? { scale: spec.scale } : {}),
          ...(itemHoldsQuantity && spec.units !== undefined ? { units: spec.units } : {}),
          ...(itemHoldsDuration && spec.unit !== undefined ? { unit: spec.unit } : {}),
        };
  const options = spec.options?.map((option) => ({
    code: option.code,
    labelKey: optionMessageKey(ownTrail, option.code),
  }));
  // A domain the field states belongs to the declaration that holds the value. The item that
  // took it states it there, and only that member is suppressed on the field; a member the item
  // did not take is written on the field, which is how the closed metaschema gets to refuse
  // `currency`/`scale`/`units`/`unit` on a declaration that cannot hold them at the document path
  // instead of the store dropping an author's mistake.
  const { bound, messages: boundMessages } = boundMembers(spec, key);
  return {
    field: {
      fieldId: spec.fieldId,
      primitive: spec.primitive,
      labelKey: key,
      ...(spec.control === undefined ? {} : { control: spec.control }),
      ...(itemHoldsMoney || spec.currency === undefined ? {} : { currency: spec.currency }),
      ...(itemHoldsMoney || spec.scale === undefined ? {} : { scale: spec.scale }),
      ...(itemHoldsQuantity || spec.units === undefined ? {} : { units: spec.units }),
      ...(itemHoldsDuration || spec.unit === undefined ? {} : { unit: spec.unit }),
      ...(spec.step === undefined ? {} : { step: spec.step }),
      ...bound,
      ...(item === undefined ? {} : { items: item }),
      ...(spec.rowKey === undefined ? {} : { rowKey: toAuthoringRowKey(spec.rowKey) }),
      ...(options === undefined ? {} : { options }),
      ...(spec.optionSource === undefined
        ? {}
        : { optionSource: toOptionSource(spec.optionSource) }),
      ...(spec.covers === undefined ? {} : { covers: spec.covers }),
      ...(spec.annotations === undefined ? {} : { annotations: spec.annotations }),
    },
    messages: [
      [key, spec.label],
      ...boundMessages,
      ...(spec.options ?? []).map(
        (option): MintedMessage => [optionMessageKey(ownTrail, option.code), option.label],
      ),
    ],
  };
}

/**
 * A message key one command would mint that is already taken, or that it mints twice.
 *
 * A key is derived from the declaration it labels, so two declarations whose ids or option codes'
 * slugs coincide would file two texts under one key and one of them would be unreadable. Existing
 * catalogue entries and members that name a key both own it, including a key-only slot waiting for
 * text; the batch itself is checked at the same time. Two identical option codes collide here by
 * construction, because equal codes slug equally; the
 * compiler's own `DUPLICATE_IDENTIFIER` stays the authority for a document it reaches another way.
 */
interface KeyCollision {
  readonly key: string;
  readonly scope: 'catalogue' | 'named' | 'command';
}

function collidingKey(
  document: AuthoringDocument,
  messages: readonly MintedMessage[],
): KeyCollision | undefined {
  const named = messages.length === 0 ? undefined : namedMessageKeys(document);
  const seen = new Set<string>();
  for (const [key] of messages) {
    if (Object.hasOwn(document.messages, key)) return { key, scope: 'catalogue' };
    if (named?.has(key) === true) return { key, scope: 'named' };
    if (seen.has(key)) return { key, scope: 'command' };
    seen.add(key);
  }
  return undefined;
}

/** The refusal a minted-key collision earns, at the location the command would have written. */
function refuseCollision(collision: KeyCollision, path: string): ApplyResult {
  return refuse(
    'DUPLICATE_ID',
    path,
    collision.scope === 'catalogue'
      ? `the message key \`${collision.key}\` this command files text under is already in the catalogue`
      : collision.scope === 'named'
        ? `the message key \`${collision.key}\` is already named by another member, so this command cannot declare the same slot`
        : `this command declares the message key \`${collision.key}\` twice; two members naming one key would file one text`,
  );
}

/** The refusal for a new slot that would adopt another member's key or catalogue text. */
function refuseAdoptedMessageKey(
  document: AuthoringDocument,
  key: string,
  path: string,
): ApplyResult {
  const catalogued = Object.hasOwn(document.messages, key);
  return refuse(
    'DUPLICATE_ID',
    path,
    catalogued
      ? `the message key \`${key}\` is already in the catalogue, so this command cannot declare the same slot and share another member's text`
      : `the message key \`${key}\` is already named by another member, so this command cannot declare the same slot`,
  );
}

function buildMember(member: MemberSpec, trail: readonly string[]): BuiltMember {
  switch (member.kind) {
    case 'field':
      return fieldFromSpec(member.field, trail);
    case 'record':
      return recordFromSpec(member.recordId, member.members, trail);
    default:
      return assertNever(member);
  }
}

/**
 * The catalogue after writing the texts a command minted, or the refusal that says where they go.
 *
 * A literal is written in one locale — the document's default, or the sole locale it declares. A
 * document that states neither has nowhere to file the author's text, and dropping it would report
 * an unresolved message key rather than the cause, so the command is refused instead. Every
 * minting command goes through this one function, so no path can lose a label silently.
 */
type MintedCatalogue =
  | { readonly ok: true; readonly messages: AuthoringCatalogue }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function withMintedText(
  document: AuthoringDocument,
  minted: readonly MintedMessage[],
): MintedCatalogue {
  if (minted.length === 0) return { ok: true, messages: document.messages };
  const locale = documentTextLocale(document);
  if (locale === undefined) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'MALFORMED_COMMAND',
        '$.defaultLocale',
        'the document declares no default locale, so a minted label has nowhere to be written; start it with `createEmptySchema` or declare `defaultLocale`',
      ),
    };
  }
  const next: Record<string, Readonly<Record<string, string>>> = { ...document.messages };
  for (const [key, text] of minted) {
    const entry = next[key] ?? {};
    next[key] = { ...entry, [locale]: text };
  }
  return { ok: true, messages: next };
}

/** The layout node at `path`, narrowed to its members. */
function nodeAt(
  layout: readonly AuthoringLayoutNode[],
  path: LayoutPath,
): AuthoringLayoutNode | undefined {
  let nodes = layout;
  let found: AuthoringLayoutNode | undefined;
  for (const step of path) {
    const node = nodes[step];
    if (node === undefined) return undefined;
    found = node;
    const children = node['children'];
    nodes = Array.isArray(children) ? children.filter(isRecord) : [];
  }
  return found;
}

/** The child nodes a layout node holds, as the read-only list the rewrite rebuilds. */
function childrenOf(node: AuthoringLayoutNode): readonly AuthoringLayoutNode[] {
  const children = node['children'];
  return Array.isArray(children) ? children.filter(isRecord) : [];
}

/**
 * Every message key one layout node subtree names: its title, description and text, and each
 * summary readout's label.
 *
 * These are exactly the slots `namedMessageKeys` counts through the compiler's `readLayout`, so a
 * key this walk reports is one the removed subtree owned and no other member may keep alive.
 */
function layoutNodeOwnedMessageKeys(node: AuthoringLayoutNode): readonly string[] {
  const keys: string[] = [];
  const visit = (current: AuthoringLayoutNode): void => {
    for (const member of ['titleKey', 'descriptionKey', 'textKey']) {
      const key = current[member];
      if (typeof key === 'string') keys.push(key);
    }
    const readouts = current['readouts'];
    if (Array.isArray(readouts)) {
      for (const readout of readouts) {
        if (!isRecord(readout)) continue;
        const labelKey = readout['labelKey'];
        if (typeof labelKey === 'string') keys.push(labelKey);
      }
    }
    for (const child of childrenOf(current)) visit(child);
  };
  visit(node);
  return keys;
}

/**
 * Whether a node holds a tree at all.
 *
 * A leaf kind (`field`, `heading`, `callout`, `divider`, `sop_block`, `summary_card`) admits no
 * `children` member, and the closed metaschema requires the member on every kind that does hold
 * one — so the node's own shape answers the question for every document the store can hold. A
 * rewrite that wrote `children` onto a leaf would be a document the closed walk refuses.
 */
function holdsChildren(node: AuthoringLayoutNode): boolean {
  return Array.isArray(node['children']);
}

/**
 * The kind a layout refusal quotes.
 *
 * `kind` is a member of an authoring document, so it is untrusted text: a name is bounded as
 * authored, and a value that is not a name is stated as what it holds. A refusal is built and
 * returned rather than thrown, so this names a non-scalar instead of serialising it.
 */
function layoutKindLabel(kind: unknown): string {
  if (typeof kind === 'string') return boundedRefusalLabel(kind);
  if (typeof kind === 'number' || typeof kind === 'boolean' || kind === null) return String(kind);
  return `a value of type ${typeof kind}`;
}

/**
 * A new layout tree with the node at `path` replaced by `update(node)`.
 *
 * The one walk both layout rewrites share: an index addresses a child of the record children a
 * node holds (`childrenOf`), and a path that names no node answers `undefined` rather than a
 * silently unchanged tree, so a caller can refuse with the path that missed. Every level above
 * the target is rebuilt and every other subtree is shared with the tree before it.
 */
function replaceLayoutNode(
  nodes: readonly AuthoringLayoutNode[],
  path: readonly number[],
  update: (node: AuthoringLayoutNode) => AuthoringLayoutNode,
): readonly AuthoringLayoutNode[] | undefined {
  const [step, ...rest] = path;
  if (step === undefined) return undefined;
  const node = nodes[step];
  if (node === undefined) return undefined;
  const next = [...nodes];
  if (rest.length === 0) {
    next[step] = update(node);
    return next;
  }
  const rebuilt = replaceLayoutNode(childrenOf(node), rest, update);
  if (rebuilt === undefined) return undefined;
  next[step] = { ...node, children: rebuilt };
  return next;
}

/** The layout a placement rebuilt, or the refusal the parent path earned. */
type LayoutPlacement =
  | { readonly ok: true; readonly layout: readonly AuthoringLayoutNode[] }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * A new layout tree with `child` appended under `parent`, or at the top level when absent.
 *
 * A placement refuses rather than rewriting a node that cannot hold it: a leaf kind (`field`,
 * `heading`, `callout`, `divider`, `sop_block`, `summary_card`) admits no `children` member, so
 * writing one onto it would produce a document the closed layout grammar refuses at the top of a
 * later stage. One answer here is what gives every placing command the same refusal for the same
 * mistake.
 */
function appendLayoutChild(
  layout: readonly AuthoringLayoutNode[],
  parent: LayoutPath | undefined,
  child: AuthoringLayoutNode,
): LayoutPlacement {
  const parentPath = parent === undefined || parent.length === 0 ? undefined : parent;
  if (parentPath === undefined) return { ok: true, layout: [...layout, child] };
  const unknownParent = (): LayoutPlacement => ({
    ok: false,
    refusal: authoringRefusal(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the parent path ${JSON.stringify(parentPath)} names no layout node`,
    ),
  });
  const target = nodeAt(layout, parentPath);
  if (target === undefined) return unknownParent();
  if (!holdsChildren(target)) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'INVALID_LAYOUT',
        '$.layout',
        `the node at ${JSON.stringify(parentPath)} is a \`${layoutKindLabel(target['kind'])}\`, which holds no children; add a section, group or step and place this node inside it`,
      ),
    };
  }
  const placed = replaceLayoutNode(layout, parentPath, (node) => ({
    ...node,
    children: [...childrenOf(node), child],
  }));
  // Both walks read the same children, so a parent this one found is one that walk rebuilds. The
  // arm stays because the alternative — returning the old tree — would report a lost placement as
  // a success.
  return placed === undefined ? unknownParent() : { ok: true, layout: placed };
}

/** The layout leaf one field addition places. */
function fieldLeaf(fieldId: string, colSpan: number | undefined): AuthoringLayoutNode {
  return { kind: 'field', fieldId, ...(colSpan === undefined ? {} : { colSpan }) };
}

/** A new fields list with one declaration replaced by id, rebuilding only the branch above it. */
function updateField(
  fields: readonly AuthoringField[],
  fieldId: string,
  update: (field: AuthoringField) => AuthoringField,
): readonly AuthoringField[] | undefined {
  let changed = false;
  const next = fields.map((field) => {
    if (field.fieldId === fieldId) {
      changed = true;
      return update(field);
    }
    if (field.fields === undefined) return field;
    const members = updateField(field.fields, fieldId, update);
    if (members === undefined) return field;
    changed = true;
    return { ...field, fields: members };
  });
  return changed ? next : undefined;
}

function withUpdatedField(
  document: AuthoringDocument,
  fieldId: string,
  update: (field: AuthoringField) => AuthoringField,
): readonly AuthoringField[] | undefined {
  return updateField(document.fields, fieldId, update);
}

/** The declaration at a document path, for a refusal that names where the addition would land. */
function additionPath(document: AuthoringDocument): string {
  return `$.fields[${String(document.fields.length)}]`;
}

function addFieldToDocument(document: AuthoringDocument, spec: AddFieldSpec): ApplyResult {
  if (authoredField(document, spec.fieldId) !== undefined) {
    return refuse(
      'DUPLICATE_ID',
      additionPath(document),
      `field \`${spec.fieldId}\` is already declared; a field id is unique across the document`,
    );
  }
  const domain = missingOptionDomain(spec.fieldId, spec);
  if (domain !== undefined) return { ok: false, refusal: domain };
  if (spec.members !== undefined) {
    const memberDomain = memberDomainRefusal(spec.members);
    if (memberDomain !== undefined) return { ok: false, refusal: memberDomain };
  }
  const built = fieldFromSpec(spec, []);
  const collision = collidingKey(document, built.messages);
  if (collision !== undefined) return refuseCollision(collision, additionPath(document));
  let layout = document.layout;
  if (spec.placement !== 'none') {
    // `index` is the "immediately after the row I copied" contract; an absent index is the
    // palette's append, which stays the default so no existing caller changes meaning.
    const placement =
      spec.index === undefined
        ? appendLayoutChild(document.layout, spec.parent, fieldLeaf(spec.fieldId, spec.colSpan))
        : insertLayoutChild(
            document.layout,
            spec.parent,
            spec.index,
            fieldLeaf(spec.fieldId, spec.colSpan),
          );
    if (!placement.ok) return placement;
    layout = placement.layout;
  }
  const messages = withMintedText(document, built.messages);
  if (!messages.ok) return messages;
  return applied({
    ...document,
    fields: [...document.fields, built.field],
    layout,
    messages: messages.messages,
  });
}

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
interface BuiltSuggestions {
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
function buildSuggestions(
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
    'availableWhen' | 'unavailableMessageKey' | 'unavailableParams' | 'suggests'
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

/** Every availability message key one declared option owns, excluding its identity label. */
function optionAvailabilityMessageKeys(option: AuthoringOption): readonly string[] {
  return [
    ...(option.unavailableMessageKey === undefined ? [] : [option.unavailableMessageKey]),
    ...(option.suggests ?? []).map((suggestion) => suggestion.labelKey),
  ];
}

/** Every message key one declared option owns: its label, its reason and its alternatives' labels. */
function optionOwnedMessageKeys(option: AuthoringOption): readonly string[] {
  return [option.labelKey, ...optionAvailabilityMessageKeys(option)];
}

/**
 * Every message key one declaration subtree owns.
 *
 * The canonical `field.<trail>` and `option.<trail>.<code>` names are included beside the keys the
 * declaration actually states, because `namedMessageKeys` names both: a hand-authored document may
 * file a label under a key it chose, while the derived name is still one this declaration owns.
 */
function fieldOwnedMessageKeys(declaration: AuthoredField): readonly string[] {
  const keys: string[] = [];
  const visit = (field: AuthoringField, trail: readonly string[]): void => {
    keys.push(fieldMessageKey(trail));
    for (const key of [field.labelKey, field.descriptionKey, field.placeholderKey]) {
      if (key !== undefined) keys.push(key);
    }
    keys.push(...fieldDeclarationMessageKeys(field));
    for (const option of field.options ?? []) {
      keys.push(optionMessageKey(trail, option.code), ...optionOwnedMessageKeys(option));
    }
    for (const member of field.fields ?? []) visit(member, [...trail, member.fieldId]);
  };
  visit(declaration.field, declaration.trail);
  return keys;
}

/**
 * One declared option's availability stated, replaced or cleared, `RULES-7.1.3`.
 *
 * The option keeps its code and its label: they are its identity, and a record, a rule or a
 * signature names the code. Whether an option may be chosen is what a device evaluates, so a
 * published declaration states its availability in a new edition instead.
 */
function setOptionAvailabilityIn(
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
  let availability: OptionAvailability = {};
  if (spec !== null) {
    const keyCounts = namedMessageKeyCounts(document);
    const priorReasonKey = option.unavailableMessageKey;
    const reason = spec.reason;
    let reasonKey: string | undefined;
    if (reason === undefined) {
      reasonKey = undefined;
    } else if (typeof reason !== 'string' && 'key' in reason) {
      reasonKey = reason.key;
      claimed.push(reasonKey);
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
    }
    availability = {
      availableWhen: spec.availableWhen,
      ...(reasonKey === undefined ? {} : { unavailableMessageKey: reasonKey }),
      ...(spec.params === undefined ? {} : { unavailableParams: spec.params }),
      ...(built === undefined ? {} : { suggests: built.suggestions }),
    };
  }
  // A textless slot writes nothing, so the collision check below cannot see it. Its key is still a
  // claim: adopting another member's slot would render that member's sentence here and let the next
  // availability edit rewrite it. The option's own availability keys are its to restate.
  const adopted = foreignMessageKey(document, optionAvailabilityMessageKeys(option), claimed);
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
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set(optionOwnedMessageKeys(option).filter((key) => !stillNamed.has(key)));
  const next = { ...nextDocument, messages: withoutMessages(nextDocument, pruned) };
  // A restated availability can be byte-identical, for example when the editor trims outer
  // condition whitespace. The command returns the rebuilt tree and `applyCommand` hands back the
  // current document when nothing moved, so a content-keyed preview keeps its artifact too.
  return applied(next);
}

function addOptionToDocument(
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

function addRuleToDocument(document: AuthoringDocument, rule: AddRuleCommand): ApplyResult {
  const spec = rule.rule;
  const targets = [
    spec.fieldId,
    spec.targetFieldId,
    spec.overrideFieldId,
    ...(spec.fieldIds ?? []),
  ];
  for (const fieldId of targets) {
    if (fieldId === undefined) continue;
    const target = authoredField(document, fieldId);
    if (target?.field.annotations?.['deprecated'] === true) {
      return refuse(
        'INVALID_STRUCTURE',
        '$.rules',
        `field \`${fieldId}\` is deprecated; a retired field cannot acquire a new rule`,
      );
    }
  }
  if ((document.rules ?? []).some((declared) => declared.ruleId === spec.ruleId)) {
    return refuse(
      'DUPLICATE_ID',
      `$.rules`,
      `rule \`${spec.ruleId}\` is already declared; a rule id is unique across the document`,
    );
  }
  const target = { kind: spec.kind, scope: spec.scope, fieldId: spec.fieldId };
  const stored = storeExpression(document, spec.expression, target);
  if (!stored.ok) return stored;

  const minted: MintedMessage[] = [];
  const textless: string[] = [];
  // The rule's own slot: the author's when they named one, otherwise the key literal text is
  // minted under. A rule that states neither member stays keyless unless its kind needs a
  // message, which the command parse has already refused.
  const messageKey =
    spec.messageKey ?? (spec.message === undefined ? undefined : ruleMessageKey(spec.ruleId));
  if (messageKey !== undefined) {
    if (spec.message === undefined) textless.push(messageKey);
    else minted.push([messageKey, spec.message]);
  }

  let gate: AuthoringGate | undefined;
  if (spec.gate !== undefined) {
    const items: AuthoringGateItem[] = [];
    for (const item of spec.gate.items) {
      const itemSource = storeExpression(document, item.expression, target);
      if (!itemSource.ok) return itemSource;
      const itemKey = item.messageKey ?? gateItemMessageKey(spec.ruleId, item.itemId);
      if (item.message === undefined) textless.push(itemKey);
      else minted.push([itemKey, item.message]);
      items.push({
        itemId: item.itemId,
        expr: itemSource.source,
        messageKey: itemKey,
        ...(item.params === undefined ? {} : { params: item.params }),
      });
    }
    const activeWhen =
      spec.gate.activeWhen === undefined
        ? undefined
        : storeExpression(document, spec.gate.activeWhen, target);
    if (activeWhen !== undefined && !activeWhen.ok) return activeWhen;
    gate = {
      items,
      hard: spec.gate.hard,
      ...(activeWhen === undefined || !activeWhen.ok ? {} : { activeWhen: activeWhen.source }),
      ...(spec.gate.onReadOnlyError === undefined
        ? {}
        : { onReadOnlyError: spec.gate.onReadOnlyError }),
    };
  }

  const referWhen =
    spec.referWhen === undefined
      ? undefined
      : storeExpression(document, spec.referWhen, { ...target, kind: 'screen' });
  if (referWhen !== undefined && !referWhen.ok) return referWhen;

  const reasons: AuthoringScreenReason[] = [];
  for (const reason of spec.reasons ?? []) {
    const when = storeExpression(document, reason.when, { ...target, kind: 'screen' });
    if (!when.ok) return when;
    const reasonKey = screenReasonMessageKey(spec.ruleId, reason.code);
    minted.push([reasonKey, reason.message]);
    reasons.push({
      code: reason.code,
      messageKey: reasonKey,
      when: when.source,
      ...(reason.params === undefined ? {} : { params: reason.params }),
    });
  }

  const builtSuggestions =
    spec.suggests === undefined
      ? undefined
      : buildSuggestions(document, spec.suggests, ruleMessageKey(spec.ruleId), []);
  if (builtSuggestions !== undefined) {
    minted.push(...builtSuggestions.written);
    const sameCommand = sameCommandMessageKeyCollision(minted, builtSuggestions.claimed, textless);
    if (sameCommand !== undefined) return refuseCollision(sameCommand, '$.rules');
    textless.push(...builtSuggestions.claimed);
  }

  const collision = collidingKey(document, minted);
  if (collision !== undefined) return refuseCollision(collision, '$.rules');
  // A key-only slot has no minted entry for the collision check above. Its name is still a claim:
  // adopting another member's slot would show that member's sentence here and let an edit rewrite it.
  if (textless.length > 0) {
    const owned = namedMessageKeys(document);
    const adopted = textless.find((key) => Object.hasOwn(document.messages, key) || owned.has(key));
    if (adopted !== undefined) return refuseAdoptedMessageKey(document, adopted, '$.rules');
  }
  // A validate rule defaults to `block`: the metaschema requires it to state a severity, and a
  // validation that only warns is a deliberate downgrade the author states.
  const severity = spec.severity ?? (spec.kind === 'validate' ? 'block' : undefined);
  const compiled: AuthoringRule = {
    ruleId: spec.ruleId,
    kind: spec.kind,
    scope: spec.scope,
    evaluateOn: spec.evaluateOn ?? 'client',
    expr: stored.source,
    ...(spec.note === undefined ? {} : { note: spec.note }),
    ...(severity === undefined ? {} : { severity }),
    ...(spec.fieldId === undefined ? {} : { fieldId: spec.fieldId }),
    ...(spec.fieldIds === undefined ? {} : { fieldIds: spec.fieldIds }),
    ...(spec.targetFieldId === undefined ? {} : { targetFieldId: spec.targetFieldId }),
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(spec.params === undefined ? {} : { params: spec.params }),
    ...(referWhen === undefined || !referWhen.ok ? {} : { referWhen: referWhen.source }),
    ...(reasons.length === 0 ? {} : { reasons }),
    ...(spec.overrideFieldId === undefined ? {} : { overrideFieldId: spec.overrideFieldId }),
    ...(gate === undefined ? {} : { gate }),
    ...(builtSuggestions === undefined ? {} : { suggests: builtSuggestions.suggestions }),
    ...(spec.testCases === undefined ? {} : { testCases: toAuthoringTestCases(spec.testCases) }),
  };
  const messages = withMintedText(document, minted);
  if (!messages.ok) return messages;
  return applied({
    ...document,
    rules: [...(document.rules ?? []), compiled],
    messages: messages.messages,
    // A document that declares a gate or a screen designates exactly one; the first one an
    // author adds is the primary until `setPrimary` says otherwise.
    ...(spec.kind === 'gate' && document.primaryGateId === undefined
      ? { primaryGateId: spec.ruleId }
      : {}),
    ...(spec.kind === 'screen' && document.primaryScreenId === undefined
      ? { primaryScreenId: spec.ruleId }
      : {}),
  });
}

/** A new rules list with one rule replaced by id. */
function withUpdatedRule(
  document: AuthoringDocument,
  ruleId: string,
  update: (rule: AuthoringRule) => AuthoringRule,
): readonly AuthoringRule[] | undefined {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === ruleId);
  if (index < 0) return undefined;
  return rules.map((rule, at) => (at === index ? update(rule) : rule));
}

function addRuleTestCaseIn(
  document: AuthoringDocument,
  command: AddRuleTestCaseCommand,
): ApplyResult {
  const rule = (document.rules ?? []).find((declared) => declared.ruleId === command.ruleId);
  if (rule === undefined) {
    // A declaration compiles to a rule the document does not list, but the rule is in the
    // artifact and the author may address it by id: the compiler says which declaration produced
    // it, so the case lands in that declaration's evidence member instead of a rule entry.
    const origin = declaredRuleOrigins(document).find(
      (candidate) => candidate.ruleId === command.ruleId,
    );
    if (origin !== undefined) return addDeclarationTestCaseIn(document, origin, command);
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  if ((rule.testCases ?? []).some((testCase) => testCase.caseId === command.testCase.caseId)) {
    return refuse(
      'DUPLICATE_ID',
      '$.rules',
      `rule \`${command.ruleId}\` already embeds a case \`${command.testCase.caseId}\`; a case id identifies one vector`,
    );
  }
  const rules = withUpdatedRule(document, command.ruleId, (declared) => ({
    ...declared,
    testCases: [...(declared.testCases ?? []), toAuthoringTestCase(command.testCase)],
  }));
  if (rules === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  return applied({ ...document, rules });
}

/**
 * One case appended to the evidence of a declaration-generated rule.
 *
 * The rule has no entry under `rules`, so its evidence lives on the declaration that produced
 * it — the same member the compiler copies onto the rule. The origin is the compiler's, so the
 * store cannot invent a generated rule or guess which member carries its cases.
 */
function addDeclarationTestCaseIn(
  document: AuthoringDocument,
  origin: DeclaredRuleOrigin,
  command: AddRuleTestCaseCommand,
): ApplyResult {
  const authored = authoredField(document, origin.fieldId);
  if (authored === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${origin.fieldId}\` is not declared`);
  }
  const member = origin.evidenceMember;
  const evidence = authored.field[member] ?? [];
  if (evidence.some((testCase) => testCase.caseId === command.testCase.caseId)) {
    return refuse(
      'DUPLICATE_ID',
      origin.path,
      `field \`${origin.fieldId}\` already embeds a case \`${command.testCase.caseId}\` in \`${member}\`; a case id identifies one vector`,
    );
  }
  const fields = withUpdatedField(document, origin.fieldId, (field) => ({
    ...field,
    [member]: [...(field[member] ?? []), toAuthoringTestCase(command.testCase)],
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${origin.fieldId}\` is not declared`);
  }
  return applied({ ...document, fields });
}

/** The rule shape a stored expression is read against: which parser reading applies to it. */
interface ExpressionTarget {
  readonly kind: RuleKind;
  readonly scope: 'field' | 'record' | 'array' | 'item';
  /** The array an `item`-scoped rule addresses; absent for every other scope. */
  readonly fieldId?: string | undefined;
}

/** One expression's stored source, or the reason the store declines to store it. */
type StoredExpression =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function expressionRefusal(code: AuthoringRefusal['code'], detail: string): StoredExpression {
  return { ok: false, refusal: authoringRefusal(code, '$.rules', detail) };
}

/**
 * The source text one rule expression stores.
 *
 * The source arm stores the bytes it was given, so an advanced formula is never reprinted and a
 * half-typed one is a draft as before. The visual arm is the vocabulary's: the form has to read
 * back from this document at this rule's scope, and its text is the printer's canonical output,
 * which is why the builder owns no second emitter. A `defaultCompute` expression is outside the
 * vocabulary by definition — an author overrides a computed value — so it stores source only.
 */
function storeExpression(
  document: AuthoringDocument,
  expression: RuleExpression,
  target: ExpressionTarget,
): StoredExpression {
  if (expression.mode === 'advanced') return { ok: true, source: expression.source };
  if (target.kind === 'defaultCompute') {
    return expressionRefusal(
      'UNREPRESENTABLE_EXPRESSION',
      'a `defaultCompute` rule states its writer as source; the visual vocabulary has no form for a default writer',
    );
  }
  const represented = representVisual(
    expression.visual,
    documentIndex(document),
    target.scope === 'item' ? target.fieldId : undefined,
  );
  return represented.ok
    ? { ok: true, source: represented.source }
    : expressionRefusal('UNREPRESENTABLE_EXPRESSION', represented.refusal.detail);
}

function setRuleExprIn(document: AuthoringDocument, command: SetRuleExprCommand): ApplyResult {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === command.ruleId);
  const rule = rules[index];
  if (rule === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  const stored = storeExpression(document, command.expression, rule);
  if (!stored.ok) return stored;
  return applied({
    ...document,
    rules: rules.map((declared, at) =>
      at === index ? { ...declared, expr: stored.source } : declared,
    ),
  });
}

function setRuleNoteIn(document: AuthoringDocument, command: SetRuleNoteCommand): ApplyResult {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === command.ruleId);
  if (index < 0) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  return applied({
    ...document,
    rules: rules.map((declared, at) =>
      at === index ? { ...declared, note: command.note } : declared,
    ),
  });
}

/** Every message key one rule owns outside its alternatives. */
function ruleNonSuggestionMessageKeys(rule: AuthoringRule): readonly string[] {
  return [
    ...(rule.messageKey === undefined ? [] : [rule.messageKey]),
    ...(rule.gate?.items ?? []).map((item) => item.messageKey),
    ...(rule.reasons ?? []).map((reason) => reason.messageKey),
  ];
}

/** Every message key one rule owns: its own text, its gate items, its screen reasons and its
 * alternatives. */
function ruleOwnedMessageKeys(rule: AuthoringRule): readonly string[] {
  return [
    ...ruleNonSuggestionMessageKeys(rule),
    ...(rule.suggests ?? []).map((suggestion) => suggestion.labelKey),
  ];
}

/** A key two slots in one command would name, whether either slot writes text yet. */
function sameCommandMessageKeyCollision(
  written: readonly MintedMessage[],
  claimed: readonly string[],
  otherClaims: readonly string[] = [],
): KeyCollision | undefined {
  const seen = new Set(written.map(([key]) => key));
  for (const key of [...otherClaims, ...claimed]) {
    if (seen.has(key)) return { key, scope: 'command' };
    seen.add(key);
  }
  return undefined;
}

/** A claimed key another member owns, allowing slots the member being edited already names. */
function foreignMessageKey(
  document: AuthoringDocument,
  owned: readonly string[],
  claimed: readonly string[],
): string | undefined {
  if (claimed.length === 0) return undefined;
  const named = namedMessageKeyCounts(document);
  const own = new Map<string, number>();
  for (const key of owned) own.set(key, (own.get(key) ?? 0) + 1);
  return claimed.find((key) => {
    const ownCount = own.get(key) ?? 0;
    return (
      (named.get(key) ?? 0) > ownCount || (ownCount === 0 && Object.hasOwn(document.messages, key))
    );
  });
}

/** The catalogue without the keys a rewrite dropped; an entry is never left empty. */
function withoutMessages(
  document: AuthoringDocument,
  keys: ReadonlySet<string>,
): AuthoringCatalogue {
  if (keys.size === 0) return document.messages;
  const next: [string, Readonly<Record<string, string>>][] = [];
  for (const [key, entry] of Object.entries(document.messages)) {
    if (!keys.has(key)) next.push([key, entry]);
  }
  return Object.fromEntries(next);
}

/**
 * The message keys a rewrite minted that another member's catalogue entry or declaration owns.
 *
 * Unlike `collidingKey`, a key the edited slot already owns is not a collision: an edited gate
 * item keeps its id and therefore its key, and writing the author's new text under it is the
 * edit. The allowed set is exactly the prior keys the command is entitled to rewrite; every
 * unchanged slot's keys stay foreign.
 */
function foreignKeyCollision(
  document: AuthoringDocument,
  written: readonly MintedMessage[],
  allowed: ReadonlySet<string>,
): KeyCollision | undefined {
  const named = written.length === 0 ? undefined : namedMessageKeys(document);
  const seen = new Set<string>();
  for (const [key] of written) {
    if (Object.hasOwn(document.messages, key) && !allowed.has(key)) {
      return { key, scope: 'catalogue' };
    }
    if (named?.has(key) === true && !allowed.has(key)) return { key, scope: 'named' };
    if (seen.has(key)) return { key, scope: 'command' };
    seen.add(key);
  }
  return undefined;
}

/** One gate edit's built items, its written texts, and the refusal that stopped it. */
type BuiltGate =
  | {
      readonly ok: true;
      readonly gate: AuthoringGate;
      readonly written: readonly MintedMessage[];
    }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function buildGate(
  document: AuthoringDocument,
  rule: AuthoringRule,
  spec: GateEditSpec,
  target: ExpressionTarget,
): BuiltGate {
  const prior = new Map((rule.gate?.items ?? []).map((item) => [item.itemId, item.messageKey]));
  const items: AuthoringGateItem[] = [];
  const written: MintedMessage[] = [];
  for (const item of spec.items) {
    const itemSource = storeExpression(document, item.expression, target);
    if (!itemSource.ok) return itemSource;
    // A stated `messageKey` moves the item to that slot; when omitted, an existing item keeps the
    // key it already files text under, and a new item mints its canonical key from its id.
    const itemKey =
      item.messageKey ?? prior.get(item.itemId) ?? gateItemMessageKey(rule.ruleId, item.itemId);
    if (item.message !== undefined) written.push([itemKey, item.message]);
    items.push({
      itemId: item.itemId,
      expr: itemSource.source,
      messageKey: itemKey,
      ...(item.params === undefined ? {} : { params: item.params }),
    });
  }
  let activeWhenSource: string | undefined;
  if (spec.activeWhen !== undefined && spec.activeWhen !== null) {
    const stored = storeExpression(document, spec.activeWhen, target);
    if (!stored.ok) return stored;
    activeWhenSource = stored.source;
  }
  return {
    ok: true,
    gate: {
      items,
      hard: spec.hard,
      ...(activeWhenSource === undefined ? {} : { activeWhen: activeWhenSource }),
      ...(spec.onReadOnlyError === undefined || spec.onReadOnlyError === null
        ? {}
        : { onReadOnlyError: spec.onReadOnlyError }),
    },
    written,
  };
}

/** The target fields an edit states, checked the way `addRule` checks them. */
function retiredTarget(document: AuthoringDocument, rule: EditRuleSpec): string | undefined {
  const targets = [
    rule.fieldId,
    rule.targetFieldId,
    rule.overrideFieldId,
    ...(rule.fieldIds ?? []),
  ];
  for (const fieldId of targets) {
    if (typeof fieldId !== 'string') continue;
    if (authoredField(document, fieldId)?.field.annotations?.['deprecated'] === true)
      return fieldId;
  }
  return undefined;
}

/**
 * One rule after an edit: identity kept, each stated member replaced, `null` removed.
 *
 * A rule's kind, scope and id are not editable — a rule whose behaviour belongs to another kind is
 * a second rule with its own id — so the edit cannot make two rules share an id. The result is
 * still checked for uniqueness: that invariant is what a case, a gate override and a layout step
 * rely on when they name the rule, and a command that could break it must not commit.
 */
function editRuleIn(document: AuthoringDocument, command: EditRuleCommand): ApplyResult {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === command.ruleId);
  const rule = rules[index];
  if (rule === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  const spec = command.rule;
  const retired = retiredTarget(document, spec);
  if (retired !== undefined) {
    return refuse(
      'INVALID_STRUCTURE',
      '$.rules',
      `field \`${retired}\` is deprecated; a retired field cannot acquire or change a rule`,
    );
  }
  if (spec.gate !== undefined && rule.kind !== 'gate') {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`gate\` rule states \`gate\``,
    );
  }
  if (rule.kind === 'gate' && spec.gate === null) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a gate and states its items in \`gate\`; state the gate rather than removing it`,
    );
  }
  if ((spec.reasons !== undefined || spec.referWhen !== undefined) && rule.kind !== 'screen') {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`screen\` rule states \`reasons\` or \`referWhen\``,
    );
  }
  if (spec.overrideFieldId !== undefined && rule.kind !== 'defaultCompute') {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`defaultCompute\` rule states \`overrideFieldId\``,
    );
  }
  if (spec.fieldIds !== undefined && spec.fieldIds !== null) {
    if (rule.kind !== 'visible' && rule.kind !== 'enabled') {
      return refuse(
        'MALFORMED_COMMAND',
        '$.rules',
        `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`visible\` or \`enabled\` rule decides \`fieldIds\``,
      );
    }
    if (rule.scope !== 'record') {
      return refuse(
        'MALFORMED_COMMAND',
        '$.rules',
        'a rule that names `fieldIds` is record-scoped; this rule is field-scoped',
      );
    }
  }
  const fieldId = editedMember(rule.fieldId, spec.fieldId);
  const target: ExpressionTarget = { kind: rule.kind, scope: rule.scope, fieldId };
  const expr: StoredExpression =
    spec.expression === undefined
      ? { ok: true, source: rule.expr }
      : storeExpression(document, spec.expression, target);
  if (!expr.ok) return expr;

  const written: MintedMessage[] = [];
  let messageKey = rule.messageKey;
  if (spec.message !== undefined) {
    if (spec.message === null) {
      if (rule.kind === 'validate' || rule.kind === 'gate' || rule.kind === 'screen') {
        return refuse(
          'INVALID_STRUCTURE',
          '$.rules',
          `rule \`${rule.ruleId}\` is a \`${rule.kind}\` and states the text a reader sees; a rule that needs a message keeps its \`messageKey\``,
        );
      }
      messageKey = undefined;
    } else {
      messageKey ??= ruleMessageKey(rule.ruleId);
      written.push([messageKey, spec.message]);
    }
  }

  let gate: AuthoringGate | undefined;
  if (spec.gate !== undefined && spec.gate !== null) {
    const built = buildGate(document, rule, spec.gate, target);
    if (!built.ok) return built;
    gate = built.gate;
    written.push(...built.written);
  } else if (spec.gate === undefined) {
    gate = rule.gate;
  }

  const priorReasonKeys = new Map(
    (rule.reasons ?? []).map((reason) => [reason.code, reason.messageKey]),
  );
  let reasons: readonly AuthoringScreenReason[] | undefined;
  if (spec.reasons !== undefined) {
    if (spec.reasons === null) {
      reasons = undefined;
    } else {
      const built: AuthoringScreenReason[] = [];
      for (const reason of spec.reasons) {
        const when = storeExpression(document, reason.when, { ...target, kind: 'screen' });
        if (!when.ok) return when;
        const reasonKey =
          priorReasonKeys.get(reason.code) ?? screenReasonMessageKey(rule.ruleId, reason.code);
        written.push([reasonKey, reason.message]);
        built.push({
          code: reason.code,
          messageKey: reasonKey,
          when: when.source,
          ...(reason.params === undefined ? {} : { params: reason.params }),
        });
      }
      reasons = built;
    }
  } else {
    reasons = rule.reasons;
  }

  let suggests: readonly AuthoringSuggestion[] | undefined;
  const claimedSuggestions: string[] = [];
  if (spec.suggests === undefined) {
    suggests = rule.suggests;
  } else {
    // Both arms are the same malformed command on a rule that can never state a verdict:
    // clearing a list that cannot exist is no more meaningful than stating one.
    if (rule.kind !== 'validate') {
      return refuse(
        'MALFORMED_COMMAND',
        '$.rules',
        `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`validate\` rule offers alternatives, because the other kinds state a branch rather than a verdict`,
      );
    }
    if (spec.suggests === null) {
      suggests = undefined;
    } else {
      const built = buildSuggestions(
        document,
        spec.suggests,
        ruleMessageKey(rule.ruleId),
        rule.suggests ?? [],
      );
      written.push(...built.written);
      claimedSuggestions.push(...built.claimed);
      suggests = built.suggestions;
    }
  }

  let referWhen = rule.referWhen;
  if (spec.referWhen !== undefined) {
    if (spec.referWhen === null) {
      referWhen = undefined;
    } else {
      const stored = storeExpression(document, spec.referWhen, { ...target, kind: 'screen' });
      if (!stored.ok) return stored;
      referWhen = stored.source;
    }
  }

  // A prior key is reusable only by a slot this edit replaces. Keys belonging to an unchanged
  // slot stay foreign, including a key shared with the slot being edited, so no text is overwritten
  // by accident.
  const protectedKeys = new Set<string>();
  if (spec.message === undefined && rule.messageKey !== undefined) {
    protectedKeys.add(rule.messageKey);
  }
  if (spec.gate === undefined) {
    for (const item of rule.gate?.items ?? []) protectedKeys.add(item.messageKey);
  }
  if (spec.reasons === undefined) {
    for (const reason of rule.reasons ?? []) protectedKeys.add(reason.messageKey);
  }
  if (spec.suggests === undefined) {
    for (const suggestion of rule.suggests ?? []) protectedKeys.add(suggestion.labelKey);
  }
  // A slot the edit restates under the key it already held is that slot's own, even when the
  // rule's own message shares it: a key-only rule and its gate item name one sentence, and the
  // edit rewrites the sentence rather than another member's. An item that names a different
  // `messageKey` moves to that new slot instead of restating the prior shared one.
  const priorGateKeys = new Map(
    (rule.gate?.items ?? []).map((item) => [item.itemId, item.messageKey]),
  );
  const restated = new Set<string>();
  for (const item of spec.gate?.items ?? []) {
    const priorKey = priorGateKeys.get(item.itemId);
    if (priorKey !== undefined && (item.messageKey === undefined || item.messageKey === priorKey)) {
      restated.add(priorKey);
    }
  }
  const allowed = new Set(
    ruleOwnedMessageKeys(rule).filter((key) => !protectedKeys.has(key) || restated.has(key)),
  );
  const claimedItems: string[] = [];
  // A gate item may state text and its key together. Only its textless arm is a second claim for
  // the same-command check; the literal arm is already represented in `written`. Both explicitly
  // moved keys and newly minted keys for added items are checked so a new item cannot silently
  // collide with a restated item's existing key or adopt a foreign slot.
  const textlessItems: string[] = [];
  if (spec.gate !== undefined && spec.gate !== null && gate !== undefined) {
    for (const [at, item] of gate.items.entries()) {
      if (item.messageKey === priorGateKeys.get(item.itemId)) continue;
      claimedItems.push(item.messageKey);
      if (spec.gate.items[at]?.message === undefined) textlessItems.push(item.messageKey);
    }
  }
  const priorGateItemKeys = (rule.gate?.items ?? []).map((item) => item.messageKey);
  const adoptedItem = foreignMessageKey(document, priorGateItemKeys, claimedItems);
  if (adoptedItem !== undefined) {
    return refuseAdoptedMessageKey(document, adoptedItem, '$.rules');
  }
  if (claimedItems.length > 0 && gate !== undefined) {
    const claimedSet = new Set(claimedItems);
    const seenGateKeys = new Set<string>();
    for (const item of gate.items) {
      if (seenGateKeys.has(item.messageKey) && claimedSet.has(item.messageKey)) {
        return refuseCollision({ key: item.messageKey, scope: 'command' }, '$.rules');
      }
      seenGateKeys.add(item.messageKey);
    }
  }
  // An alternative's slot is the one it already held: a new one may state a free key or a sentence,
  // never the key of another member, even the rule's own message.
  const priorSuggestionKeys = (rule.suggests ?? []).map((suggestion) => suggestion.labelKey);
  const adoptedSuggestion = foreignMessageKey(document, priorSuggestionKeys, claimedSuggestions);
  if (adoptedSuggestion !== undefined) {
    return refuseAdoptedMessageKey(document, adoptedSuggestion, '$.rules');
  }
  const sameCommand = sameCommandMessageKeyCollision(written, claimedSuggestions, textlessItems);
  if (sameCommand !== undefined) return refuseCollision(sameCommand, '$.rules');
  const collision = foreignKeyCollision(document, written, allowed);
  if (collision !== undefined) return refuseCollision(collision, '$.rules');

  const severity = editedMember(rule.severity, spec.severity);
  if (severity === undefined && rule.kind === 'validate') {
    return refuse(
      'INVALID_STRUCTURE',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`validate\` rule and states the severity of its verdict; the closed metaschema requires one`,
    );
  }
  const fieldIds = spec.fieldIds === undefined ? rule.fieldIds : (spec.fieldIds ?? undefined);
  const targetFieldId = editedMember(rule.targetFieldId, spec.targetFieldId);
  const params = spec.params === undefined ? rule.params : (spec.params ?? undefined);
  const overrideFieldId = editedMember(rule.overrideFieldId, spec.overrideFieldId);
  const testCases =
    spec.testCases === undefined
      ? rule.testCases
      : spec.testCases === null
        ? undefined
        : toAuthoringTestCases(spec.testCases);
  const edited: AuthoringRule = {
    ruleId: rule.ruleId,
    kind: rule.kind,
    scope: rule.scope,
    evaluateOn: spec.evaluateOn ?? rule.evaluateOn,
    expr: expr.source,
    // A note documents why the rule exists, so an edit of any other member keeps it.
    ...(rule.note === undefined ? {} : { note: rule.note }),
    ...(severity === undefined ? {} : { severity }),
    ...(fieldId === undefined ? {} : { fieldId }),
    ...(fieldIds === undefined ? {} : { fieldIds }),
    ...(targetFieldId === undefined ? {} : { targetFieldId }),
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(params === undefined ? {} : { params }),
    ...(referWhen === undefined ? {} : { referWhen }),
    ...(reasons === undefined ? {} : { reasons }),
    ...(overrideFieldId === undefined ? {} : { overrideFieldId }),
    ...(gate === undefined ? {} : { gate }),
    ...(suggests === undefined ? {} : { suggests }),
    ...(testCases === undefined ? {} : { testCases }),
  };
  const nextRules = rules.map((declared, at) => (at === index ? edited : declared));
  const ids = nextRules.map((declared) => declared.ruleId);
  if (new Set(ids).size !== ids.length) {
    return refuse('DUPLICATE_ID', '$.rules', 'the edit would declare two rules under one id');
  }
  const messages = withMintedText(document, written);
  if (!messages.ok) return messages;
  const nextDocument: AuthoringDocument = {
    ...document,
    rules: nextRules,
    messages: messages.messages,
  };
  // A key another declaration or rule still names is not this edit's to remove, even when the
  // rule owned it too: two slots may share one catalogue entry in a hand-authored document.
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set(ruleOwnedMessageKeys(rule).filter((key) => !stillNamed.has(key)));
  return applied({ ...nextDocument, messages: withoutMessages(nextDocument, pruned) });
}

/** One rule removed, with its own texts and the primary designation it held. */
function removeRuleIn(
  document: AuthoringDocument,
  ruleId: string,
  published: PublishedDeclarations,
): ApplyResult {
  const rules = document.rules ?? [];
  const rule = rules.find((declared) => declared.ruleId === ruleId);
  if (rule === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${ruleId}\` is not declared`);
  }
  if (published.rules.has(ruleId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.rules',
      `rule \`${ruleId}\` is published; a rule id is permanent, so a published rule is edited rather than removed`,
    );
  }
  const nextRules = rules.filter((declared) => declared.ruleId !== ruleId);
  const nextOfKind = (kind: 'gate' | 'screen'): string | undefined =>
    nextRules.find((declared) => declared.kind === kind)?.ruleId;
  const {
    primaryGateId: priorGate,
    primaryScreenId: priorScreen,
    rules: _priorRules,
    ...rest
  } = document;
  const primaryGateId = priorGate === ruleId ? nextOfKind('gate') : priorGate;
  const primaryScreenId = priorScreen === ruleId ? nextOfKind('screen') : priorScreen;
  const nextDocument: AuthoringDocument = {
    ...rest,
    ...(nextRules.length === 0 ? {} : { rules: nextRules }),
    ...(primaryGateId === undefined ? {} : { primaryGateId }),
    ...(primaryScreenId === undefined ? {} : { primaryScreenId }),
  };
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set(ruleOwnedMessageKeys(rule).filter((key) => !stillNamed.has(key)));
  return applied({ ...nextDocument, messages: withoutMessages(document, pruned) });
}

function setMessageTextIn(
  document: AuthoringDocument,
  messageKey: string,
  locale: string,
  text: string,
): ApplyResult {
  // A text is written for a slot the draft can render, or for an entry it already holds: an
  // unreachable key is invisible to every renderer and would reserve the slot against the
  // declaration that a typo was meant to name.
  if (
    !Object.hasOwn(document.messages, messageKey) &&
    !namedMessageKeys(document).has(messageKey)
  ) {
    return refuse(
      'UNKNOWN_MESSAGE',
      '$.messages',
      `message key \`${messageKey}\` is named by no declaration, rule or layout node in this draft`,
    );
  }
  // A text is written in a locale the catalogue owns for the same reason: an entry under an
  // undeclared tag renders nowhere, and the compile reports it as `MESSAGE_LOCALE` on a document
  // the author did not mean to break. `importTranslations` states the same rule.
  if (!admitsLocale(document, locale)) {
    return refuse('UNDECLARED_LOCALE', '$.locales', undeclaredLocaleDetail(document, locale));
  }
  const entry = document.messages[messageKey] ?? {};
  return applied({
    ...document,
    messages: { ...document.messages, [messageKey]: { ...entry, [locale]: text } },
  });
}

/**
 * The document at a new edition.
 *
 * A version identifies an artifact: the same `schemaVersion` with different declarations is a
 * second artifact claiming to be the first, so the only move is forward. A published field's
 * retirement is what a new edition is for, and this is the command that states it.
 */
function setSchemaVersionIn(document: AuthoringDocument, schemaVersion: number): ApplyResult {
  if (schemaVersion <= document.schemaVersion) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.schemaVersion',
      `\`schemaVersion\` is ${String(schemaVersion)}; the draft already states ${String(document.schemaVersion)}, and an edition only moves forward`,
    );
  }
  return applied({ ...document, schemaVersion });
}

/**
 * The layout without every reference to one field, and whether anything was removed.
 *
 * Retirement and removal both mean "no longer presented": the declaration's `field` leaf goes, and
 * so does the id in a summary card's `fields` readout, because a summary that lists a field the
 * form no longer shows is a readout of a value nobody can see. Everything else is shared with the
 * tree before it.
 */
interface StrippedLayout {
  readonly nodes: readonly AuthoringLayoutNode[];
  readonly removed: boolean;
}

function withoutFieldPlacements(
  nodes: readonly AuthoringLayoutNode[],
  fieldId: string,
): StrippedLayout {
  let removed = false;
  const next: AuthoringLayoutNode[] = [];
  for (const node of nodes) {
    if (node['kind'] === 'field' && node['fieldId'] === fieldId) {
      removed = true;
      continue;
    }
    let rebuilt = node;
    const children = childrenOf(node);
    if (children.length > 0) {
      const stripped = withoutFieldPlacements(children, fieldId);
      if (stripped.removed) {
        removed = true;
        rebuilt = { ...rebuilt, children: stripped.nodes };
      }
    }
    const listed = node['fields'];
    if (Array.isArray(listed) && listed.some((entry) => entry === fieldId)) {
      removed = true;
      rebuilt = { ...rebuilt, fields: listed.filter((entry) => entry !== fieldId) };
    }
    next.push(rebuilt);
  }
  return { nodes: removed ? next : nodes, removed };
}

/**
 * One declaration marked retired, with every layout reference to it dropped.
 *
 * `deprecateField` keeps the declaration — `EVOL-3.1.2` forbids deleting a `fieldId` a published
 * revision states, and a recorded value stays readable under it — but a retired field is not one
 * the form presents any more, so its leaf (and a summary readout naming it) goes. The change is
 * presentation only: the behaviour identity does not see layout, so it publishes without an
 * edition.
 */
function deprecateIn(document: AuthoringDocument, fieldId: string): ApplyResult {
  const declaration = authoredField(document, fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  if (declaration.field.annotations?.['deprecated'] === true) {
    return refuse('ALREADY_DEPRECATED', '$.fields', `field \`${fieldId}\` is already deprecated`);
  }
  const fields = withUpdatedField(document, fieldId, (field) => ({
    ...field,
    annotations: { ...(field.annotations ?? {}), deprecated: true },
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  const stripped = withoutFieldPlacements(document.layout, fieldId);
  return applied({ ...document, fields, layout: stripped.nodes });
}

function addLayoutNodeTo(
  document: AuthoringDocument,
  node: AuthoringLayoutNode,
  parent: LayoutPath | undefined,
): ApplyResult {
  const placement = appendLayoutChild(document.layout, parent, node);
  if (!placement.ok) return placement;
  return applied({ ...document, layout: placement.layout });
}

/**
 * One field after an edit: the member an edit set, cleared, or left exactly as it was.
 *
 * `undefined` is "no opinion" and `null` is "remove it", so the two are the same value here and
 * the caller decides which by whether it spreads the result. An edit that states a member therefore
 * cannot be confused with one that states `null`.
 */
function editedMember<T>(current: T | undefined, edit: T | null | undefined): T | undefined {
  return edit === undefined ? current : (edit ?? undefined);
}

function editFieldIn(
  document: AuthoringDocument,
  fieldId: string,
  spec: EditFieldSpec,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  // `descriptionKey` and `placeholderKey` are copy: the behaviour identity strips message text, so
  // `diffAgainstPublished` classifies a revision that moves only them as presentation-only. They
  // stay the author's on a published declaration for the same reason a message text does. Every
  // other member is what a device reads a value through, so it is refused.
  const rewrite =
    spec.control !== undefined ||
    spec.onHide !== undefined ||
    spec.annotations !== undefined ||
    spec.optionSource !== undefined;
  if (published.fields.has(fieldId) && rewrite) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${fieldId}\` is published; a device reads its control, option source, hiding policy and annotations, so retire it and add the declaration you need. Its help text and placeholder may still change.`,
    );
  }
  const {
    control: priorControl,
    descriptionKey: priorDescription,
    placeholderKey: priorPlaceholder,
    onHide: priorOnHide,
    annotations: priorAnnotations,
    optionSource: priorOptionSource,
    ...rest
  } = declaration.field;
  const control = editedMember(priorControl, spec.control);
  const descriptionKey = editedMember(priorDescription, spec.descriptionKey);
  const placeholderKey = editedMember(priorPlaceholder, spec.placeholderKey);
  const onHide = editedMember(priorOnHide, spec.onHide);
  const annotations = editedMember(priorAnnotations, spec.annotations);
  const optionSource = editedMember(
    priorOptionSource,
    spec.optionSource === undefined || spec.optionSource === null
      ? spec.optionSource
      : toOptionSource(spec.optionSource),
  );
  const nextField: AuthoringField = {
    ...rest,
    ...(control === undefined ? {} : { control }),
    ...(descriptionKey === undefined ? {} : { descriptionKey }),
    ...(placeholderKey === undefined ? {} : { placeholderKey }),
    ...(onHide === undefined ? {} : { onHide }),
    ...(annotations === undefined ? {} : { annotations }),
    ...(optionSource === undefined ? {} : { optionSource }),
  };
  if (spec.control !== undefined || spec.optionSource !== undefined) {
    const domain = missingOptionDomain(fieldId, nextField);
    if (domain !== undefined) return { ok: false, refusal: domain };
  }
  const fields = withUpdatedField(document, fieldId, () => nextField);
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  const nextDocument: AuthoringDocument = { ...document, fields };
  const formerKeys = [priorDescription, priorPlaceholder].filter(
    (key): key is string => key !== undefined,
  );
  if (formerKeys.length === 0) return applied(nextDocument);
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set(formerKeys.filter((key) => !stillNamed.has(key)));
  return applied({ ...nextDocument, messages: withoutMessages(nextDocument, pruned) });
}

/** Every declaration id in one field's subtree, the field itself first. */
function subtreeIds(field: AuthoringField): readonly string[] {
  return [field.fieldId, ...(field.fields ?? []).flatMap(subtreeIds)];
}

/** The first container in a field list that would declare no members, if a removal emptied one. */
function emptiedContainer(fields: readonly AuthoringField[]): string | undefined {
  for (const field of fields) {
    if (field.fields !== undefined) {
      if (field.fields.length === 0) return field.fieldId;
      const emptied = emptiedContainer(field.fields);
      if (emptied !== undefined) return emptied;
    }
  }
  return undefined;
}

/**
 * One declaration list without a field, or `undefined` when the field is not in it.
 *
 * A container's own members are searched too: a member is a declaration like any other, and the
 * store removes it from the record that holds it rather than rewriting the record.
 */
function withoutField(
  fields: readonly AuthoringField[],
  fieldId: string,
): readonly AuthoringField[] | undefined {
  if (fields.some((field) => field.fieldId === fieldId)) {
    return fields.filter((field) => field.fieldId !== fieldId);
  }
  let removed = false;
  const next = fields.map((field) => {
    if (field.fields === undefined) return field;
    const members = withoutField(field.fields, fieldId);
    if (members === undefined) return field;
    removed = true;
    return { ...field, fields: members };
  });
  return removed ? next : undefined;
}

/**
 * Why nothing else may still name this declaration, or `undefined` when removal is safe.
 *
 * A field is a value's identity, so removal is only offered where no rule reads or targets it, no
 * signature covers it, no other field derives from it, and no expression slot is unreadable. The
 * layout references to the field are not an obstacle: they are what the same command strips. An
 * unparseable slot could read any field, so while one exists no removal is proven safe.
 */
function removalObstacle(
  document: AuthoringDocument,
  fieldIds: readonly string[],
): AuthoringRefusal | undefined {
  for (const fieldId of fieldIds) {
    const references = referencesOf(document, fieldId);
    // A declaration's own conditions and alternatives are removed with it. Only a slot in a rule,
    // the layout or another declaration can be left behind to name the missing field.
    const ownedByRemovedField = (source: 'rule' | 'layout' | 'field', sourceId: string): boolean =>
      source === 'field' && fieldIds.includes(sourceId);
    const unreadable = references.unparseable.find(
      (entry) => !ownedByRemovedField(entry.source, entry.sourceId),
    );
    if (unreadable !== undefined) {
      return authoringRefusal(
        'INVALID_STRUCTURE',
        unreadable.path,
        `\`${unreadable.path}\` holds an expression that does not parse, so no field is proven unreferenced; repair it before removing \`${fieldId}\``,
      );
    }
    const read = references.dependencyReads.find(
      (entry) => !ownedByRemovedField(entry.source, entry.sourceId),
    );
    if (read !== undefined) {
      return authoringRefusal(
        'INVALID_STRUCTURE',
        read.path,
        `\`${read.path}\` in \`${read.sourceId}\` reads \`${fieldId}\`; remove or rewrite that expression before removing the field`,
      );
    }
    const reference = references.references.find(
      (entry) =>
        entry.kind !== 'layout_field' &&
        !(entry.sourceFieldId !== undefined && fieldIds.includes(entry.sourceFieldId)),
    );
    if (reference !== undefined) {
      const rule = reference.ruleId === undefined ? '' : ` (rule \`${reference.ruleId}\`)`;
      return authoringRefusal(
        'INVALID_STRUCTURE',
        reference.path,
        `\`${reference.path}\`${rule} still names \`${fieldId}\`; remove that reference before removing the field`,
      );
    }
  }
  return undefined;
}

/**
 * Moves one option within its field's domain.
 *
 * The declaration keeps its identity, its codes and its labels; only the order of the members
 * changes, because presentation order is not part of a value. A code the domain does not declare
 * is refused rather than inserted, and the index is clamped as the layout move clamps its own.
 */
function moveOptionIn(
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

/**
 * One declared field removed, with its layout leaves and summary readouts.
 *
 * The catalogue text the declaration minted goes with it: a label filed under a key nothing names
 * renders nowhere, ships in the compiled artifact's `messages`, and reserves that key against the
 * declaration a later add would mint. A key another declaration, rule or layout node still names
 * stays, exactly as `removeRuleIn` treats a shared slot. What is not kept is the declaration, which
 * is why a field the published baseline names is refused: `EVOL-3.1.2` carries a recorded value
 * only to a declaration both revisions state, so removing one would orphan stored values rather
 * than migrate them. The publish diff states the same refusal (`removal_forbidden`) if a document
 * reaches it another way.
 */
function removeFieldIn(
  document: AuthoringDocument,
  command: RemoveFieldCommand,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, command.fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  if (published.fields.has(command.fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${command.fieldId}\` is published; a published declaration is retired with \`deprecateField\` so the values recorded under its id stay readable, rather than removed`,
    );
  }
  const fields = withoutField(document.fields, command.fieldId);
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  const emptied = emptiedContainer(fields);
  if (emptied !== undefined) {
    return refuse(
      'INVALID_STRUCTURE',
      '$.fields',
      `removing \`${command.fieldId}\` would leave container \`${emptied}\` with no members, which the metaschema refuses; remove the container instead`,
    );
  }
  const obstacle = removalObstacle(document, subtreeIds(declaration.field));
  if (obstacle !== undefined) return { ok: false, refusal: obstacle };
  const nextDocument: AuthoringDocument = {
    ...document,
    fields,
    layout: withoutFieldPlacements(document.layout, command.fieldId).nodes,
  };
  // The declaration minted its own label, its members' labels and its options' sentences. A key
  // nothing else names is unreachable now, and leaving it would reserve the slot against the
  // declaration that repeats this id.
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set(fieldOwnedMessageKeys(declaration).filter((key) => !stillNamed.has(key)));
  return applied({ ...nextDocument, messages: withoutMessages(nextDocument, pruned) });
}

/**
 * One declaration's value domain replaced, keeping its id, copy and placement.
 *
 * The field is not published (a device reads the old domain), is not a container (its members are
 * its declaration), and the command states the whole new domain, so no member of the old one can
 * survive into a shape the metaschema refuses. Declaration members that compiled into rules are
 * cleared because they belonged to the old domain; the label catalogue, help text, placeholder,
 * annotations, hiding policy and layout leaf stay, and an option code the new domain keeps keeps
 * what it states about itself.
 */
function setFieldPrimitiveIn(
  document: AuthoringDocument,
  command: SetFieldPrimitiveCommand,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, command.fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  if (published.fields.has(command.fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${command.fieldId}\` is published; its value domain is what a device reads, so a published declaration is retired and a new one added rather than retyped`,
    );
  }
  if (declaration.field.fields !== undefined) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `field \`${command.fieldId}\` is a container and its members are its declaration; remove it with \`removeField\` and add the new declaration instead`,
    );
  }
  const spec: FieldPrimitiveSpec = command.field;
  const domain = missingOptionDomain(command.fieldId, spec);
  if (domain !== undefined) return { ok: false, refusal: domain };
  const priorOptions = new Map(
    (declaration.field.options ?? []).map((option) => [option.code, option]),
  );
  const written: MintedMessage[] = [];
  const options = spec.options?.map((option) => {
    // A code that survives the retype keeps everything it states about itself: its label, whether
    // it is retired, and the availability with the reason and the alternatives that belong to it.
    // The command restates the domain, not each code's metadata, so re-minting the option here
    // would delete what the author had written with no command left to say it again.
    const prior = priorOptions.get(option.code);
    if (prior !== undefined) return prior;
    const key = optionMessageKey(declaration.trail, option.code);
    written.push([key, option.label]);
    return { code: option.code, labelKey: key };
  });
  const collision = foreignKeyCollision(
    document,
    written,
    new Set([...priorOptions.values()].map((option) => option.labelKey)),
  );
  if (collision !== undefined) return refuseCollision(collision, '$.fields');
  const covers =
    spec.covers ?? (spec.primitive === 'signature_ref' ? declaration.field.covers : undefined);
  if (spec.primitive === 'signature_ref' && (covers === undefined || covers.length === 0)) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `field \`${command.fieldId}\` becomes a \`signature_ref\`; state \`covers\`, the fields its signature signs, because a capture that binds nothing does not compile`,
    );
  }
  const {
    labelKey: priorLabel,
    descriptionKey: priorDescription,
    placeholderKey: priorPlaceholder,
    onHide: priorOnHide,
    annotations: priorAnnotations,
  } = declaration.field;
  const itemHoldsMoney = spec.items === 'money';
  const itemHoldsQuantity = spec.items === 'quantity';
  const itemHoldsDuration = spec.items === 'duration';
  const item =
    spec.items === undefined
      ? undefined
      : {
          primitive: spec.items,
          ...(itemHoldsMoney && spec.currency !== undefined ? { currency: spec.currency } : {}),
          ...(itemHoldsMoney && spec.scale !== undefined ? { scale: spec.scale } : {}),
          ...(itemHoldsQuantity && spec.units !== undefined ? { units: spec.units } : {}),
          ...(itemHoldsDuration && spec.unit !== undefined ? { unit: spec.unit } : {}),
        };
  // The domain belongs to the declaration that holds the value: a money, quantity or duration
  // item takes its members, and every other shape carries them on the field so the closed
  // metaschema gets to refuse a domain that cannot sit there.
  const fields = withUpdatedField(document, command.fieldId, () => ({
    fieldId: command.fieldId,
    primitive: spec.primitive,
    ...(priorLabel === undefined ? {} : { labelKey: priorLabel }),
    ...(priorDescription === undefined ? {} : { descriptionKey: priorDescription }),
    ...(priorPlaceholder === undefined ? {} : { placeholderKey: priorPlaceholder }),
    ...(priorOnHide === undefined ? {} : { onHide: priorOnHide }),
    ...(priorAnnotations === undefined ? {} : { annotations: priorAnnotations }),
    ...(spec.control === undefined ? {} : { control: spec.control }),
    ...(item === undefined ? {} : { items: item }),
    ...(itemHoldsMoney || spec.currency === undefined ? {} : { currency: spec.currency }),
    ...(itemHoldsMoney || spec.scale === undefined ? {} : { scale: spec.scale }),
    ...(itemHoldsQuantity || spec.units === undefined ? {} : { units: spec.units }),
    ...(itemHoldsDuration || spec.unit === undefined ? {} : { unit: spec.unit }),
    ...(spec.rowKey === undefined ? {} : { rowKey: toAuthoringRowKey(spec.rowKey) }),
    ...(options === undefined ? {} : { options }),
    ...(covers === undefined ? {} : { covers }),
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  const messages = withMintedText(document, written);
  if (!messages.ok) return messages;
  const nextDocument: AuthoringDocument = { ...document, fields, messages: messages.messages };
  // A code the new domain does not keep takes its label, its reason and its alternatives' labels
  // with it, unless another declaration still names one of them.
  const keptCodes = new Set((options ?? []).map((option) => option.code));
  const dropped = new Set(
    [...priorOptions.values()]
      .filter((option) => !keptCodes.has(option.code))
      .flatMap(optionOwnedMessageKeys),
  );
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set([...dropped].filter((key) => !stillNamed.has(key)));
  return applied({ ...nextDocument, messages: withoutMessages(nextDocument, pruned) });
}

/**
 * One field after a declaration edit: each member the command states replaces what was there,
 * `null` removes it, and an absent member keeps its prior value.
 *
 * These members compile into the rules a device evaluates, so they are the declaration's
 * behaviour rather than its copy: a published field is retired instead of rewritten. The
 * relations among them — a bound needs its message key, `required` excludes `requiredWhen` —
 * are the metaschema's and the compiler's, so a half-stated pair is refused at the candidate
 * gate with the member the author wrote.
 */
function setFieldDeclarationIn(
  document: AuthoringDocument,
  fieldId: string,
  spec: FieldDeclarationSpec,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  if (published.fields.has(fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${fieldId}\` is published; its requirement, visibility and bounds compile into rules a device evaluates, so a published declaration is retired rather than rewritten`,
    );
  }
  const fields = withUpdatedField(document, fieldId, (field) => {
    const {
      required: priorRequired,
      requiredMessageKey: priorRequiredMessageKey,
      requiredWhen: priorRequiredWhen,
      visibleWhen: priorVisibleWhen,
      minLength: priorMinLength,
      maxLength: priorMaxLength,
      minLengthMessageKey: priorMinLengthMessageKey,
      maxLengthMessageKey: priorMaxLengthMessageKey,
      minItems: priorMinItems,
      maxItems: priorMaxItems,
      maxScale: priorMaxScale,
      maxScaleMessageKey: priorMaxScaleMessageKey,
      minimum: priorMinimum,
      maximum: priorMaximum,
      minimumMessageKey: priorMinimumMessageKey,
      maximumMessageKey: priorMaximumMessageKey,
      step: priorStep,
      accept: priorAccept,
      minBytes: priorMinBytes,
      maxBytes: priorMaxBytes,
      rowsFrom: priorRowsFrom,
      requiredTestCases: priorRequiredTestCases,
      visibleWhenTestCases: priorVisibleWhenTestCases,
      minimumTestCases: priorMinimumTestCases,
      maximumTestCases: priorMaximumTestCases,
      minLengthTestCases: priorMinLengthTestCases,
      maxLengthTestCases: priorMaxLengthTestCases,
      ...rest
    } = field;
    const required = editedMember(priorRequired, spec.required);
    const requiredMessageKey = editedMember(priorRequiredMessageKey, spec.requiredMessageKey);
    const requiredWhen = editedMember(priorRequiredWhen, spec.requiredWhen);
    const visibleWhen = editedMember(priorVisibleWhen, spec.visibleWhen);
    const minLength = editedMember(priorMinLength, spec.minLength);
    const maxLength = editedMember(priorMaxLength, spec.maxLength);
    const minLengthMessageKey = editedMember(priorMinLengthMessageKey, spec.minLengthMessageKey);
    const maxLengthMessageKey = editedMember(priorMaxLengthMessageKey, spec.maxLengthMessageKey);
    const minItems = editedMember(priorMinItems, spec.minItems);
    const maxItems = editedMember(priorMaxItems, spec.maxItems);
    const maxScale = editedMember(priorMaxScale, spec.maxScale);
    const maxScaleMessageKey = editedMember(priorMaxScaleMessageKey, spec.maxScaleMessageKey);
    const minimum = editedMember(priorMinimum, spec.minimum);
    const maximum = editedMember(priorMaximum, spec.maximum);
    const minimumMessageKey = editedMember(priorMinimumMessageKey, spec.minimumMessageKey);
    const maximumMessageKey = editedMember(priorMaximumMessageKey, spec.maximumMessageKey);
    const step = editedMember(priorStep, spec.step);
    const accept = editedMember(priorAccept, spec.accept);
    const minBytes = editedMember(priorMinBytes, spec.minBytes);
    const maxBytes = editedMember(priorMaxBytes, spec.maxBytes);
    const rowsFrom = editedMember(priorRowsFrom, spec.rowsFrom);
    const editedCases = (
      prior: readonly AuthoringTestCase[] | undefined,
      edit: readonly TestCaseSpec[] | null | undefined,
    ): readonly AuthoringTestCase[] | undefined =>
      editedMember(prior, edit === undefined || edit === null ? edit : toAuthoringTestCases(edit));
    // Clearing a declaration constraint also clears its sibling test evidence when the caller did
    // not supply replacement cases, because the closed metaschema admits evidence only while the
    // constraint it evidences exists.
    const requiredTestCases =
      spec.requiredTestCases === undefined &&
      required === undefined &&
      requiredWhen === undefined &&
      (spec.required === null || spec.requiredWhen === null)
        ? undefined
        : editedCases(priorRequiredTestCases, spec.requiredTestCases);
    const visibleWhenTestCases =
      spec.visibleWhenTestCases === undefined &&
      visibleWhen === undefined &&
      spec.visibleWhen === null
        ? undefined
        : editedCases(priorVisibleWhenTestCases, spec.visibleWhenTestCases);
    const minimumTestCases =
      spec.minimumTestCases === undefined && minimum === undefined && spec.minimum === null
        ? undefined
        : editedCases(priorMinimumTestCases, spec.minimumTestCases);
    const maximumTestCases =
      spec.maximumTestCases === undefined && maximum === undefined && spec.maximum === null
        ? undefined
        : editedCases(priorMaximumTestCases, spec.maximumTestCases);
    const minLengthTestCases =
      spec.minLengthTestCases === undefined && minLength === undefined && spec.minLength === null
        ? undefined
        : editedCases(priorMinLengthTestCases, spec.minLengthTestCases);
    const maxLengthTestCases =
      spec.maxLengthTestCases === undefined && maxLength === undefined && spec.maxLength === null
        ? undefined
        : editedCases(priorMaxLengthTestCases, spec.maxLengthTestCases);
    return {
      ...rest,
      ...(required === undefined ? {} : { required }),
      ...(requiredMessageKey === undefined ? {} : { requiredMessageKey }),
      ...(requiredWhen === undefined ? {} : { requiredWhen }),
      ...(visibleWhen === undefined ? {} : { visibleWhen }),
      ...(minLength === undefined ? {} : { minLength }),
      ...(maxLength === undefined ? {} : { maxLength }),
      ...(minLengthMessageKey === undefined ? {} : { minLengthMessageKey }),
      ...(maxLengthMessageKey === undefined ? {} : { maxLengthMessageKey }),
      ...(minItems === undefined ? {} : { minItems }),
      ...(maxItems === undefined ? {} : { maxItems }),
      ...(maxScale === undefined ? {} : { maxScale }),
      ...(maxScaleMessageKey === undefined ? {} : { maxScaleMessageKey }),
      ...(minimum === undefined ? {} : { minimum }),
      ...(maximum === undefined ? {} : { maximum }),
      ...(minimumMessageKey === undefined ? {} : { minimumMessageKey }),
      ...(maximumMessageKey === undefined ? {} : { maximumMessageKey }),
      ...(step === undefined ? {} : { step }),
      ...(accept === undefined ? {} : { accept }),
      ...(minBytes === undefined ? {} : { minBytes }),
      ...(maxBytes === undefined ? {} : { maxBytes }),
      ...(rowsFrom === undefined ? {} : { rowsFrom }),
      ...(requiredTestCases === undefined ? {} : { requiredTestCases }),
      ...(visibleWhenTestCases === undefined ? {} : { visibleWhenTestCases }),
      ...(minimumTestCases === undefined ? {} : { minimumTestCases }),
      ...(maximumTestCases === undefined ? {} : { maximumTestCases }),
      ...(minLengthTestCases === undefined ? {} : { minLengthTestCases }),
      ...(maxLengthTestCases === undefined ? {} : { maxLengthTestCases }),
    };
  });
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  const nextDocument: AuthoringDocument = { ...document, fields };
  const formerKeys = fieldDeclarationMessageKeys(declaration.field);
  if (formerKeys.length === 0) return applied(nextDocument);
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set(formerKeys.filter((key) => !stillNamed.has(key)));
  return applied({ ...nextDocument, messages: withoutMessages(nextDocument, pruned) });
}

function deprecateOptionIn(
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

/**
 * Merges one node's new members over the node at a path.
 *
 * A node states its own members and holds its children separately, so the merge writes members
 * and keeps the tree below it: a caller iterating "what did the author change" cannot lose a
 * wizard's steps by forgetting a member the command never meant to carry. `kind` is the node's
 * identity and is checked rather than replaced, and a member the edit states as `null` is removed
 * rather than written (see `mergedLayoutNode`).
 */
function editLayoutNodeIn(
  document: AuthoringDocument,
  path: LayoutPath,
  node: AuthoringLayoutNode,
): ApplyResult {
  const target = nodeAt(document.layout, path);
  if (target === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  const statedKind = node['kind'];
  if (statedKind !== undefined && statedKind !== target['kind']) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      `the node at ${JSON.stringify(path)} is a \`${layoutKindLabel(target['kind'])}\` and the edit states \`${layoutKindLabel(statedKind)}\`; a node keeps its kind, and a node of another kind is added and the old one removed`,
    );
  }
  const layout = replaceLayoutNode(document.layout, path, (existing) =>
    mergedLayoutNode(existing, node),
  );
  if (layout === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  return applied({ ...document, layout });
}

/**
 * One node's members after an edit: stated members replaced, `null` members removed, and the tree
 * below kept.
 *
 * An absent member means "no opinion" and a `null` means "remove it", the same three-state
 * reading `editField` gives its members, so an author can clear a conditional or a label they set
 * earlier instead of removing the node and everything under it. The tree below the node is carried
 * only where one stands: `holdsChildren` is what keeps an edit of a leaf from writing the member a
 * leaf kind does not admit.
 */
function mergedLayoutNode(
  existing: AuthoringLayoutNode,
  edit: AuthoringLayoutNode,
): AuthoringLayoutNode {
  const members: [string, unknown][] = [];
  for (const [member, value] of Object.entries(existing)) {
    if (Object.hasOwn(edit, member) && edit[member] === null) continue;
    members.push([member, value]);
  }
  for (const [member, value] of Object.entries(edit)) {
    if (value === null || value === undefined) continue;
    members.push([member, value]);
  }
  // Define own properties rather than assigning them, so a `__proto__` member reaches the closed
  // validator as data instead of changing the merged node's prototype and vanishing from its keys.
  const merged = Object.fromEntries(members);
  return holdsChildren(existing) ? { ...merged, children: childrenOf(existing) } : merged;
}

/** The layout with the node at `path` removed, everything it contained, and the text it owned. */
function removeLayoutNodeIn(document: AuthoringDocument, path: LayoutPath): ApplyResult {
  const [step, ...rest] = path;
  if (step === undefined) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      'a removal names a node inside `layout`; remove nodes inside `layout`, not the `layout` list itself',
    );
  }
  const target = nodeAt(document.layout, path);
  const removed = withoutNode(document.layout, step, rest);
  if (removed === undefined || target === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  const nextDocument: AuthoringDocument = { ...document, layout: removed };
  // A node's title, text and readout labels render only through that node. Removing it leaves
  // those keys unreachable, so the text goes in the same undo step; a key another member names
  // stays, as it does for a removed field or rule.
  const stillNamed = namedMessageKeys(nextDocument);
  const pruned = new Set(layoutNodeOwnedMessageKeys(target).filter((key) => !stillNamed.has(key)));
  return applied({ ...nextDocument, messages: withoutMessages(nextDocument, pruned) });
}

/**
 * `nodes` with the child at `index` removed, or the child at `rest` inside it when `rest` is not
 * empty. `undefined` when the path names no node, so a caller refuses with the path that missed.
 */
function withoutNode(
  nodes: readonly AuthoringLayoutNode[],
  index: number,
  rest: readonly number[],
): readonly AuthoringLayoutNode[] | undefined {
  const node = nodes[index];
  if (node === undefined) return undefined;
  if (rest.length === 0) return [...nodes.slice(0, index), ...nodes.slice(index + 1)];
  const [step, ...deeper] = rest;
  if (step === undefined) return undefined;
  const children = withoutNode(childrenOf(node), step, deeper);
  if (children === undefined) return undefined;
  const next = [...nodes];
  next[index] = { ...node, children };
  return next;
}

/**
 * The document under a new locale policy.
 *
 * A text filed under a locale the document no longer declares renders nowhere, and the compile
 * reports it as a catalogue defect rather than as a translation nobody needs, so the removal takes
 * those texts with it — in the same undo step, so a language dropped by mistake is one undo away.
 * An entry left with no texts is dropped: `messageEntry` states at least one, so keeping an empty
 * object would be a document the metaschema refuses.
 */
function setLocalesIn(
  document: AuthoringDocument,
  locales: readonly string[],
  defaultLocale: string,
): ApplyResult {
  const declared = new Set(locales);
  const messages: [string, Readonly<Record<string, string>>][] = [];
  for (const [key, entry] of Object.entries(document.messages)) {
    const kept = Object.entries(entry).filter(([locale]) => declared.has(locale));
    if (kept.length === 0) continue;
    // Define own properties rather than assigning them, so a `__proto__` key stays data.
    messages.push([key, Object.fromEntries(kept)]);
  }
  return applied({
    ...document,
    messages: Object.fromEntries(messages),
    locales,
    defaultLocale,
  });
}

/**
 * Sets a group's column count and narrows every field child that no longer fits.
 *
 * The group's `columns` governs its own direct children, so those are the declarations a narrower
 * group makes illegal; each narrowed span is reported rather than silently rewritten, because an
 * author who laid a field out across four columns needs to know it is now two.
 */
function setGroupColumnsIn(
  document: AuthoringDocument,
  path: LayoutPath,
  columns: number,
): ApplyResult {
  const node = nodeAt(document.layout, path);
  if (node === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  if (node['kind'] !== 'group') {
    return refuse(
      'INVALID_LAYOUT',
      `$.layout`,
      `the node at ${JSON.stringify(path)} is a \`${layoutKindLabel(node['kind'])}\`; only a group lays out columns`,
    );
  }
  const clamped: ClampedField[] = [];
  const children = childrenOf(node).map((child) => {
    const span = child['colSpan'];
    const fieldId = child['fieldId'];
    if (typeof span !== 'number' || span <= columns || typeof fieldId !== 'string') return child;
    clamped.push({ fieldId, from: span, to: columns });
    return { ...child, colSpan: columns };
  });
  const layout = replaceLayoutNode(document.layout, path, (target) => ({
    ...target,
    columns,
    children,
  }));
  if (layout === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(path)} names no layout node`,
    );
  }
  return applied({ ...document, layout }, clamped);
}

function addRecordArrayTo(
  document: AuthoringDocument,
  command: AddRecordArrayCommand,
): ApplyResult {
  const spec = command.array;
  if (authoredField(document, spec.fieldId) !== undefined) {
    return refuse(
      'DUPLICATE_ID',
      additionPath(document),
      `field \`${spec.fieldId}\` is already declared; a field id is unique across the document`,
    );
  }
  const memberDomain = memberDomainRefusal(spec.members);
  if (memberDomain !== undefined) return { ok: false, refusal: memberDomain };
  const built = spec.members.map((member) => buildMember(member, [spec.fieldId]));
  // The table names itself the way every authored field does: the label is a literal the
  // command mints a message key for, so a renderer has a title rather than the field id. A
  // command that states none keeps the declaration it had, which is what older callers do.
  const label = spec.label;
  const labelKey = label === undefined ? undefined : fieldMessageKey([spec.fieldId]);
  const messages: readonly (readonly [string, string])[] = [
    ...(labelKey === undefined || label === undefined ? [] : [[labelKey, label] as const]),
    ...built.flatMap((entry) => entry.messages),
  ];
  const collision = collidingKey(document, messages);
  if (collision !== undefined) return refuseCollision(collision, additionPath(document));
  const duplicate = firstDuplicateId(
    document,
    built.map((entry) => entry.field),
  );
  if (duplicate !== undefined) {
    return refuse(
      'DUPLICATE_ID',
      additionPath(document),
      `field \`${duplicate}\` is already declared, or declared twice by this command; a field id is unique across the document`,
    );
  }
  const placement = appendLayoutChild(
    document.layout,
    spec.parent,
    fieldLeaf(spec.fieldId, spec.colSpan),
  );
  let layout = document.layout;
  if (spec.placement !== 'none') {
    if (!placement.ok) return placement;
    layout = placement.layout;
  }
  const catalogue = withMintedText(document, messages);
  if (!catalogue.ok) return catalogue;
  return applied({
    ...document,
    fields: [
      ...document.fields,
      {
        fieldId: spec.fieldId,
        primitive: 'array',
        ...(labelKey === undefined ? {} : { labelKey }),
        rowKey: toAuthoringRowKey(spec.rowKey),
        fields: built.map((entry) => entry.field),
        ...(spec.annotations === undefined ? {} : { annotations: spec.annotations }),
      },
    ],
    layout,
    messages: catalogue.messages,
  });
}

/**
 * The first id the document already declares, or that the command declares twice.
 *
 * A container command adds a tree at once, so uniqueness is over the declarations it brings as
 * well as the ones already there: two members named alike in one row would pass a check that only
 * looked at the document.
 */
function firstDuplicateId(
  document: AuthoringDocument,
  fields: readonly AuthoringField[],
): string | undefined {
  const added = new Set<string>();
  for (const entry of declaredMembers(fields)) {
    const id = entry.field.fieldId;
    if (added.has(id) || authoredField(document, id) !== undefined) return id;
    added.add(id);
  }
  return undefined;
}

/** The container kinds the two member commands name, each with its own vocabulary. */
type ContainerKind = 'record' | 'record_array';

/** Which container a declaration is, or `undefined` when it holds no members at all. */
function containerKindOf(field: AuthoringField): ContainerKind | undefined {
  if (field.primitive === 'record') return 'record';
  if (field.primitive === 'array' && field.items === undefined) return 'record_array';
  return undefined;
}

function addMemberTo(
  document: AuthoringDocument,
  container: AuthoredField,
  member: MemberSpec,
  published: PublishedDeclarations,
  expected: ContainerKind,
): ApplyResult {
  const kind = containerKindOf(container.field);
  if (kind !== expected) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      kind === undefined
        ? `field \`${container.field.fieldId}\` is a \`${container.field.primitive}\` ${
            container.field.primitive === 'array' ? 'of items' : 'field'
          }; only a record or a record array declares members`
        : `\`${expected === 'record' ? 'addRecordMember' : 'addRowMember'}\` extends a ${
            expected === 'record' ? 'record' : 'record array'
          }, and \`${container.field.fieldId}\` is a ${
            kind === 'record' ? 'record' : 'record array'
          }; use \`${kind === 'record' ? 'addRecordMember' : 'addRowMember'}\``,
    );
  }
  if (published.fields.has(container.field.fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${container.field.fieldId}\` is published; its members are part of what a device reads, so it cannot gain one`,
    );
  }
  const memberDomain = memberDomainRefusal([member]);
  if (memberDomain !== undefined) return { ok: false, refusal: memberDomain };
  const built = buildMember(member, container.trail);
  const collision = collidingKey(document, built.messages);
  if (collision !== undefined) return refuseCollision(collision, '$.fields');
  const duplicate = firstDuplicateId(document, [built.field]);
  if (duplicate !== undefined) {
    return refuse(
      'DUPLICATE_ID',
      '$.fields',
      `field \`${duplicate}\` is already declared, or declared twice by this command; a field id is unique across the document`,
    );
  }
  const fields = withUpdatedField(document, container.field.fieldId, (field) => ({
    ...field,
    fields: [...(field.fields ?? []), built.field],
  }));
  if (fields === undefined) {
    return refuse(
      'UNKNOWN_FIELD',
      '$.fields',
      `field \`${container.field.fieldId}\` is not declared`,
    );
  }
  const messages = withMintedText(document, built.messages);
  if (!messages.ok) return messages;
  return applied({ ...document, fields, messages: messages.messages });
}

function setRowKeyIn(
  document: AuthoringDocument,
  fieldId: string,
  rowKey: RowKeySpec,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  if (declaration.field.primitive !== 'array' || declaration.field.items !== undefined) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `field \`${fieldId}\` is not a record array; only an array of records identifies its rows`,
    );
  }
  if (declaration.field.options !== undefined) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `array \`${fieldId}\` declares an option domain, so its rows are identified by their values; a freeform array is the one that states a \`rowKey\``,
    );
  }
  if (published.fields.has(fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `array \`${fieldId}\` is published; its row identity is what existing records are keyed by, so it cannot move`,
    );
  }
  const normalized = toAuthoringRowKey(rowKey);
  const fields = withUpdatedField(document, fieldId, (field) => ({ ...field, rowKey: normalized }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${fieldId}\` is not declared`);
  }
  return applied({ ...document, fields });
}

/** Declares or repoints a section's primary designation. */
function setPrimaryIn(document: AuthoringDocument, command: SetPrimaryCommand): ApplyResult {
  const rule = (document.rules ?? []).find((declared) => declared.ruleId === command.ruleId);
  const code = command.ruleKind === 'gate' ? 'UNKNOWN_GATE' : 'UNKNOWN_SCREEN';
  if (rule === undefined) {
    return refuse(code, '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  if (rule.kind !== command.ruleKind) {
    return refuse(
      code,
      '$.rules',
      `rule \`${command.ruleId}\` is a \`${rule.kind}\`, not a \`${command.ruleKind}\`; the primary of a section names a rule of that kind`,
    );
  }
  return applied({
    ...document,
    ...(command.ruleKind === 'gate'
      ? { primaryGateId: command.ruleId }
      : { primaryScreenId: command.ruleId }),
  });
}

/** Declares or moves a table pin, keeping declaration order stable. */
function pinDatasetIn(document: AuthoringDocument, pin: DatasetPinSpec): ApplyResult {
  const datasets = document.datasets ?? [];
  const nextPin: AuthoringDatasetReference = {
    tableId: pin.tableId,
    tableVersion: pin.tableVersion,
  };
  const index = datasets.findIndex((declared) => declared.tableId === pin.tableId);
  const next: readonly AuthoringDatasetReference[] =
    index < 0
      ? [...datasets, nextPin]
      : datasets.map((entry, at) => (at === index ? nextPin : entry));
  return applied({ ...document, datasets: next });
}

function unpinDatasetIn(document: AuthoringDocument, tableId: string): ApplyResult {
  const datasets = document.datasets ?? [];
  const next = datasets.filter((entry) => entry.tableId !== tableId);
  if (next.length === datasets.length) {
    return refuse('UNKNOWN_DATASET', '$.datasets', `this document pins no table \`${tableId}\``);
  }
  if (next.length > 0) return applied({ ...document, datasets: next });
  const { datasets: _removed, ...rest } = document;
  return applied(rest);
}

/** Declares or replaces one read-only evaluation root, matched by normalized root key while preserving authored `path`. */
function setContextRootIn(document: AuthoringDocument, root: ContextRootSpec): ApplyResult {
  const normalized = toContextRoot(root);
  const targetKey = toContextRootKey(normalized.path);
  const roots = document.context?.roots ?? [];
  const index = roots.findIndex((declared) => toContextRootKey(declared.path) === targetKey);
  const next =
    index < 0
      ? [...roots, normalized]
      : roots.map((entry, at) => (at === index ? normalized : entry));
  return applied({ ...document, context: { roots: next } });
}

function removeContextRootIn(document: AuthoringDocument, path: string): ApplyResult {
  const targetKey = toContextRootKey(path);
  const roots = document.context?.roots ?? [];
  const next = roots.filter((root) => toContextRootKey(root.path) !== targetKey);
  if (next.length === roots.length) {
    return refuse(
      'UNKNOWN_CONTEXT_ROOT',
      '$.context.roots',
      `this document declares no context root \`${path}\``,
    );
  }
  if (next.length > 0) return applied({ ...document, context: { roots: next } });
  const { context: _removed, ...rest } = document;
  return applied(rest);
}

function setOnHideIn(
  document: AuthoringDocument,
  onHide: 'preserve' | 'exclude' | null,
): ApplyResult {
  if (onHide !== null) return applied({ ...document, onHide });
  const { onHide: _removed, ...rest } = document;
  return applied(rest);
}

function setDocumentTitleIn(document: AuthoringDocument, text: string): ApplyResult {
  const key = titleMessageKey();
  const messages = withMintedText(document, [[key, text]]);
  if (!messages.ok) return messages;
  return applied({ ...document, titleKey: key, messages: messages.messages });
}

function setSignatureCoversIn(
  document: AuthoringDocument,
  command: SetSignatureCoversCommand,
  published: PublishedDeclarations,
): ApplyResult {
  const declaration = authoredField(document, command.fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  if (declaration.field.primitive !== 'signature_ref') {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `field \`${command.fieldId}\` is a \`${declaration.field.primitive}\`; only a \`signature_ref\` field binds the values its signature covers`,
    );
  }
  if (published.fields.has(command.fieldId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.fields',
      `field \`${command.fieldId}\` is published; the targets its signature binds are part of what a device verifies, so a published declaration is retired rather than rewritten`,
    );
  }
  if (command.covers.includes(command.fieldId)) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.fields',
      `field \`${command.fieldId}\` cannot cover itself; name the fields the signature signs`,
    );
  }
  const fields = withUpdatedField(document, command.fieldId, (field) => ({
    ...field,
    covers: command.covers,
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  return applied({ ...document, fields });
}

/** Whether any layout leaf places `fieldId`. */
function layoutPlacesField(nodes: readonly AuthoringLayoutNode[], fieldId: string): boolean {
  for (const node of nodes) {
    if (node['kind'] === 'field' && node['fieldId'] === fieldId) return true;
    if (layoutPlacesField(childrenOf(node), fieldId)) return true;
  }
  return false;
}

function placeFieldIn(document: AuthoringDocument, command: PlaceFieldCommand): ApplyResult {
  const declaration = authoredField(document, command.fieldId);
  if (declaration === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.fieldId}\` is not declared`);
  }
  if (declaration.trail.length !== 1) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.layout',
      `field \`${command.fieldId}\` is a member of a container, not a top-level declaration; its container's layout leaf places it`,
    );
  }
  if (layoutPlacesField(document.layout, command.fieldId)) {
    return refuse(
      'DUPLICATE_ID',
      '$.layout',
      `field \`${command.fieldId}\` already has a placement; move its leaf with \`moveLayoutNode\` rather than placing it twice`,
    );
  }
  const placement = appendLayoutChild(
    document.layout,
    command.parent,
    fieldLeaf(command.fieldId, command.colSpan),
  );
  if (!placement.ok) return placement;
  return applied({ ...document, layout: placement.layout });
}

/** Whether `prefix` names `path` or an ancestor of it. */
function isPathPrefix(prefix: LayoutPath, path: LayoutPath): boolean {
  return prefix.length <= path.length && prefix.every((step, index) => path[index] === step);
}

/**
 * A destination path after the node at `removed` has left the tree.
 *
 * Only the removed node's own parent loses a child index, so only a destination that names a
 * later sibling *of that parent* moves down by one. A destination in another subtree — even one
 * whose top-level index is greater — is untouched: removing a child of `[0]` does not renumber
 * the top-level nodes beside it. A path that names the removed node or a descendant answers
 * `undefined`: a node cannot be moved inside itself.
 */
function adjustPathAfterRemoval(
  destination: LayoutPath,
  removed: LayoutPath,
): LayoutPath | undefined {
  if (isPathPrefix(removed, destination)) return undefined;
  const parent = removed.slice(0, -1);
  const removedIndex = removed[removed.length - 1];
  if (removedIndex === undefined || destination.length <= parent.length) return destination;
  const sharesParent = parent.every((step, index) => destination[index] === step);
  if (!sharesParent) return destination;
  const at = parent.length;
  const sibling = destination[at];
  if (sibling === undefined || removedIndex >= sibling) return destination;
  const adjusted = [...destination];
  adjusted[at] = sibling - 1;
  return adjusted;
}

/** A new layout tree with `child` inserted under `parent` at `index` (append when absent). */
function insertLayoutChild(
  layout: readonly AuthoringLayoutNode[],
  parent: LayoutPath | undefined,
  index: number | undefined,
  child: AuthoringLayoutNode,
): LayoutPlacement {
  const parentPath = parent === undefined || parent.length === 0 ? undefined : parent;
  if (parentPath === undefined) {
    const at = index === undefined ? layout.length : Math.min(Math.max(index, 0), layout.length);
    return { ok: true, layout: [...layout.slice(0, at), child, ...layout.slice(at)] };
  }
  const target = nodeAt(layout, parentPath);
  if (target === undefined) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'UNKNOWN_LAYOUT',
        '$.layout',
        `the parent path ${JSON.stringify(parentPath)} names no layout node`,
      ),
    };
  }
  if (!holdsChildren(target)) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'INVALID_LAYOUT',
        '$.layout',
        `the node at ${JSON.stringify(parentPath)} is a \`${layoutKindLabel(target['kind'])}\`, which holds no children; add a section, group or step and place this node inside it`,
      ),
    };
  }
  const placed = replaceLayoutNode(layout, parentPath, (node) => {
    const children = childrenOf(node);
    const at =
      index === undefined ? children.length : Math.min(Math.max(index, 0), children.length);
    return { ...node, children: [...children.slice(0, at), child, ...children.slice(at)] };
  });
  return placed === undefined
    ? {
        ok: false,
        refusal: authoringRefusal(
          'UNKNOWN_LAYOUT',
          '$.layout',
          `the parent path ${JSON.stringify(parentPath)} names no layout node`,
        ),
      }
    : { ok: true, layout: placed };
}

function moveLayoutNodeIn(
  document: AuthoringDocument,
  command: MoveLayoutNodeCommand,
): ApplyResult {
  const node = nodeAt(document.layout, command.target);
  if (node === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(command.target)} names no layout node`,
    );
  }
  const [head, ...rest] = command.target;
  if (head === undefined) {
    return refuse('INVALID_LAYOUT', '$.layout', 'a move names a node inside `layout`');
  }
  if (command.parent !== undefined && isPathPrefix(command.target, command.parent)) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      `the destination ${JSON.stringify(command.parent)} is inside the node being moved; a node cannot contain itself`,
    );
  }
  const removed = withoutNode(document.layout, head, rest);
  if (removed === undefined) {
    return refuse(
      'UNKNOWN_LAYOUT',
      '$.layout',
      `the path ${JSON.stringify(command.target)} names no layout node`,
    );
  }
  const parent =
    command.parent === undefined
      ? undefined
      : adjustPathAfterRemoval(command.parent, command.target);
  if (parent === undefined && command.parent !== undefined) {
    return refuse(
      'INVALID_LAYOUT',
      '$.layout',
      `the destination ${JSON.stringify(command.parent)} is inside the node being moved; a node cannot contain itself`,
    );
  }
  const index = command.index;
  const placement = insertLayoutChild(removed, parent, index, node);
  if (!placement.ok) return placement;
  return applied({ ...document, layout: placement.layout });
}

/** Applies one validated command to one document. */
export function applyCommand(
  document: AuthoringDocument,
  command: AuthoringCommand,
  published: PublishedDeclarations,
): ApplyResult {
  const result = applyCommandToDocument(document, command, published);
  if (!result.ok || result.applied.document === document) return result;
  // A command that restates a member builds a new tree with identical content. Return the document
  // it was handed so the store's no-edit guard sees one snapshot: the commit would otherwise add an
  // undo step between two byte-identical documents. The walk stops at every untouched subtree, so
  // the cost is the path the command touched rather than a serialisation of the whole document.
  if (!unchanged(result.applied.document, document)) return result;
  return { ok: true, applied: { document, clamped: result.applied.clamped } };
}

function applyCommandToDocument(
  document: AuthoringDocument,
  command: AuthoringCommand,
  published: PublishedDeclarations,
): ApplyResult {
  switch (command.kind) {
    case 'addField':
      return addFieldToDocument(document, command.field);
    case 'addOption':
      return addOptionToDocument(document, command.fieldId, command.code, command.label, published);
    case 'editField':
      return editFieldIn(document, command.fieldId, command.field, published);
    case 'setFieldDeclaration':
      return setFieldDeclarationIn(document, command.fieldId, command.declaration, published);
    case 'deprecateOption':
      return deprecateOptionIn(document, command.fieldId, command.code, published);
    case 'moveOption':
      return moveOptionIn(document, command.fieldId, command.code, command.index, published);
    case 'setOptionAvailability':
      return setOptionAvailabilityIn(document, command, published);
    case 'addRule':
      return addRuleToDocument(document, command);
    case 'addRuleTestCase':
      return addRuleTestCaseIn(document, command);
    case 'setRuleExpr':
      return setRuleExprIn(document, command);
    case 'setRuleNote':
      return setRuleNoteIn(document, command);
    case 'setRuleSuggests':
      // One command in the union for the host and the history, one implementation of the edit:
      // `editRule` already states this member and owns the kind check, key reuse and pruning.
      return editRuleIn(document, {
        kind: 'editRule',
        ruleId: command.ruleId,
        rule: { suggests: command.suggests },
      });
    case 'editRule':
      return editRuleIn(document, command);
    case 'removeRule':
      return removeRuleIn(document, command.ruleId, published);
    case 'setMessageText':
      return setMessageTextIn(document, command.messageKey, command.locale, command.text);
    case 'deprecateField':
      return deprecateIn(document, command.fieldId);
    case 'removeField':
      return removeFieldIn(document, command, published);
    case 'setFieldPrimitive':
      return setFieldPrimitiveIn(document, command, published);
    case 'addLayoutNode':
      return addLayoutNodeTo(document, command.node, command.parent);
    case 'editLayoutNode':
      return editLayoutNodeIn(document, command.target, command.node);
    case 'removeLayoutNode':
      return removeLayoutNodeIn(document, command.target);
    case 'placeField':
      return placeFieldIn(document, command);
    case 'moveLayoutNode':
      return moveLayoutNodeIn(document, command);
    case 'setLocales':
      return setLocalesIn(document, command.locales, command.defaultLocale);
    case 'setGroupColumns':
      return setGroupColumnsIn(document, command.group, command.columns);
    case 'addRecordArray':
      return addRecordArrayTo(document, command);
    case 'addRowMember': {
      const container = authoredField(document, command.arrayFieldId);
      if (container === undefined) {
        return refuse(
          'UNKNOWN_FIELD',
          '$.fields',
          `field \`${command.arrayFieldId}\` is not declared`,
        );
      }
      return addMemberTo(document, container, command.member, published, 'record_array');
    }
    case 'addRecordMember': {
      const container = authoredField(document, command.parentFieldId);
      if (container === undefined) {
        return refuse(
          'UNKNOWN_FIELD',
          '$.fields',
          `field \`${command.parentFieldId}\` is not declared`,
        );
      }
      return addMemberTo(document, container, command.member, published, 'record');
    }
    case 'setRowKey':
      return setRowKeyIn(document, command.fieldId, command.rowKey, published);
    case 'setSchemaVersion':
      return setSchemaVersionIn(document, command.schemaVersion);
    case 'importTranslations': {
      const imported = importTranslations(document, command.translations);
      return imported.ok ? applied(imported.document) : { ok: false, refusal: imported.refusal };
    }
    case 'setPrimary':
      return setPrimaryIn(document, command);
    case 'pinDataset':
      return pinDatasetIn(document, command);
    case 'unpinDataset':
      return unpinDatasetIn(document, command.tableId);
    case 'setContextRoot':
      return setContextRootIn(document, command.root);
    case 'removeContextRoot':
      return removeContextRootIn(document, command.path);
    case 'setOnHide':
      return setOnHideIn(document, command.onHide);
    case 'setDocumentTitle':
      return setDocumentTitleIn(document, command.text);
    case 'setSignatureCovers':
      return setSignatureCoversIn(document, command, published);
    default:
      return assertNever(command);
  }
}
