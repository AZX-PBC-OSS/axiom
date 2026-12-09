import {
  classifyArtifactDiff,
  compile,
  mergeRevisionMigrations,
  revisionRequirements,
} from '@azx-pbc/axiom-compiler';
import type { RevisionMigration, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  artifactBehaviour,
  compareCodePoints,
  ruleTargets,
  unresolvedUpcasters,
} from '@azx-pbc/axiom-runtime';
import type { ArtifactDiff, CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import type {
  ArtifactBehaviour,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  SchemaCatalogue,
  Upcasters,
} from '@azx-pbc/axiom-runtime';
import { serializeDocument } from '../schema/document.js';
import type { AuthoringDocument } from '../schema/document.js';
import type { DatasetInput } from '../schema/dataset-input.js';
import { withDatasetDeclarations } from '../schema/dataset-input.js';

/**
 * What publishing a draft would mean against the revision a host already published.
 *
 * The authoring store can say what a document declares; only a diff against the published
 * revision can say whether publishing it is a presentation-only edit, a behaviour change a version
 * bump carries, or a revision that recorded values cannot move to without something the revision
 * does not itself contain (`spec/semantics/evolution-v1.md` `EVOL-1.1.1`–`EVOL-3.1.3`).
 *
 * The classification is not a second opinion about behaviour. A compiled draft and the published
 * artifact are compared by `classifyArtifactDiff`, and the hashes the answer rests on are
 * `artifactBehaviour`'s — the identity an evaluation report pins and the publish gate binds its
 * evidence to — so this answer and `verifyPublishReadiness()` cannot disagree about whether a
 * revision moved.
 */

/**
 * What a revision requires before it may publish.
 *
 * - `none`: the behaviour identity is unchanged, so layout and copy alone moved
 *   (`EVOL-1.1.1` permits publishing those without a version bump).
 * - `additive`: behaviour moved, the edition advanced, every published declaration is kept, and
 *   the revision asks nothing of the values recorded under the published one, so a new edition is
 *   all it is.
 * - `requires-migration`: the revision is lawful but not yet migratable — `migrations` names what
 *   recorded values need before it publishes.
 *
 * A revision that drops a published declaration, or gives a deprecated one a new rule, is refused
 * instead: neither is something a migration can repair.
 */
export type RevisionVerdict = 'none' | 'additive' | 'requires-migration';

/** The revision difference a host reads before it publishes a draft. */
export interface PublishedDiff extends ArtifactDiff {
  /** What the revision requires. A host publishes on `none` and `additive` only. */
  readonly verdict: RevisionVerdict;
  /**
   * What the revision asks of the values recorded under the published one, one entry per kind,
   * unioned over every edition the transition passes through. Empty unless `verdict` is
   * `requires-migration`.
   */
  readonly migrations: readonly RevisionMigration[];
  readonly publishedVersion: number;
  readonly draftVersion: number;
  /** The published artifact's behaviour identity, `artifactBehaviour()`. */
  readonly publishedBehaviorHash: string;
  /** The identity the draft would publish with. */
  readonly draftBehaviorHash: string;
}

/** Why a draft is not a revision the host may publish. */
export type RevisionRefusal =
  /** The draft does not compile, so it has no behaviour identity to compare. */
  | { readonly kind: 'draft_not_compiling'; readonly diagnostics: readonly SchemaDiagnostic[] }
  /** The two artifacts are revisions of different documents. */
  | {
      readonly kind: 'different_schema';
      readonly publishedSchemaId: string;
      readonly draftSchemaId: string;
    }
  /**
   * The draft drops a declaration the published revision states. `EVOL-3.1.2` forbids deleting a
   * `fieldId`: a retired field is marked `deprecated` and kept, because signatures, digests and
   * historical reports bind to the identifier. No catalogue entry makes the removal lawful — the
   * upcast refuses the recorded value of a declaration one of the two versions does not name
   * (`EVOL-2.1.7`) — so this is not a migration the host can supply.
   */
  | {
      readonly kind: 'removal_forbidden';
      /** Every published declaration the draft no longer states, in code-point order. */
      readonly removedFields: readonly string[];
    }
  /** A rule a deprecated field newly acquires, forbidden by `EVOL-3.1.3`. */
  | {
      readonly kind: 'deprecated_field_rule';
      /** Every newly acquired rule/deprecated target pair, in rule then field code-point order. */
      readonly violations: readonly { readonly ruleId: string; readonly fieldId: string }[];
    }
  /**
   * A declaration the draft keeps changes which array scope holds its value — out of an array into
   * the record root, or between arrays. `EVOL-2.1.6` carries a value row for row and a row is never
   * an upcaster key, so the recorded values have no pairing and no transform repairs the structure:
   * the host re-establishes where the value belongs, or retires the declaration by deprecating it
   * and adding one that fits.
   */
  | {
      readonly kind: 'row_scope_unpairable';
      /** Every declaration whose row scope the draft changes, in code-point order. */
      readonly fieldIds: readonly string[];
    }
  /** A transform names no value-bearing declaration on both sides of its hop (`EVOL-2.1.7`). */
  | {
      readonly kind: 'upcaster_unresolved';
      /** Every unresolved transform id, in code-point order. */
      readonly fieldIds: readonly string[];
    }
  /**
   * Behaviour moved without the edition advancing — it stayed at the published version or went
   * backwards — which `EVOL-1.1.1` forbids: a device that resolves the published version would
   * evaluate a different form under the same pin, and no retained version resolves backwards.
   */
  | {
      readonly kind: 'version_not_advanced';
      readonly publishedVersion: number;
      readonly draftVersion: number;
    }
  /**
   * The draft skips an edition whose artifact the caller did not supply, so no hop between the two
   * can be read. `EVOL-2.1.2` transforms one edition at a time and `EVOL-2.1.7` refuses a version
   * the catalogue does not hold, so a transition through an unretained edition is one recorded
   * values have no path across.
   */
  | {
      readonly kind: 'version_not_retained';
      readonly from: number;
      readonly to: number;
      /** The first edition the walk needed and the caller did not supply. */
      readonly missingVersion: number;
    };

/** A revision diff, or the reason the draft cannot publish against the published revision. */
export type PublishedDiffResult =
  | { readonly kind: 'diff'; readonly diff: PublishedDiff }
  | { readonly kind: 'refused'; readonly refusal: RevisionRefusal };

/** What the caller supplies that is not in the draft. */
export interface DiffAgainstPublishedOptions {
  /**
   * The compiled declarations of tables the draft's expressions read. A `datasetRef` pins a
   * table's id and version but does not carry its columns or kind, so strict compilation needs
   * the same declarations the host supplied when it compiled the published artifact.
   */
  readonly datasets?: readonly CompiledDatasetDeclaration[] | undefined;
  /**
   * The authored tables the host holds, or the dataset stores editing them. The job the `datasets`
   * option does for a caller that already compiled its tables; only the draft's pinned tables are
   * compiled. Either way an expression that reads an undeclared table is the compiler's refusal,
   * naming it.
   */
  readonly tables?: readonly DatasetInput[] | undefined;
  /**
   * The artifacts the host retains for the editions the draft skips.
   *
   * A consecutive edition needs none: the two artifacts the call already holds are its one hop. A
   * draft that skips editions is judged hop by hop, because each hop states its own requirements
   * and `EVOL-2.1.7` refuses a transition through a version nobody retains — which is why a
   * skipped edition the catalogue does not hold is refused rather than assumed to be an identity.
   */
  readonly catalogue?: SchemaCatalogue | undefined;
  /**
   * The transforms the host publishes, keyed by the version each hop starts at and then by
   * `fieldId` (`EVOL-2.1.5`).
   *
   * A transform states what a recorded value becomes, so the hop it belongs to stops requiring an
   * upcaster or a code mapping for that field and the revision can publish. Omitting the map states
   * that the host has written no transform, which is why every requirement the declarations state
   * is then outstanding. It discharges nothing else: row identity, archived context and the
   * measurement basis are not values an upcast sees.
   */
  readonly upcasters?: Upcasters | undefined;
  /**
   * The artifact classifier, so a caller that already knows what moved can supply it and a test
   * can prove the invariant below. Defaults to `classifyArtifactDiff`. A supplied classifier is
   * trusted for the declaration sets it reports; the behaviour answer it states is checked
   * against `artifactBehaviour`, because that is the one fact with a second derivation. The
   * identities this call derived are handed to the classifier rather than derived again.
   */
  readonly classify?:
    | ((
        published: CompiledSchema,
        draft: CompiledSchema,
        behaviours: { readonly published: ArtifactBehaviour; readonly draft: ArtifactBehaviour },
      ) => ArtifactDiff)
    | undefined;
}

/** Every declaration marked deprecated, including members nested in records and arrays. */
function deprecatedFieldIds(fields: readonly CompiledField[]): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      if (member.annotations?.['deprecated'] === true) ids.add(member.fieldId);
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  return ids;
}

