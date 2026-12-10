import { AxiomError } from '../../model/errors.js';
import type { CompiledField, FieldAccess, FieldRef, WireValue } from '../../model/types.js';
import type { EvaluationInput } from '../../model/access.js';
import { UNKNOWN } from '../../model/types.js';
import { isRecord, isWireArray } from '../../model/values.js';
import {
  toCoveredTargetsWireValue,
  toHostWireValue,
  toWireValue,
  wireDeclarationOf,
  wireDeclarationOfDomain,
} from '../../model/wire.js';
import type { WireDeclaration } from '../../model/wire.js';
import { valueDomainOf } from '../../model/domain.js';
import { rowKeyOfItem } from '../addressing.js';
import type { DeclaredPath } from '../reader-paths.js';
import type { ContextRootDeclaration, RecordIndex, Resolved, Submitted } from './declarations.js';
import { membersAreFullyReadable, withoutUnreadableMembers } from './member-access.js';

/** The reader state one path resolution needs, including the questions it must report. */
export interface PathResolution {
  readonly index: RecordIndex;
  readonly input: EvaluationInput;
  readonly redactedFields: ReadonlySet<string>;
  isContextPath(path: string): boolean;
  contextValue(rootPath: string): { readonly present: boolean; readonly value: unknown };
  walked(path: string): DeclaredPath | undefined;
  markConsidered(fieldId: string): void;
  isReadable(ref: FieldRef): boolean;
  /**
   * Whether a *rule* may read a container's own value, before a per-row entry narrows it. A
   * row-exact restriction withholds that row, and the row walk decides each one.
   */
  isReadableOwn(fieldId: string): boolean;
  /** Whether one reference is redacted, which the row walk states as `DEFERRED`. */
  isRedacted(ref: FieldRef): boolean;
  /** The resolved access of one reference, so a container can ask a member's own state. */
  accessFor(ref: FieldRef): FieldAccess;
  recordDenied(fieldId: string, rowKey?: string | number): void;
  noteUnreadable(path: string, fields: readonly FieldRef[]): void;
  /**
   * The members one array read withheld from each row, in array order, so the binder over that
   * array can answer `UNKNOWN` for a member the row no longer carries.
   */
  noteWithheldRows(path: string, rows: readonly (readonly string[])[]): void;
  /**
   * The members one array read redacted from each row, in array order, so the binder over that
   * array answers `DEFERRED` for a value the server holds.
   */
  noteDeferredRows(path: string, rows: readonly (readonly string[])[]): void;
  denyUnreadableMember(field: CompiledField): string | undefined;
  hasRedactedMember(field: CompiledField): boolean;
  /** Whether an array declaration directly encloses any row-scoped redaction. */
  hasRowRedactions(fieldId: string): boolean;
  overlayAt(walked: DeclaredPath, segments: readonly string[]): Resolved | undefined;
  mergeRecord(field: CompiledField, raw: WireValue | undefined): Resolved | undefined;
  mergeRows(field: CompiledField, raw: WireValue | undefined): Resolved | undefined;
  /** The submission's validated answer for `path`, remembered for this pass. */
  submittedValue(path: string, walked: DeclaredPath, segments: readonly string[]): Submitted;
}

/** The declaration a context root's value is read against. */
function contextDeclaration(root: ContextRootDeclaration): WireDeclaration {
  // The same derivation a field and an item use: the root declares the same four domain
  // members, so a value outside them is refused at its own path rather than read as if the
  // artifact had stated no domain at all.
  return wireDeclarationOfDomain(valueDomainOf(root));
}

/**
 * The value one context root supplies, validated against the root's declaration.
 *
 * A reserved root with no value is undetermined rather than absent: a rule that depends on
 * the record date fails closed instead of reading an invented one, so the sentinel is
 * returned as it stands and is not a value of the declared primitive.
 */
function resolveContextPath(
  resolver: PathResolution,
  path: string,
  segments: readonly string[],
): Resolved {
  const rootPath = segments.slice(1).join('.');
  const declared = resolver.index.contextRoots.get(rootPath);
  if (declared === undefined) {
    throw new AxiomError('ENGINE_ERROR', `undeclared context root: ${path}`, path);
  }
  const supplied = resolver.contextValue(rootPath);
  if (supplied.present && supplied.value === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'a context root present with value undefined is not a wire value',
      path,
    );
  }
  if (!supplied.present) {
    return declared.nullability === 'required'
      ? { kind: 'value', value: UNKNOWN, primitive: declared.primitive }
      : { kind: 'absent', primitive: declared.primitive };
  }
  return {
    kind: 'value',
    value: toHostWireValue(supplied.value, path, contextDeclaration(declared)),
    primitive: declared.primitive,
  };
}

