import {
  compareCodePoints,
  sameValueDomain,
  toContextRootKey,
  unpairableRows,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, ContextRoot, Upcaster } from '@azx-pbc/axiom-runtime';
import { fieldsById } from '../compile/declarations.js';

/**
 * What a revision asks of the values already recorded under it.
 *
 * `spec/semantics/evolution-v1.md` §2 governs a *value*, but a host defending an old decision
 * needs the revision itself to be migratable, not merely re-readable: a recorded value survives a
 * schema change only if the change states what happens to it. Each kind of change therefore names
 * one requirement, and this module is the only place that decides which kinds a pair of revisions
 * states.
 *
 * Requirements are read from the two artifacts' declarations, less the hop's declared transforms.
 * Nothing here executes a transform, reads a recorded value or reads a clock: the answer states what
 * remains outstanding after the transforms the host supplied are counted.
 */

/** The kinds a revision can require, in the order the evolution contract states them. */
const MIGRATION_KINDS = [
  'requires-upcaster',
  'requires-mapping',
  'requires-identity-review',
  'requires-host-mapping',
  'requires-measure-review',
] as const;

/**
 * One requirement a revision states, named by the classification the evolution contract gives it.
 *
 * A requirement is not a refusal: the host supplies the transform, mapping or binding it names and
 * the revision then publishes. `revisionRequirements` therefore leaves out the requirements a
 * declared transform already discharges.
 */
export interface RevisionMigration {
  /**
   * What the revision needs, one of:
   *
   * - `requires-upcaster` (`EVOL-2.1.4`): a field's primitive, or the `(currency, scale)` a money
   *   value parses under, changed. Carrying a recorded value across it would present the new
   *   declaration with a value it never admitted, so an upcaster has to state the conversion.
   * - `requires-mapping`: a published option code the revision no longer declares, or an open or
   *   host-supplied domain that becomes a closed list. A recorded value may fall outside the new
   *   declaration, while an upcast carries a value through untouched — a value is opaque there —
   *   so `EVOL-2.1.3` needs a declared mapping.
   * - `requires-identity-review` (`EVOL-2.1.6`): a record array's `rowKey` changed — its mode, or
   *   the member a natural key names. An upcast carries a row for row and a row is never an
   *   upcaster key, so identity cannot be re-established by a transform.
   * - `requires-host-mapping`: a context root was re-typed, or a published root is gone. Context is
   *   the host's archived data rather than a record's, and no record upcast sees it.
   * - `requires-measure-review` (`EVOL-1.1.2`): the tables the artifact pins changed. A report
   *   records the version it was produced under and the pin is part of the behaviour identity, so
   *   the new revision decides against its own measurement basis rather than re-resolving the old
   *   decision's.
   */
  readonly kind: (typeof MIGRATION_KINDS)[number];
  /**
   * What to resolve: the `fieldId`s, context-root `path`s or `tableId`s, in code-point order,
   * whichever the `kind` says it names.
   */
  readonly subjects: readonly string[];
}

/**
 * Everything one revision of `before` into `after` asks of the values recorded under `before`, and
 * the two facts along the same walk that no migration repairs.
 */
export interface RevisionRequirements {
  /**
   * The declarations `before` states that `after` does not, in code-point order.
   *
   * This is a refusal rather than a requirement: `EVOL-3.1.2` keeps a `fieldId` immortal and the
   * upcast refuses the recorded value of a declaration the target does not name, so no transform
   * can carry it. Reported here because the walk that finds the requirements finds this too.
   */
  readonly removedFields: readonly string[];
  /**
   * The declarations both revisions carry whose recorded rows cannot be paired between them, in
   * code-point order.
   *
   * Also a refusal rather than a requirement: a value is carried row for row within the array
   * containers its declaration sits under and a row is never an upcaster key (`EVOL-2.1.6`), so a
   * declaration that changes which array scope holds it has no transform to state.
   */
  readonly rowsUnpaired: readonly string[];
  /** The requirements, in the order the evolution contract states the rows. */
  readonly migrations: readonly RevisionMigration[];
}

/** Names in code-point order, so two runs over the same pair report the same lists. */
function sorted(names: Iterable<string>): readonly string[] {
  return [...names].sort(compareCodePoints);
}

/** Whether two `rowKey` declarations name rows the same way. */
function sameRowKey(left: CompiledField, right: CompiledField): boolean {
  const from = left.rowKey;
  const to = right.rowKey;
  if (from === undefined || to === undefined) return from === to;
  return from.mode === to.mode && from.fieldId === to.fieldId;
}

/** A boolean's two codes exist even when a switch leaves their option declarations implicit. */
const BOOLEAN_OPTION_CODES: ReadonlySet<string> = new Set(['true', 'false']);

/**
 * The option codes one declaration states, or `undefined` when its domain is open or host-supplied.
 *
 * The compiler keeps one field's codes in one wire domain, so canonical text is a stable comparison
 * key within that field.
 */
function optionCodes(field: CompiledField): ReadonlySet<string> | undefined {
  if (field.options !== undefined) {
    return new Set(field.options.map((option) => String(option.code)));
  }
  return field.primitive === 'boolean' ? BOOLEAN_OPTION_CODES : undefined;
}

