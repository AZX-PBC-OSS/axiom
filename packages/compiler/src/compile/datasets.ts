import {
  DATASET_BUILTINS,
  declaredFieldExpressions,
  isRecord,
  ruleExpressions,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  DatasetDeclaration,
  DatasetRef,
  ExprNode,
  Tier,
} from '@azx-pbc/axiom-runtime';
import type { CompiledDatasetDeclaration } from '../datasets/index.js';
import { listAt, textAt } from '../document-read.js';

/** The table ids the document itself declares, `schema.v1.json` `datasetRef`. */
export function declaredTablesOf(document: Record<string, unknown>): ReadonlySet<string> {
  return new Set(
    listAt(document, 'datasets').flatMap((ref) => {
      const tableId = isRecord(ref) ? textAt(ref, 'tableId') : undefined;
      return tableId === undefined ? [] : [tableId];
    }),
  );
}

/**
 * The version the document pins each declared table to.
 *
 * The closed metaschema requires a `tableVersion` and the declaration walk refuses a table named
 * twice, so every declared table answers exactly one version here. A pin is what a caller's
 * compiled declaration has to match: the artifact carries the pin, and a rule typed against
 * another version would compile an artifact its own runtime refuses as `STALE_DATA`.
 */
export function pinnedVersionsOf(document: Record<string, unknown>): ReadonlyMap<string, number> {
  const pinned = new Map<string, number>();
  for (const ref of listAt(document, 'datasets')) {
    if (!isRecord(ref)) continue;
    const tableId = textAt(ref, 'tableId');
    const tableVersion = ref['tableVersion'];
    if (
      tableId === undefined ||
      typeof tableVersion !== 'number' ||
      !Number.isSafeInteger(tableVersion) ||
      pinned.has(tableId)
    ) {
      continue;
    }
    pinned.set(tableId, tableVersion);
  }
  return pinned;
}

/** The table ids the caller supplied a compiled declaration for. */
export function suppliedTablesOf(datasets: readonly DatasetDeclaration[]): ReadonlySet<string> {
  return new Set(datasets.map((dataset) => dataset.tableId));
}

/**
 * The versions the caller supplied for each table.
 *
 * A schema ships a *set* of versions of one table, so a table id can appear more than once and
 * the pin check asks whether the document's version is among them, not whether every supplied
 * declaration states it.
 */
export function suppliedVersionsOf(
  datasets: readonly CompiledDatasetDeclaration[],
): ReadonlyMap<string, ReadonlySet<number>> {
  const versions = new Map<string, Set<number>>();
  for (const dataset of datasets) {
    if (!Number.isSafeInteger(dataset.tableVersion)) continue;
    const held = versions.get(dataset.tableId);
    if (held === undefined) versions.set(dataset.tableId, new Set([dataset.tableVersion]));
    else held.add(dataset.tableVersion);
  }
  return versions;
}

/** The table name each dataset built-in a compiled expression uses names. */
export function datasetTableNames(
  node: ExprNode,
  into: Set<string> = new Set(),
): ReadonlySet<string> {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return into;
    case 'list':
      for (const item of node.items) datasetTableNames(item, into);
      return into;
    case 'comprehension':
      datasetTableNames(node.source, into);
      if (node.valueExpr !== undefined) datasetTableNames(node.valueExpr, into);
      if (node.predicate !== undefined) datasetTableNames(node.predicate, into);
      return into;
    case 'call': {
      if (DATASET_BUILTINS.has(node.op)) {
        const [table] = node.args;
        if (table?.kind === 'path') into.add(table.path);
      }
      for (const arg of node.args) datasetTableNames(arg, into);
      return into;
    }
    default:
      for (const arg of node.args) datasetTableNames(arg, into);
      return into;
  }
}

/**
 * The tables any rule in a set can read, through every expression slot each rule carries.
 *
 * A server artifact runs every rule it carries, so this is its reachability.
 */
function rulesReadTables(rules: readonly CompiledRule[]): ReadonlySet<string> {
  const tables = new Set<string>();
  for (const rule of rules) {
    for (const node of ruleExpressions(rule)) datasetTableNames(node, tables);
  }
  return tables;
}

