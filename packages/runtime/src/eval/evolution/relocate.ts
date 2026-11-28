import { setOwn } from '../../canonical/restricted.js';
import { compareCodePoints } from '../../expr/strings.js';
import { isRecord } from '../../model/guards.js';
import type { ItemValueDomain, ValueDomain, ValueDomainDeclaration } from '../../model/domain.js';
import { valueDomainOf } from '../../model/domain.js';
import type { UpcastContext, UpcastDecision, Upcaster } from '../../model/evolution.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { CompiledField } from '../../model/types.js';

/**
 * Where a declaration holds its values, and the pure movement of one value between versions.
 *
 * An upcaster is keyed by `fieldId` and must never see a path (`[EVOL-2.1.1]`), so the mapping
 * from an identifier to the place its value sits lives here and only here. A field can move
 * between record containers, and the declaration can sit inside an array, without the value
 * or the upcaster noticing: the array row is a position the writer applies to every row, never
 * a key an upcaster carries.
 *
 * Evaluation locates a value through the record reader, which applies access, redaction and
 * canonical wire reading. Upcasting relocates a *stored* record before any of that runs, so it
 * reads the raw tree directly; the two look similar and answer different questions.
 */

/** One declared container a field lives under, root first. */
type LocationStep =
  | { readonly kind: 'record'; readonly fieldId: string }
  | { readonly kind: 'array'; readonly fieldId: string };

/** Where one declared field holds its values. */
interface FieldLocation {
  /** The containers above the field, outermost first; empty for a root-level field. */
  readonly containers: readonly LocationStep[];
  readonly fieldId: string;
}

/** One position a declaration reaches in a stored record, and the containers on the way. */
interface LocatedValue {
  /** The row index for each array container on the way to the value, in container order. */
  readonly rows: readonly number[];
  /** The row count of each array container on the way down, in the same order. */
  readonly extents: readonly number[];
  /**
   * How many of the declaration's containers the stored record reaches. The writer materializes
   * the containers up to here and invents none below: a record that omits a container keeps
   * omitting it, and one that holds an empty container keeps holding it.
   */
  readonly depth: number;
  /**
   * The container depth whose recorded member is the authored `null`, when one is.
   *
   * `null` is a recorded value, not an omission — `absent()` distinguishes it from a member the
   * record does not hold — so the container it fills is carried as `null` and the descent stops
   * there.
   */
  readonly nullAt: number | undefined;
  /** Whether the record at the leaf's own level holds the leaf. */
  readonly recorded: boolean;
  readonly value: unknown;
}

/** Why one declaration could not be carried into the target version. */
export type RelocationRefusal =
  | { readonly kind: 'field_unresolved'; readonly fieldId: string; readonly detail: string }
  | { readonly kind: 'value_refused'; readonly fieldId: string; readonly detail: string };

/** What one version hop does to a record now that its values are located by `fieldId`. */
export interface RelocationHop {
  /** The upcasters this hop declares, keyed by `fieldId`; absent is an identity hop. */
  readonly upcasters: ReadonlyMap<string, Upcaster> | undefined;
  /** The hop, and the host conversion input, an upcaster runs in. */
  readonly context: UpcastContext;
}

/** The result of relocating a record across one hop. */
export type RelocationOutcome =
  | { readonly kind: 'relocated'; readonly values: Readonly<Record<string, unknown>> }
  | RelocationRefusal;

/** A declared field together with the location its values occupy. */
interface DeclaredLeaf {
  readonly field: CompiledField;
  readonly location: FieldLocation;
}

/** The container a declaration introduces, by primitive: an array iterates rows, a record does not. */
function stepOf(field: CompiledField): LocationStep {
  return field.primitive === 'array'
    ? { kind: 'array', fieldId: field.fieldId }
    : { kind: 'record', fieldId: field.fieldId };
}

/**
 * Every declaration that holds a value of its own — no declared members — in declaration
 * order. A record container and a record array are rebuilt from their leaves, so a moved member
 * never leaves a stale copy behind at the container's old path.
 */
function declaredLeaves(compiled: CompiledSchema): readonly DeclaredLeaf[] {
  const leaves: DeclaredLeaf[] = [];
  const visit = (members: readonly CompiledField[], containers: readonly LocationStep[]): void => {
    for (const member of members) {
      if (member.fields === undefined) {
        leaves.push({ field: member, location: { containers, fieldId: member.fieldId } });
      } else {
        visit(member.fields, [...containers, stepOf(member)]);
      }
    }
  };
  visit(compiled.fields, []);
  return leaves;
}

