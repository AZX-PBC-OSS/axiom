import { gateItemReads, inspectDeps } from '../../graph/index.js';
import { ruleReadDetails } from '../../graph/read-walk.js';
import type { ReadRef } from '../../graph/index.js';
import { pinLookup } from '../../lookup/pass.js';
import type {
  CompiledField,
  CompiledRule,
  GateItemDeclaration,
  LookupPort,
  OnHidePolicy,
} from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { indexContextRoots, indexFields } from '../reader.js';
import type { ContextRootDeclaration } from '../reader.js';
import { freezeTree } from '../seal.js';
import { ruleSignatureRefusals } from '../signature-coverage.js';
import { artifactVisibility } from '../visibility.js';
import type { VisibilityIndex } from '../visibility.js';
import { behaviourOf, ruleHashesOf } from './behaviour.js';

/**
 * Everything an evaluation needs that depends only on the compiled artifact: its hashes,
 * the fields each rule reads, the field-path index and the declared context roots.
 *
 * None of it changes between records, and hashing a rule means a defensive walk plus
 * SHA-256, so deriving it per record made the artifact the dominant cost of an
 * evaluation. A compiled artifact is immutable once parsed — the same contract the
 * evaluator already assumes — so the identity of the object is a safe cache key.
 */
export interface PreparedSchema {
  readonly behaviorHash: string;
  readonly ruleHashes: ReadonlyMap<CompiledRule, string>;
  readonly ruleFields: ReadonlyMap<CompiledRule, readonly ReadRef[]>;
  /** The declarations each rule reads as values, not merely as ancestors of a member path. */
  readonly ruleQuotedFields: ReadonlyMap<CompiledRule, ReadonlySet<string>>;
  readonly gateItemFields: ReadonlyMap<GateItemDeclaration, readonly ReadRef[]>;
  readonly fieldsByPath: ReadonlyMap<string, CompiledField>;
  readonly fieldById: ReadonlyMap<string, CompiledField>;
  readonly contextRoots: ReadonlyMap<string, ContextRootDeclaration>;
  readonly ruleById: ReadonlyMap<string, CompiledRule>;
  /**
   * The `visible` rules that can hide each field, container cascade included,
   *
   */
  readonly visibility: VisibilityIndex;
  /**
   * The fields whose captured value is withheld from the report when a `visible` rule hides
   * them: the declaration's own `exclude`, or the document's when it states none, and a
   * `visible` rule that can reach it. A read of one of these can put a hidden value into a
   * message parameter or a lookup key, so it is the set the reader taints.
   */
  readonly withholdable: ReadonlySet<string>;
  /**
   * The rules whose signature verification the runtime refuses, with the cause. The compiler
   * checks the same shape; a hand-built artifact reaches the evaluator without that check.
   */
  readonly signatureRefusals: ReadonlyMap<CompiledRule, string>;
  /** Every field a `compute` or `defaultCompute` rule owns. */
  readonly writerIds: ReadonlySet<string>;
  /**
   * The writers in the order their values must be produced, or `undefined` when the artifact's
   * graph has no order at all (a cycle or a second writer for one field). A hand-built artifact
   * can reach the evaluator without the compiler's refusal, so its writers fail closed instead
   * of resolving in an arbitrary order.
   */
  readonly computedOrder: readonly CompiledRule[] | undefined;
}

/**
 * The declared fields by `fieldId`. An identifier the compiler makes unique can be repeated in
 * a hand-built artifact; the last declaration wins for a policy lookup because the reader
 * already refuses a reference two declarations answer differently.
 */
function fieldsById(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const byId = new Map<string, CompiledField>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      byId.set(member.fieldId, member);
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  return byId;
}

/**
 * The fields a report must not quote when a `visible` rule hides them: the declaration's own
 * `exclude`, the document's `exclude` when the field states none, and a `visible` rule that can
 * reach the field. A field no rule can hide is never withheld, so a `visible` check is never
 * asked about it.
 */
function withholdableFields(
  fields: readonly CompiledField[],
  document: OnHidePolicy,
  visibility: VisibilityIndex,
): ReadonlySet<string> {
  const candidates = new Set<string>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      const policy = member.onHide ?? document;
      if (policy === 'exclude' && visibility.byField.has(member.fieldId)) {
        candidates.add(member.fieldId);
      }
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  return candidates;
}

