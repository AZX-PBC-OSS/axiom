import {
  AxiomError,
  artifactBehaviour,
  canonicalizeRestricted,
  compareCodePoints,
  isArtifactBehaviourOf,
} from '@azx-pbc/axiom-runtime';
import type { ArtifactBehaviour, CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { fieldsById } from '../compile/declarations.js';

/**
 * What moved between two revisions of one compiled artifact.
 *
 * The classification names identities, never positions: a rule by `ruleId`, a field by the
 * `fieldId` that outlives its path, and behaviour by the artifact's own commitment. That is what
 * lets a revision review answer "did anything a decision depends on move?" without reading two
 * documents side by side, and lets the CLI and an authoring host give one answer.
 *
 * `behaviorChanged` is derived from `artifactBehaviour`, the same identity an evaluation report
 * pins and the publish gate binds its evidence to, so no caller can answer the question with a
 * second derivation that disagrees. `testCases`, `layout`, `messages` and `titleKey` are
 * presentation to that identity (`RULES-5.1.2`), so a revision that moves only those changes
 * nothing here.
 */
export interface ArtifactDiff {
  /** Whether the artifact's behaviour commitment moved: `artifactBehaviour(…) !== …`. */
  readonly behaviorChanged: boolean;
  /**
   * Whether any rule was added, removed or changed, as opposed to the version alone.
   *
   * A version is part of the behaviour identity, so a bump with no other edit also moves
   * `behaviorChanged`; this member is what tells that apart from a rule that moved.
   */
  readonly ruleChanged: boolean;
  readonly addedRules: readonly string[];
  readonly removedRules: readonly string[];
  readonly changedRules: readonly string[];
  readonly addedFields: readonly string[];
  readonly removedFields: readonly string[];
  readonly changedFields: readonly string[];
}

/**
 * Names in the canonical code-point order (`CANON-1.1.8`), so two runs over the same pair report
 * the same lists and the order does not depend on UTF-16's treatment of astral identifiers.
 */
function sorted(names: Iterable<string>): readonly string[] {
  return [...names].sort(compareCodePoints);
}

/**
 * Every declared field's own declaration as canonical text, keyed by the `fieldId` that names it.
 *
 * Nested members are visited separately, so a change below a field does not also mark every
 * ancestor as changed. The member list itself is left out for the same reason: `fieldsById`
 * already reports each member on its own.
 */
function fieldDeclarations(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const declarations = new Map<string, string>();
  for (const [fieldId, field] of fieldsById(fields)) {
    const declaration: Record<string, unknown> = { ...field };
    delete declaration['fields'];
    declarations.set(fieldId, canonicalizeRestricted(declaration));
  }
  return declarations;
}

/** The rules one artifact declares, keyed by `ruleId`, with the hash that states its meaning. */
function ruleHashes(behaviour: ArtifactBehaviour): ReadonlyMap<string, string> {
  return new Map(behaviour.rules.map((rule) => [rule.ruleId, rule.ruleHash]));
}

/** The names present in `after` and absent from `before`, in code-point order. */
function addedNames(
  before: ReadonlyMap<string, unknown>,
  after: ReadonlyMap<string, unknown>,
): readonly string[] {
  return sorted([...after.keys()].filter((name) => !before.has(name)));
}

/** The names present in `before` and absent from `after`, in code-point order. */
function removedNames(
  before: ReadonlyMap<string, unknown>,
  after: ReadonlyMap<string, unknown>,
): readonly string[] {
  return sorted([...before.keys()].filter((name) => !after.has(name)));
}

/** The names both maps carry whose own text differs, in code-point order. */
function changedNames(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): readonly string[] {
  return sorted(
    [...after.keys()].filter((name) => before.has(name) && before.get(name) !== after.get(name)),
  );
}

/**
 * Compares two revisions of one artifact: what its rules did, what its fields declare, and
 * whether its behaviour identity moved.
 *
 * Both arguments are compiled artifacts, so the comparison reads one representation of each
 * revision. A published artifact may therefore be classified against a draft compiled from
 * source without either side re-deriving what a rule or a field means.
 *
 * `behaviours` are the identities the caller already derived — one per side, in the same order —
 * for the caller that also states them in an answer beside this one. Omitted, each side is
 * derived here, which re-hashes every rule of both artifacts. Supplied values must be the exact
 * immutable identities derived for these artifacts; a mismatch or edited copy throws.
 */
export function classifyArtifactDiff(
  published: CompiledSchema,
  draft: CompiledSchema,
  behaviours: { readonly published: ArtifactBehaviour; readonly draft: ArtifactBehaviour } = {
    published: artifactBehaviour(published),
    draft: artifactBehaviour(draft),
  },
): ArtifactDiff {
  const publishedBehaviour = behaviours.published;
  const draftBehaviour = behaviours.draft;
  if (!isArtifactBehaviourOf(published, publishedBehaviour)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'the published behaviour identity was not derived for the published artifact',
      published.schemaId,
    );
  }
  if (!isArtifactBehaviourOf(draft, draftBehaviour)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'the draft behaviour identity was not derived for the draft artifact',
      draft.schemaId,
    );
  }
  const publishedRules = ruleHashes(publishedBehaviour);
  const draftRules = ruleHashes(draftBehaviour);
  const publishedFields = fieldDeclarations(published.fields);
  const draftFields = fieldDeclarations(draft.fields);
  const addedRules = addedNames(publishedRules, draftRules);
  const removedRules = removedNames(publishedRules, draftRules);
  const changedRules = changedNames(publishedRules, draftRules);
  return {
    behaviorChanged: publishedBehaviour.behaviorHash !== draftBehaviour.behaviorHash,
    ruleChanged: addedRules.length + removedRules.length + changedRules.length > 0,
    addedRules,
    removedRules,
    changedRules,
    addedFields: addedNames(publishedFields, draftFields),
    removedFields: removedNames(publishedFields, draftFields),
    changedFields: changedNames(publishedFields, draftFields),
  };
}