/** The array containers whose rows address a value, in container order. */
function rowContainers(location: FieldLocation): readonly string[] {
  const rows: string[] = [];
  for (const step of location.containers) {
    if (step.kind === 'array') rows.push(step.fieldId);
  }
  return rows;
}

/** Whether two locations pair their values row for row, so a value can move between them. */
function sameRows(left: FieldLocation, right: FieldLocation): boolean {
  const leftRows = rowContainers(left);
  const rightRows = rowContainers(right);
  return (
    leftRows.length === rightRows.length &&
    leftRows.every((fieldId, index) => fieldId === rightRows[index])
  );
}

/**
 * Every declaration both revisions carry whose recorded rows cannot be paired between them.
 *
 * A value is carried row for row within the array containers its declaration sits under, and a row
 * is never an upcaster key (`[EVOL-2.1.6]`), so a declaration that changes which array scope holds
 * it — out of an array into the record root, or between arrays — has no pairing a transform could
 * express. Exported for the revision diff, which must not call such a transition publishable when
 * the upcast refuses it: the host re-establishes where the value belongs. A declaration the target
 * no longer carries is a different refusal and is not reported here.
 */
export function unpairableRows(source: CompiledSchema, target: CompiledSchema): readonly string[] {
  const destinations = new Map<string, FieldLocation>();
  for (const leaf of declaredLeaves(target)) {
    destinations.set(leaf.field.fieldId, leaf.location);
  }
  const unpairable: string[] = [];
  for (const leaf of declaredLeaves(source)) {
    const destination = destinations.get(leaf.field.fieldId);
    if (destination === undefined) continue;
    if (!sameRows(leaf.location, destination)) unpairable.push(leaf.field.fieldId);
  }
  return unpairable.sort(compareCodePoints);
}

/** Every position one declaration reaches in a stored record. */
function readLocated(
  values: Readonly<Record<string, unknown>>,
  from: FieldLocation,
  to: FieldLocation,
): readonly LocatedValue[] {
  const located: LocatedValue[] = [];
  readNode(values, from, to, 0, [], [], located);
  return located;
}

function readNode(
  node: unknown,
  from: FieldLocation,
  to: FieldLocation,
  depth: number,
  rows: readonly number[],
  extents: readonly number[],
  located: LocatedValue[],
): void {
  const step = from.containers[depth];
  if (step === undefined) {
    if (!isRecord(node)) return;
    const recorded = Object.hasOwn(node, from.fieldId);
    located.push({
      rows,
      extents,
      depth: targetDepthOf(to, from, from.containers.length),
      nullAt: undefined,
      recorded,
      value: recorded ? node[from.fieldId] : undefined,
    });
    return;
  }
  if (!isRecord(node) || !Object.hasOwn(node, step.fieldId)) {
    stopAt(to, from, depth, rows, extents, located);
    return;
  }
  const child = node[step.fieldId];
  if (child === null) {
    // The authored `null` belongs to this container wherever the target puts it, so it is looked
    // up by `fieldId`; a container the target no longer declares has nowhere to carry it.
    const nullAt = containerDepthOf(to, step.fieldId);
    if (nullAt !== undefined) located.push(withoutValue(nullAt + 1, rows, extents, nullAt));
    return;
  }
  if (step.kind === 'record') {
    readNode(child, from, to, depth + 1, rows, extents, located);
    return;
  }
  if (!Array.isArray(child)) {
    stopAt(to, from, depth, rows, extents, located);
    return;
  }
  if (child.length === 0) {
    // An array the record holds is kept even with no rows in it: `[]` and an absent list are
    // different records, and a present `[]` is one the user emptied.
    const arrayAt = containerDepthOf(to, step.fieldId);
    if (arrayAt !== undefined) {
      located.push(withoutValue(arrayAt + 1, rows, [...extents, 0], undefined));
    }
    return;
  }
  child.forEach((row, index) => {
    readNode(row, from, to, depth + 1, [...rows, index], [...extents, child.length], located);
  });
}

/** The target depth of the container a `fieldId` names, or `undefined` when the target has none. */
function containerDepthOf(to: FieldLocation, fieldId: string): number | undefined {
  const index = to.containers.findIndex((step) => step.fieldId === fieldId);
  return index < 0 ? undefined : index;
}

