import type {
  CompiledField,
  ComputedValue,
  Undetermined,
  UndeterminedRows,
  WireValue,
} from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { isWireArray, wireMembers } from '../../model/values.js';
import { rowKeyToken } from '../../model/wire.js';
import { rowKeyOfItem } from '../addressing.js';
import type { DeclaredPath } from '../reader-paths.js';
import { foldUndetermined, naturalKeyMember } from './declarations.js';
import type { ComputedValues, Resolved } from './declarations.js';

/** The withheld paths below a computed record read, relative to that read. */
function relativeWithheld(
  paths: readonly string[] | undefined,
  segments: readonly string[],
): readonly string[] | undefined {
  if (paths === undefined || paths.length === 0) return undefined;
  if (segments.length === 0) return paths;
  const prefix = `${segments.join('.')}.`;
  const nested = paths.flatMap((path) =>
    path.startsWith(prefix) ? [path.slice(prefix.length)] : [],
  );
  return nested.length === 0 ? undefined : nested;
}

/** How one computed entry decides the value of the member it owns. */
type MemberValue =
  | {
      readonly kind: 'replace';
      readonly value: WireValue;
      readonly withheldMembers?: readonly string[];
      readonly withheldRows?: readonly (readonly string[])[];
      readonly undeterminedRows?: UndeterminedRows;
    }
  | { readonly kind: 'undetermined'; readonly sentinel: Undetermined };

/** A decided computed entry, with the access sideband its wire tree cannot carry. */
function decidedMember(entry: Extract<ComputedValue, { readonly kind: 'decided' }>): MemberValue {
  return {
    kind: 'replace',
    value: entry.value,
    ...(entry.withheldMembers === undefined ? {} : { withheldMembers: entry.withheldMembers }),
    ...(entry.withheldRows === undefined ? {} : { withheldRows: entry.withheldRows }),
    ...(entry.undeterminedRows === undefined ? {} : { undeterminedRows: entry.undeterminedRows }),
  };
}

/** A resolved container, as the member value it stands for. */
function resolvedMember(resolved: Resolved | undefined): MemberValue | undefined {
  if (resolved?.kind !== 'value') return undefined;
  if (isUndetermined(resolved.value)) {
    return { kind: 'undetermined', sentinel: resolved.value };
  }
  return {
    kind: 'replace',
    value: resolved.value,
    ...(resolved.withheldMembers === undefined
      ? {}
      : { withheldMembers: resolved.withheldMembers }),
    ...(resolved.withheldRows === undefined ? {} : { withheldRows: resolved.withheldRows }),
    ...(resolved.undeterminedRows === undefined
      ? {}
      : { undeterminedRows: resolved.undeterminedRows }),
  };
}

/** One computed member's withheld paths, made relative to the container receiving it. */
function prefixedWithheld(
  memberId: string,
  paths: readonly string[] | undefined,
): readonly string[] | undefined {
  if (paths === undefined || paths.length === 0) return undefined;
  return paths.map((path) => `${memberId}.${path}`);
}

/**
 * Computed-overlay reads: the value a writer owns at the path being read, and the record
 * merge a stored record's members resolve through.
 *
 * The innermost owning declaration wins: `f_summary.f_total` is the writer's member value
 * when `f_total` is written, and a member of the record a `f_summary` writer produced
 * otherwise. Segments past the owning declaration descend the written value, so an
 * intrinsic member (`f_total.currency`) resolves through it exactly as an input read.
 */
export class ComputedReads {
  private readonly computed: ComputedValues | undefined;
  private readonly declarationPaths: ReadonlyMap<string, readonly string[]>;
  /**
   * The committed ids of one host-assigned array, in array order, `[IDENT-2.1.4]`.
   *
   * A natural array names its rows by a member the rows themselves carry, so this overlay
   * derives those keys from the values it is merging. An assigned array names them by the
   * manifest the session owns, and this is the one reader that cannot see it from the record:
   * without this authority a row-scoped entry it wrote could never be applied to the row it
   * names, and every read of that row's computed member would fall back to the submission.
   */
  private readonly assignedRowKeys:
    | ((fieldId: string) => readonly (string | number)[] | undefined)
    | undefined;
  private computedScope:
    | { readonly roots: readonly string[]; readonly prefixes: ReadonlySet<string> }
    | undefined;

