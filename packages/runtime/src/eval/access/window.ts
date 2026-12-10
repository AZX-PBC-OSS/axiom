import { AxiomError } from '../../model/errors.js';
import { compareCodePoints } from '../../expr/strings.js';
import { asAccessVersion, toAccessOverlay } from '../../model/access.js';
import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { CompiledField, FieldAccess, FieldRef, ReportAccessEntry } from '../../model/types.js';
import type { AccessProjection, FieldAccessState, SnapshotAccess } from './projection.js';
import {
  fieldKey,
  fieldRefKeys,
  permitsReadOf,
  projectAccess,
  redactionKey,
  resolveProjectedAccess,
  stillRedacted,
} from './projection.js';
import { redactedFieldIds } from '../reader/member-access.js';
import { toFieldRef } from '../../model/wire.js';
import { deliveryOf, enclosingDelivery, statedAccess, targetAccessOf } from './delivery.js';
import type { DeliveryAnswer, TargetAccess } from './delivery.js';
import { permitsUserWrite } from './write.js';
import { accessFor, projectAccessEntries, resolveOverlay, ruleReadFor } from './overlay.js';

/**
 * The session writes quoting never sees.
 *
 * A session write unlocks delivery: the editing control, the rules and the submission projection
 * read the value the respondent typed. It never unlocks a payload that would state that value, so
 * the quoting answer resolves the same projection against this empty set.
 */
const NO_SESSION_WRITES: ReadonlySet<string> = new Set();

/**
 * The single `[ACCESS-1.3.4]` quoting predicate over a resolved projection: a payload may quote
 * `ref` only when it is neither redacted nor restricted when session writes are ignored.
 *
 * Used directly by `AccessWindow.mayQuote` and by `projectSubmission` when a caller supplies
 * only `SnapshotAccess` without an `AccessWindow`, so quoting never drifts across two copies.
 */
export function mayQuoteProjected(
  projection: AccessProjection,
  isRedacted: (ref: FieldRef) => boolean,
  ref: FieldRef,
): boolean {
  // Resolving the projection with no session writes reuses the row-fold algebra `accessFor`
  // uses, so a container carrying one withheld row fails closed here as a whole.
  return (
    !isRedacted(ref) &&
    permitsReadOf(
      resolveProjectedAccess(projection, ref, NO_SESSION_WRITES),
      fieldKey(ref),
      NO_SESSION_WRITES,
    )
  );
}

/**
 * One evaluation's access answer, resolved once.
 *
 * The window is the only place a read asks "may I see this": the reader, a gate's input
 * hash, the submission projection and a UI binding all consume the same resolved overlay,
 * so a report, a delivered control and an exported value cannot answer differently about
 * one field. A caller that supplies both an overlay and a flattened projection is refused
 * here rather than resolved by precedence, because one of the two is then a stale answer.
 *
 * It is also the one delivery projection (`[ACCESS-1.3.4]`): whether a binding's value may be
 * stated, why it may not, whether an alternative may name it and whether a declaration and every
 * declaration with it deliver. Those questions were answered separately in the field derivation,
 * the report's writer path, the target filter of an alternative and the session's identity
 * guard, and separate answers are how a value gets stated by one surface and withheld by another.
 */