/** Whether recorded values could fall outside the option domain `after` declares. */
function optionDomainNeedsMapping(before: CompiledField, after: CompiledField): boolean {
  const published = optionCodes(before);
  const draft = optionCodes(after);
  // Closing any open domain needs a mapping too: the old artifact cannot enumerate the recorded
  // codes, whether they came from free input or a source, so none can be assumed to occur in the
  // new closed list. Adding a code to a list that was already closed stays silent.
  if (published === undefined) return draft !== undefined;
  for (const code of published) {
    if (draft?.has(code) !== true) return true;
  }
  return false;
}

/** The context roots one artifact declares, keyed by the canonical host-context root key. */
function contextRoots(schema: CompiledSchema): ReadonlyMap<string, ContextRoot> {
  return new Map((schema.context?.roots ?? []).map((root) => [toContextRootKey(root.path), root]));
}

/** The table versions one artifact pins, keyed by table id. */
function datasetPins(schema: CompiledSchema): ReadonlyMap<string, number> {
  return new Map((schema.datasets ?? []).map((ref) => [ref.tableId, ref.tableVersion]));
}

/**
 * Every requirement one revision of `before` into `after` states, less those `transforms` discharge.
 *
 * The comparison is by identity: a declaration by its `fieldId`, a context root by its `path`, a
 * table by its `tableId`. A declaration `after` no longer declares is reported as removed rather
 * than as a requirement of its own, because no migration repairs it, and a declaration whose array
 * scope moved is reported the same way.
 *
 * `transforms` is the hop's own upcaster map, keyed by `fieldId` (`EVOL-2.1.5`). A transform states
 * what a recorded value becomes, so it discharges the two requirements that are about the value —
 * `requires-upcaster` and `requires-mapping` — and the hop is publishable once it does. It
 * discharges nothing else: row identity, archived context and the measurement basis are not values
 * an upcast sees, so those requirements stand whatever the map holds. An absent map is an identity
 * hop, which is why omitting it asks for every requirement the declarations state.
 *
 * Only a change that can reach a recorded value is a requirement. An option code the revision
 * *adds* to a list that was already closed needs no mapping, because no recorded value can hold a
 * code that did not exist, and a context root it adds has no archived values under it. A table is
 * different: a report pins the version it decided against, so any change to the pinned set is a new
 * measurement basis.
 */
export function revisionRequirements(
  before: CompiledSchema,
  after: CompiledSchema,
  transforms: ReadonlyMap<string, Upcaster> = new Map(),
): RevisionRequirements {
  const priorFields = fieldsById(before.fields);
  const nextFields = fieldsById(after.fields);
  const upcast: string[] = [];
  const mapping: string[] = [];
  const identity: string[] = [];
  for (const [fieldId, prior] of priorFields) {
    const next = nextFields.get(fieldId);
    if (next === undefined) continue;
    // A transform replaces the recorded value, so it answers a domain or option change; the
    // runtime applies it at the hop that states the change and refuses the hop without it.
    const transformed = transforms.has(fieldId);
    if (!transformed && !sameValueDomain(prior, next)) upcast.push(fieldId);
    if (!transformed && optionDomainNeedsMapping(prior, next)) mapping.push(fieldId);
    if (!sameRowKey(prior, next)) identity.push(fieldId);
  }

  const priorRoots = contextRoots(before);
  const nextRoots = contextRoots(after);
  const hostMapping: string[] = [];
  for (const [path, prior] of priorRoots) {
    const next = nextRoots.get(path);
    if (next === undefined || !sameValueDomain(prior, next)) hostMapping.push(path);
  }

  const priorTables = datasetPins(before);
  const nextTables = datasetPins(after);
  const measure: string[] = [];
  for (const tableId of new Set([...priorTables.keys(), ...nextTables.keys()])) {
    if (priorTables.get(tableId) !== nextTables.get(tableId)) measure.push(tableId);
  }

  const migrations: RevisionMigration[] = [];
  const stated: readonly (readonly [RevisionMigration['kind'], readonly string[]])[] = [
    ['requires-upcaster', sorted(upcast)],
    ['requires-mapping', sorted(mapping)],
    ['requires-identity-review', sorted(identity)],
    ['requires-host-mapping', sorted(hostMapping)],
    ['requires-measure-review', sorted(measure)],
  ];
  for (const [kind, subjects] of stated)
    if (subjects.length > 0) migrations.push({ kind, subjects });

  const removedFields = sorted(
    [...priorFields.keys()].filter((fieldId) => !nextFields.has(fieldId)),
  );
  return { removedFields, rowsUnpaired: unpairableRows(before, after), migrations };
}

/**
 * One requirement per kind over a chain of revisions, with each kind's subjects unioned.
 *
 * A transition that skips editions passes through each of them, and every hop states its own
 * requirements: an option code dropped at one hop and restored at the next is invisible to the two
 * endpoints but is still a value the host has to map.
 */
export function mergeRevisionMigrations(
  migrations: readonly RevisionMigration[],
): readonly RevisionMigration[] {
  const subjectsOfKind = new Map<RevisionMigration['kind'], Set<string>>();
  for (const migration of migrations) {
    const subjects = subjectsOfKind.get(migration.kind) ?? new Set<string>();
    for (const subject of migration.subjects) subjects.add(subject);
    subjectsOfKind.set(migration.kind, subjects);
  }
  const merged: RevisionMigration[] = [];
  for (const kind of MIGRATION_KINDS) {
    const subjects = subjectsOfKind.get(kind);
    if (subjects !== undefined) merged.push({ kind, subjects: sorted(subjects) });
  }
  return merged;
}