  constructor(
    computed: ComputedValues | undefined,
    declarationPaths: ReadonlyMap<string, readonly string[]>,
    assignedRowKeys?: (fieldId: string) => readonly (string | number)[] | undefined,
  ) {
    this.computed = computed;
    this.declarationPaths = declarationPaths;
    this.assignedRowKeys = assignedRowKeys;
  }

  /** The value a computed writer owns at the path being read, or `undefined`. */
  overlayAt(walked: DeclaredPath, segments: readonly string[]): Resolved | undefined {
    const computed = this.computed;
    if (computed === undefined) return undefined;
    for (let index = walked.declared.length - 1; index >= 0; index -= 1) {
      const fieldId = walked.declared[index];
      if (fieldId === undefined) continue;
      const entry = computed.get(fieldId);
      if (entry === undefined) continue;
      if (entry.kind === 'undetermined') {
        return { kind: 'value', value: entry.sentinel, primitive: walked.field.primitive };
      }
      const rest = segments.slice(index + 1);
      let raw: WireValue = entry.value;
      for (const segment of rest) {
        const members = wireMembers(raw);
        if (members === undefined || !Object.hasOwn(members, segment)) {
          return { kind: 'absent', primitive: walked.field.primitive };
        }
        const member = members[segment];
        if (member === undefined) return { kind: 'absent', primitive: walked.field.primitive };
        raw = member;
      }
      const withheldMembers = relativeWithheld(entry.withheldMembers, rest);
      return {
        kind: 'value',
        value: raw,
        primitive: walked.field.primitive,
        ...(withheldMembers === undefined ? {} : { withheldMembers }),
        ...(rest.length === 0 && entry.withheldRows !== undefined
          ? { withheldRows: entry.withheldRows }
          : {}),
        ...(rest.length === 0 && entry.undeterminedRows !== undefined
          ? { undeterminedRows: entry.undeterminedRows }
          : {}),
      };
    }
    return undefined;
  }

  /**
   * A record value with the computed members the overlay owns merged over the submitted one.
   *
   * A member the overlay decides replaces the stored member, at any depth; an undetermined
   * member makes the container undetermined, because a record that carries a value this device
   * cannot produce is not a record it can hand an expression. `undefined` means no writer
   * reaches the record, so the caller keeps its ordinary read path.
   */
  mergeRecord(field: CompiledField, raw: WireValue | undefined): Resolved | undefined {
    const computed = this.computed;
    if (computed === undefined) return undefined;
    // A record merge answers for a record. A list's members are per row and are `mergeRows`'s
    // question; merging a list as a record would hand the caller a record where it asked for a
    // list, which is exactly how an absent list became a present, malformed one.
    if (field.primitive !== 'record') return undefined;
    const members = field.fields ?? [];
    if (!members.some((member) => this.hasWithin(member))) return undefined;
    const merged: Record<string, WireValue> = { ...(raw === undefined ? {} : wireMembers(raw)) };
    let withheld: string[] | undefined;
    let sentinel: Undetermined | undefined;
    for (const member of members) {
      const value = this.memberValue(member, computed.get(member.fieldId), merged[member.fieldId]);
      if (value === undefined) continue;
      if (value.kind === 'undetermined') {
        sentinel = foldUndetermined(sentinel, value.sentinel);
        delete merged[member.fieldId];
        continue;
      }
      // A nested list's per-element sideband has no row-relative spelling here. Refuse the
      // container rather than letting its stripped elements look genuinely absent.
      if (value.withheldRows !== undefined) {
        sentinel = foldUndetermined(sentinel, UNKNOWN);
        delete merged[member.fieldId];
        continue;
      }
      if (value.undeterminedRows !== undefined) {
        // The nested list's per-element sentinels have no row-relative spelling at this level;
        // the record is undetermined rather than holding a list that silently lost them.
        sentinel = foldUndetermined(sentinel, UNKNOWN);
        delete merged[member.fieldId];
        continue;
      }
      const paths = prefixedWithheld(member.fieldId, value.withheldMembers);
      if (paths !== undefined) (withheld ??= []).push(...paths);
      merged[member.fieldId] = value.value;
    }
    return sentinel === undefined
      ? {
          kind: 'value',
          value: merged,
          primitive: field.primitive,
          ...(withheld === undefined ? {} : { withheldMembers: withheld }),
        }
      : { kind: 'value', value: sentinel, primitive: field.primitive };
  }