/** The answer every access question of one evaluation is asked of. */
export interface AccessWindow {
  /** The keys of the values written in this session, so a `write_only` read is decided once. */
  readonly sessionWriteKeys: ReadonlySet<string>;
  /** The version the report states: the overlay's, or the caller's when it supplied none. */
  readonly version: number;
  /** The effective access of one reference, `[ACCESS-2.1.4]`. */
  accessFor(ref: FieldRef): FieldAccess;
  /** Whether a *rule* may read one reference; `allowMaskedRead` applies here and only here. */
  mayRead(ref: FieldRef): boolean;
  /**
   * Whether a payload may quote one reference's value, `[ACCESS-1.3.4]`.
   *
   * It is the quoting question, never the read question. A value this session wrote is readable
   * and deliverable, and still not one a message parameter, a suggestion, a presentation readout
   * or a lookup key may state. The answer resolves the same projection with no session writes at
   * all, so a `write_only` entry — field-wide, row-exact or template, and whether the value is
   * stored or written — is never quotable, exactly as `allowMaskedRead` never lifts quoting. A
   * redacted reference is not quotable either: that value is the server's.
   */
  mayQuote(ref: FieldRef): boolean;
  /** The delivery answer a UI binding renders: access, readability and writability. */
  field(ref: FieldRef): FieldAccessState;
  /** The projection and session writes a submission reads, so the two cannot disagree. */
  snapshotAccess(): SnapshotAccess;
  /** The report's per-declaration projection over the references an evaluation considered. */
  reportEntries(refs: readonly FieldRef[]): readonly ReportAccessEntry[];
  /**
   * Every redacted declaration and every descendant whose read that redaction refuses.
   *
   * It is the field-wide answer: a declaration named here states `redacted` at every row. A host
   * that names one row asks {@link isRedacted} with that row's reference.
   */
  redactedFields(): ReadonlySet<string>;
  /**
   * Whether one reference is redacted: its declaration, an ancestor of it, or this very row.
   *
   * A row-scoped redaction of an array is read as the whole declaration, because a list the
   * server holds part of is not one this device may receive.
   */
  isRedacted(ref: FieldRef): boolean;
  /**
   * Whether any row of one container is answered `hidden`.
   *
   * A hidden row takes the container's own row set off screen, so the container's folded answer
   * decides its access; a merely `masked` row leaves the control shown with one value withheld.
   */
  hiddenRow(fieldId: string): boolean;
  /**
   * Whether a *rule* may read a declaration's own value, before a per-row entry narrows it.
   *
   * A container's own read is asked this way: a row-exact restriction withholds that row and not
   * the list, and the row walk decides each row against its own entry (`[ACCESS-1.3.1]`).
   */
  mayReadOwn(fieldId: string): boolean;
  /**
   * The delivery answer for one binding's own declaration at its field-wide reference.
   *
   * A per-row entry that withholds one row folds into this answer, so a container carrying a
   * row the device may not read is `hidden` here exactly as `[ACCESS-2.1.4]` resolves it.
   */
  delivery(ref: FieldRef): DeliveryAnswer;
  /**
   * The delivery answer at a declaration's own field-wide level, before a per-row entry narrows
   * it. Row identity is what this separates from the folded answer: a container whose only
   * withheld value is one row's still delivers the rows the device may name, and each row states
   * its own value as withheld (`[ACCESS-1.3.1]`).
   */
  ownDelivery(fieldId: string): DeliveryAnswer;
  /**
   * The effective access at a declaration's own field-wide level, before a per-row entry narrows
   * it. A member of an array is judged per row, so its field-level answer is the one the host
   * stated for the column rather than the fold over its rows.
   */
  ownAccess(fieldId: string): FieldAccess;
  /**
   * The delivery answer for one binding and every declaration enclosing it, `[ACCESS-1.3.4]`.
   *
   * A member is delivered inside its container's payload, so one withheld declaration above it
   * withholds the member with it. The reason is the strongest the chain states, so a caller that
   * must explain a withholding names one reason instead of re-deriving it.
   */
  enclosingDelivery(ref: FieldRef): DeliveryAnswer;
  /** Whether every declaration carrying one binding's value delivers it. */
  enclosingDelivers(ref: FieldRef): boolean;
  /**
   * Whether one declaration and every member it carries deliver, as one payload.
   *
   * A container is delivered as one value, so a member the answer withholds withholds the
   * container with it (`[ACCESS-1.3.4]`).
   */
  subtreeDelivers(fieldId: string): boolean;
  /**
   * Whether an alternative may name one binding, `RULES-6.1.3`, `RULES-7.1.4`.
   *
   * `withheld` is the report's own refusal to offer a stub, so the answer is the meet over the
   * declarations carrying the target and never one declaration alone.
   */
  target(ref: FieldRef): TargetAccess;
  /**
   * Whether a respondent may fill one binding, or the host stated no access answer for it.
   *
   * `read_only` is the fail-closed default (`[ACCESS-2.1.2]`): the right answer to "may this
   * device write" and the wrong answer to "who supplies this value". A host that stated nothing
   * about a binding has not said the backend owns it, so a required gap there is still the
   * respondent's; a *stated* `read_only` says the value can only arrive from the tier that holds
   * it, and a mask or a hide says it is not the respondent's to set at all.
   */
  mayFill(ref: FieldRef): boolean;
}

/** One artifact's redactions, split by what each reference names. */
interface Redaction {
  readonly declarations: ReadonlySet<string>;
  readonly rows: ReadonlySet<string>;
  readonly rowFields: ReadonlySet<string>;
}