/** Every declaration a rule decides, including the member an item rule addresses. */
function ruledFieldIds(rule: CompiledRule): ReadonlySet<string> {
  // An item rule's `fieldId` is its array; `targetFieldId` is the member it constrains or writes.
  const targets = new Set(ruleTargets(rule));
  if (rule.targetFieldId !== undefined) targets.add(rule.targetFieldId);
  return targets;
}

/** Every rule/target pair that gives a deprecated declaration a rule it did not previously have. */
function newRulesOnDeprecatedFields(
  published: CompiledSchema,
  draft: CompiledSchema,
): readonly { readonly ruleId: string; readonly fieldId: string }[] {
  const publishedRules = new Map((published.rules ?? []).map((rule) => [rule.ruleId, rule]));
  const deprecated = deprecatedFieldIds(draft.fields);
  const violations: { readonly ruleId: string; readonly fieldId: string }[] = [];
  for (const rule of draft.rules ?? []) {
    const prior = publishedRules.get(rule.ruleId);
    const priorTargets = prior === undefined ? undefined : ruledFieldIds(prior);
    for (const fieldId of ruledFieldIds(rule)) {
      if (deprecated.has(fieldId) && priorTargets?.has(fieldId) !== true) {
        violations.push({ ruleId: rule.ruleId, fieldId });
      }
    }
  }
  return violations.sort(
    (left, right) =>
      compareCodePoints(left.ruleId, right.ruleId) ||
      compareCodePoints(left.fieldId, right.fieldId),
  );
}

