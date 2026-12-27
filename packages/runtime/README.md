# @azx-pbc/axiom-runtime

The platform-neutral core of Axiom. It provides the compiled schema types, exact decimal and money math, civil dates and UTC instants, restricted canonical JSON (RFC 8785 JCS narrowed to duplicate-free, integer-only input) with SHA-256 hashing, the stateless `evaluate()` engine, and the stateful session engine (`createEngine()`).

It does not compile schemas (use `@azx-pbc/axiom-compiler`), ship React bindings, read files, or read the system clock. Both `@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-react` depend on this package, while `@azx-pbc/axiom-runtime` depends on neither.

## Install

```sh
pnpm add @azx-pbc/axiom-runtime
# or: npm install @azx-pbc/axiom-runtime
```

Requires Node `>=24` and publishes `browser` and `react-native` export conditions.

## Quickstart

Compile your schema once at build time or on your server, then evaluate the artifact anywhere:

```ts
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluateReadiness } from '@azx-pbc/axiom-runtime';

const compiled = compile(
  JSON.stringify({
    schemaId: 'example_note',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    context: {
      roots: [
        { path: 'policy.exposure_cap', primitive: 'integer', nullability: 'optional' },
        { path: 'subject.region', primitive: 'string', nullability: 'optional' },
      ],
    },
  }),
);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

const values = { f_note: 'hello' };
const report = evaluate(compiled.schema, { values }, { tier: 'client' });
console.log(report.status); // 'PASS' (combined rule status)
const readiness = evaluateReadiness(compiled.schema, { values }, { tier: 'client' });
console.log(readiness.verdict); // 'SUBMIT' (submission readiness)
```

**Gate submissions on `readiness.verdict`, not `report.status`.** `report.status` summarizes rule outcomes only, so it can be `'PASS'` while a `minItems` bound, media size limit, missing required field, or hidden section still blocks submission. `evaluateReadiness()` returns the full readiness verdict (`SUBMIT`, `BLOCKED`, or `UNDETERMINED`), blockers, and undetermined checks. `evaluateSubmission()` includes the same result in `readiness`, and `submissionVerdict()` summarizes it directly.

`report.reportHash` is the SHA-256 `canonicalHash` of the frozen report body (excluding `reportHash`). Call `canonicalizeRestricted(report)` to get the canonical JSON text for storage or comparison. Canonical JSON reproduces raw field values verbatim without HTML or CSV escaping so hashes stay stable; escape values for your target sink when rendering (see [`docs/integration/output-safety.md`](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/output-safety.md)). Call `explain(compiled, input, env?, options?)` to inspect per-rule reads and dataset lookup provenance. Passing `{ includePreOverrideDefaults: true }` adds the explanation-only `preOverrideDefault` evidence (`RULES-2.1.8`): each overridden `defaultCompute` rule the explanation states is evaluated on an isolated pass, and its `RuleExplanation` reports the value the default would have written before its companion override applied, an `undetermined` reason (`absent`, `sentinel`, or `error` with its diagnostic code), or `withheld` when producing it required a binding the report may not quote. Without the option no overridden default expression is evaluated for evidence, and the sealed report, its `reportHash`, and committed state are unchanged.

### Validating untrusted submissions on a server

When your backend receives a raw JSON request body (`unknown`), pass it through `evaluateSubmission()`:

```ts
import { evaluateSubmission } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, SubmissionAuthority, SubmissionTrust } from '@azx-pbc/axiom-runtime';

// `compiled` is the compiled schema from the quickstart above.
declare const body: string;
declare const authority: SubmissionAuthority;
declare const entries: readonly AccessEntry[];
// Declare what your server trusts about the incoming body.
// Omitting `trust` rejects body-supplied signatures and undeclared tables, tagging `trust: 'unstated'`.
const trust: SubmissionTrust = { kind: 'access', entries };
const outcome = evaluateSubmission(
  compiled.schema,
  JSON.parse(body),
  { tier: 'server' },
  authority,
  trust,
);
const report = outcome.outcome === 'evaluated' ? outcome.report : undefined; // otherwise `outcome.refusal` is `{ code, path, detail, cause? }`
```

Choose the `SubmissionTrust` variant that matches your server boundary:

- `{ kind: 'access', entries }`: Rejects values the user is not allowed to write and verifies signatures if `signatures` is provided.
- `{ kind: 'verified', signatures }`: Verifies captured signatures and derives write access from `authority`.
- `{ kind: 'trusted-host', reason }`: Declares that your application already authorized the payload.
- `{ kind: 'unstated' }` (default): Rejects body signatures and undeclared tables.

When a submission is rejected, `outcome.refusal` (`BoundaryRefusal`) includes `code`, `path`, `detail`, and a typed `cause` (`write`, `signature`, or `dataset`) with a suggested fix for logging.

`evaluateSubmission()` (and `submissionVerdict()`) validates the untrusted request body (requiring `values` and admitting an optional `rowManifest` for top-level assigned arrays) and the environment with `toEvaluationEnv`. Passing host-only members (`context`, `overlay`, `access`, `redacted`, `sessionWrites`) or top-level `overrides` in the body is rejected; the standalone `toSubmissionInput` helper remains strictly `values`-only. Your backend supplies server-controlled inputs via `authority: SubmissionAuthority`, including the dataset `lookup` port, `heldValues` for server-owned fields, and either `authority.overlay` or `authority.access` (passing both fails at `authority.access`). Mismatched `env.accessVersion` values fail at `$.accessVersion`.

`authority.heldValues` is validated and reconciled declaratively beneath user-submitted values: nested records merge member-wise, top-level keyed record arrays reconcile by natural key or assigned row ID (`options.identity` paired with optional `body.rowManifest`), nested `natural`-keyed record arrays reconcile member-wise within their enclosing row, omitting non-writable/redacted/withheld rows, wholly withheld-only keyed rows, or keyed rows whose natural key is non-readable preserves them in predecessor-anchored order (and in the reconciled assigned `rowManifest`), and clearing or dropping protected held members or signatures fails with `ACCESS_DENIED`. Un-written held `write_only` members are protected against implicit container or row destruction (`record: null`, `array: null`, visible-row deletion, and nested `assigned` or unkeyed replacement) with `ACCESS_DENIED`, while a direct present unattested `write_only` claim in `body.values` continues to fail with `WRITE_UNRECORDED`; intentional destructive clears or deletions over held `write_only` descendants require exact wire-typed descendant references in `authority.sessionWrites` (a container-only snapshot is not sufficient). Nested `assigned` (or unkeyed) record arrays have no v1 composite identity: when they carry protected held members, `writableOnly: true` exports omit them and record them in `withheld` so admission preserves the server's held nested rows rather than refusing a sparse replacement. In the writable projection a natural-key array is withheld whole whenever policy prevents the client from reading or stating a row's key (a `write_only` or `masked` key column, a redacted key, or a hidden key its `onHide` excludes): `writableOnly: true` exports omit the array and record it in `withheld` the same way so admission preserves the held rows rather than replacing them with a list it cannot address. Genuine user-entered blank or duplicate writable keys stay in `values` so `rowIdentity` reports `unresolved` and validation blocks. When a structural add, delete, or reorder edit changes a top-level assigned array's length against protected held rows, the client must include `body.rowManifest`. Replacing or clearing non-empty held assigned record rows (assigned arrays outside any enclosing array, including arrays nested under record fields) requires `options.identity`; omitting the array from `body.values` preserves the held rows without a manifest. A body attempting to modify a disallowed field fails with `ACCESS_DENIED`, and a direct `write_only` value missing from `sessionWrites` fails with `WRITE_UNRECORDED`. On the client, call `tryExportSubmission(compiled, input, env, { writableOnly: true })` (or `engine.tryExportSubmission({ writableOnly: true })`) to build `{ values, rowManifest, rowIdentity, withheld }` containing only writable fields, natural row keys, `signature_ref` values, and aligned assigned row IDs, plus the exported row identity of that body (or `exportSubmission(..., { writableOnly: true })` for `values` alone). `rowManifest` stays the assigned-only persistence manifest; `rowIdentity` (also on `engine.rowIdentity(options?)`) adds the natural-key arrays' rows, one entry per exported row (a stateable `key`, `withheld` where `[ACCESS-1.3.4]` forbids stating it, or `unresolved` where no unique key can be named), so a synchronization that addresses rows by their own key reads exactly the rows `values` carries. The `withheld` list also includes still-redacted references absent from `input.values`: stripping a withheld value before export does not erase that fact, while an exact typed `sessionWrites` reference still unlocks it. A row-scoped redaction is honoured only at the nearest enclosing array that addresses that row, so if that list cannot address its rows (an unkeyed record array, an `assigned` array without a reconciled manifest, or a natural array with a row missing its key), that list is withheld whole rather than exported under its declaration.