/**
 * The submission's answer for `path`, validated against the declaration it reaches.
 *
 * This is the one place a submitted value becomes a value the engine may read: the wire
 * reader copies it and refuses anything outside the profile, so every expression, every
 * report and every hash downstream works from a canonical value. The caller resolves a path
 * once per pass and re-applies the overlay over this answer, because the submission cannot
 * change while the evaluation runs.
 */
export function resolveSubmission(
  resolver: PathResolution,
  path: string,
  walked: DeclaredPath,
  segments: readonly string[],
): Submitted {
  const field = walked.field;
  const fieldId = segments[0] ?? path;
  const hasField = Object.hasOwn(resolver.input.values, fieldId);
  let raw: unknown = hasField ? resolver.input.values[fieldId] : undefined;
  if (hasField && raw === undefined) {
    // An own property whose value is `undefined` is not an absent field:
    // makes it invalid input, and treating it as absent would let a caller turn
    // `absent(p)` true by supplying a malformed value instead of omitting it.
    throw new AxiomError(
      'ENGINE_ERROR',
      'a field present with value undefined is not a wire value',
      path,
    );
  }
  for (const segment of segments.slice(1)) {
    // Expr v1 has no index node: an element is reached through a
    // comprehension binder or an item scope, so a path that descends into a list is
    // refused rather than answered as absent.
    if (Array.isArray(raw)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `array ${field.fieldId} has no member \`${segment}\`; element access uses a comprehension binder`,
        path,
      );
    }
    if (!isRecord(raw)) return { kind: 'missing', primitive: field.primitive };
    const hasMember = Object.hasOwn(raw, segment);
    raw = hasMember ? raw[segment] : undefined;
    if (hasMember && raw === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `a member present with value undefined is not a wire value`,
        `${path}.${segment}`,
      );
    }
  }
  if (raw === undefined) return { kind: 'absent', primitive: field.primitive };
  const owner =
    walked.declared.length < segments.length
      ? resolver.index.fieldsByPath.get(walked.declared.join('.'))
      : undefined;
  const value =
    owner?.primitive === 'signature_ref' && field.fieldId === 'coveredTargets'
      ? toCoveredTargetsWireValue(raw, path)
      : toWireValue(raw, path, wireDeclarationOf(field));
  return {
    kind: 'value',
    value,
    primitive: field.primitive,
  };
}

/**
 * A validated submission with the computed members a writer owns merged over it.
 *
 * Both sides are canonical already — the submission by `resolveSubmission`, a writer's
 * result by the write boundary that rendered it against its target declaration — so the
 * merge cannot produce a value the profile would refuse, and the read does not copy and
 * check the tree a second time.
 */
function withComputed(
  resolver: PathResolution,
  field: CompiledField,
  submitted: Submitted,
): Resolved {
  switch (submitted.kind) {
    case 'missing':
      // No value exists below an absent parent, so no writer can have replaced a member of
      // one: the path is absent, exactly as an input read found it.
      return { kind: 'absent', primitive: submitted.primitive };
    case 'absent': {
      // A record absent from the submission may still hold a computed member: the writer's
      // value exists even though the caller supplied no container, so the parent read carries
      // it rather than reporting the whole record absent. A list is not that case: a writer
      // owns a member of a row, and an absent list has no row for one to belong to, so it stays
      // absent and an `item` rule answers once against it (`RULES-2.1.15`).
      const merged =
        field.primitive === 'record' ? resolver.mergeRecord(field, undefined) : undefined;
      return merged ?? { kind: 'absent', primitive: submitted.primitive };
    }
    case 'value': {
      if (field.primitive === 'record') {
        const merged = resolver.mergeRecord(field, submitted.value);
        if (merged !== undefined) return merged;
      }
      if (field.primitive === 'array') {
        const merged = resolver.mergeRows(field, submitted.value);
        if (merged !== undefined) return merged;
      }
      return submitted;
    }
  }
}

/**
 * Resolves the paths of one record and context, `spec/semantics/context-v1.md`.
 *
 * The reader owns the trust boundary between a caller's values and an expression: it
 * applies the access projection, redaction, absence and the canonical wire reader, and
 * it answers presence and relevance without pretending either is a value. Expressions
 * read through it; no construct reaches around it.
 *
 * A path that crosses a computed writer is resolved in three steps that each have their own
 * lifetime: admission and access are decided per read, the submission is validated once per
 * path, and the overlay is applied per read. A writer's entry appears while the overlay is
 * being built in dependency order, which is why the merged answer itself cannot be cached.
 */
