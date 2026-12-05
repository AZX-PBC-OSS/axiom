import { isRecord } from '@azx-pbc/axiom-runtime';
import { ingestJsonDocument } from '../ingest/document.js';
import type { IngestedDocument } from '../ingest/document.js';
import { localeDiagnostics, unresolvedMessageKeys } from './catalogue.js';
import { closedShapeErrors, isEmptyDraftFields } from './closed.js';
import { declarationDiagnostics, memberAdmissibilityDiagnostics } from './declarations.js';
import type { MemberAdmissibilityDiagnostic } from './declarations.js';
import { acceptInspection, distinctDiagnostics } from './diagnostic.js';
import type { Inspection, SchemaDiagnostic } from './diagnostic.js';
import { fieldDiagnostics } from './fields.js';
import { gateDiagnostics } from './gates.js';
import { metaschemaErrors, validatorDiagnostic } from './metaschema.js';
import { screenDiagnostics } from './screens.js';
import { testValueDiagnostics } from './test-values.js';

/**
 * The compiler's document checks: closed metaschema validation, plus the semantic rules
 * `spec/semantics/{model,context,rules}-v1.md` require the compiler to enforce where no
 * JSON Schema keyword can express them, because they relate one declaration to another.
 *
 * Nothing here touches Node, the filesystem or the clock, so the same code runs in a
 * browser preview, in `axiom-cli check`, and in a build step that compiles an artifact.
 *
 * This entry runs ingestion, the metaschema walk and the semantic passes; the diagnostic
 * shape is `schema/diagnostic`, the metaschema walk `schema/metaschema`, declaration
 * narrowing `schema/document`, and each semantic pass its own module beside this one.
 */

export type {
  Inspection,
  SchemaCheck,
  SchemaDiagnostic,
  SchemaDiagnosticCode,
} from './diagnostic.js';
export { declaredFields, documentContextRoot, documentField } from './document.js';

/**
 * What the caller's document *is*, where the closed-shape stage treats one reason differently.
 *
 * `'artifact'` is the compile's own reading, and the default: every closed-shape reason stops the
 * walk, because the semantic passes cannot read a tree the metaschema refused. `'draft'` is the
 * authoring store's: its opening state has no declarations, so the document-level `fields`
 * `minItems` reason (`isEmptyDraftFields`) is reported and the walk continues, and the author gets
 * the semantic verdict for what they wrote. Every other reason still stops the walk in both.
 *
 * The scope changes nothing else: ingestion runs the same, the passes are the same, and the
 * diagnostics carry the same paths and words.
 */
export type InspectionScope = 'artifact' | 'draft';

/**
 * The tree a refusal read, attached only to the reading that may still need to narrow it.
 *
 * The compile's own reading refuses a document it will not go on to compile, so it hands the tree
 * back to nobody; the draft reading is the authoring store's, which admits a refused draft as the
 * draft it is and must admit the exact tree this walk inspected rather than parse the text again.
 */
function walked(scope: InspectionScope, document: unknown): { readonly tree?: unknown } {
  return scope === 'draft' ? { tree: document } : {};
}

/**
 * Ingests and checks one JSON document. Ingestion runs first and refuses a duplicate member
 * name before any validator sees the tree: `JSON.parse` would keep the last member and silently
 * drop the conflict. YAML authors reach the same walk through `inspectYamlDocument` in
 * `validate-yaml.ts`.
 */
export function inspectSchemaDocument(
  source: string,
  scope: InspectionScope = 'artifact',
): Inspection {
  return inspectIngested(ingestJsonDocument(source), scope);
}

/**
 * The walk both front doors share once their reader has produced a plain value or the
 * diagnostics that refused it. Keeping it here lets `validate-yaml.ts` reach the same walk
 * without this module importing the YAML reader.
 */
export function inspectIngested(
  ingested: IngestedDocument,
  scope: InspectionScope = 'artifact',
): Inspection {
  if (!ingested.ok) {
    return {
      ok: false,
      diagnostics: ingested.diagnostics,
      // Ingestion stopped before the walk, so it answers for no closed-shape reason.
      closedShape: [],
    };
  }
  return inspectParsedDocument(ingested.value, scope);
}

/**
 * Runs the document checks over a tree that has already passed an ingestion boundary.
 *
 * This is the stage both front doors share: the curated member checks run before the metaschema
 * so the author gets the cause and the repair rather than the `allOf`/`not` clause that restates
 * it, and every semantic walker then relates one declaration to another. A caller that presents
 * a tree directly is responsible for the profile; the compiler's own callers hand it the value
 * `ingestDocument` produced.
 */