Check both `outcome.outcome === 'evaluated'` and `outcome.readiness.verdict === 'SUBMIT'` before persisting a submission, or use `submissionVerdict()`, which returns `SUBMIT`, `BLOCKED`, `UNDETERMINED`, or `REFUSED`. Both `SubmissionEvaluation['evaluated'].rowManifest` and `SubmissionDecision['SUBMIT'].rowManifest` carry the reconciled top-level assigned-row manifest aligned 1:1 with the merged record; this evaluation-envelope `rowManifest` is host bookkeeping for persistence, not an access-filtered client view (filter with `tryExportSubmission` or `engine.rowManifest({ writableOnly: true })` before sending IDs to a client). Malformed client bodies return structured `SubmissionEvaluation` / `BoundaryRefusal` data, while corrupted artifacts throw `TypeError` and evaluating a client-target artifact at `tier: 'server'` throws `AxiomError` (`[ACCESS-7.1.1]` to `[ACCESS-7.1.6]`). Use `tryEvaluateSubmission()` to fold that tier refusal into the same `refused` arm; a corrupted artifact receipt still throws `TypeError`, and every other post-admission `AxiomError` (such as a broken artifact invariant) still throws on both doors.

### Context records

A context record is a flat map from a declared root's whole dotted path, without its `context.`
prefix, to that root's value. `toContextRoots(compiled.schema, value)` converts a nested host object
into that shape: it copies and validates the input through the restricted JSON profile, keeps each
declared structured root (`money`, `address`, an open `record`, an array, and the rest) whole
rather than descending into its members, and refuses a reserved root, a key no declaration covers,
and a root supplied twice instead of dropping it or choosing one value.

```ts
import { evaluate, toContextRoots } from '@azx-pbc/axiom-runtime';

// `compiled` and `values` are the compiled schema and the record from the quickstart above.
const context = toContextRoots(compiled.schema, {
  policy: { exposure_cap: 5_000_000 },
  'subject.region': 'US',
});
const report = evaluate(compiled.schema, { values, context }, { tier: 'client' });
```

Pass `'authority.context'` as the third argument when the record travels on a submission authority,
so a refusal names the member the caller sent rather than `$.context`.

`declaredContextRoots(compiled.schema)` lists the artifact's non-reserved roots in code-point order,
with each normalized `key` (one leading `context.` prefix removed), whether the root is `required`
(only an explicit `optional` makes it optional), and the authored `declaration`. Duplicate keys keep
the first declaration, and `declaredContextKeys(compiled.schema)` returns just the keys.
`declaredFieldIds(compiled.schema)` returns every declared field id at any depth in depth-first
pre-order, including containers, record members and array members.

`admitContextRoots(compiled.schema, value, path?)` is the strict admission boundary for a host that
must not mount a form until every required root is hydrated. It converts through `toContextRoots` and
returns `{ ok: true, context }`, with `context: undefined` when an optional-only artifact is given
`undefined`. A refused record returns `{ ok: false, refusal }` where the refusal is
`{ kind: 'required_roots_missing', roots }` in code-point order when any declared required root is
absent, or `{ kind: 'context_refused', refusal }` carrying the `code`, `path` and `detail` when
`toContextRoots` refuses the record. A declared root supplied with value `null` counts as present;
a `null` context envelope remains a refusal. Leaf-domain validation stays with the wire reader.
Malformed `context` declarations throw the receipt's `TypeError`.

```ts
import { admitContextRoots, declaredContextRoots } from '@azx-pbc/axiom-runtime';

// `compiled` is the compiled schema from the quickstart above.
const admission = admitContextRoots(compiled.schema, {
  policy: { exposure_cap: 5_000_000 },
  'subject.region': 'US',
});
if (!admission.ok) throw new Error(JSON.stringify(admission.refusal));
const requiredKeys = declaredContextRoots(compiled.schema)
  .filter((root) => root.required)
  .map((root) => root.key);
```

## Row-scoped rules

A record array identifies each row by its declared `rowKey`. Rules with `scope: 'item'` run once per row: `fieldId` points to the array, and `compute`, `defaultCompute`, `required`, and `enabled` rules set `targetFieldId` to the member field they control.

```ts
const compiled = compile(
  JSON.stringify({
    schemaId: 'example_measures',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_line_id' },
        fields: [
          { fieldId: 'f_line_id', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_rate', primitive: 'decimal', control: 'decimal' },
          { fieldId: 'f_extended', primitive: 'decimal', control: 'decimal' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_extended',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_lines',
        targetFieldId: 'f_extended',
        evaluateOn: 'client',
        expr: 'to_decimal($it.f_qty) * $it.f_rate',
      },
    ],
  }),
);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

const input = {
  values: {
    f_lines: [
      { f_line_id: 'a', f_qty: 2, f_rate: '10', f_extended: '999' },
      { f_line_id: 'b', f_qty: 3, f_rate: '10', f_extended: '999' },
    ],
  },
};
const report = evaluate(compiled.schema, input, {});
report.rules; // [{ rowKey: 'a', status: 'PASS', value: '20' }, { rowKey: 'b', status: 'PASS', value: '30' }]

// Computed rules own their target field: stale submitted values are replaced on export,
// and rows that could not be computed are omitted.
exportSubmission(compiled.schema, input).f_lines;
// [{ f_line_id: 'a', f_qty: 2, f_rate: '10', f_extended: '20' }, { ... '30' }]
```

