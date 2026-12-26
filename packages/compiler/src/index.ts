/**
 * `@azx-pbc/axiom-compiler` — the browser-safe compiler core.
 *
 * `compile()` turns a schema document into the artifact `@azx-pbc/axiom-runtime`
 * evaluates; `compileYaml()` reads the same document written as YAML and reaches the same
 * artifact; `checkSchema()` is the same compile with the artifact discarded, so a preview
 * and a build reach one verdict. None of them touches the filesystem, the clock or the host's locale
 * database, so the same functions run in a browser preview and in a build step; the
 * compiler carries the same vendored CLDR registry the runtime does, so a plural branch is
 * checked against the data that will answer it. Reading a document from disk belongs to the
 * Node entry point in `cli.ts`.
 */
export { compile, compileInspected } from './compile.js';
export { projectJsonSchema } from './project-json-schema.js';
export { compileOverlay } from './overlay/compile-overlay.js';
export type {
  CompileOverlayOptions,
  OverlayCompileResult,
  OverlayCompileSuccess,
  OverlaySource,
} from './overlay/types.js';
export { declaredRuleOrigins } from './compile/declaration-rules.js';
export { compileDocument, compileYaml } from './compile-yaml.js';
export type {
  CompileCapabilities,
  CompileFailure,
  CompileOptions,
  CompileResult,
  CompileSuccess,
  CompileWarning,
  DeclaredEvidence,
  PublishGap,
} from './compile.js';
/**
 * The tier vocabulary `CompileOptions.target` names is the runtime's, so a compiler caller and a
 * runtime caller cannot spell the two tiers differently.
 */
export type { Tier } from '@azx-pbc/axiom-runtime';
/**
 * Executing the evidence a publisher is asked for: the artifact's embedded vectors plus every
 * scenario suite supplied, run live against the compiled schema and its resolved tables. This is
 * the only entry that derives `ready`, from the same fold the compile applies to declarations
 * alone, with the executed evidence and the run detail attached.
 */
export { publishReport, verifyPublishReadiness } from './publish/verify.js';
export type {
  ObservedOnly,
  PublishReport,
  PublishVerification,
  PublishVerificationOptions,
} from './publish/verify.js';
export type { BoundDatasetPin } from '@azx-pbc/axiom-runtime/lookup';
export type { PublishEnvironment } from './publish/environment.js';
/**
 * What moved between two revisions of one artifact: the behaviour identity, the rules and the
 * field declarations, by identity. A revision review and an authoring host read one answer.
 */
export { classifyArtifactDiff } from './publish/classify.js';
export type { ArtifactDiff } from './publish/classify.js';
/**
 * What a revision asks of the values recorded under the one it replaces, by the classification
 * the evolution contract gives each kind of change. `axiom-cli diff` and the builder's revision diff
 * read one answer.
 */
export { revisionRequirements, mergeRevisionMigrations } from './publish/migrations.js';
export type { RevisionMigration, RevisionRequirements } from './publish/migrations.js';
export type {
  DeclarationEvidenceMember,
  DeclaredGap,
  DeclaredGapKind,
  DeclaredRuleOrigin,
  PublishGapKind,
  PublishReadiness,
  RuleCoverage,
} from './publish/readiness.js';
export type { EmbeddedVector, VectorVerdict } from './publish/vectors.js';
/**
 * Executes the cases an artifact embeds and states what each one observed, so a host that
 * holds an artifact can run the document's own claims. A client artifact keeps the cases of
 * its client-tier rules, so this is also the way to run a device document's cases: the publish
 * fold refuses a device artifact, and this function grants no readiness credit.
 */
export { runEmbeddedVectors } from './publish/vectors.js';
export type { BranchRefusal } from './scenarios/branch.js';
export { LAYOUT_KINDS, LAYOUT_MEMBERS, LAYOUT_TONES } from './layout/grammar.js';
/**
 * The structural layout predicate the authoring store evaluates before compiling: C11, field
 * placement, column fit, wizard placement, gate and anchor resolution. It reads the same raw
 * wire tree the compiler reads, so an editor and a compile give one verdict.
 */
export { readLayout } from './layout/read.js';
export type { RawLayoutNode, RawLayoutReadout } from './layout/read.js';
export { layoutShapeErrors } from './layout/shape.js';
export type { LayoutShapeContext } from './layout/shape.js';
/**
 * The document facts the layout walk answers against, so a caller that checks a draft before
 * compiling it reads the declared fields, section anchors and gates the compile reads.
 */
export { layoutShapeContext } from './layout/context.js';
export { checkSchema } from './schema/check.js';
/**
 * The compile's first stage on its own: ingestion, the curated member checks and the closed
 * metaschema, as the diagnostics they produced.
 *
 * A refusal states what the compile reports and, beside it, the closed-shape walk's own reasons
 * before a curated member check replaced one — the stage a caller decides ahead of the rest of the
 * compile. An authoring store reads it once per candidate, decides the layout walk between the
 * inspection and the compile, and hands the accepted inspection to `compileInspected` — one
 * validation of the authored document instead of two.
 */
export { inspectSchemaDocument } from './schema/validate.js';
export { inspectYamlDocument } from './schema/validate-yaml.js';
export { documentFormatOf } from './ingest/document.js';
export type { DocumentFormat, IngestedDocument } from './ingest/document.js';
export type { Inspection, InspectionScope } from './schema/validate.js';
/**
 * The closed-shape stage on its own: every reason a document is not one the closed metaschema
 * admits, from the validator the compile already runs. A caller that holds a document tree and no
 * source text refuses it here; a candidate gate that is about to compile the source reads the
 * compile's own inspection instead, so the document is validated once.
 */