  /**
   * A list value with every row's computed members merged over the submitted ones.
   *
   * Row identity is the key the artifact declares — a natural member the row carries, or the
   * host-assigned id from the session manifest — never an array position, so the writer's
   * `(targetFieldId, rowKey)` entry is applied to exactly the row that key names, and an entry
   * a writer recorded for the declaration itself answers for that member in every row — the
   * authority its own path read gives it. A member the overlay decides replaces the submitted
   * member. An undetermined member is that `(member, rowKey)`'s state, not the list's: the
   * member is removed from its row and named on that row's undetermined sideband with its own
   * sentinel, so a binder over the list answers the member's `UNKNOWN` or `DEFERRED` while the
   * rows beside it keep their values and an `item`-scoped rule can still address every row
   * (`RULES-1.1.10`, `RULES-2.1.15`). A row no writer reaches is left exactly as submitted.
   * `undefined` means no writer reaches the list, so the caller keeps its ordinary read path.
   */
  mergeRows(field: CompiledField, raw: WireValue | undefined): Resolved | undefined {
    const computed = this.computed;
    if (computed === undefined) return undefined;
    const members = field.fields ?? [];
    if (members.length === 0) return undefined;
    if (!members.some((member) => this.hasWithin(member))) return undefined;
    // A scalar or attachment array has no rows a writer can address.
    if (raw === undefined || !isWireArray(raw)) return undefined;
    const keyMember = naturalKeyMember(field);
    // An assigned array names its rows by the manifest the session owns. It is the same
    // authority the reader's row keys and the submission projection use, so the entry a writer
    // recorded for a row is applied to that row and no other.
    const manifest = keyMember === undefined ? this.assignedRowKeys?.(field.fieldId) : undefined;
    if (manifest !== undefined && manifest.length !== raw.length) {
      // A manifest that names no key per row cannot answer for any of them, and matching by
      // position is the reconciliation `IDENT-3.1.2` forbids: the container is undetermined.
      return { kind: 'value', value: UNKNOWN, primitive: 'array' };
    }
    const mergedItems: WireValue[] = [];
    let withheld: (readonly string[])[] | undefined;
    let undetermined: (readonly (readonly [string, Undetermined])[])[] | undefined;
    const seen = new Set<string>();
    let sentinel: Undetermined | undefined;
    for (const [index, item] of raw.entries()) {
      const record = wireMembers(item);
      const rowKey = record === undefined ? undefined : rowKeyOfItem(field, raw, index, manifest);
      // A declared key that cannot be resolved makes the row unaddressable. With no key at all
      // there can be no row entry to read, but a declaration-wide writer still owns its member
      // in every row and needs no key to apply.
      if (record === undefined || (keyMember !== undefined && rowKey === undefined)) {
        sentinel = foldUndetermined(sentinel, UNKNOWN);
        continue;
      }
      const token = rowKey === undefined ? undefined : rowKeyToken(rowKey);
      if (token !== undefined && seen.has(token)) {
        // Two rows sharing a key cannot be told apart, so neither is answered.
        sentinel = foldUndetermined(sentinel, UNKNOWN);
        continue;
      }
      if (token !== undefined) seen.add(token);
      // A row no writer reaches keeps the value it submitted, object identity included: the
      // copy is taken only when a member actually changes.
      let merged: Record<string, WireValue> | undefined;
      let rowWithheld: string[] | undefined;
      let rowUndetermined: (readonly [string, Undetermined])[] | undefined;
      for (const member of members) {
        // A writer owns the declaration it names, so its entry answers for the member in every
        // row; a row-scoped entry is the more specific one and decides only the row it keys.
        const rowEntry = rowKey === undefined ? undefined : computed.getRow(member.fieldId, rowKey);
        const entry = rowEntry ?? computed.get(member.fieldId);
        const value = this.memberValue(member, entry, record[member.fieldId]);
        if (value === undefined) continue;
        merged ??= { ...record };
        if (value.kind === 'undetermined') {
          // One row's unproduced value is that row member's state, never the list's: remove the
          // member and name it with its own sentinel on this row's sideband, so a binder answers
          // that row's `UNKNOWN` or `DEFERRED` while the other rows stay readable
          // (`RULES-1.1.10`). Folding it into `sentinel` would make an unrelated item rule answer
          // once against the array instead of once per row.
          (rowUndetermined ??= []).push([member.fieldId, value.sentinel]);
          delete merged[member.fieldId];
          continue;
        }
        if (value.withheldRows !== undefined || value.undeterminedRows !== undefined) {
          // A nested list's per-element sideband has no row-relative spelling here: the list is
          // undetermined rather than silently losing the members it could not carry.
          sentinel = foldUndetermined(sentinel, UNKNOWN);
          delete merged[member.fieldId];
          continue;
        }
        const paths = prefixedWithheld(member.fieldId, value.withheldMembers);
        if (paths !== undefined) (rowWithheld ??= []).push(...paths);
        merged[member.fieldId] = value.value;
      }
      if (rowWithheld === undefined) withheld?.push([]);
      else (withheld ??= Array.from({ length: index }, () => [])).push(rowWithheld);
      if (rowUndetermined === undefined) undetermined?.push([]);
      else (undetermined ??= Array.from({ length: index }, () => [])).push(rowUndetermined);
      mergedItems.push(merged ?? item);
    }
    return sentinel === undefined
      ? {
          kind: 'value',
          value: mergedItems,
          primitive: 'array',
          ...(withheld === undefined ? {} : { withheldRows: withheld }),
          ...(undetermined === undefined ? {} : { undeterminedRows: undetermined }),
        }
      : { kind: 'value', value: sentinel, primitive: 'array' };
  }