A host-assigned array (`rowKey: { mode: 'assigned' }`) carries no key member, so a stateless caller
passes the session's ids as `exportSubmission(schema, input, env, { assignedRowKeys })`. The same
manifest drives row-scoped rules, access entries, redactions and signature-coverage checks. Without
it no row is addressable: row-scoped computed values are omitted and per-row access entries fail
closed rather than pairing keys by list position. A caller that already evaluated the record states
the same manifest on the `SubmissionSnapshot` it hands `projectSubmission`, which refuses
`assignedRowKeys` in its own options rather than leaving a stated manifest unread.

Per-row outcomes combine with precedence `FAIL > UNKNOWN > DEFERRED > PASS` (empty arrays evaluate to `PASS`), which is what `rule_ok(ruleId)` returns. `report.status` and `no_blocking(kind)` inspect each row result and ignore branch-control `FAIL` results on `visible`, `required`, and `enabled` rules (because a `FAIL` there simply means hidden, optional, or disabled, `RULES-1.1.5` and `RULES-1.1.9`). Reading a field you write causes `CYCLE_DETECTED` at compile time (except for `validate` rules), and multiple writers targeting the same field or overlapping container/member cause `DUPLICATE_WRITER`.

## Gates and screens

Schemas can declare multiple `gate` and `screen` rules and designate one `primaryGateId` and one `primaryScreenId` at the root:

```ts
const compiled = compile(
  JSON.stringify({
    schemaId: 'example_closeout',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_signed', primitive: 'boolean', control: 'checkbox' }],
    messages: { 'gate.step': { en: 'Not signed yet.' }, 'gate.check': { en: 'Check failed.' } },
    primaryGateId: 'r_step_gate',
    rules: [
      {
        ruleId: 'r_step_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.step',
        expr: 'true',
        gate: {
          hard: false,
          // Inactive until the record is signed: reports `{ active: false }` and `rule_ok` returns PASS.
          activeWhen: 'f_signed',
          items: [{ itemId: 'i_signed', expr: 'f_signed', messageKey: 'gate.check' }],
        },
      },
      {
        ruleId: 'r_closeout_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.check',
        expr: 'true',
        gate: {
          hard: false,
          items: [{ itemId: 'i_step', expr: 'rule_ok("r_step_gate")', messageKey: 'gate.check' }],
        },
      },
    ],
  }),
);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

const report = evaluate(compiled.schema, { values: { f_signed: false } }, {});
report.primaryGateId; // 'r_step_gate'
report.gates?.['r_step_gate']; // { active: false }
report.gates?.['r_closeout_gate']; // { items: [{ itemId: 'i_step', status: 'PASS', ... }] }
```

Call `evaluateGate(compiled, input, env, overrides)` to evaluate the primary gate and validate any supplied overrides. Compute the hash to bind an approval with `gateInputHash(compiled, input, env, report, gateId)`. `evaluateGate` validates every override against its target gate's `inputHash`, `ruleHash`, `behaviorHash`, and `hard` flag, reporting rejected overrides inline as `malformed`, `hard_gate`, `stale`, `unknown_gate`, `no_gate`, or `unreadable_input`.

`toGateOverride` accepts exactly six fields and rejects any self-approved status field as `malformed`. `applyApprovedOverrides(report, gateRuleId, accepted, deniedFields)` is a lower-level replay helper for already-verified overrides; it throws `AxiomError` on mismatches and cannot check `inputHash` or `hard` flags on its own, so always route unvetted overrides through `evaluateGate`.

`GateReport` is a union: active gates contain `items`, while inactive gates contain `{ active: false }`. Use `gateItemsOf(gate)` to read items cleanly.

## Schema evolution and signature verification

Schema versions track field declarations by `fieldId` independently of layout placement, so moving fields between containers needs no migration. Keep published versions in a `SchemaCatalogue` (`ReadonlyMap<number, CompiledSchema>`) and define per-hop transforms in `Upcasters` (`ReadonlyMap<sourceVersion, ReadonlyMap<fieldId, Upcaster>>`). Versions without an upcaster map act as identity steps.

```ts
import { selectEffectiveSchema, upcastRecord, verifySignature } from '@azx-pbc/axiom-runtime';

const selection = selectEffectiveSchema(catalogue, { recordedVersion: 2, adoptInFlight: false });
if (selection.kind === 'selected') {
  // `first` is always the recorded version; `second` is set only when adopting
  // the newest retained version for an in-flight draft.
}

const upcast = upcastRecord({
  values: stored,
  from: 1,
  to: 3,
  catalogue,
  upcasters,
  // Money conversions use the explicit rate and as-of date your app recorded.
  currency: { asOf: '2026-01-15', rates: [{ from: 'AUD', to: 'USD', rate: '0.65' }] },
});
if (upcast.kind === 'upcasted') {
  // `values` is a fresh tree at `schemaVersion`; omitted fields stay omitted.
}

// Verify stored signatures against the original stored record before upcasting covered fields.
const verification = verifySignature(catalogue, { values: stored }, 'f_signature', signature);
```

`upcastRecord` returns either `{ kind: 'upcasted', ... }` or a typed `UpcastRefusal` error (`version_not_retained`, `no_path`, `field_unresolved`, or `value_refused`, which reports the cause without leaking the field value). Empty records, empty arrays, explicit `null` values, and blank rows are preserved, and missing containers are never synthesized. `selectEffectiveSchema` returns `version_not_retained` if the recorded version is missing from `catalogue`.

`verifySignature(catalogue, input, signatureFieldId, signature, options?)` looks up the signature's recorded schema version and recomputes its digest over the covered fields. Pass `options.assignedRowKeys` when covered fields belong to an `assigned` array; omitting it marks those rows `unverifiable`. Signatures remain valid across layout changes and upcasts (editing a covered value afterward requires re-signing), and a signature whose recorded schema version the catalogue no longer retains reports `unverifiable` carrying the `UNKNOWN_SCHEMA_VERSION` diagnostic instead of `tampered`.

### Artifact validation at entry

Every artifact evaluation and projection entry (`evaluate()`, `evaluateReadiness()`, `explain()`, `evaluateGate()`, `tryEvaluateGate()`, `gateInputHash()`, `gateInputHashOrNone()`, `evaluateSubmission()`, `tryEvaluateSubmission()`, `submissionVerdict()`, `exportSubmission()`, `tryExportSubmission()`, `projectSubmission()`, `tryProjectSubmission()`, `findUnattestedWriteOnly()`, `evaluatePresentation()`, `evaluateForm()`, `describeFormState()`, `tryDescribeFormState()`, `deriveFormState()`, `describeArtifact()`, and `createEngine()`) checks the top-level artifact receipt (`exprVersion === 1`, string `schemaId`, positive safe-integer `schemaVersion`, array `fields`, closed root members, valid `producerVersion`, `target`, `onHide`, and `composition` if present, and `context` when present as an object whose `roots` list holds objects with a string `path`) and throws `TypeError` on mismatches (including through `try*` doors). `evaluateExpr()` instead checks the standalone-expression receipt: `exprVersion === 1`, an expression tree and declaration table, plus any declared field list, context declaration, and positive safe-integer `schemaVersion`. Nested declarations are trusted to come from `@azx-pbc/axiom-compiler` or a digest-verified cache.

### Dataset text at entry