/**
 * The tables a declared field's own expressions can read.
 *
 * An array's `rowsFrom` count and a declared option's availability, reason arguments and
 * alternatives are evaluated on the device whichever tier the artifact is packaged for, so they
 * are reachable in both tiers rather than narrowed with the client rules.
 */
function fieldTables(fields: readonly CompiledField[]): ReadonlySet<string> {
  const tables = new Set<string>();
  for (const slot of declaredFieldExpressions(fields)) datasetTableNames(slot.node, tables);
  return tables;
}

/**
 * The tables the client-tier rules can read.
 *
 * This is a client artifact's reachability: a server-tier rule is deferred on the device and
 * never resolves a table there, so it contributes nothing even if the artifact carried its
 * authored expression rather than the compiler's stub.
 */
function clientRulesReadTables(rules: readonly CompiledRule[]): ReadonlySet<string> {
  return rulesReadTables(rules.filter((rule) => rule.evaluateOn === 'client'));
}

/** The identity a supplied declaration is filed under: a pin names a table and a version. */
function pinKey(tableId: string, tableVersion: number): string {
  return `${tableId}\u0000${String(tableVersion)}`;
}

/** The digest each supplied declaration binds, keyed by the table and version it describes. */
export function suppliedDigestsOf(
  datasets: readonly CompiledDatasetDeclaration[],
): ReadonlyMap<string, string> {
  const digests = new Map<string, string>();
  for (const dataset of datasets) {
    const key = pinKey(dataset.tableId, dataset.tableVersion);
    // The first declaration wins, as the version set does: one supplied declaration per version
    // is the installation contract, and a duplicate is reported there rather than here.
    if (!digests.has(key)) digests.set(key, dataset.sha256);
  }
  return digests;
}

/** A pin the artifact wanted to state but had no digest to bind it with. */
export interface DatasetPinGap {
  /** The authored position, so the diagnostic points at the entry an author can fix. */
  readonly index: number;
  readonly tableId: string;
  readonly tableVersion: number;
}

/**
 * The dataset pins a compiled artifact carries: only the tables some expression in that artifact
 * can read.
 *
 * A pin is a promise that the host must hold that table, so a pin nothing can reach asks every
 * device to carry bytes no evaluation can use. A server artifact keeps every table one of its
 * rules reads; a client artifact narrows that further to the tables a client-tier rule reads,
 * because every server-tier rule became a deferred stub. A declared field's own expressions are
 * device-side in both tiers, so their tables are kept either way. The digest comes from the
 * supplied compiled declaration: the artifact binds the table's canonical bytes, not only its
 * version (`DATA-4.1.6`). A kept pin with no supplied declaration is returned as a gap rather
 * than silently dropped, so the author is told which table to pass.
 */
export function artifactDatasetPins(
  document: Record<string, unknown>,
  rules: readonly CompiledRule[],
  fields: readonly CompiledField[],
  target: Tier,
  suppliedDigests: ReadonlyMap<string, string>,
): { readonly pins: readonly DatasetRef[]; readonly gaps: readonly DatasetPinGap[] } {
  const ruleTables = target === 'client' ? clientRulesReadTables(rules) : rulesReadTables(rules);
  const readable = new Set<string>([...ruleTables, ...fieldTables(fields)]);
  const pins: DatasetRef[] = [];
  const gaps: DatasetPinGap[] = [];
  listAt(document, 'datasets').forEach((ref, index) => {
    if (!isRecord(ref)) return;
    const tableId = textAt(ref, 'tableId');
    const tableVersion = ref['tableVersion'];
    if (
      tableId === undefined ||
      typeof tableVersion !== 'number' ||
      !Number.isSafeInteger(tableVersion)
    ) {
      return;
    }
    if (!readable.has(tableId)) return;
    const sha256 = suppliedDigests.get(pinKey(tableId, tableVersion));
    if (sha256 === undefined) {
      gaps.push({ index, tableId, tableVersion });
      return;
    }
    pins.push({ tableId, tableVersion, sha256 });
  });
  return { pins, gaps };
}