/**
 * How deep into the target's containers the ones the record reaches go.
 *
 * The two chains are not the same length — a container can move under a new parent, and the
 * target can insert one above it — so `reached` source containers are matched to the target by
 * `fieldId`, and the deepest match is the last target container a positional writer must build.
 */
function targetDepthOf(to: FieldLocation, from: FieldLocation, reached: number): number {
  let deepest = 0;
  for (let depth = 0; depth < reached; depth += 1) {
    const step = from.containers[depth];
    if (step === undefined) continue;
    const target = containerDepthOf(to, step.fieldId);
    if (target !== undefined && target + 1 > deepest) deepest = target + 1;
  }
  return deepest;
}

/** A position that carries the containers above a leaf and no value of its own. */
function withoutValue(
  depth: number,
  rows: readonly number[],
  extents: readonly number[],
  nullAt: number | undefined,
): LocatedValue {
  return { rows, extents, depth, nullAt, recorded: false, value: undefined };
}

/**
 * Reports where a descent stopped because the record omits the next container.
 *
 * The containers above the omission are what the record does hold, so they are reported and the
 * writer materializes them; nothing below an omitted container is invented. A stop at the root
 * has no container above it, so it says nothing.
 */
function stopAt(
  to: FieldLocation,
  from: FieldLocation,
  depth: number,
  rows: readonly number[],
  extents: readonly number[],
  located: LocatedValue[],
): void {
  const reached = targetDepthOf(to, from, depth);
  if (reached > 0) located.push(withoutValue(reached, rows, extents, undefined));
}

/** What a relocation writes once its containers are in place: a value, or structure alone. */
type LeafWrite =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'structure' };

/**
 * Writes one declaration's position into a draft the caller owns.
 *
 * The draft is a fresh tree the upcast is building; `upcastRecord` owns it and never hands it
 * back shared with the caller's record, so the stored record is not mutated. Writing into the
 * draft in place keeps a ten-thousand-field record's relocation linear instead of copying the
 * whole tree once per field.
 */
function writeLocated(
  draft: Record<string, unknown>,
  location: FieldLocation,
  located: LocatedValue,
  write: LeafWrite,
): void {
  writeNode(draft, location, 0, located, 0, write);
}

function writeNode(
  node: Record<string, unknown>,
  location: FieldLocation,
  depth: number,
  located: LocatedValue,
  used: number,
  write: LeafWrite,
): void {
  const step = location.containers[depth];
  if (step === undefined) {
    if (write.kind === 'value') node[location.fieldId] = write.value;
    return;
  }
  const existing = node[step.fieldId];
  if (located.nullAt === depth) {
    // A recorded `null` fills the slot only when nothing else claims it: a value or an empty
    // container another declaration carried keeps the slot, because a recorded value is never
    // dropped for a marker.
    if (existing === undefined) node[step.fieldId] = null;
    return;
  }
  if (step.kind === 'record') {
    // Structure the record never held is not invented, but a value still needs the container
    // it moved into, so a value is materialized whatever depth the record reached.
    if (write.kind === 'structure' && depth >= located.depth) return;
    const container = isRecord(existing) ? existing : {};
    node[step.fieldId] = container;
    writeNode(container, location, depth + 1, located, used, write);
    return;
  }
  const extent = located.extents[used];
  if (extent === undefined) return;
  const list: unknown[] = Array.isArray(existing) ? existing : [];
  node[step.fieldId] = list;
  // Every row the record holds keeps its place, including a row whose declared values are all
  // absent: the row is the record's, and shortening the list would drop it silently.
  while (list.length < extent) list.push({});
  const index = located.rows[used];
  if (index === undefined) return;
  const row = list[index];
  const container = isRecord(row) ? row : {};
  list[index] = container;
  writeNode(container, location, depth + 1, located, used + 1, write);
}

/**
 * A deep copy of a stored value.
 *
 * The draft must not share mutable structure with the caller's record: an upcaster receives the
 * copy it may read, and the caller keeps the record it passed in exactly as it was. The copy
 * takes the stored members as they are — a legacy value the current profile would refuse is
 * exactly what an upcaster may be here to transform — so it copies rather than validating.
 */
function copyStored(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => copyStored(item));
  if (!isRecord(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(value)) setOwn(copy, key, copyStored(member));
  return copy;
}