A supporting dataset reaches a browser or Hermes host as untrusted text, and that host cannot run the compiler. `parseLookupTableDocument(text)` reads the text as restricted JSON and checks the closed dataset contract (`spec/metaschema/dataset.v1.json`), answering either `{ ok: true, document }` or `{ ok: false, path, reason }` naming the member to repair; `isLookupTableDocument(value)` narrows a value you already parsed. Neither throws: a value that is not a string, text over the 16 MiB UTF-8 input ceiling, and a document over any dataset bound are refusals like a malformed one. `MemoryLookupStore` admits through the same reader, so a document a client parses is a document the store resolves against, and it reports the exact cell path of a refused value.

The four bounds are published as the frozen `DATASET_LIMITS` on `@azx-pbc/axiom-runtime/lookup` (`maxInputBytes` 16 MiB, `maxRows` 50,000, `maxColumns` 256, `maxCellBytes` 64 KiB), and `@azx-pbc/axiom-compiler` derives its own dataset limits from the same object. A table states at most 50,000 rows (or `set` `values` entries), at most 256 logical columns (reserved `rowId` and `outcome` columns included), and at most 64 KiB of UTF-8 per scalar cell. The 16 MiB ceiling bounds the text `parseLookupTableDocument` reads; `MemoryLookupStore` receives a document as a value and enforces the other three, so the input ceiling belongs to the code that parses text.

```ts
import { parseLookupTableDocument } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';

const reading = parseLookupTableDocument(await response.text());
if (!reading.ok) throw new Error(`the dataset states ${reading.path}: ${reading.reason}`);
const store = new MemoryLookupStore([reading.document]);
```

### Host values and canonical scalars

`AddressValue` admits an optional `postalCode` (a non-empty string when present) for addresses
without one: countries that declare no postal codes and geocoder replies that stop short of the
postal tier. The empty string is still refused, and the other members keep their rules.

Device readings arrive as fixed-precision text (`"51.454500000"`) that the wire's decimal spelling
refuses. `canonicalizeDecimalText(text)` is the host-boundary constructor of the `DecimalString`
brand: it drops trailing fractional zeros (`"-0.00"` becomes `"0"`) and refuses anything that is
not fixed-decimal text. `toCoordinateValue({ latitude, longitude, accuracy? })` canonicalises each
member and then reads the result through the same wire checks a submitted coordinate faces, so a
value it returns is a value the boundary accepts and one it cannot satisfy throws `AxiomError`.

```ts
import { canonicalizeDecimalText, toCoordinateValue } from '@azx-pbc/axiom-runtime';

canonicalizeDecimalText('51.454500000'); // '51.4545'
const where = toCoordinateValue({ latitude: '-0.00', longitude: '51.454500000' });
```

`isTimeslotValue(value)` answers the wire's `timeslot` question without throwing, for a caller that
holds an untyped value and no declaration to read it against: a plain record with exactly the four
members the shape declares, a non-empty well-formed `slotId`, a civil `localDate`, two canonical
instants, and `start < end`. It answers `false` for `null`, which the wire reads as the empty slot,
because a caller asking this question holds a record it means to paint. A renderer asks it of every
value it paints, so it copies nothing and runs no boundary admission (without incrementing
wire-validation counters); `toWireValue(value, path, { primitive: 'timeslot' })` stays the reader
that refuses with a path and a reason when a value has to be admitted.

## Pinned dataset admission

Two narrow doors expose the dataset checks offline admission uses. `datasetDigestMismatch(pin, actual)` on `./lookup` is the one digest comparison: it returns `undefined` when a pinned digest agrees with the canonical digest of a held table and a `DatasetDigestMismatch` naming `tableId`, `tableVersion`, `expected`, and `actual` when they differ. `admitPinnedDatasets({ pins, tables, recordDate })` on `./cache` admits a complete pin list, including server-only pins, through the same table admission sequence as `admitOfflineArtifact` and returns `{ kind: 'admitted' }` or a `DatasetRefusal` (`no_record_date`, `table_digest_missing`, `table_missing`, `table_digest_mismatch`, or `table_stale`). A pin without `sha256` refuses `table_digest_missing` at digest verification; an earlier `no_record_date` refusal takes precedence.

## Public surface

Every door is an `exports` entry of the manifest: `.`, `./evaluate`, `./describe`, `./lookup`, `./cache`, `./offline-sqlite`, `./messages`, `./messages/categories`, `./docs`, `./testing`.
The last two (`./docs` and `./testing`) are internal documentation and test helpers with no stability guarantee.

For minimal bundle size on React Native / Hermes (where Metro does not tree-shake unused exports), import stateless evaluation from the narrow entry point:

```ts
import { evaluate } from '@azx-pbc/axiom-runtime/evaluate';
```

Every export on `./evaluate` is also re-exported from `.`. The narrow import loads only the stateless evaluator graph, skipping the stateful session engine, schema evolution, layout presentation, and form-state derivation modules.

