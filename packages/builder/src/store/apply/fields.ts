/**
 * The declaration commands: building and adding a field or a container member, editing its copy,
 * domain, bounds and evidence, retyping it, retiring it, and removing it with every layout
 * reference and message key it held.
 */

import { assertNever } from '@azx-pbc/axiom-runtime';
import type { Control } from '@azx-pbc/axiom-runtime';
import { referencesOf } from '../../impact/references.js';
import type {
  AuthoringDocument,
  AuthoringField,
  AuthoringLayoutNode,
  AuthoringTestCase,
  AuthoredField,
} from '../../schema/document.js';
import {
  authoredField,
  declaredMembers,
  fieldDeclarationMessageKeys,
  fieldMessageKey,
  optionMessageKey,
} from '../../schema/document.js';
import { OPTION_DOMAIN_CONTROLS } from '../../schema/palette.js';
import type {
  AddFieldSpec,
  AddRecordArrayCommand,
  AuthoringCommand,
  EditFieldSpec,
  FieldDeclarationSpec,
  FieldPrimitiveSpec,
  MemberSpec,
  RemoveFieldCommand,
  RowKeySpec,
  SetFieldPrimitiveCommand,
  SetSignatureCoversCommand,
  TestCaseSpec,
} from '../commands.js';
import type { PublishedDeclarations } from '../published.js';
import type { AuthoringRefusal } from '../refusals.js';
import { authoringRefusal } from '../refusals.js';
import type { ApplyResult, MintedMessage } from './shared.js';
import {
  collidingKey,
  fieldOwnedMessageKeys,
  foreignKeyCollision,
  optionOwnedMessageKeys,
  refuseCollision,
  withMintedText,
  withoutUnnamedMessages,
} from './message-keys.js';
import {
  additionPath,
  appendLayoutChild,
  applied,
  childrenOf,
  editedMember,
  fieldLeaf,
  insertLayoutChild,
  refuse,
  toAuthoringRowKey,
  toAuthoringTestCases,
  toOptionSource,
  withUpdatedField,
} from './shared.js';

/** The members that make a control's domain explicit: `options`, or a host `optionSource`. */
interface DomainBearing {
  readonly control?: Control | undefined;
  readonly options?: readonly unknown[] | undefined;
  readonly optionSource?: unknown;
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

/** A declaration a command built, and the message texts minted beside it. */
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

export function addFieldToDocument(document: AuthoringDocument, spec: AddFieldSpec): ApplyResult {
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
export function deprecateIn(document: AuthoringDocument, fieldId: string): ApplyResult {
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

export function editFieldIn(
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
  return applied({ ...nextDocument, messages: withoutUnnamedMessages(nextDocument, formerKeys) });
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
export function removeFieldIn(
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
  return applied({
    ...nextDocument,
    messages: withoutUnnamedMessages(nextDocument, fieldOwnedMessageKeys(declaration)),
  });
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
export function setFieldPrimitiveIn(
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
  return applied({
    ...nextDocument,
    messages: withoutUnnamedMessages(nextDocument, [...dropped]),
  });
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
export function setFieldDeclarationIn(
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
  return applied({ ...nextDocument, messages: withoutUnnamedMessages(nextDocument, formerKeys) });
}

export function addRecordArrayTo(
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

/** The member-addition commands, each naming the container it extends. */
type RowMemberCommand = Extract<AuthoringCommand, { readonly kind: 'addRowMember' }>;
type RecordMemberCommand = Extract<AuthoringCommand, { readonly kind: 'addRecordMember' }>;

/** One member added to the record array a command names. */
export function addRowMemberTo(
  document: AuthoringDocument,
  command: RowMemberCommand,
  published: PublishedDeclarations,
): ApplyResult {
  const container = authoredField(document, command.arrayFieldId);
  if (container === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${command.arrayFieldId}\` is not declared`);
  }
  return addMemberTo(document, container, command.member, published, 'record_array');
}

/** One member added to the record a command names. */
export function addRecordMemberTo(
  document: AuthoringDocument,
  command: RecordMemberCommand,
  published: PublishedDeclarations,
): ApplyResult {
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

export function setRowKeyIn(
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

export function setSignatureCoversIn(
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