const PREPARED_SCHEMAS: WeakMap<CompiledSchema, PreparedSchema> = new WeakMap();

/** The artifact-derived index one evaluation reads, built once per compiled schema. */
export function prepareSchema(compiled: CompiledSchema): PreparedSchema {
  const cached = PREPARED_SCHEMAS.get(compiled);
  if (cached !== undefined) return cached;
  // The caches key on the artifact's identity, so the artifact is frozen before anything is
  // keyed by it: a later write fails instead of leaving a `behaviorHash` that describes a
  // rule set the caller has since changed. The compiler already calls `inspectDeps`, which
  // freezes at the emission boundary; this covers an artifact built by hand.
  freezeTree(compiled);
  const fieldsByPath = indexFields(compiled.fields);
  const contextRoots = indexContextRoots(compiled.context?.roots);
  const visibility = artifactVisibility(compiled);

  const rules = compiled.rules ?? [];
  const ruleHashes = ruleHashesOf(compiled);
  const ruleById = new Map(rules.map((rule) => [rule.ruleId, rule]));
  const ruleFields = new Map<CompiledRule, readonly ReadRef[]>();
  const ruleQuotedFields = new Map<CompiledRule, ReadonlySet<string>>();
  const gateItemFields = new Map<GateItemDeclaration, readonly ReadRef[]>();
  for (const rule of rules) {
    const details = ruleReadDetails(compiled, rule);
    ruleFields.set(rule, details.reads);
    ruleQuotedFields.set(rule, details.quotedFields);
    for (const item of rule.gate?.items ?? []) {
      gateItemFields.set(item, gateItemReads(compiled, rule, item));
    }
  }
  const prepared: PreparedSchema = {
    behaviorHash: behaviourOf(compiled, ruleHashes).behaviorHash,
    ruleHashes,
    ruleFields,
    ruleQuotedFields,
    gateItemFields,
    fieldsByPath,
    fieldById: fieldsById(compiled.fields),
    contextRoots,
    ruleById,
    visibility,
    withholdable: withholdableFields(compiled.fields, compiled.onHide ?? 'preserve', visibility),
    signatureRefusals: ruleSignatureRefusals(rules, compiled.fields),
    writerIds: new Set(
      rules.flatMap((rule) => {
        if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') return [];
        if (rule.fieldId === undefined) return [];
        // An item-scope writer owns the row member it writes; `fieldId` names the array it
        // addresses, which no single write replaces.
        return [rule.scope === 'item' ? (rule.targetFieldId ?? rule.fieldId) : rule.fieldId];
      }),
    ),
    computedOrder: computedWriterOrder(compiled, ruleById),
  };
  PREPARED_SCHEMAS.set(compiled, prepared);
  return prepared;
}

/**
 * The writers in dependency order. The derived graph is the one place that decides the order,
 * so the evaluator and a reactive engine cannot disagree about which value is produced first.
 *
 * An artifact the graph refuses has no order to follow: a cycle or a duplicate writer would
 * make the answer depend on where the walk started, so the evaluator reports those writers
 * undetermined rather than choosing one.
 */
function computedWriterOrder(
  compiled: CompiledSchema,
  ruleById: ReadonlyMap<string, CompiledRule>,
): readonly CompiledRule[] | undefined {
  const inspection = inspectDeps(compiled, { selfReads: 'base-value' });
  if (!inspection.ok) return undefined;
  const order: CompiledRule[] = [];
  for (const entry of inspection.report.computed) {
    const rule = ruleById.get(entry.ruleId);
    if (rule !== undefined) order.push(rule);
  }
  return order;
}

/**
 * The host store with this artifact's version and digest pins applied.
 *
 * A schema declares the table versions it was compiled against; a store serving another
 * version of one is answering from data the artifact was never checked with, so resolution
 * goes `STALE` rather than falling back. When the store can state the digest of the version it
 * holds, the document's canonical digest is compared with the pin as the two are paired, and a
 * same-version republished table is refused there rather than resolved under an honest-looking
 * report.
 */
export function pinnedLookup(
  compiled: CompiledSchema,
  port: LookupPort | undefined,
): LookupPort | undefined {
  const datasets = compiled.datasets ?? [];
  if (port === undefined || datasets.length === 0) return port;
  return pinLookup(port, datasets);
}