  /**
   * Whether a read of `path` can be answered differently once the overlay has grown, so the
   * memoised answer must not outlive the writer that will replace it. A writer's own path, an
   * ancestor it is a member of and a member below it are all affected.
   */
  isAffected(path: string): boolean {
    const computed = this.computed;
    if (computed === undefined || computed.writers.size === 0) return false;
    const scope = (this.computedScope ??= this.computedScopeOf(computed));
    if (scope.prefixes.has(path)) return true;
    return scope.roots.some((root) => path.startsWith(`${root}.`));
  }

  /**
   * The value one member takes from the overlay, or `undefined` when no writer reaches it.
   *
   * A writer owns a declaration, so its entry answers for that member in every row — the same
   * authority a read of the declaration's own path gives it. A container member keeps what it
   * submitted, with the members a writer owns merged over it at any depth, which is the merge
   * a read of the container's own path makes.
   */
  private memberValue(
    member: CompiledField,
    entry: ComputedValue | undefined,
    submitted: WireValue | undefined,
  ): MemberValue | undefined {
    if (entry === undefined) {
      if (member.primitive === 'record') {
        return resolvedMember(this.mergeRecord(member, submitted));
      }
      if (member.primitive === 'array') return resolvedMember(this.mergeRows(member, submitted));
      return undefined;
    }
    if (entry.kind === 'undetermined') return { kind: 'undetermined', sentinel: entry.sentinel };
    if (member.primitive !== 'record' && member.primitive !== 'array') {
      return decidedMember(entry);
    }
    const merged =
      member.primitive === 'record'
        ? this.mergeRecord(member, entry.value)
        : this.mergeRows(member, entry.value);
    return merged === undefined ? decidedMember(entry) : resolvedMember(merged);
  }

  /** Whether a writer owns this declaration or a member of it, at any depth. */
  private hasWithin(field: CompiledField): boolean {
    const computed = this.computed;
    if (computed === undefined) return false;
    if (computed.writers.has(field.fieldId)) return true;
    return (field.fields ?? []).some((member) => this.hasWithin(member));
  }

  private computedScopeOf(computed: ComputedValues): {
    readonly roots: readonly string[];
    readonly prefixes: ReadonlySet<string>;
  } {
    const roots: string[] = [];
    const prefixes = new Set<string>();
    for (const fieldId of computed.writers) {
      for (const writerPath of this.declarationPaths.get(fieldId) ?? []) {
        roots.push(writerPath);
        let prefix = writerPath;
        while (prefix !== '') {
          prefixes.add(prefix);
          const dot = prefix.lastIndexOf('.');
          prefix = dot === -1 ? '' : prefix.slice(0, dot);
        }
      }
    }
    return { roots, prefixes };
  }
}