export function resolvePath(resolver: PathResolution, path: string): Resolved {
  if (path.startsWith('$')) {
    throw new AxiomError('ENGINE_ERROR', 'a comprehension binder path is not in scope here', path);
  }
  const segments = path.split('.');
  if (resolver.isContextPath(path)) return resolveContextPath(resolver, path, segments);

  const walked = resolver.walked(path);
  if (walked === undefined) {
    throw new AxiomError('ENGINE_ERROR', `undeclared field: ${path}`, path);
  }
  const field = walked.field;
  const readFields = walked.declared;
  // A nested read traverses every container on the way to the member it lands on, and
  // each of them is a field the evaluation considered whose own state
  // can refuse the read: a `hidden` field is not delivered at all, so
  // reading *through* one has to be refused rather than only reading it as a target.
  // An intrinsic member is not one of those containers: `f_fee.currency` reads the value
  // of `f_fee`, so the field it considered is `f_fee`.
  for (const id of readFields) resolver.markConsidered(id);
  const denied: FieldRef[] = [];
  for (const id of readFields) {
    if (resolver.isReadable({ fieldId: id })) continue;
    denied.push({ fieldId: id });
    resolver.recordDenied(id);
  }
  if (denied.length > 0) {
    resolver.noteUnreadable(path, denied);
    return { kind: 'unreadable', primitive: field.primitive };
  }
  // Redaction is resolved per field, never inherited from a container.
  if (readFields.some((id) => resolver.redactedFields.has(id))) {
    return { kind: 'redacted', primitive: field.primitive };
  }
  // A record read carries every member it holds, so a member this device may not read refuses
  // the whole read instead of travelling inside the container value. An array is decided per
  // row below, once its value (and the overlay over it) is in hand: access is answered for a
  // `(member, rowKey)` reference, so one row's restriction withholds that row's value and not
  // the rows and members the device may read (`ACCESS-1.3.1`, `ACCESS-1.3.3`). A value the
  // server holds refuses the container the same way: a list carrying a row whose member it holds
  // is one this device was not given (`ACCESS-3.1.2`).
  if (field.primitive !== 'array') {
    const deniedMember = resolver.denyUnreadableMember(field);
    if (deniedMember !== undefined) {
      resolver.noteUnreadable(path, [{ fieldId: deniedMember }]);
      return { kind: 'unreadable', primitive: field.primitive };
    }
  }
  if (resolver.hasRedactedMember(field)) return { kind: 'redacted', primitive: field.primitive };

  // Access, redaction and container membership are decided before the overlay is consulted,
  // so a writer never answers a read the device may not make. Past this point the overlay is
  // authoritative for a field a writer owns.
  const overlaid = resolver.overlayAt(walked, segments);
  if (overlaid !== undefined) return withheldRowMembers(resolver, field, path, overlaid);

  // A writer that owns the whole field answered above, so the submitted value is only read
  // when it can still decide the answer: a stale submission under a wholly computed field
  // never refuses the read its writer replaced.
  return withheldRowMembers(
    resolver,
    field,
    path,
    withComputed(resolver, field, resolver.submittedValue(path, walked, segments)),
  );
}

/**
 * One array read for a rule that answers per row, `ACCESS-1.3.1`.
 *
 * An item rule asks about one row at a time, so a row-exact restriction is that row's answer and
 * never the list's: the container is admitted by its own field-wide answer, every row's cells are
 * stated by their own entries, and a member the server holds is carried as `DEFERRED` for its row.
 * A container the host redacted outright, or one whose rows cannot be named, is still refused or
 * deferred whole, because no row of it can be addressed (`ACCESS-1.3.4`).
 *
 * A container read by an expression keeps the stricter contract in `resolvePath`: the list it
 * receives would carry a row whose member is missing, so it is refused or deferred instead.
 */
export function resolveRows(
  resolver: PathResolution,
  walked: DeclaredPath,
  segments: readonly string[],
): Resolved {
  const field = walked.field;
  const path = segments.join('.');
  for (const id of walked.declared) resolver.markConsidered(id);
  // Every enclosing declaration carries the rows. The container's own answer admits the row walk;
  // an ancestor's answer still refuses the read, exactly as an ordinary path read does.
  const denied: FieldRef[] = [];
  for (const id of walked.declared) {
    const readable =
      id === field.fieldId
        ? resolver.isReadableOwn(field.fieldId)
        : resolver.isReadable({ fieldId: id });
    if (readable) continue;
    resolver.recordDenied(id);
    denied.push({ fieldId: id });
  }
  if (denied.length > 0) {
    resolver.noteUnreadable(path, denied);
    return { kind: 'unreadable', primitive: field.primitive };
  }
  if (walked.declared.some((id) => resolver.redactedFields.has(id))) {
    return { kind: 'redacted', primitive: field.primitive };
  }
  const overlaid = resolver.overlayAt(walked, segments);
  const resolved =
    overlaid ?? withComputed(resolver, field, resolver.submittedValue(path, walked, segments));
  return withheldRowMembers(resolver, field, path, resolved, true);
}