| Purpose                                    | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Door                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Evaluation, gates and audit                | `evaluate`, `evaluateReadiness`, `evaluateSubmission`, `tryEvaluateSubmission`, `submissionVerdict`, `explain`, `evaluateExpr`, `evaluateGate`, `tryEvaluateGate`, `exportSubmission`, `tryExportSubmission`, `findUnattestedWriteOnly`, `artifactBehaviour`, `isArtifactBehaviourOf`, `decideGate`, `gateOutcome`, `gateStatusUnderPolicy`, `decidedGateStatus`, `gateItemCommitments`, `gateItemsOf`, `gateInputHash`, `gateInputHashOrNone`, `readGateOverrides`, `applyApprovedOverrides`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `.`                     |
| Stateless evaluation (minimal bundle)      | `evaluate`, `explain`, `evaluateSubmission`, `tryEvaluateSubmission`, `evaluateGate`, `tryEvaluateGate`, `exportSubmission`, `tryExportSubmission`, `evaluationBudget`, `findUnattestedWriteOnly`, `artifactBehaviour`, `isArtifactBehaviourOf`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `./evaluate`            |
| Artifact field inventory                   | `describeArtifact`; types `ArtifactDescription`, `DescribedField`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `./describe`            |
| Declaration introspection and admission    | `declaredContextRoots`, `declaredContextKeys`, `declaredFieldIds`, `admitContextRoots`; types `DeclaredContextRoot`, `ContextRootsRefusal`, `ContextRootsAdmission`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `.`                     |
| Dependency graph and access                | `inspectDeps`, `ruleExpressions`, `ruleReads`, `ruleContextReads`, `gateItemReads`, `collectReadRefs`, `recordIndexFromDeclarations`, `isContextRootPath`, `ruleOkTargets`, `ruleTargets`, `createAccessResolver`, `resolveOverlay`, `accessFor`, `ruleReadFor`, `meetAccess`, `projectAccessEntries`, `createAccessWindow`, `fieldKey`, `checkWrite`, `permitsUserWrite`, `WriteRefusedError`, `firingBranch`, `isFiring`, `isRuleKind`, `RULE_KINDS`, `unreachableBranchOf`, `describeFormState`, `tryDescribeFormState`, `deriveFormState`, `evaluateForm`, `projectSubmission`, `tryProjectSubmission`, `sealReport`                                                                                                                                                                                                                                                                                                                                                                                                                   | `.`                     |
| Value-free readiness projection            | `valueFreeReadiness`; types `ValueFreeReadiness`, `ValueFreeBlocker`, `ValueFreeUndeterminedCheck`, `ValueFreeSkippedCheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `.`                     |
| Stateful sessions                          | `createEngine`, `SessionRefusedError`, `createCancellationPort`; types `Engine`, `EngineConfig`, `EngineOutcome`, `EngineOperation`, `EnginePatch`, `EnginePorts`, `EngineCandidate`, `CandidateOutcome`, `EngineFieldState`, `EngineFieldExplanation`, `EngineFieldDeps`, `LastPass`, `SessionRefusal`, `IdFactory`, `EvaluationObserver`, `CancellationPort`, `CancellationSignal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `.`                     |
| Option identity and eligibility            | `optionEligibility`, `ineligibleOptionValue`, `ineligibleWireValue`, `OPTION_NO_LONGER_ELIGIBLE`; types `OptionItem`, `OptionValue`, `OptionDomain`, `OptionDomainEntry`, `OptionPage`, `OptionPageMeta`, `OptionDomains`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `.`                     |
| Layout presentation                        | `evaluatePresentation`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `.`                     |
| Exact decimals                             | `asDecimalString`, `canonicalizeDecimalText`, `tryDecimalString`, `parseDecimal`, `canonicalDecimal`, `roundDecimal`, `compareDecimalTexts`, `sumDecimalTexts`, `negateDecimalText`, `subtractDecimalTexts`, `multiplyDecimalTexts`, `divideRoundDecimal`, `powDecimal`, `AxiomDecimal`, `DECIMAL_PRECISION`, `POW_EXPONENT_SCALE_LIMIT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `.`                     |
| Money, logic and validation                | `toMoneyValue`, `moneyMinor`, `moneyFromMinor`, `compareMoney`, `moneyAdd`, `moneySub`, `and4`, `or4`, `not4`, `andAll`, `liftOutcome`, `sumDecimals`, `isEmailAddress`, `isE164PhoneNumber`, `isHttpUrl`, `compilePattern`, `matchCompiledPattern`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `.`                     |
| Civil dates and instants                   | `isLeapYear`, `daysInMonth`, `daysFromCivil`, `civilFromDays`, `parsePlainDate`, `assertCivilDate`, `formatPlainDate`, `addDays`, `addMonths`, `daysBetween`, `monthsBetween`, `parseInstant`, `instantToEpochMilliseconds`, `minutesBetweenInstants`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `.`                     |
| Restricted JSON, hashing, signatures       | `parseRestrictedJson`, `copyRestricted`, `canonicalizeRestricted`, `canonicalHash`, `sha256Hex`, `sha256HexOfBytes`, `compareCodePoints`, `signatureBinding`, `digestsMatch`, `verifySignature`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `.`                     |
| UTF-8 text and bytes                       | `decodeUtf8Strict`, `utf8BytesOf`; type `Utf8DecodeOutcome`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `.`                     |
| Schema evolution                           | `upcastRecord`, `selectEffectiveSchema`, `currencyRate`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `.`                     |
| Wire boundary                              | `readArtifact`, `wireDeclarationOf`, `memberOf`, `rowKeyValue`, `rowKeyToken`, `toWireValue`, `toCoordinateValue`, `isTimeslotValue`, `toFieldRef`, `toAccessEntry`, `toGateOverride`, `toLookupPort`, `toEvaluationInput`, `toSubmissionInput`, `toEvaluationEnv`, `toEvaluationRecord`, `toContextRoots`, `refusalOf`, `isRecord`, `isWireValue`, `sameWireValue`, `isIntrinsicPrimitive`, `intrinsicMembers`; types `BoundaryRefusal`, `SubmissionEvaluation`, `SubmissionAuthority`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `.`                     |
| Operators, controls, patterns and budgets  | `isImplementedOperator`, `applyBuiltin`, `IMPLEMENTED_OPERATORS`, `EXPR_OPERATORS`, `BUILTIN_OPERATORS`, `COMPARISON_OPERATORS`, `ARITHMETIC_OPERATORS`, `DATASET_BUILTINS`, `PRIMITIVES`, `ITEM_PRIMITIVES`, `CONTROLS`, `TIERS`, `DEFAULT_EVALUATION_TIER`, `DEFAULT_EVIDENCE_TIER`, `isTier`, `DECIMAL_TEXT_PATTERN`, `PLAIN_DATE_PATTERN`, `INSTANT_PATTERN`, `CURRENCY_CODE_PATTERN`, `IDENTIFIER_PATTERN`, `CODE_PATTERN`, `SHA256_HEX_PATTERN`, `MIME_TYPE_PATTERN`, `evaluationBudget`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `.`                     |
| Diagnostics, sentinels, errors, locale     | `DIAGNOSTICS`, `diagnosticDoc`, `RUNTIME_DIAGNOSTIC_CODES`, `COMPILE_DIAGNOSTIC_CODES`, `isRuntimeDiagnosticCode`, `UNKNOWN`, `DEFERRED`, `isUndetermined`, `isReservedContextRoot`, `RESERVED_CONTEXT_ROOTS`, `AxiomError`, `JsonIngestError`, `assertNever`, `resolveSchemaLocale`, `directionOf`, `Direction`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `.`                     |
| Types: artifact and rules                  | `CompiledSchema`, `CompiledField`, `CompiledRule`, `CompiledMessage`, `CompiledMessageEntry`, `CompiledExpression`, `CompiledPattern`, `LayoutNode`, `ContextRoot`, `ReservedContextRoot`, `ExpressionDeclarations`, `FieldItem`, `FieldOption`, `OptionSource`, `LiteralDomain`, `Control`, `Primitive`, `ItemPrimitive`, `ScalarPrimitive`, `Tier`, `RuleKind`, `RuleScope`, `Severity`, `RuleBehaviour`, `RuleGate`, `ComputedDependency`, `ComputedValue`, `OnHidePolicy`, `ReadRef`, `CollectedReads`, `RecordIndex`, `FieldRef`, `CoveredValue`, `UnreachableBranch`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `.`                     |
| Types: rule declarations                   | `ValidateRule`, `VisibleRule`, `RequiredRule`, `EnabledRule`, `ComputeRule`, `DefaultComputeRule`, `GateRule`, `GateItemDeclaration`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `.`                     |
| Types: expression tree                     | `ExprNode`, `ExprOperator`, `ComparisonOperator`, `ArithmeticOperator`, `CallOperator`, `BuiltinOperator`, `LiteralNode`, `PathNode`, `CompareNode`, `CallNode`, `ListNode`, `AndNode`, `OrNode`, `NotNode`, `IfNode`, `CoalesceNode`, `ComprehensionNode`, `ComprehensionBinder`, `MessageNode`, `MessageContentNode`, `MessageArgumentNode`, `MessagePluralNode`, `MessagePoundNode`, `MessageSelectNode`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `.`                     |
| Types: evaluation, access and form state   | `EvaluationInput`, `EvaluationEnv`, `EvaluationReport`, `ReportFacts`, `EvaluationBudget`, `EvaluationExplanation`, `RuleResult`, `RuleExplanation`, `RuleDependency`, `Outcome`, `RuntimeValue`, `Undetermined`, `AccessEntry`, `AccessOverlay`, `AccessOverlayRule`, `AccessWindow`, `ResolvedAccess`, `FormState`, `FormStateOptions`, `FormSnapshot`, `SubmissionSnapshot`, `SubmissionExportOptions`, `SubmissionProjectionOptions`, `FormFieldState`, `FormRowState`, `ArrayCardinality`, `ValueState`, `WithheldReason`, `RequiredStatus`, `RowAddressing`, `FormBlocker`, `FormGateState`, `FormScreenState`, `FormUndeterminedCheck`, `FormUndeterminedComputation`, `GateOutcome`, `SubmissionVerdict`, `FieldComputation`, `FieldMessage`, `AccessResolver`, `FieldAccess`, `FieldAccessState`, `ReportAccessEntry`, `WriteOrigin`, `WriteRefusal`, `WriteRefusalCode`, `WriteRequest`, `Diagnostic`, `DiagnosticCode`, `RuntimeDiagnosticCode`, `CompileDiagnosticCode`, `DiagnosticDoc`, `JsonIngestReason`, `ExprEvaluation` | `.`                     |
| Types: layout presentation                 | `LayoutNodeView`, `LayoutSectionView`, `LayoutGroupView`, `LayoutWizardView`, `LayoutStepView`, `LayoutFieldView`, `LayoutHeadingView`, `LayoutCalloutView`, `LayoutDividerView`, `LayoutSopBlockView`, `LayoutSummaryCardView`, `LayoutReadoutView`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `.`                     |
| Types: gates, screens and dependency graph | `GateDecision`, `GateEvaluation`, `GateItemResult`, `GateOverride`, `GateOverrideOutcome`, `GateOverrideRefusal`, `GatePolicy`, `GateRefusal`, `GateReport`, `GateVerdict`, `GatesReport`, `ReadOverrides`, `ScreenOutcome`, `ScreenReason`, `ScreenReasonDeclaration`, `ScreenReport`, `ScreenRule`, `ScreensReport`, `DependencyInspection`, `DependencyInspectionOptions`, `DependencyProblem`, `DependencyReport`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `.`                     |
| Types: wire values and datasets            | `WireValue`, `WireRecord`, `WireDeclaration`, `ScalarWireValue`, `MoneyValue`, `TimeslotValue`, `PlainDate`, `DecimalString`, `RoundingMode`, `SignatureVerification`, `StoredSignature`, `ArtifactBehaviour`, `DatasetRef`, `DatasetDeclaration`, `DatasetColumn`, `HitPolicy`, `TableKind`, `TableBinding`, `LookupPort`, `LookupRow`, `LookupResolution`, `LookupProvenance`, `LookupMissReason`, `ResolvedTable`, `ResolvedLookupProvenance`, `StaleLookupProvenance`, `SetResolution`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `.`                     |
| Types: schema evolution                    | `SchemaCatalogue`, `Upcasters`, `Upcaster`, `UpcastDecision`, `UpcastContext`, `UpcastRequest`, `UpcastedRecord`, `UpcastOutcome`, `UpcastRefusal`, `VersionNotRetainedRefusal`, `NoPathRefusal`, `FieldUnresolvedRefusal`, `ValueRefusedRefusal`, `CurrencyContext`, `CurrencyRate`, `SelectEffectiveSchemaRequest`, `SchemaSelection`, `EffectiveSchema`, `SelectionRefusal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `.`                     |
| Dataset document reader                    | `parseLookupTableDocument`, `isLookupTableDocument`; type `LookupTableParseResult`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `.`                     |
| Lookup store and resolution                | `parseLookupTableDocument`, `isLookupTableDocument`, `MemoryLookupStore`, `datasetDigestMismatch`, `datasetInstallationProblems`, `toProvenance`, `resolveDatasetPins`, `DATASET_LIMITS`; types `LookupPort`, `DigestBearingPort`, `LookupTableDocument`, `LookupResolution`, `LookupProvenance`, `ResolvedTable`, `SetResolution`, `DatasetInstallationProblem`, `DatasetDigestMismatch`, `DatasetPinMissReason`, `ResolvedDatasetPin`, `DatasetLimits`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `./lookup`              |
| Offline artifact readiness and storage     | `admitOfflineArtifact`, `admitPinnedDatasets`, `checkReadiness`, `verifyArtifactHash`, `readSealedReport`, `MemoryOfflineStore`, `UnreadableDraftError`; types `OfflineArtifactRequest`, `OfflineAdmission`, `OfflineRefusal`, `PinnedDatasetPin`, `PinnedDatasetRequest`, `DatasetRefusal`, `DatasetAdmission`, `ArtifactRequirement`, `AvailableArtifact`, `RequiredDateRange`, `ReadinessReport`, `ArtifactBytes`, `UnboundDatasetPin`, `OfflineStore`, `ClosableOfflineStore`, `ArtifactPin`, `DatasetPin`, `StoredArtifact`, `StoredDataset`, `StoredDraft`, `StoredReport`, `SubmissionEnvelope`, `SubmissionStatus`, `StoredSubmission`, `ReclaimStaleRequest`, `ClaimRequest`, `SubmissionClaim`, `PublishRequest`, `PublishResult`, `PublishRefusal`, `UnpinnedDataset`, `EnqueueOutcome`, `SealedReportAdmission`                                                                                                                                                                                                                | `./cache`               |
| SQLite offline store adapter               | `createSqliteOfflineStore`, `fromExpoSqlite`, `fromSyncSqlite`; types `SqliteOfflineStore`, `SqliteBindValue`, `SqliteColumnValue`, `SqliteRow`, `SqliteRunResult`, `SqliteConnection`, `SqliteDatabase`, `ExpoSqliteConnectionLike`, `ExpoSqliteDatabaseLike`, `SyncSqliteStatementLike`, `SyncSqliteDatabaseLike`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `./offline-sqlite`      |
| Message rendering and locale selection     | `formatMessage`, `formatCatalogueMessage`, `cardinalCategory`; types `MessageParam`, `PluralCategory`, `LocaleCatalogue`, `SchemaLocaleMatch`, `SchemaLocaleOptions`, `SchemaLocaleRefusal`, `SchemaLocaleResolution`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `./messages`            |
| Cardinal category lists (compiler-facing)  | `cardinalCategories`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `./messages/categories` |

