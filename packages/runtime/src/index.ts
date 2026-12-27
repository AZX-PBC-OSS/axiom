/**
 * `@azx-pbc/axiom-runtime` — the target-neutral core.
 *
 * One package serves Web, Node and React Native's Hermes, so nothing below may *depend on*
 * a locale database, a clock, dynamic code evaluation, a DOM or a Node built-in. `Intl` is
 * not a dependency: plural selection reads the vendored CLDR registry the package carries,
 * never the host's `Intl.PluralRules`, so two hosts on different ICU releases render the
 * same text. The entry point re-exports the shared wire contracts, the exact numeric and
 * civil-date primitives, restricted canonical hashing and stateless evaluation. It carries no
 * locale database: message rendering and cardinal selection are a separate entry,
 * `@azx-pbc/axiom-runtime/messages`, so a rule-only host never loads the CLDR registry. The one
 * locale fact on the root entry is the small vendored text-direction map (`directionOf`), which a
 * host needs to paint `dir`/`lang` without loading message rendering. The
 * built-in documentation registry and the documentation-example parser/evaluator are build-time
 * reference machinery for the docs tools and ride on `@azx-pbc/axiom-runtime/docs`, so a device
 * bundle never carries them.
 */
export * from './model/types.js';
// A local time of day is a wire primitive with arithmetic that wraps inside one day, so its
// parser and helpers are host-readable beside the primitive they define.
export * from './model/time.js';
export * from './model/duration.js';
// A nested row's identity is a length-prefixed composite key; the codec is host-readable so a
// report reader and a writer agree on the one address a row has.
export * from './model/row-address.js';
// A document's declared shape, carried only in a type. `defineDocument` in the builder returns a
// typed artifact, and the React bindings narrow their ids from it; the module has no runtime
// member, so this door's bundle is unchanged.
export type {
  ArtifactShape,
  DeclaredFieldLike,
  DeclaredFieldShape,
  FieldIdsOf,
  FieldShapeOf,
  RecordOf,
  RowKeyRequirement,
  RowKeyRequirementOf,
  RuleIdsOf,
  ShapeOfArtifact,
  ShapeOfDocument,
  TypedArtifact,
  WireValueOf,
} from './model/shape.js';
export { isCompositionReport } from './model/composition.js';
// The composition report's shape is a value a host receives from storage, so its guard and two
// types are host surface. The member walk that names an offending member is the receipt's detail
// and stays internal: re-exporting it would invite a second closed-shape reader.
export type { AppliedOverlay, CompositionReport } from './model/composition.js';
export * from './model/access.js';
export * from './model/layout.js';
export * from './model/schema.js';
export * from './model/errors.js';
// The release version and its grammar are facts a host logs beside a stored artifact, and the
// compiler stamps the same constant on every artifact it emits. `compareVersions` stays internal:
// the receipt's producer check is the only reader, and a second public comparator would invite a
// host to invent a skew policy beside the one this runtime enforces.
export { AXIOM_VERSION, isVersionText } from './version.js';
export * from './expr/decimal.js';
export * from './expr/logic.js';
export * from './expr/money.js';
export * from './expr/quantity.js';
export * from './expr/plain-date.js';
// The instant helpers a host reads. `isCanonicalInstant` stays internal: it is the non-throwing
// question `isTimeslotValue` asks about a `start` and an `end`, not another public guard.
export {
  addMinutesToInstant,
  civilDateOfInstant,
  instantToEpochMilliseconds,
  minutesBetweenInstants,
  parseInstant,
  startOfDayInstant,
} from './expr/instant.js';
export * from './expr/builtins.js';
export * from './expr/validation.js';
export * from './expr/pattern.js';
export * from './expr/regex.js';
export * from './expr/reduce.js';
export * from './expr/diagnostics.js';
export * from './expr/deprecations.js';
// Locale selection reads the artifact and nothing else — no CLDR, no host locale database — so
// the root entry carries it, and it is the only door that does: the renderer that uses it is on
// `./messages`, where re-exporting the selector would put a CLDR-free function behind the entry
// that loads the registry. `test/runtime-entry-split.test.ts` pins both doors' names.
export { resolveSchemaLocale } from './expr/select-locale.js';
export type {
  LocaleCatalogue,
  SchemaLocaleMatch,
  SchemaLocaleOptions,
  SchemaLocaleRefusal,
  SchemaLocaleResolution,
} from './expr/select-locale.js';
// Text direction is a document-level fact a host paints, not message formatting: it is a small
// vendored script map, carries no plural rules, and belongs on the root entry so a host does not
// load the renderer to learn which way its text runs.
export { directionOf } from './expr/direction.js';
export type { Direction } from './expr/direction.js';
// The canonical ordering every report and hash sorts by, so a caller that must reproduce
// that order cannot invent a second comparator.
export { compareCodePoints } from './expr/strings.js';
// Canonical hashing: the profile's reader and the trusted entry a host calls after it validated
// its own value. The canonicalisation counter is a measurement hook and stays off this door; its
// reader is on `@azx-pbc/axiom-runtime/testing`.
export {
  canonicalHash,
  canonicalHashOwned,
  canonicalizeOwned,
  canonicalizeRestricted,
  copyRestricted,
  parseRestrictedJson,
  sha256Hex,
  sha256HexOfBytes,
  tryCanonicalizeRestricted,
  tryParseRestrictedJson,
  utf8BytesOf,
} from './canonical/jcs.js';
export type {
  CanonicalizeRestrictedRefusal,
  CanonicalizeRestrictedResult,
  ParseRestrictedJsonResult,
  RestrictedJsonRefusal,
} from './canonical/jcs.js';
// The strict UTF-8 reader pairs with `utf8BytesOf` for a host that holds bytes and no
// platform `TextDecoder`: it reads no host global and refuses ill-formed bytes with the
// offset to point at, so a corrupt artifact is named, not silently replaced.
export { decodeUtf8Strict } from './canonical/utf8.js';
export type { Utf8DecodeOutcome } from './canonical/utf8.js';
export * from './canonical/restricted-value.js';
export * from './canonical/signature.js';
// The wire boundary's readers, the one non-throwing shape guard a renderer needs to decide what
// it was handed, and the refusal a host branches on. The wire-validation counter is
// a measurement hook and stays off this door; its reader is on
// `@azx-pbc/axiom-runtime/testing`.
export {
  isTimeslotValue,
  memberOf,
  readArtifact,
  refusalOf,
  rowKeyToken,
  rowKeyValue,
  toAccessEntry,
  toCoordinateValue,
  toEvaluationContext,
  toEvaluationEnv,
  toEvaluationInput,
  toEvaluationRecord,
  toFieldRef,
  toGateOverride,
  toHostWireValue,
  toLookupPort,
  toSessionWireValue,
  toSubmissionInput,
  toWireValue,
  tryFieldRef,
  wireDeclarationOf,
  wireDeclarationOfColumn,
  wireDeclarationOfDomain,
} from './model/wire.js';
// The host-side declaration introspection and conversion from a nested context object to the flat
// dotted-key record the wire reader expects. It sits beside the reader it feeds rather than on
// `./evaluate`: a host shapes its context once, while a device that only evaluates receives a
// record already shaped.
export {
  admitContextRoots,
  declaredContextKeys,
  declaredContextRoots,
  toContextRoots,
} from './model/context-roots.js';
export type {
  ContextRootsAdmission,
  ContextRootsRefusal,
  DeclaredContextRoot,
} from './model/context-roots.js';
// The flat field-id inventory a host builds reference lists from. `describeArtifact` stays on
// `./describe` for callers that also need each field's path and enclosing arrays.
export { declaredFieldIds } from './model/declared-fields.js';
export type {
  ArtifactAdmission,
  BoundaryRefusal,
  FieldRefResult,
  HostOnlySubmissionMember,
  WireDeclaration,
} from './model/wire.js';
// The one derivation of what value a declaration admits. The compiler's static type and the
// reader's wire declaration both read it, so a context root, a field and an item cannot disagree
// about the domain a value must belong to.
export { valueDomainOf } from './model/domain.js';
export type {
  ItemValueDomain,
  ValueDomain,
  ValueDomainDeclaration,
  ValueDomainFields,
} from './model/domain.js';
export { isRecord, isWireValue, sameWireValue } from './model/values.js';
export * from './model/intrinsic.js';
export {
  canonicalMediaAcceptEntry,
  isCanonicalMediaAcceptEntry,
  MEDIA_EXTENSION_TYPES,
  mediaAcceptEntryMatches,
  mediaAcceptMatches,
} from './model/media.js';
export * from './eval/evaluate.js';
export * from './eval/presentation.js';
export * from './eval/gate.js';
// One projection from a reported alternative to the engine operations a host applies: a rule's
// alternatives ride on its result and an option's on its blocker, and both use this shape.
export { toEngineOperations } from './eval/suggestions-to-engine.js';
// Option identity and eligibility: the one comparison a host loader, a page machine and the
// derived field state share, so a selection is judged in exactly one place.
export {
  ineligibleOptionValue,
  ineligibleWireValue,
  OPTION_NO_LONGER_ELIGIBLE,
  optionCodeValue,
  optionEligibility,
} from './eval/options.js';
export type {
  OptionDomain,
  OptionDomainEntry,
  OptionDomains,
  OptionItem,
  OptionPage,
  OptionPageMeta,
  OptionValue,
} from './eval/options.js';
export { isE164PhoneNumber } from './expr/validation.js';
// A supporting dataset arrives as text at every client that cannot run the compiler. The closed
// contract's reader and type guard therefore ride the root entry, while the store that resolves
// against a document stays on `./lookup`: a rule-only host parses a table without loading the
// store or its installer.
export { isLookupTableDocument, parseLookupTableDocument } from './lookup/document.js';
export type { LookupTableParseResult } from './lookup/document.js';
export { readGateOverrides, applyApprovedOverrides } from './eval/overrides.js';
export type {
  GateOverrideRefusal,
  GateRefusal,
  GateOverrideOutcome,
  ReadOverrides,
} from './eval/overrides.js';
export * from './eval/evaluate-expr.js';
export * from './eval/verify-signature.js';
// The one firing table: compiler publish readiness, a scenario runner and a downstream host
// all read the same answer for a rule kind's result.
export { firingBranch, isFiring, isRuleKind, unreachableBranchOf } from './eval/firing.js';
export type { Observation, UnreachableBranch } from './eval/firing.js';
// Schema evolution: the retained-artifact catalogue, the upcasters a host publishes and the two
// operations that read them. A host that keeps seven-year records resolves a stored version,
// upcasts values by `fieldId` and decides what an in-flight draft evaluates under through these
// three entry points; the location mapping that carries a value between declarations stays
// internal.
export * from './model/evolution.js';
export { upcastRecord } from './eval/evolution/upcast.js';
export { selectEffectiveSchema } from './eval/evolution/select.js';
// A revision diff classifies a value-domain change and a row-scope change without holding the two
// records an upcast compares, so the comparisons a hop refuses on are exported rather than restated
// there.
export { sameValueDomain, unpairableRows, unresolvedUpcasters } from './eval/evolution/relocate.js';
export * from './graph/index.js';
export { isContextRootPath } from './eval/reader.js';
// The declared shape an expression is read against. A compiled artifact derives it from its own
// declarations and an authoring tool derives it from a draft that has not compiled, so a caller
// that hands the read walk an index of its own states the two maps by this type rather than a
// second shape that drifts from the reader's.
export type { RecordIndex } from './eval/reader.js';
// The access projection is what a UI binding resolves a control's state from. The overlay
// resolver is public too: a host that resolves roles into the 4-level vocabulary hands the
// engine the overlay, and a binding that wants the same answer asks the same resolver.
export { createAccessResolver, fieldKey } from './eval/access/projection.js';
export type { AccessResolver, FieldAccessState } from './eval/access/projection.js';
export {
  accessFor,
  meetAccess,
  projectAccessEntries,
  resolveOverlay,
  ruleReadFor,
} from './eval/access/overlay.js';
export type { ResolvedAccess } from './eval/access/overlay.js';
export { createAccessWindow } from './eval/access/window.js';
export type { AccessWindow } from './eval/access/window.js';
// The write predicate and its refusal are public: a UI binding, a host's ingestion and the
// engine all answer a write the same way, and a caller branches on the structured code.
export { checkWrite, permitsUserWrite, WriteRefusedError } from './eval/access/write.js';
export {
  WRITE_REFUSAL_CODES,
  WRITE_REFUSAL_REPAIRS,
  writeRefusalRepair,
} from './eval/access/write.js';
export type {
  WriteOrigin,
  WriteRefusal,
  WriteRefusalCode,
  WriteRequest,
} from './eval/access/write.js';
// The form-state surface: one evaluation, one derived description, and the snapshot a caller
// that already evaluated can derive from without a second pass.
export { describeFormState, tryDescribeFormState } from './eval/state/describe.js';
export type { DescribeFormStateResult } from './eval/state/describe.js';
export { deriveFormState } from './eval/state/derive.js';
export type { FormState } from './eval/state/derive.js';
export { evaluateForm } from './eval/state/snapshot.js';
// A report body is what a derivation carries; sealing it is the one step that states the
// digest, so a host that needs the decision (not the description) seals it once itself. The
// seal counter is a measurement hook and lives on `@azx-pbc/axiom-runtime/testing`.
export { sealReport } from './eval/seal.js';
export type { FormSnapshot } from './eval/state/snapshot.js';
// A projection reads one evaluated snapshot, so a caller that already holds one exports its
// submission from that answer instead of paying for a second evaluation.
export { projectSubmission, tryProjectSubmission } from './eval/submission.js';
export type {
  ExportedRowIdentity,
  NaturalRowIdentity,
  SubmissionExportOptions,
  SubmissionExportResult,
  SubmissionProjectionOptions,
  SubmissionRowIdentity,
  SubmissionSnapshot,
} from './eval/submission.js';
// The stateful session: one engine per session over a compiled artifact, with an incremental
// pass, row identity, atomic operations, subscriptions and the observation seams a counted
// test reads.
//
// The parity oracle, `evaluateAllNaive`, is a test-only assembler and lives on
// `@azx-pbc/axiom-runtime/testing`; a host builds on `createEngine` alone.
export { createEngine, SessionRefusedError } from './eval/engine/index.js';
export {
  SESSION_REFUSAL_CODES,
  SESSION_REFUSAL_REPAIRS,
  sessionRefusalRepair,
} from './eval/engine/index.js';
export { createCancellationPort } from './eval/engine/cancellation.js';
export type {
  CancellationPort,
  CancellationSignal,
  HostAbortSignal,
} from './eval/engine/ports.js';
export type {
  CandidateDelta,
  CandidateOutcome,
  ChangedComputation,
  Engine,
  EngineCandidate,
  EngineConfig,
  EngineFieldDeps,
  EngineFieldExplanation,
  EngineFieldState,
  EngineOperation,
  EngineOutcome,
  EnginePatch,
  EnginePorts,
  EvaluationObserver,
  IdFactory,
  LastPass,
  PendingCheck,
  ProposedCandidate,
  SessionRefusal,
  SessionRefusalCode,
  StructuralWrite,
} from './eval/engine/index.js';
export type { FormStateOptions } from './eval/state/options.js';
export type {
  ArrayCardinality,
  DecimalScale,
  FieldComputation,
  FieldMessage,
  FieldValueRefusal,
  FormFieldState,
  FormRowState,
  MediaConstraints,
  MediaConstraintViolation,
  RequiredStatus,
  RowAddressing,
  RowCountState,
  UnavailableOption,
} from './eval/state/field-state.js';
export type { ValueState, WithheldReason } from './eval/state/value-state.js';
export type {
  FormBlocker,
  FormGateState,
  FormScreenState,
  FormSkippedCheck,
  FormUndeterminedCheck,
  FormUndeterminedComputation,
  GateOutcome,
  Readiness,
  SubmissionVerdict,
} from './eval/state/readiness.js';
// The value-free readiness projection is a closed allowlist of the readiness answer a host logs
// or returns across a trust boundary. It keeps structural identifiers, message keys, counts,
// limits, bounds, outcomes and causes, and drops every record value, so a host maps a
// `messageKey` to a generic sentence instead of hand-rolling a sanitizer that drifts when a
// blocker arm is added.
export { valueFreeReadiness } from './eval/state/value-free-readiness.js';
export type {
  ValueFreeBlocker,
  ValueFreeReadiness,
  ValueFreeSkippedCheck,
  ValueFreeUndeterminedCheck,
} from './eval/state/value-free-readiness.js';