/**
 * The text a value domain is named by in a refusal, from the runtime's one derivation.
 *
 * `valueDomainOf` applies the reader's defaults, so a quantity's absent scale is the `0` the
 * reader uses and a duration's absent unit is `minutes`; the members that decide how a value
 * parses — money `(currency, scale)`, quantity `(units, scale)` and duration `unit` — are all
 * part of the domain, because carrying a recorded value across a change to any of them would
 * present the new declaration with a value it never admitted (`[EVOL-2.1.4]`). The unit list is
 * sorted so two declarations that admit the same set in a different order are one domain.
 */
function domainText(domain: ValueDomain | ItemValueDomain): string {
  switch (domain.primitive) {
    case 'money':
      return `money:${domain.currency ?? '?'}/${String(domain.scale ?? '?')}`;
    case 'quantity':
      return `quantity:${domain.units === undefined ? '?' : [...domain.units].sort(compareCodePoints).join(',')}@${String(domain.scale ?? 0)}`;
    case 'duration':
      return `duration:${domain.unit ?? 'minutes'}`;
    case 'array':
      return 'items' in domain && domain.items !== undefined
        ? `array:${domainText(domain.items)}`
        : 'array';
    default:
      return domain.primitive;
  }
}

/** The value domain a declaration admits, as the text a refusal names it by. */
function domainOf(declaration: ValueDomainDeclaration): string {
  return domainText(valueDomainOf(declaration));
}

/**
 * Whether two declarations of one name admit the same value domain.
 *
 * Exported because two callers answer the same question from different evidence: the upcast
 * refuses a recorded value carried across a domain change it has no transform for, and the
 * revision diff classifies the change as one recorded values need a transform for
 * (`[EVOL-2.1.4]`), without upcasting anything. They read one definition, so they cannot
 * disagree about which changes are a domain change.
 */
export function sameValueDomain(
  left: ValueDomainDeclaration,
  right: ValueDomainDeclaration,
): boolean {
  return domainOf(left) === domainOf(right);
}

/**
 * The first raw member a record holds that its declarations do not name.
 *
 * A stored record's shape is the artifact's claim about it; a member no declaration names is a
 * value the upcast has nowhere to put, so it is refused rather than dropped. Only record
 * containers are inspected: a leaf's value is opaque here and validated where it is read.
 */
export function unresolvedMembers(
  compiled: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): RelocationRefusal | undefined {
  return checkMembers(compiled.fields, values, compiled.schemaVersion, compiled.schemaId);
}