`PRIMITIVES` states the seventeen wire primitives in model order (`Primitive` is its union), while `ITEM_PRIMITIVES` names the item subset and `CONTROLS` the control-hint vocabulary.

`tryExportSubmission` returns `SubmissionExportResult`; its row-identity members are typed as `SubmissionRowIdentity`, `ExportedRowIdentity`, and `NaturalRowIdentity`.

`valueFreeReadiness(readiness)` returns a closed allowlist projection for logging readiness or returning blocker diagnostics across a trust boundary. It keeps kind discriminants, artifact identifiers, artifact `messageKey`s, counts, limits, bounds, scales, indices, outcomes and causes, and the projected `skippedChecks`, and drops every value-bearing member (`params` and their withheld flag, row keys and names, held values, refused paths, suggestions, option codes, source text, gate field lists, screen reasons). A `messageKey` arrives without its parameters, so map the key to a generic sentence in your own catalogue rather than rendering a respondent's value.

Schema evolution also exports `sameValueDomain`, `unpairableRows`, `unresolvedUpcasters`, and the `ValueDomainDeclaration` type for revision classifiers that inspect domain compatibility and row pairing.

## Layout presentation

`evaluatePresentation(compiled, input, env?)` evaluates the layout tree and returns node views containing message keys (for `resolveSchemaLocale` and `formatMessage`), evaluated `params`, summary-card `readouts`, and `visible` / `empty` flags. Presentation runs in an isolated pass so layout `visibleWhen` and readout expressions never modify `report.access`, `report.lookups`, `report.diagnostics`, or `reportHash`.