/** One edition's move: the declarations values are read under, and the ones they are carried to. */
interface EditionHop {
  readonly from: CompiledSchema;
  readonly to: CompiledSchema;
}

/** The editions a transition passes through, or the first one the caller did not supply. */
type EditionWalk =
  | { readonly kind: 'walked'; readonly hops: readonly EditionHop[] }
  | { readonly kind: 'missing'; readonly missingVersion: number };

/**
 * Every hop from the published edition to the draft's, one edition at a time.
 *
 * The endpoints are the artifacts the call holds; a skipped edition's artifact is the host's, so
 * the catalogue supplies it. A hop the walk cannot read is reported rather than skipped: treating
 * an unretained edition as an identity would answer for a path the upcast refuses to take.
 */
function editionHops(
  published: CompiledSchema,
  draft: CompiledSchema,
  catalogue: SchemaCatalogue | undefined,
): EditionWalk {
  const first = published.schemaVersion;
  const last = draft.schemaVersion;
  const hops: EditionHop[] = [];
  for (let version = first; version < last; version += 1) {
    const from = version === first ? published : catalogue?.get(version);
    const to = version + 1 === last ? draft : catalogue?.get(version + 1);
    if (from === undefined) return { kind: 'missing', missingVersion: version };
    if (to === undefined) return { kind: 'missing', missingVersion: version + 1 };
    hops.push({ from, to });
  }
  return { kind: 'walked', hops };
}