function checkMembers(
  members: readonly CompiledField[],
  node: unknown,
  version: number,
  container: string,
): RelocationRefusal | undefined {
  if (!isRecord(node)) {
    return {
      kind: 'field_unresolved',
      fieldId: container,
      detail: `\`${container}\` is declared to hold members, but version ${String(version)} holds a non-object value there`,
    };
  }
  // A container's declaration is looked up once per member it holds, so a record with ten
  // thousand values is checked in one pass rather than ten thousand scans.
  const declarations = new Map<string, CompiledField>();
  for (const member of members) declarations.set(member.fieldId, member);
  for (const [key, value] of Object.entries(node)) {
    const member = declarations.get(key);
    if (member === undefined) {
      return {
        kind: 'field_unresolved',
        fieldId: key,
        detail: `version ${String(version)} declares no member \`${key}\` under \`${container}\`, so its value has no declaration to carry`,
      };
    }
    if (value === null || value === undefined || member.fields === undefined) continue;
    if (member.primitive === 'array') {
      if (!Array.isArray(value)) {
        return {
          kind: 'field_unresolved',
          fieldId: key,
          detail: `\`${key}\` is declared as an array, but version ${String(version)} holds a non-list value there`,
        };
      }
      for (const row of value) {
        const refusal = checkMembers(member.fields, row, version, key);
        if (refusal !== undefined) return refusal;
      }
      continue;
    }
    const refusal = checkMembers(member.fields, value, version, key);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** A hop with no upcaster map: the version validates differently but changes no value. */
const NO_UPCASTERS: ReadonlyMap<string, Upcaster> = new Map();

/** Transform ids that are not value-bearing declarations on both sides of one hop. */
function unresolvedUpcasterIds(
  sources: ReadonlySet<string>,
  targets: ReadonlySet<string>,
  upcasters: ReadonlyMap<string, Upcaster>,
): readonly string[] {
  return [...upcasters.keys()].filter((fieldId) => !sources.has(fieldId) || !targets.has(fieldId));
}

/**
 * Transform ids a hop cannot apply because one version does not carry that value-bearing field.
 *
 * The revision diff reads the same predicate as the upcast, so a stale catalogue entry cannot be
 * ignored by the publish answer and then refused only when a recorded value is migrated.
 */
export function unresolvedUpcasters(
  source: CompiledSchema,
  target: CompiledSchema,
  upcasters: ReadonlyMap<string, Upcaster> = NO_UPCASTERS,
): readonly string[] {
  const sources = new Set(declaredLeaves(source).map((leaf) => leaf.field.fieldId));
  const targets = new Set(declaredLeaves(target).map((leaf) => leaf.field.fieldId));
  return [...unresolvedUpcasterIds(sources, targets, upcasters)].sort(compareCodePoints);
}

/**
 * Carries a record's values from one version's declarations to the next's, by `fieldId`.
 *
 * A declaration the target does not carry, a value whose row structure cannot be paired, and a
 * value domain that changed without an upcaster are all refusals: the upcast never drops a
 * recorded value, never invents one, and never converts one silently. Every structural refusal is
 * decided before the draft is written, so none of them depends on the order declarations are
 * visited; an upcaster's own refusal is raised at the value that declined.
 */
export function relocateRecord(
  source: CompiledSchema,
  target: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  hop: RelocationHop,
): RelocationOutcome {
  const targets = new Map<string, DeclaredLeaf>();
  for (const leaf of declaredLeaves(target)) targets.set(leaf.field.fieldId, leaf);
  const upcasters = hop.upcasters ?? NO_UPCASTERS;
  const moves: { readonly from: FieldLocation; readonly to: FieldLocation }[] = [];
  const sources = new Set<string>();
  for (const leaf of declaredLeaves(source)) {
    sources.add(leaf.field.fieldId);
    const destination = targets.get(leaf.field.fieldId);
    if (destination === undefined) {
      return {
        kind: 'field_unresolved',
        fieldId: leaf.field.fieldId,
        detail: `version ${String(target.schemaVersion)} declares no field \`${leaf.field.fieldId}\`, so its recorded value has nowhere to go`,
      };
    }
    if (!sameRows(leaf.location, destination.location)) {
      return {
        kind: 'field_unresolved',
        fieldId: leaf.field.fieldId,
        detail: `\`${leaf.field.fieldId}\` moves between array containers that do not pair row for row, and a row is never an upcaster key`,
      };
    }
    if (!upcasters.has(leaf.field.fieldId) && !sameValueDomain(leaf.field, destination.field)) {
      return {
        kind: 'field_unresolved',
        fieldId: leaf.field.fieldId,
        detail: `\`${leaf.field.fieldId}\` changes from ${domainOf(leaf.field)} to ${domainOf(destination.field)} without an upcaster; a value domain change needs an explicit conversion`,
      };
    }
    moves.push({ from: leaf.location, to: destination.location });
  }
  const unresolved = unresolvedUpcasterIds(sources, new Set(targets.keys()), upcasters)[0];
  if (unresolved !== undefined) {
    return {
      kind: 'field_unresolved',
      fieldId: unresolved,
      detail: `the upcaster names \`${unresolved}\`, which is not a value-bearing field of both versions ${String(source.schemaVersion)} and ${String(target.schemaVersion)}`,
    };
  }

  const draft: Record<string, unknown> = {};
  for (const move of moves) {
    const upcaster = upcasters.get(move.from.fieldId);
    for (const located of readLocated(values, move.from, move.to)) {
      // A position the record reaches but holds no value at still carries the containers above
      // it: an emptied list or an unfilled container is recorded structure, not absence.
      if (!located.recorded) {
        writeLocated(draft, move.to, located, { kind: 'structure' });
        continue;
      }
      if (upcaster === undefined) {
        writeLocated(draft, move.to, located, { kind: 'value', value: copyStored(located.value) });
        continue;
      }
      const decision: UpcastDecision = upcaster(copyStored(located.value), hop.context);
      if (decision.kind === 'refused') {
        return { kind: 'value_refused', fieldId: move.from.fieldId, detail: decision.detail };
      }
      writeLocated(draft, move.to, located, { kind: 'value', value: decision.value });
    }
  }
  return { kind: 'relocated', values: draft };
}