Layout containers hide only when `visibleWhen` evaluates to `false` (`UNKNOWN`, `DEFERRED`, and evaluation errors keep them visible). Stored `write_only` and `masked` values evaluate as `UNKNOWN` in readouts to prevent disclosure, and fields hidden with `onHide: "exclude"` are omitted. `hideWhenEmpty` checks field presence (so `write_only` and `masked` fields keep a container non-empty, while `hidden` fields collapse it). Wizard step navigation remains in your UI.

## Form state

`describeFormState()` evaluates a record and returns `{ report, fields, gates, screens, blockers, ready, hasDeferredChecks }`. `deriveFormState()` computes the same shape from an existing `evaluateForm()` snapshot.

To avoid unnecessary hashing during UI updates, `state.report` contains the frozen report body without `reportHash`. Call `sealReport(body)` when you need the SHA-256 digest (`evaluate()` seals automatically, and `engine.report()` seals once per committed state).

```ts
import { describeFormState } from '@azx-pbc/axiom-runtime';

const state = describeFormState(compiled.schema, {
  values: { f_note: 'hello' },
  overlay: {
    accessVersion: 4,
    defaultAccess: 'read_only',
    rules: [{ kind: 'exact', match: 'f_note', access: 'read_write' }],
  },
});
state.ready; // true when nothing visible is missing, blocked, or failed
```

Each entry in `fields` includes `value` (`ValueState`: `value`, `absent`, or `withheld` with reason `masked`, `hidden`, `write_only`, or `redacted`), `visible`, `enabled`, `required`, `writable`, `fillable`, `systemComputed`, `missingRequired` (`missing`, `satisfied`, or `undetermined`), `computation`, `messages`, and `invalidValue`. Arrays also include `rowAddressing` (`natural`, `value`, `assigned`, `unsupported`), `addressableRows`, and per-row state.

`ready` checks only what a user can fix: no visible blocking errors, no visible missing required fields, and every blocking screen at `SCREEN_PASS`. A hidden field does not block (`RULES-1.1.5`), and a deferred server check can leave `ready: true` with `hasDeferredChecks: true`.

For fields using `optionSource: { kind: 'host' }`, pass loaded options via `options.optionDomains` (a `ReadonlyMap` keyed by `fieldKey`). Each map entry is an `OptionDomainEntry`: either a bare `readonly OptionItem[]`, which is shorthand for `{ items, complete: true }`, or an `OptionDomain` `{ items, complete }` that states whether `items` exhausts the domain for this basis. A complete domain reports a held selection missing from `items` in `invalidValue` without clearing the user's value (`[MODEL-3.1.8]`, `[DATA-5.1.3]`); a domain with `complete: false` is partial evidence, so absence from `items` states no refusal, while loaded items still answer availability and late-bound type diagnostics. Existing direct callers that pass bare arrays keep compiling and keep complete behavior. A caller that reads an entry from `OptionDomains` must now narrow `OptionDomainEntry` before treating it as an array; writers need no migration. Wrap a partial page list in `{ items, complete: false }` until the domain is exhausted.

In `@azx-pbc/axiom-react`, a host loader answers `OptionPages` (the page machine behind `useAsyncOptions`) with an `OptionPage` (`items`, `nextCursor`, optional `domainComplete`) whose `items` carries at most the requested `pageSize`: clamp the upstream limit to `pageSize`, because `OptionPages` refuses a page carrying more items and never trims it. Set `domainComplete: false` on a `nextCursor: null` page when a loader intentionally returns a bounded, windowed or top-N subset. A page may attach `meta`, typed as `OptionPageMeta`, a record of canonical wire values (the time zone a slot page was answered for, per-day counts): `OptionPages` validates `meta` as a wire value at the page boundary, deep-copies it and freezes it, and carries it on the option-page state for the host to read without interpreting it. The runtime defines `OptionPage`, `OptionPageMeta`, `OptionDomain` and `OptionDomainEntry` as types and does not itself validate a page. `ineligibleOptionValue(selected, items)` and `optionEligibility` compare options by strict wire value (`sameWireValue`); they judge a supplied closed list, so a caller holding partial evidence must not treat absence from that list as a readiness refusal. Declared `options` domains use `optionCodeValue(field, code)` (`[MODEL-3.1.5]`), and `field`-backed option sources check against the referenced array (staying undecided if access withholds the source array).

### Access overlays

Pass an `AccessOverlay` (`{ accessVersion, defaultAccess, allowMaskedRead?, rules[] }`) with rules at `exact`, `template`, `container`, or `section` specificity. Exact row matches include the row key type (`f_rows@number:7` vs `f_rows@string:7`). The most specific matching level wins, rules at the same level combine via `meetAccess`, and omitted overlays default to `read_only`.

`allowMaskedRead` lets rule expressions read `masked` or `hidden` fields while still withholding them from field delivery, message parameters, lookup keys, and presentation readouts (it never lifts stored `write_only` values). Note that a `compute` or `defaultCompute` rule reading a lifted field writes its result to its target field; if that target should not expose derived secrets, set the target's own access to `masked`, `hidden`, or `write_only`. Supply either `overlay` or a pre-resolved `access` array (supplying both or a conflicting `env.accessVersion` raises `ENGINE_ERROR`).

## Stateful sessions

`createEngine(compiled, { input, env, identity, ports })` creates a stateful form session. Each commit runs a four-phase incremental pass (recompute writers, re-evaluate dependent rules, refresh diagnostics, update views) covering only the dependency closure of changed fields. `engine.report()` produces the exact same bytes and `reportHash` as a stateless `evaluate()` call.

```ts
import { createEngine } from '@azx-pbc/axiom-runtime';

const engine = createEngine(compiled.schema, {
  input: {
    values: { f_note: 'hello' },
    overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
  },
  ports: { idFactory: () => crypto.randomUUID() },
});

engine.setValue({ fieldId: 'f_note' }, 'hello there', 'user');
engine.getField('f_note').value; // { kind: 'value', value: 'hello there' }
engine.lastPass().ruleEvaluations; // { r_note: 1 } (only dependent rules ran)
engine.report().reportHash; // matches stateless evaluate()
```