/**
 * Diff a draft against the revision a host published.
 *
 * The draft is compiled strictly, because the publication it is compared against carries no
 * diagnostics and a draft that does not compile has no behaviour to compare. The comparison then
 * applies the revision contract: presentation-only edits need nothing, a behaviour change needs
 * the edition to advance, and the transition is read one edition at a time so a skipped edition's
 * own requirements and refusals are not lost. A declaration the draft drops, and a rule newly
 * acquired by a deprecated declaration, are refused because no migration repairs either.
 *
 * A classifier that calls a revision presentation-only while `artifactBehaviour` moved — or
 * reports a move the hashes do not show — is a violated invariant, not a diff, so it throws
 * rather than returning a flag a caller could choose to print.
 */
export function diffAgainstPublished(
  published: CompiledSchema,
  draft: AuthoringDocument,
  options: DiffAgainstPublishedOptions = {},
): PublishedDiffResult {
  const resolved = withDatasetDeclarations(draft, options.datasets, options.tables);
  if (!resolved.ok) {
    return {
      kind: 'refused',
      refusal: { kind: 'draft_not_compiling', diagnostics: [resolved.diagnostic] },
    };
  }
  const compiled = compile(
    serializeDocument(draft),
    resolved.declarations.length === 0 ? {} : { datasets: resolved.declarations },
  );
  if (!compiled.ok) {
    return {
      kind: 'refused',
      refusal: { kind: 'draft_not_compiling', diagnostics: compiled.diagnostics },
    };
  }
  return diffAgainstCompiled(published, compiled.schema, options);
}

/** The options a diff of an already-compiled draft reads; the dataset inputs have done their work. */
export type DiffAgainstCompiledOptions = Omit<DiffAgainstPublishedOptions, 'datasets' | 'tables'>;

/**
 * Diff an already-compiled draft against the published revision.
 *
 * The compile is the expensive half and the caller often already holds its artifact — a build, a
 * publish panel, a review — so this is the entry that lets one compile serve the build and the
 * diff. `draft` must be the artifact compiled from the document being compared; the diff reads
 * only the artifact and the published revision, so it cannot detect a mismatch.
 */