/**
 * The redactions a host stated, split into the declarations it named and the rows it named, with
 * the declarations a row-scoped redaction lands on.
 *
 * A declaration named without a row is inherited by every descendant, because a member is delivered
 * inside its container's value. A row of an array is read as the whole declaration: the client may
 * not receive a list the server holds part of, and a row it cannot read is one it cannot address.
 * A row key on a declaration outside every array names the field itself, matching access
 * resolution. Every other row-scoped redaction is matched by `fieldKey`, so the integer `1` and
 * the text `"1"` stay two rows.
 */
function redactionOf(
  fields: readonly CompiledField[],
  refs: readonly FieldRef[] | undefined,
): Redaction {
  const declarations = new Set<string>();
  const rows = new Set<string>();
  const rowFields = new Set<string>();
  // The same key rule the session-write resolution reads, so "this is one payload the host
  // withheld" cannot mean two things in one evaluation.
  for (const [index, ref] of (refs ?? []).entries()) {
    const checked = toFieldRef(ref, `$.redacted[${String(index)}]`);
    const key = redactionKey(fields, checked);
    if (key === checked.fieldId) {
      declarations.add(checked.fieldId);
      continue;
    }
    rows.add(key);
    rowFields.add(checked.fieldId);
  }
  return { declarations, rows, rowFields };
}

/**
 * The declarations enclosing each field, itself last, and the declarations each one carries.
 *
 * Building it once per artifact is what makes an enclosing or subtree question a map hit: the
 * derivation asks it per field it walks, the write path asks it per suggestion target, and the
 * submission projection asks it per redacted reference. Walking the declaration tree for each was
 * the fields times their nesting.
 */
export interface DeclarationTree {
  /** Every declaration, by the field id it names. */
  readonly byId: ReadonlyMap<string, CompiledField>;
  /** Each field's ancestors, outermost first, the field itself last. */
  readonly enclosing: ReadonlyMap<string, readonly string[]>;
  /** The declarations one declaration carries directly, in declaration order. */
  readonly children: ReadonlyMap<string, readonly string[]>;
}

const DECLARATION_TREES: WeakMap<readonly CompiledField[], DeclarationTree> = new WeakMap();

/** One artifact's declaration tree, derived once and shared by every reader of it. */
export function declarationTreeOf(fields: readonly CompiledField[]): DeclarationTree {
  const cached = DECLARATION_TREES.get(fields);
  if (cached !== undefined) return cached;
  const byId = new Map<string, CompiledField>();
  const enclosing = new Map<string, string[]>();
  const children = new Map<string, readonly string[]>();
  const visit = (members: readonly CompiledField[], ancestors: readonly string[]): void => {
    for (const field of members) {
      const chain = [...ancestors, field.fieldId];
      byId.set(field.fieldId, field);
      enclosing.set(field.fieldId, chain);
      const declared = field.fields ?? [];
      if (declared.length > 0)
        children.set(
          field.fieldId,
          declared.map((m) => m.fieldId),
        );
      visit(declared, chain);
    }
  };
  visit(fields, []);
  const tree: DeclarationTree = { byId, enclosing, children };
  DECLARATION_TREES.set(fields, tree);
  return tree;
}