- **Operations**: `setValue`, `setNull`, `removeValue`, `setContext`, `setEnv`, `setAccess`, `batch`, `append`, `insert`, `remove`, `move`, and `moveRow`. Value writes specify an origin (`user`, `system`, `hydrate`, `sync`) and go through `checkWrite` so rejected writes mutate nothing. `batch` commits atomically or aborts completely on any error. `setAccess` increments `accessVersion`, drops revoked subscriptions before notifying, and records dropped queued writes in `lastPass().dropped`.
- **Row identity**: Record arrays use `natural` (a string or integer row field) or `assigned` (ids from `idFactory`). Scalar and attachment arrays with an option domain use `value` addressing automatically (with no `rowKey` declared); freeform arrays declare `assigned`. `engine.rowManifest()` returns a copy of the assigned row-id order to persist alongside `engine.values()` and pass back as `identity` when resuming drafts (host session bookkeeping, not access-filtered; withheld assigned arrays retain their ids; do not render withheld row counts or diagnostics from it, and align manifest entries with a projected `exportSubmission()` subset before replaying via `identity`). `engine.rowIdentity(options?)` is the export-aligned counterpart: one entry per exported repeating array whose rows carry an identity, stating assigned ids or each exported natural row's own key, and never a key `[ACCESS-1.3.4]` forbids quoting. Value lists, unkeyed arrays, and arrays inside arrays have no entry. Nested arrays inside arrays report `rowAddressing: 'unsupported'` and fail row-addressed operations with `IDENTITY_UNSUPPORTED`. Duplicate or cleared keys fail with `ROW_KEY_DUPLICATE` or `IDENTITY_UNSUPPORTED`.
- **Observation**: `getField(fieldId, rowKey?)` returns a referentially stable frozen snapshot while unchanged. `getFormState()`, `lastPass()`, `explainField()`, `inspectFieldDeps()`, and `sessionWrites()` inspect state without side effects. Each explained rule entry carries its declared target metadata (`fieldId`, `targetFieldId`, and `overrideFieldId` where declared) plus `overridden: true` when an active companion override displaced the default. Selection is row-exact: omitting `rowKey` for an `item`-scoped rule reports `status: 'UNKNOWN'` with no `overridden` or `preOverrideDefault` rather than borrowing a row's answer; pass the exact `rowKey` to inspect a row. `explainField(fieldId, rowKey?, { includePreOverrideDefaults: true })` additionally evaluates only the selected binding's overridden `defaultCompute` rules on demand at their writer point on an isolated pass (evaluating only the named row for an `item`-scoped rule and skipping `item`-scoped rules when `rowKey` is omitted) and reports what each active override displaced; without the option no extra rule runs and committed state, the sealed report, and `lastPass()` are untouched.
- **Previews and proposals**: `preview(operations)` evaluates edits without mutating state. `propose(operations)` adds a `CandidateDelta` summarizing changed blockers, computations, checks, values, rows, and option domains (`ProposedCandidate`, `CandidateDelta`, `ChangedComputation`, `PendingCheck`, `StructuralWrite`). `commit(candidate)` applies the exact previewed state (reusing any minted row ids) and fails if the session has moved on or does not own the candidate. `exportSubmission()` exports committed state through `onHide: "exclude"` and withholds redacted fields (failing closed if a signature covers a withheld field).
- **Ports and listeners**: Supply `idFactory` when using `assigned` arrays, `observer` to monitor rule evaluations, and `onListenerError` to catch listener exceptions (without rolling back commits; without `onListenerError`, remaining listeners still run and the first error is rethrown afterward).
- **Session errors (`SessionRefusal`)**: Returned as tagged objects with codes `ACCESS_DENIED`, `DISABLED`, `ROW_UNADDRESSABLE`, `INVALID_VALUE`, `ROW_KEY_DUPLICATE`, `ROW_KEY_NOT_FOUND`, `IDENTITY_UNSUPPORTED`, `ID_FACTORY_REQUIRED`, `ROW_INDEX_OUT_OF_RANGE`, `UNKNOWN_CONTEXT_ROOT`, and `STALE_BASIS`. Invalid initial identities throw `SessionRefusedError` at open.

### Client access overlays vs. backend security

Access overlays control what the UI shows and allows users to edit. Because users control the client environment, your backend must always:

1. **Redact or omit restricted fields on read** before sending records to the device.
2. **Validate and authorize on write** by re-evaluating submissions server-side with your own overlay, environment, record date, and `tier: 'server'` (`[ACCESS-7.1.1]` to `[ACCESS-7.1.6]`).

## Errors and limits

Rule failures and runtime issues appear in `report.diagnostics` (`{ code, severity, messageKey, params, fieldId, rowKey, ruleId }`). Boundary parsers (`toWireValue`, `parsePlainDate`, `parseRestrictedJson`) throw `AxiomError` or `JsonIngestError` (with `offset`, `path`, and `reason`).

Common runtime codes: `UNDETERMINED`, `ENGINE_ERROR`, `STALE_DATA`, `ACCESS_DENIED`, `DEFERRED_SERVER_CHECK`, `REQUIRED_UNKNOWN`, `SIGNATURE_COVER_EXCLUDED`, `COST_BUDGET_EXCEEDED`, and `UNKNOWN_SCHEMA_VERSION` (a signature recorded against a schema version the catalogue no longer retains).

`checkWrite` returns a `WriteRefusal` (thrown as `WriteRefusedError` by React field hooks) with `ACCESS_DENIED`, `DISABLED`, `ROW_UNADDRESSABLE`, or `INVALID_VALUE`.

Built-in runtime limits:

- **Decimals**: 34 significant digits (`DECIMAL_PRECISION`), no scientific notation in canonical output (exponents beyond 4096 fail), and `pow` non-integer exponents allow at most 6 fractional digits.
- **Dates and instants**: Four-digit years `0000-01-01` through `9999-12-31`; UTC instants require exactly three fractional digits and a `Z` suffix.
- **Evaluation budget**: 1,000,000 nodes per rule (+128 per declared row), 128,000,000 nodes per pass, and up to 1,000,000 elements per comprehension (10,000 without a backing declaration).
- **Lookup tables**: `COLLECT` tables require `collectLimit` between 1 and 1000. A dataset document is bounded by `DATASET_LIMITS`: 16 MiB of UTF-8 text, 50,000 rows or `set` entries, 256 logical columns, and 64 KiB of UTF-8 per scalar cell.
- **Restricted JSON**: Up to 128 nesting levels; safe integers within `±(2^53 - 1)`; duplicate keys, `-0`, cycles, getters/accessors, symbol keys, and callable `toJSON` methods are rejected by `copyRestricted` and `canonicalizeRestricted` (a plain data property named `toJSON` hashes normally, `CANON-1.1.2`).
- **Messages**: Cardinal plural rules for 225 locales from a bundled CLDR registry.

## Environment

Runs identically on Node, browsers, and Hermes with zero calls to `Intl`, `Date`, `Math.random`, `eval`, DOM APIs, or Node built-ins (enforced by lint).

When `env.tier` is omitted, runtime evaluation defaults to `DEFAULT_EVALUATION_TIER` (`'client'`), returning `DEFERRED` for server-tier rules. Pass `{ tier: 'server' }` on your backend with a server-compiled artifact (evaluating a client artifact at `tier: 'server'` throws `AxiomError`). Compiler and test-evidence tools default to `DEFAULT_EVIDENCE_TIER` (`'server'`).

## Links

- [Root README](https://github.com/AZX-PBC-OSS/axiom/blob/main/README.md)
- [Model semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/model-v1.md), [expression semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/expr-v1.md), [rules](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/rules-v1.md), [canonical form](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/canonical-v1.md), [session engine](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/engine-v1.md)
- [Web example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/web) and [Node example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/engine-node)
- [Expression guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/guide.md) and [diagnostics catalogue](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/diagnostics.md)