function inspectParsedDocument(document: unknown, scope: InspectionScope): Inspection {
  // The curated member checks run before the metaschema so the author gets the cause and the
  // repair rather than the `allOf`/`not` clause that restates it; the clause stays as the
  // backstop for anything this pass does not cover.
  const curated = memberAdmissibilityDiagnostics(document);
  // The closed-shape stage is `closed.ts`'s one rendering of the walk, not a copy of it here:
  // a caller that needs that stage alone (a host-loaded draft) and the compile read one answer.
  const closedShape = closedShapeErrors(document);
  // A draft's opening state earns the document-level `fields` `minItems`; the walkers read an
  // empty list, so that one reason is reported without stopping, and only in draft scope.
  const stopping =
    scope === 'draft' ? closedShape.filter((reason) => !isEmptyDraftFields(reason)) : closedShape;
  const reported = distinctDiagnostics([
    ...curated.map((entry) => entry.diagnostic),
    ...closedShape.filter((diagnostic) => !supersededByCurated(diagnostic, curated)),
  ]);
  if (stopping.length > 0) {
    return { ok: false, diagnostics: reported, closedShape, ...walked(scope, document) };
  }
  // The metaschema guarantees an object with `schemaId`, `schemaVersion` and `fields`, so
  // the semantic walkers may read it structurally from here on.
  if (!isRecord(document)) {
    throw new Error('the metaschema accepted a document that is not an object');
  }
  const record = document;
  const diagnostics = distinctDiagnostics([
    ...reported,
    ...declarationDiagnostics(record),
    ...fieldDiagnostics(record),
    ...localeDiagnostics(record),
    ...gateDiagnostics(record),
    ...screenDiagnostics(record),
    ...unresolvedMessageKeys(record),
    ...testValueDiagnostics(record),
  ]);
  if (diagnostics.length > 0) {
    return { ok: false, diagnostics, closedShape, ...walked(scope, document) };
  }
  // Continuation trusts this exact tree to be the one every first-stage check read. Freezing it
  // keeps a caller from editing a declaration after the check and compiling the edit unvalidated.
  freezeInspectedDocument(document);
  return acceptInspection(document);
}

/**
 * The `allOf` clause index one metaschema refusal belongs to, when it names one. The numeric
 * step is read as text by the pointer walk, so it is narrowed back to a number here.
 */
function clauseOf(schemaPath: readonly (string | number)[] | undefined): number | undefined {
  if (schemaPath === undefined) return undefined;
  const at = schemaPath.indexOf('allOf');
  if (at < 0) return undefined;
  const clause = schemaPath[at + 1];
  if (typeof clause === 'number') return clause;
  return typeof clause === 'string' && /^\d+$/.test(clause) ? Number(clause) : undefined;
}

/** Whether two instance paths name the same location. */
function samePath(
  left: readonly (string | number)[] | undefined,
  right: readonly (string | number)[] | undefined,
): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    left.length === right.length &&
    left.every((step, index) => right[index] === step)
  );
}

/** Whether `prefix` is the same location as, or an ancestor of, `at`. */
function pathPrefix(
  prefix: readonly (string | number)[],
  at: readonly (string | number)[],
): boolean {
  return prefix.length <= at.length && prefix.every((step, index) => step === at[index]);
}

/**
 * Whether a generic metaschema refusal is the `allOf`/`not` clause a curated member refusal
 * already states with its cause and repair. Only that cause is replaced: every other reason
 * the document has, including another mistake on the same declaration, is still reported.
 *
 * A curated refusal also supersedes a metaschema reason at the same instance path, whether or
 * not the clause names them both. That second test is what keeps one member mistake from being
 * reported twice: the curated pass names the member, and the metaschema clause that restates it
 * — a `properties` member set to `false` reports no `allOf` index at all — would otherwise add a
 * second line about the same member.
 */
function supersededByCurated(
  diagnostic: SchemaDiagnostic,
  curated: readonly MemberAdmissibilityDiagnostic[],
): boolean {
  const clause = clauseOf(diagnostic.schemaPath);
  const instancePath = diagnostic.instancePath;
  if (instancePath === undefined) return false;
  return curated.some(
    (entry) =>
      (clause !== undefined &&
        entry.supersededClauses.includes(clause) &&
        pathPrefix(entry.owner, instancePath)) ||
      // Some curated refusals replace an `allOf`/`else: { properties: { member: false } }`
      // clause, whose generic diagnostic names the member without an `allOf` index. The
      // curated refusal already states that exact member with its cause and repair, so the
      // generic line would only repeat it.
      samePath(entry.diagnostic.instancePath, instancePath),
  );
}

/** Freezes the plain JSON tree whose validation an accepted inspection proves. */
function freezeInspectedDocument(document: unknown): void {
  if (Array.isArray(document)) {
    for (const item of document) freezeInspectedDocument(item);
    Object.freeze(document);
    return;
  }
  if (!isRecord(document)) return;
  for (const member of Object.values(document)) freezeInspectedDocument(member);
  Object.freeze(document);
}

/**
 * Validates an already-assembled tree against the closed metaschema, without the semantic
 * walkers `inspectSchemaDocument` runs on authored text.
 *
 * This covers the members the document contract owns. The compiler's emission gate is
 * `validateCompiledArtifact` in `compile/artifact-members`, which runs this check over that
 * projection and holds the artifact-only members to their own list, so a compiler bug cannot
 * ship an artifact the runtime's contract does not admit.
 */
export function validateCompiledDocument(document: unknown): readonly SchemaDiagnostic[] {
  const errors = metaschemaErrors(document);
  if (errors.length > 0) {
    return distinctDiagnostics(errors.map((error) => validatorDiagnostic(error, document)));
  }
  // The metaschema cannot express `defaultLocale ∈ locales` or a per-message equality over a
  // catalogue, so the emission is held to the same walker the authored document is: a compiler
  // bug must not ship an artifact whose locale set and catalogue disagree. The primary
  // designation is checked the same way, so an emitted artifact never names a gate or a screen
  // it does not declare.
  if (!isRecord(document)) return [];
  return [
    ...localeDiagnostics(document),
    ...gateDiagnostics(document),
    ...screenDiagnostics(document),
  ];
}

/**
 * The document-level walkers below are one stage of `compile()`, not a verdict of their own:
 * `compile()` runs them and then the language, the cross-checks and the artifact emission.
 * The public verdict is `checkSchema` in `schema/check.ts`, which runs that whole compile, so
 * this module must not grow a second, weaker answer that an editor could mistake for it.
 */