/** One artifact's redactions, resolved against the writes of one session. */
function redactionOfSession(
  fields: readonly CompiledField[],
  redactedRefs: readonly FieldRef[] | undefined,
  sessionWrites: readonly FieldRef[] | undefined,
): Redaction {
  return redactionOf(fields, stillRedacted(fields, redactedRefs ?? [], sessionWrites));
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

/** Nearest enclosing arrays of row-redacted fields, keyed by the window that derived them. */
const WINDOW_ROW_REDACTED_ARRAYS: WeakMap<AccessWindow, ReadonlySet<string>> = new WeakMap();

/**
 * The declarations that carry a row-scoped redaction (delivery ancestry), one resolution's answer
 * to whether a container payload holds a row the server kept.
 */
function carryingOf(tree: DeclarationTree, redaction: Redaction): ReadonlySet<string> {
  if (redaction.rowFields.size === 0) return EMPTY_STRING_SET;
  const carrying = new Set<string>();
  for (const fieldId of redaction.rowFields) {
    for (const id of tree.enclosing.get(fieldId) ?? [fieldId]) carrying.add(id);
  }
  return carrying;
}

/**
 * Every array declaration that directly addresses a row-scoped redaction: the nearest enclosing
 * array of each row-redacted member.
 *
 * Unlike `carryingOf` (which retains full delivery ancestry for `payloadDelivers`), a row-scoped
 * redaction is honoured at its nearest enclosing array. An unaddressable outer list around a
 * nested, key-addressed list does not address that redaction and does not fail closed for it.
 */
function rowRedactedArraysOf(tree: DeclarationTree, redaction: Redaction): ReadonlySet<string> {
  if (redaction.rowFields.size === 0) return EMPTY_STRING_SET;
  const arrays = new Set<string>();
  for (const fieldId of redaction.rowFields) {
    const chain = tree.enclosing.get(fieldId);
    if (chain === undefined) continue;
    for (let index = chain.length - 2; index >= 0; index -= 1) {
      const ancestorId = chain[index];
      if (ancestorId === undefined) continue;
      if (tree.byId.get(ancestorId)?.primitive === 'array') {
        arrays.add(ancestorId);
        break;
      }
    }
  }
  return arrays;
}

/** Resolved redaction state shared by `createAccessWindow` and `createRedactionAuthority`. */
interface RedactionState {
  readonly redacted: ReadonlySet<string>;
  readonly rowRedacted: ReadonlySet<string>;
  readonly rowRedactedArrays: ReadonlySet<string>;
  readonly isRedacted: (ref: FieldRef) => boolean;
}

/**
 * Derives declaration-wide and row-scoped redaction state once, including session-write
 * lifting, array row-redaction collapse, and descendant inheritance through enclosing containers.
 */
function createRedactionState(
  fields: readonly CompiledField[],
  redactedRefs: readonly FieldRef[] | undefined,
  sessionWrites: readonly FieldRef[] | undefined,
): RedactionState {
  const tree = declarationTreeOf(fields);
  const redaction = redactionOfSession(fields, redactedRefs, sessionWrites);
  const redacted = redactedFieldIds(fields, redaction.declarations);
  const isRedacted = (ref: FieldRef): boolean => {
    if (redacted.has(ref.fieldId)) return true;
    const rowKey = ref.rowKey;
    if (rowKey === undefined) return false;
    return (tree.enclosing.get(ref.fieldId) ?? [ref.fieldId]).some((fieldId) =>
      redaction.rows.has(fieldKey({ fieldId, rowKey })),
    );
  };
  return {
    redacted,
    rowRedacted: carryingOf(tree, redaction),
    rowRedactedArrays: rowRedactedArraysOf(tree, redaction),
    isRedacted,
  };
}

/** Redaction predicate and directly row-redacted arrays derived in one pass for submission projection. */
export interface RedactionAuthority {
  readonly isRedacted: (ref: FieldRef) => boolean;
  readonly rowRedactedArrays: ReadonlySet<string>;
}

/**
 * Single redaction authority shared with `projectSubmissionWalk` when a caller supplies
 * `SnapshotAccess` without an `AccessWindow`, ensuring identical descendant and row-scoped
 * ancestor redaction inheritance without deriving session redactions twice.
 */
export function createRedactionAuthority(
  fields: readonly CompiledField[],
  redacted: readonly FieldRef[] | undefined,
  sessionWrites: readonly FieldRef[] | undefined,
): RedactionAuthority {
  const { isRedacted, rowRedactedArrays } = createRedactionState(fields, redacted, sessionWrites);
  return { isRedacted, rowRedactedArrays };
}

/** Nearest enclosing arrays of row-redacted fields already derived by `createAccessWindow`, if any. */
export function windowRowRedactedArrays(window: AccessWindow): ReadonlySet<string> | undefined {
  return WINDOW_ROW_REDACTED_ARRAYS.get(window);
}

/**
 * Resolves one evaluation's access answer.
 *
 * A call that supplies an overlay and a flattened projection is refused before either is
 * read, and a caller-declared `env.accessVersion` that disagrees with the overlay is refused
 * for the same reason: the overlay is the authority, and a report that stated a version its
 * overlay never had would defeat the server's staleness check.
 */
export function createAccessWindow(
  fields: readonly CompiledField[],
  input: EvaluationInput,
  env: EvaluationEnv,
  overlayPath = '$.overlay',
): AccessWindow {
  if (input.overlay !== undefined && input.access !== undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'an evaluation supplies either an access overlay or a flattened access projection, never both',
      '$.access',
    );
  }
  const sessionWriteKeys = fieldRefKeys(input.sessionWrites, '$.sessionWrites');
  // The overlay is untrusted host input, so it crosses the same boundary parser whether it
  // arrived through `toEvaluationInput` or a caller assembled the typed object itself.
  const parsed =
    input.overlay === undefined ? undefined : toAccessOverlay(input.overlay, overlayPath);
  // The row-match check reads the artifact's declarations, so it runs after the overlay's own
  // shape has been read; the path names where the caller supplied the overlay, which is
  // `authority.overlay` for a submission.
  const overlay = parsed === undefined ? undefined : resolveOverlay(fields, parsed, overlayPath);
  if (
    overlay !== undefined &&
    env.accessVersion !== undefined &&
    env.accessVersion !== overlay.version
  ) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `env.accessVersion ${String(env.accessVersion)} disagrees with the overlay's ${String(overlay.version)}`,
      '$.accessVersion',
    );
  }
  const projection = overlay?.entries ?? projectAccess(input.access);
  const tree = declarationTreeOf(fields);
  // A redaction names a declaration or one row of one. An array named per row is read as the
  // whole declaration, because a list the server holds part of is not one this device may receive.
  // Resolve the session's own writes here too: this public door accepts the same `EvaluationInput`
  // as evaluation, so a direct window cannot disagree with the form about a written redaction.
  const { redacted, rowRedacted, rowRedactedArrays, isRedacted } = createRedactionState(
    fields,
    input.redacted,
    input.sessionWrites,
  );
  const maskLifted: ReadonlySet<string> = overlay?.allowMaskedRead ?? new Set();
  // The caller's version is the third place the report's one host-supplied leaf enters, so it
  // crosses the same bound as the overlay and the request reader (`asAccessVersion`). Without
  // it a direct `evaluate()` caller could seal `1.5` or `'1'`, and `'1'` hashes like `1`.
  const version = overlay === undefined ? asAccessVersion(env.accessVersion ?? 0) : overlay.version;
  const resolve = (ref: FieldRef): FieldAccess =>
    overlay === undefined
      ? resolveProjectedAccess(projection, ref, sessionWriteKeys)
      : accessFor(overlay, ref, sessionWriteKeys);
  /** The delivery answer one resolved access state states for one reference. */
  const answerOf = (ref: FieldRef, access: FieldAccess): DeliveryAnswer =>
    // A host may hold one row of a member rather than the whole declaration, so the redaction is
    // asked per reference (`[ACCESS-3.1.2]`).
    deliveryOf(access, isRedacted(ref), sessionWriteKeys.has(fieldKey(ref)));
  /** The own-level field-wide access a declaration states, before a per-row entry narrows it. */
  const ownAccess = (fieldId: string): FieldAccess =>
    projection.entries.get(fieldKey({ fieldId })) ?? resolve({ fieldId });
  const ownAnswer = (fieldId: string): DeliveryAnswer => {
    const entry = projection.entries.get(fieldKey({ fieldId }));
    if (entry !== undefined) {
      return deliveryOf(entry, redacted.has(fieldId), sessionWriteKeys.has(fieldKey({ fieldId })));
    }
    // A projection that states only rows has no field-wide answer to read, so the own answer
    // fails closed exactly as `resolveProjectedAccess` does for the same reference.
    return answerOf({ fieldId }, resolve({ fieldId }));
  };
  /**
   * Whether one declaration states its own value as a payload.
   *
   * The payload answer is the folded one — a row rule (a template, or an exact row) that withholds
   * one row withholds the list that carries it — and a container holding a row the server holds is
   * not a value this device was given even when every access answer would deliver
   * (`[ACCESS-3.1.2]`). A row *element* is a different question, asked per row by the derivation.
   */
  const payloadDelivers = (fieldId: string): boolean => {
    if (!answerOf({ fieldId }, resolve({ fieldId })).deliverable) return false;
    return !(tree.children.has(fieldId) && rowRedacted.has(fieldId));
  };
  /** Whether one declaration and every member it carries deliver, memoised for one evaluation. */
  const subtreeMemo = new Map<string, boolean>();
  const deliversSubtree = (fieldId: string, ownDelivers: boolean): boolean => {
    const cached = subtreeMemo.get(fieldId);
    if (cached !== undefined) return cached;
    const delivered =
      ownDelivers &&
      (tree.children.get(fieldId) ?? []).every((id) =>
        deliversSubtree(id, answerOf({ fieldId: id }, resolve({ fieldId: id })).deliverable),
      );
    subtreeMemo.set(fieldId, delivered);
    return delivered;
  };
  const window: AccessWindow = {
    sessionWriteKeys,
    version,
    accessFor: resolve,
    mayRead(ref) {
      if (overlay !== undefined) return ruleReadFor(overlay, ref, sessionWriteKeys);
      const access = resolve(ref);
      return permitsReadOf(access, fieldKey(ref), sessionWriteKeys);
    },
    mayQuote(ref) {
      return mayQuoteProjected(projection, isRedacted, ref);
    },
    field(ref) {
      const access = resolve(ref);
      return {
        access,
        readable: permitsReadOf(access, fieldKey(ref), sessionWriteKeys),
        writable: permitsUserWrite(access),
      };
    },
    snapshotAccess() {
      return { access: projection, sessionWrites: sessionWriteKeys };
    },
    reportEntries(refs) {
      if (overlay !== undefined) return projectAccessEntries(overlay, refs, sessionWriteKeys);
      return projectedReportEntries(projection, refs, sessionWriteKeys);
    },
    redactedFields() {
      return redacted;
    },
    isRedacted(ref) {
      return isRedacted(ref);
    },
    hiddenRow(fieldId) {
      if (projection.rowDefaults?.get(fieldId) === 'hidden') return true;
      return (projection.rowEntries.get(fieldId) ?? []).some((row) => row.access === 'hidden');
    },
    mayReadOwn(fieldId) {
      const own = ownAccess(fieldId);
      if (own === 'masked' || own === 'hidden') return maskLifted.has(fieldId);
      return permitsReadOf(own, fieldId, sessionWriteKeys);
    },
    ownAccess(fieldId) {
      return ownAccess(fieldId);
    },
    delivery(ref) {
      return answerOf(ref, resolve(ref));
    },
    ownDelivery(fieldId) {
      // No row answer narrows this declaration, so the folded answer *is* its own. A projection
      // that states only rows has no field-wide answer to read, so the own answer reads the
      // entry the resolution states and fails closed when it states none.
      return projection.rowEntries.has(fieldId)
        ? ownAnswer(fieldId)
        : answerOf({ fieldId }, resolve({ fieldId }));
    },
    enclosingDelivery(ref) {
      return enclosingDelivery(ref, tree.enclosing.get(ref.fieldId), (at) =>
        answerOf(at, resolve(at)),
      );
    },
    enclosingDelivers(ref) {
      return enclosingDelivery(ref, tree.enclosing.get(ref.fieldId), (at) =>
        answerOf(at, resolve(at)),
      ).deliverable;
    },
    subtreeDelivers(fieldId) {
      return deliversSubtree(fieldId, payloadDelivers(fieldId));
    },
    target(ref) {
      return (
        targetAccessOf(ref, tree.enclosing.get(ref.fieldId), resolve, isRedacted) ?? 'withheld'
      );
    },
    mayFill(ref) {
      const answer = targetAccessOf(ref, tree.enclosing.get(ref.fieldId), resolve, isRedacted);
      if (answer === undefined || answer === 'withheld') return false;
      if (answer === 'writable') return true;
      // The meet is `read_only`, so a user write is refused. It answers a requirement only when
      // a declaration carrying the value stated it: the default is not a claim about ownership.
      const chain = tree.enclosing.get(ref.fieldId) ?? [];
      return !chain.some((fieldId) =>
        statedAccess(
          projection,
          ref.rowKey === undefined ? { fieldId } : { fieldId, rowKey: ref.rowKey },
        ),
      );
    },
  };
  WINDOW_ROW_REDACTED_ARRAYS.set(window, rowRedactedArrays);
  return window;
}

/**
 * A flat projection's report entries, deduplicated by declaration and sorted in code-point
 * order. A host that resolves its own per-reference access gets the same per-declaration
 * report answer as a host that supplies an overlay.
 */
function projectedReportEntries(
  projection: AccessProjection,
  refs: readonly FieldRef[],
  sessionWrites: ReadonlySet<string>,
): readonly ReportAccessEntry[] {
  const byField = new Map<string, FieldAccess>();
  for (const ref of refs) {
    byField.set(
      ref.fieldId,
      resolveProjectedAccess(projection, { fieldId: ref.fieldId }, sessionWrites),
    );
  }
  return [...byField.entries()]
    .sort((left, right) => compareCodePoints(left[0], right[0]))
    .map(([fieldId, access]) => ({ fieldId, access }));
}