/**
 * One array read with the row members access withholds removed, and the members stated.
 *
 * `membersAreFullyReadable` is the fast path: an alias-free member is readable in every row it
 * belongs to, so a container whose members are all `read_write` or `read_only` is returned as
 * it stands and no row is walked.
 *
 * The slow path asks the question for each `(member, rowKey)` reference, so a member readable in
 * one row is delivered in that row and withheld in another: one `masked` member no longer makes
 * the whole array undecidable, and a `write_only` value this session wrote is readable in the
 * row it wrote (`ACCESS-1.3.1`, `ACCESS-1.3.3`). A container whose rows the record cannot name
 * (no natural key or an assigned manifest that does not reconcile) is refused, because matching a
 * member to a row this engine cannot name is exactly the positional reconciliation
 * `IDENT-3.1.2` forbids. A whole-container read also refuses a withheld key and defers a redacted
 * key; a row-exact read carries that identity beside the stripped rows.
 */
function withheldRowMembers(
  resolver: PathResolution,
  field: CompiledField,
  path: string,
  resolved: Resolved,
  rowsOnly = false,
): Resolved {
  if (field.primitive !== 'array' || (field.fields ?? []).length === 0) return resolved;
  if (resolved.kind !== 'value' || !isWireArray(resolved.value)) {
    return refuseUnnameableRows(resolver, field, path, resolved);
  }
  // A per-row read walks the rows even when every member's own answer would deliver: one row may
  // narrow or redact a cell, and a row-exact restriction is that row's answer. A whole-container
  // read also walks the rows whenever the array has row-scoped redactions.
  if (
    !rowsOnly &&
    membersAreFullyReadable(resolver, field) &&
    !resolver.hasRedactedMember(field) &&
    !resolver.hasRowRedactions(field.fieldId)
  ) {
    return resolved;
  }
  const manifest =
    field.rowKey?.mode === 'assigned' ? resolver.index.assignedRowKeys?.(field.fieldId) : undefined;
  const rows = resolved.value;
  const withheld = withoutUnreadableMembers({
    field,
    rows,
    // The row key is the addressing authority's answer for this list, never a position: a
    // manifest that does not reconcile with the rows it is read beside names none of them.
    rowKeyOf: (_row, index) => rowKeyOfItem(field, rows, index, manifest),
    isReadable: (ref) => resolver.isReadable(ref),
    isRowReadable: (rowKey) => resolver.isReadable({ fieldId: field.fieldId, rowKey }),
    isRedacted: (ref) => resolver.isRedacted(ref),
    recordDenied: (fieldId, rowKey) => {
      resolver.recordDenied(fieldId, rowKey);
    },
  });
  if (withheld === undefined) return refuseUnnameableRows(resolver, field, path, resolved);
  // A whole-container read that cannot state a row's key is refused or deferred: the list an
  // expression would receive holds a row nothing can name (`ACCESS-1.3.5`). A row-exact read
  // keeps the rows, because the identity travels with them and only its spelling is refused.
  if (!rowsOnly) {
    if (withheld.naturalKeyRemoval === 'withheld') {
      return refuseUnnameableRows(resolver, field, path, resolved);
    }
    if (withheld.naturalKeyRemoval === 'redacted') {
      return { kind: 'redacted', primitive: field.primitive };
    }
  }
  if (withheld.denied.length > 0) resolver.noteUnreadable(path, withheld.denied);
  if (withheld.withheld.some((members) => members.length > 0)) {
    resolver.noteWithheldRows(path, withheld.withheld);
  }
  if (withheld.deferred.some((members) => members.length > 0)) {
    resolver.noteDeferredRows(path, withheld.deferred);
  }
  if (!rowsOnly && withheld.rows === resolved.value) return resolved;
  return {
    ...resolved,
    value: withheld.rows,
    ...(rowsOnly && withheld.naturalKeyRemoval !== 'none' ? { rowKeys: withheld.keys } : {}),
  };
}

/** The whole-read refusal a container whose rows cannot be named keeps, when a member is refused. */
function refuseUnnameableRows(
  resolver: PathResolution,
  field: CompiledField,
  path: string,
  resolved: Resolved,
): Resolved {
  if (field.primitive !== 'array') return resolved;
  const deniedMember = resolver.denyUnreadableMember(field);
  if (deniedMember === undefined) return resolved;
  resolver.noteUnreadable(path, [{ fieldId: deniedMember }]);
  return { kind: 'unreadable', primitive: field.primitive };
}