export { closedShapeErrors, isEmptyDraftFields } from './schema/closed.js';
/**
 * Every declared locale a catalogue entry does not state. The completeness check is this
 * derivation rendered as diagnostics, so an authoring store's gap list and a compile's refusal
 * are one answer.
 */
export { missingTranslations } from './schema/catalogue.js';
export type { TranslationGap } from './schema/catalogue.js';
export type { SchemaCheck, SchemaDiagnostic, SchemaDiagnosticCode } from './schema/validate.js';
export type {
  CapabilityReason,
  LayoutShapeReason,
  MessageLocaleReason,
} from './schema/diagnostic.js';
/**
 * The repair each schema and dataset diagnostic code states, so a host that prints a diagnostic
 * itself can end the line with the action instead of the fact. `axiom-cli` reads the same rows.
 * The tables stay module-internal; a gate reads the code tuples and asks the one-row functions.
 */
export { SCHEMA_DIAGNOSTIC_CODES, schemaDiagnosticRepair } from './schema/repair.js';
export type { SchemaDiagnosticRepair } from './schema/repair.js';
export { DATASET_DIAGNOSTIC_CODES, datasetDiagnosticRepair } from './datasets/repair.js';
export type { DatasetDiagnosticRepair } from './datasets/repair.js';
/**
 * The control matrix and primitive domain registries: which semantic hints, value bounds, and
 * option code kinds each primitive admits. A host that maps a control, bound editor, or option
 * code reads these rather than spelling the pairing again.
 */
export {
  CHOOSER_CONTROLS,
  CONTROLS_BY_PRIMITIVE,
  OPTION_BOUND_CONTROLS,
  controlsFor,
  requiresControl,
} from './schema/controls.js';
export { VALUE_BOUND_KIND_BY_PRIMITIVE, optionCodeKindFor } from './schema/domains.js';
export type { OptionCodeKind, ValueBoundKind } from './schema/domains.js';
/**
 * The one locale-tag grammar: `spec/metaschema/schema.v1.json` `$defs.localeCode` carries the
 * same pattern text, and a drift test fails when the two disagree.
 */
export { LOCALE_TAG_PATTERN, canonicalLocale, isLocaleTag } from './messages/locale.js';
/**
 * Reads one rendered document path (`$.rules[0].expr`) back into the steps it names: the inverse
 * of the notation every compiler diagnostic's `path` uses. Tagged, because a path that is not one
 * the notation produced has no steps rather than a partial list.
 */
export { parseDocumentPath } from './document-path.js';
export type { DocumentPathParse } from './document-path.js';
export { compileExpr } from './expr/compile-expr.js';
export type {
  CompileExprOptions,
  CompileExprResult,
  ExpressionDeclarationsInput,
} from './expr/compile-expr.js';
export { parseExpr } from './expr/parser.js';
export type { ParseExprResult } from './expr/parser.js';
/**
 * Prints a compiled expression tree as canonical source, verified by re-parsing its own output,
 * or refuses a tree with no source form. The inverse of `parseExpr` for a visual rule editor.
 */
export { printExpr } from './expr/print.js';
export type { PrintRefusal, PrintResult } from './expr/print.js';
export type { ExprDiagnostic, ExprDiagnosticCode } from './expr/diagnostics.js';
export {
  compileDataset,
  compileDatasetInstallation,
  diffDatasets,
  narrowCsvDatasetDeclaration,
} from './datasets/index.js';
export type {
  CompiledDataset,
  CompiledDatasetDeclaration,
  CsvDatasetDeclaration,
  DatasetColumnInput,
  DatasetCompileResult,
  DatasetDiagnostic,
  DatasetDiagnosticCode,
  DatasetDiff,
  DatasetDiffResult,
  DatasetInstallationResult,
  DatasetSource,
  DeclarationNarrowing,
} from './datasets/index.js';
/**
 * The scenario-suite contract: a whole-form, data-driven case document, the one runner that
 * replays it against a compiled artifact, and the capture that writes one from a record that
 * was actually evaluated. Everything here is browser-safe: a suite runs in a browser preview
 * and in CI to the same bytes.
 */
export { parseScenarioSuite } from './scenarios/document.js';
export type {
  DeclaredEnvironment,
  Scenario,
  ScenarioAssertion,
  ScenarioEnvironment,
  ScenarioSuiteDocument,
  ScenarioSuiteParse,
} from './scenarios/document.js';
export { runScenarioSuite } from './scenarios/runner.js';
export type { ScenarioSuiteOptions } from './scenarios/runner.js';
export type { CommittedEnvironment, DeclaredEnvironmentInput } from './scenarios/environment.js';
export { captureScenario } from './scenarios/capture.js';
export type {
  CaptureOptions,
  CaptureResult,
  CaptureTarget,
  CapturedObservation,
} from './scenarios/capture.js';
/**
 * The flat scenario matrix: a spreadsheet-shaped suite read into the same closed document the
 * runner executes, and written back as deterministic RFC 4180 text. Browser-safe like the
 * contract it translates.
 */
export { exportScenarioCsv, parseScenarioCsv } from './scenarios/csv.js';
export type { ScenarioCsvExport } from './scenarios/csv.js';
export type {
  AssertionCredit,
  AssertionTarget,
  CoverageSubject,
  CreditRefusal,
  ResolvedAssertion,
  RowFact,
  ScenarioDiagnostic,
  ScenarioDiagnosticCode,
  ScenarioResult,
  ScenarioSuiteReport,
  UnassertedObservation,
} from './scenarios/report.js';