export function diffAgainstCompiled(
  published: CompiledSchema,
  draft: CompiledSchema,
  options: DiffAgainstCompiledOptions = {},
): PublishedDiffResult {
  const next = draft;
  if (next.schemaId !== published.schemaId) {
    return {
      kind: 'refused',
      refusal: {
        kind: 'different_schema',
        publishedSchemaId: published.schemaId,
        draftSchemaId: next.schemaId,
      },
    };
  }
  const classify = options.classify ?? classifyArtifactDiff;
  // One derivation per side: the classifier's answer and the hashes this result states are the
  // same two identities, so neither side is hashed a second time.
  const publishedBehaviour = artifactBehaviour(published);
  const draftBehaviour = artifactBehaviour(next);
  const change = classify(published, next, {
    published: publishedBehaviour,
    draft: draftBehaviour,
  });
  const publishedBehaviorHash = publishedBehaviour.behaviorHash;
  const draftBehaviorHash = draftBehaviour.behaviorHash;
  const behaviorChanged = publishedBehaviorHash !== draftBehaviorHash;
  if (change.behaviorChanged !== behaviorChanged) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `\`${published.schemaId}\` behaviour ${behaviorChanged ? 'moved' : 'did not move'} from ${publishedBehaviorHash} to ${draftBehaviorHash}, but the classifier reported behaviorChanged: ${String(change.behaviorChanged)}`,
    );
  }
  const publishedVersion = published.schemaVersion;
  const draftVersion = next.schemaVersion;
  if (!behaviorChanged) {
    return {
      kind: 'diff',
      diff: {
        ...change,
        verdict: 'none',
        // Empty by construction, not by omission: every member a requirement or a refusal is read
        // from — a value domain, an option domain, a `rowKey`, the array containers that locate a
        // value, a context root, a dataset pin — is part of the behaviour identity, so an unchanged
        // identity cannot hide one.
        migrations: [],
        publishedVersion,
        draftVersion,
        publishedBehaviorHash,
        draftBehaviorHash,
      },
    };
  }
  if (draftVersion <= publishedVersion) {
    return {
      kind: 'refused',
      refusal: { kind: 'version_not_advanced', publishedVersion, draftVersion },
    };
  }
  const walk = editionHops(published, next, options.catalogue);
  if (walk.kind === 'missing') {
    return {
      kind: 'refused',
      refusal: {
        kind: 'version_not_retained',
        from: publishedVersion,
        to: draftVersion,
        missingVersion: walk.missingVersion,
      },
    };
  }
  const requirements = walk.hops.map((hop) =>
    revisionRequirements(hop.from, hop.to, options.upcasters?.get(hop.from.schemaVersion)),
  );
  // The refusal covers every hop, so a declaration dropped at an edition the draft passes through
  // is refused even when the endpoints both declare it; for a consecutive edition this is the
  // same set the classifier reports as `removedFields`.
  const removedFields = [
    ...new Set(requirements.flatMap((requirement) => requirement.removedFields)),
  ].sort(compareCodePoints);
  // `EVOL-3.1.2`: a published declaration may be deprecated, never deleted. The target refuses the
  // recorded value of a declaration it does not name (`relocateRecord` → `field_unresolved`), so
  // no catalogue entry can carry a value across a removal. Refusing here keeps this answer and the
  // runtime from disagreeing about whether the transition is survivable.
  if (removedFields.length > 0) {
    return { kind: 'refused', refusal: { kind: 'removal_forbidden', removedFields } };
  }
  const rowsUnpaired = [
    ...new Set(requirements.flatMap((requirement) => requirement.rowsUnpaired)),
  ].sort(compareCodePoints);
  if (rowsUnpaired.length > 0) {
    return { kind: 'refused', refusal: { kind: 'row_scope_unpairable', fieldIds: rowsUnpaired } };
  }
  const unresolved = [
    ...new Set(
      walk.hops.flatMap((hop) =>
        unresolvedUpcasters(hop.from, hop.to, options.upcasters?.get(hop.from.schemaVersion)),
      ),
    ),
  ].sort(compareCodePoints);
  if (unresolved.length > 0) {
    return { kind: 'refused', refusal: { kind: 'upcaster_unresolved', fieldIds: unresolved } };
  }
  // Acquisition belongs to a hop, not just the endpoints: a deprecated field that loses a rule in
  // a retained edition cannot re-acquire it in a later one merely because the endpoints match.
  const deprecatedViolations = walk.hops
    .flatMap((hop) => newRulesOnDeprecatedFields(hop.from, hop.to))
    .sort(
      (left, right) =>
        compareCodePoints(left.ruleId, right.ruleId) ||
        compareCodePoints(left.fieldId, right.fieldId),
    )
    .filter((violation, index, all) => {
      const previous = all[index - 1];
      return (
        previous === undefined ||
        previous.ruleId !== violation.ruleId ||
        previous.fieldId !== violation.fieldId
      );
    });
  if (deprecatedViolations.length > 0) {
    return {
      kind: 'refused',
      refusal: { kind: 'deprecated_field_rule', violations: deprecatedViolations },
    };
  }
  const migrations = mergeRevisionMigrations(
    requirements.flatMap((requirement) => requirement.migrations),
  );
  return {
    kind: 'diff',
    diff: {
      ...change,
      verdict: migrations.length === 0 ? 'additive' : 'requires-migration',
      migrations,
      publishedVersion,
      draftVersion,
      publishedBehaviorHash,
      draftBehaviorHash,
    },
  };
}
