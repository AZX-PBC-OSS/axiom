import { SHA256_HEX_PATTERN, isCompositionReport, isRecord, isTier } from '@azx-pbc/axiom-runtime';
import type { Tier } from '@azx-pbc/axiom-runtime';
import type { SchemaDiagnostic } from '../schema/diagnostic.js';
import { validateCompiledDocument } from '../schema/validate.js';
import { isUnknownArray } from '../document-read.js';

/**
 * One root member the compiled artifact states that the authored document contract does not.
 *
 * The closed metaschema is the document contract: it admits no member a compile invented, so
 * an artifact-only fact has to be named here, with the reason it cannot be authored, and the
 * artifact check has to read this list rather than exempting the member somewhere else.
 */
export interface ArtifactOnlyMember {
  /** The root member name, exactly as the artifact spells it. */
  readonly member: string;
  /** Why the closed document contract cannot state it, and the artifact must. */
  readonly reason: string;
  /** Whether a present value is one the artifact contract admits. */
  readonly admits: (value: unknown) => boolean;
  /**
   * Whether every artifact must state the member.
   *
   * `target` is always present because the compile always knows its tier; `composition` is
   * present only when an overlay was applied, so a single-document artifact keeps the bytes it
   * had before overlays existed.
   */
  readonly required: boolean;
}

/** Whether `value` is a tier the artifact contract admits, as the one runtime vocabulary states it. */
function isTierValue(value: unknown): value is Tier {
  return typeof value === 'string' && isTier(value);
}

/**
 * Every root member the compiled artifact states outside the closed document contract.
 *
 * `target` and `composition` are the entries today: a compile option selects the tier, and a
 * layered compile states the base and overlay editions, so an authored document can spell
 * neither (the metaschema closes the root), while the artifact states the facts the compile
 * knows. `target` is always present; `composition` only after an overlay was applied. The
 * artifact's other invented member is nested — `datasets[].sha256` — and is handled by
 * `compiledDatasets` below, because this list describes root members. A member added to
 * `CompiledSchema` but not to the metaschema belongs in one of the two places; the alignment
 * gate compares the root sets and fails until it is.
 */
export const ARTIFACT_ONLY_MEMBERS: readonly ArtifactOnlyMember[] = [
  {
    member: 'target',
    reason:
      'the tier is a compile option, so the closed document contract admits no authored `target`; the artifact states the tier it was built for',
    admits: isTierValue,
    required: true,
  },
  {
    member: 'composition',
    reason:
      'the base edition and the overlay editions are a compile-time composition, so the closed document contract admits no authored `composition`; the artifact states the configuration that produced it',
    admits: isCompositionReport,
    required: false,
  },
];

/** The artifact-only member names, in the order the contract states them. */
export function artifactOnlyMemberNames(): readonly string[] {
  return ARTIFACT_ONLY_MEMBERS.map((entry) => entry.member);
}

/**
 * The dataset pins as the closed document contract sees them, and the diagnostics for the one
 * nested artifact-only member the contract cannot state.
 *
 * A `datasetRef` is closed to `tableId` and `tableVersion` in the authored document, because an
 * author names a table and the version they compiled against; the bytes that version resolves to
 * are a fact of the build, not of the draft. The compiled artifact therefore adds `sha256` to
 * each ref (`DATA-4.1.6`), and this projection holds that member to its own shape before the
 * closed check runs over the rest. The member is stripped rather than exempted, so the metaschema
 * still refuses every other invented member at every depth.
 */
function compiledDatasets(value: unknown): {
  readonly value: unknown;
  readonly diagnostics: readonly SchemaDiagnostic[];
} {
  if (!isUnknownArray(value)) return { value, diagnostics: [] };
  const diagnostics: SchemaDiagnostic[] = [];
  const stripped = value.map((entry, index) => {
    if (!isRecord(entry)) return entry;
    const sha256 = entry['sha256'];
    if (typeof sha256 !== 'string' || !SHA256_HEX_PATTERN.test(sha256)) {
      diagnostics.push({
        code: 'SCHEMA_INVALID',
        path: `$.datasets[${String(index)}].sha256`,
        detail: `the compiled artifact pins table \`${String(entry['tableId'])}\` without the lowercase hexadecimal SHA-256 of the document it pins; the pin would bind a version name rather than the table's bytes`,
      });
    }
    const document: Record<string, unknown> = {};
    for (const [member, memberValue] of Object.entries(entry)) {
      if (member !== 'sha256') document[member] = memberValue;
    }
    return document;
  });
  return { value: stripped, diagnostics };
}

/**
 * The artifact-only target, narrowed from the composed tree the check has already admitted.
 * A value outside the two tiers is a compiler defect, not an author's mistake.
 */
export function compiledTargetOf(value: unknown): Tier {
  if (!isTierValue(value)) {
    throw new Error('the compiled artifact carries a target outside the two tiers');
  }
  return value;
}

/**
 * Validates the composed artifact: the closed metaschema over every member it owns, plus
 * exactly the artifact-only members this module names.
 *
 * The compiler assembles an artifact with `target` already present, so this is the gate the
 * emitted form passes. The metaschema never sees an artifact-only member, and an artifact-only
 * member is never accepted by accident: a member in neither place is refused by the metaschema's
 * closed root, while a malformed artifact-only member — or a required one that is missing — is
 * refused here. `composition` is optional because a single-document compile applies no overlay.
 */
export function validateCompiledArtifact(artifact: unknown): readonly SchemaDiagnostic[] {
  if (!isRecord(artifact)) return validateCompiledDocument(artifact);
  const document: Record<string, unknown> = {};
  const diagnostics: SchemaDiagnostic[] = [];
  for (const [member, value] of Object.entries(artifact)) {
    const artifactOnly = ARTIFACT_ONLY_MEMBERS.find((entry) => entry.member === member);
    if (artifactOnly === undefined) {
      if (member === 'datasets') {
        const datasets = compiledDatasets(value);
        document[member] = datasets.value;
        diagnostics.push(...datasets.diagnostics);
        continue;
      }
      document[member] = value;
      continue;
    }
    if (!artifactOnly.admits(value)) {
      diagnostics.push({
        code: 'SCHEMA_INVALID',
        path: `$.${member}`,
        detail: `the compiled artifact carries \`${member}\`, which is outside the values its contract admits`,
      });
    }
  }
  for (const entry of ARTIFACT_ONLY_MEMBERS) {
    if (Object.hasOwn(artifact, entry.member)) continue;
    if (!entry.required) continue;
    diagnostics.push({
      code: 'SCHEMA_INVALID',
      path: `$.${entry.member}`,
      detail: `the compiled artifact is missing \`${entry.member}\`: ${entry.reason}`,
    });
  }
  return [...diagnostics, ...validateCompiledDocument(document)];
}
