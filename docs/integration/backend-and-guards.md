# Backend evaluation, form rules, and agent loops

`@azx-pbc/axiom-runtime` is target-neutral: the same pure evaluation function that runs on a client
device also runs in your backend. You do not deploy a separate service or store runtime state inside
the library. On each request, you pass the compiled artifact, the server environment, and your
server-side authority (hydrated context, access rules, redacted field list, session writes, and
table lookups), while the HTTP request body supplies only the submitted field values. The engine
returns a canonical report and its deterministic `reportHash`.

Read alongside [the authoring contract](../llms.txt) (the schema and expression contract) and
[Context semantics](../../spec/semantics/context-v1.md) (what an evaluation can read).

## 1. An untrusted submission: `evaluateSubmission()` and `evaluateGate()`

Treat every incoming HTTP request body as `unknown`. Use
`evaluateSubmission(compiled, body, env?, authority?, trust?, options?)` as your backend entry point
for untrusted payloads.

The request `body` carries the user's submitted `values` (and, when needed for structural edits to
assigned record arrays, an optional `rowManifest`). Any host-owned member in `body`
(`context`, `overlay`, `access`, `redacted`, or `sessionWrites`) is rejected at `$.<member>`. Any
value targeting a field that the principal cannot write is also rejected. Pass all server-owned
facts through `authority: SubmissionAuthority`, which includes the `lookup` port and the server's
`heldValues` for non-writable fields. Provide either `authority.overlay` or `authority.access`, not
both; passing both is rejected at `authority.access`. Clients must never supply their own access
policy or server context.

TypeScript enforces this boundary at compile time as well. An unnarrowed `unknown` value passes into
`evaluateSubmission()` and is validated at runtime, whereas a typed value that can contain host-only
members (such as a stored projection or a pre-merged request object) fails to compile.

### Trust stances: the fifth argument

Validating the request body shape does not prove write authorization, signature custody, or dataset
membership. Pass an explicit `trust: SubmissionTrust` argument to declare what your backend expects
the engine to enforce:

| Stance                             | Enforcement behavior                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ kind: 'access', entries }`      | Uses your resolved access projection for the entire evaluation and validates every field in `body` through `checkWrite`. Writes to `read_only`, `masked`, or `hidden` bindings fail with `ACCESS_DENIED` (identifying the binding and access state); writes to fields disabled by an `enabled` rule fail with `DISABLED`. Passing `authority.overlay` or `authority.access` alongside `trust.entries` fails at `trust.entries` to prevent conflicting policies. |
| `{ kind: 'verified', signatures }` | Requires every `signature_ref` in `body` to match a server-captured blob, cover the exact `covers` field list, match the record's `schemaVersion`, and recompute to the stored digest. Any body signature without a matching capture fails.                                                                                                                                                                                                                     |
| `{ kind: 'trusted-host', reason }` | Declares that your backend already authorized `body` before calling the runtime. The `reason` string is required and is recorded alongside the result. Even with `trusted-host`, `evaluateSubmission()` still rejects host-only members (`context`, `overlay`, `access`, `redacted`, `sessionWrites`) inside `body`. By contrast, `submissionVerdict()` accepts them in `body` under `trusted-host` (see warning below).                                        |
| `{ kind: 'unstated' }` (default)   | Rejects every `signature_ref` in `body` (no capture was provided) and every undeclared table lookup, and does **not** enforce write permissions. The result reports `trust: 'unstated'`. Any server that persists submissions should pass `access` or `trusted-host`.                                                                                                                                                                                           |

`{ kind: 'access' }` also accepts `signatures`, letting your backend enforce write permissions and
verify server-captured signatures in one call.

In every trust stance, the artifact's `datasets` list acts as an allow-list for table reads. Because
a rehydrated artifact runs without a compiler in front of it, any rule referencing an undeclared
table fails with `TABLE_NOT_DECLARED` (identifying the rule ID and table). This check inspects every
slot a rule can read: its main expression, message parameters, screen reasons and their parameters,
a gate's `activeWhen` condition, and every gate item's expression and parameters.

**`outcome === 'evaluated'` is the parse answer; the decision is `readiness.verdict`.** When the
engine accepts the request shape, it returns both a sealed report (whose `status` reflects rules
only) and a separate `readiness` object. A declared `minItems` limit, media constraint, or hidden
section can leave `report.status` as `PASS` while `readiness.verdict` is `BLOCKED`. If your
handler persists records based on `outcome === 'evaluated'` or `report.status` alone, it will store
submissions that failed readiness checks.

### Merging server-owned fields: `authority.heldValues`

Clients should omit fields they are not allowed to write (for example, by submitting the writable
projection from `tryExportSubmission({ writableOnly: true })`). Pass the server's existing values
for the record in `authority.heldValues` (keyed by `fieldId`). Under `{ kind: 'access' }`, the
engine validates `heldValues` just like body values and reconciles them **beneath** the client's
writable answers using declaration-aware merging:

- **Fields and explicit clears:** Omitted keys preserve their held values, so rules that read a
  `read_only` field see the server's stored value. Explicit `null` clears a field unless protected
  held content cannot survive: clearing (`null`) a `record` or `array`, or replacing a scalar or
  value array with `[]`, fails with `ACCESS_DENIED` whenever a held non-writable, redacted,
  `signature_ref`, or unattested `write_only` descendant or element cannot survive. Intentional
  destructive clears over held `write_only` descendants require exact wire-typed descendant
  references in `authority.sessionWrites` (a container-only snapshot is not sufficient). Before
  those clear protections are consulted, replacing or clearing a non-empty held assigned record
  array without `options.identity` fails with `ROW_IDENTITY` at `$.values.<path>`. Assigned
  record arrays are those outside any enclosing array, including arrays nested under `record`
  fields; the refusal fires for an ancestor `null`, `[]`, a same-length replacement, or a body
  carrying only `rowManifest`. Supply the server's persisted assigned-row manifest in
  `options.identity` to reconcile the edit; omitting the array from `body.values` preserves its
  held rows without one.
- **Nested `record` containers:** Records merge member-wise recursively, keeping non-writable,
  redacted, and unattested `write_only` held members intact while applying writable client edits
  to sibling members.
- **Record `array` containers:** Rows reconcile by natural key or assigned row ID. Omitting a
  held keyed row that is non-writable, whose populated direct members are all withheld, or whose
  natural key is non-readable preserves it in predecessor-anchored order (and in the reconciled
  assigned `rowManifest`) rather than treating omission as a deletion proposal. Matched rows
  merge member-wise to preserve protected row members. Omitting a visible writable held row that
  contains a populated protected (`non-writable`, `redacted`, `signature_ref`, or unattested
  `write_only`) descendant fails with `ACCESS_DENIED` unless every held `write_only` descendant
  is attested with its exact wire-typed reference in `authority.sessionWrites` and no other lock
  remains.
- **Structural edits on assigned arrays (`body.rowManifest`):** Pass the server's persisted
  assigned-row manifest in `options.identity`; a body's `rowManifest` alone is not a substitute.
  For structural edits (adding, removing, or reordering rows) on assigned record arrays outside
  any enclosing array, including arrays nested under `record` fields, clients can include an
  optional `body.rowManifest` matching
  `tryExportSubmission({ writableOnly: true }).rowManifest` (validated at
  `$.rowManifest.<fieldId>` as unique non-`'current'` string IDs aligned 1:1 with
  `body.values.<fieldId>`). When a body replaces or clears non-empty held assigned record rows
  without `options.identity`, admission refuses with `ROW_IDENTITY` at `$.values.<path>` before
  any sparse reconciliation. With `options.identity` supplied, when `body.rowManifest` is omitted
  on an assigned array with held rows, the engine reconciles unambiguous sparse payloads
  (omitted, `[]`, full held length, or writable held subsequence length) and refuses ambiguous
  lengths at `$.values.<fieldId>` when protected held rows or members exist.
- **Reconciled manifest on output (`outcome.rowManifest`):** On `SubmissionEvaluation`'s
  `outcome: 'evaluated'` arm (and on `submissionVerdict()`'s `SUBMIT` arm), `rowManifest` returns
  the reconciled assigned-row manifest for the merged record
  (`Readonly<Record<string, readonly string[]>>`). This evaluation-envelope manifest is host
  bookkeeping containing all reconciled top-level assigned row IDs without access or redaction
  filtering, not an access-filtered client view (export through `tryExportSubmission()` when
  sending a manifest back to a client). Adapt the plain record to each downstream boundary:
  - **`exportSubmission` / `tryExportSubmission`:** pass
    `{ assignedRowKeys: (fieldId) => outcome.rowManifest[fieldId] }`.
  - **`evaluateGate` / `evaluateSubmission`:** pass
    `{ identity: new Map(Object.entries(outcome.rowManifest)) }` in `FormStateOptions`.
  - **Persistence:** store `outcome.rowManifest` directly as a plain JSON object alongside the
    accepted record, and rehydrate it with `new Map(Object.entries(storedRowManifest))` for
    `options.identity` on subsequent requests.
- **Write enforcement:** If the client writes a non-writable field, row, or row member in `body`,
  the call fails with `ACCESS_DENIED` (identifying the binding and access state) instead of
  silently overwriting it. `heldValues` is only applied under `{ kind: 'access' }`. If `body`
  includes a value for a `write_only` field that is missing from `authority.sessionWrites`, the
  call fails with `WRITE_UNRECORDED` instead of silently dropping it.

### Marking server-held values: `authority.redacted`

Each entry in `authority.redacted` names a field whose stored value your server holds and
withholds from this device. The binding evaluates with a `withheld` value (reason `redacted`),
and a required rule it cannot settle reports a non-blocking deferral instead of a missing value,
because the answer is the server's to reach, not the respondent's. `redacted` states stored
values, not access: do not list an empty `write_only` field there. A `write_only` field with no
stored value is the user's to fill blind, and marking it redacted would report a server deferral
no control asks the user to resolve, so the value is never collected.

### `evaluateSubmission()` vs. `submissionVerdict()`

`submissionVerdict(compiled, body, env?, authority?, trust?, options?)` takes the same arguments and
returns a single aggregated `SUBMIT`, `BLOCKED`, `UNDETERMINED`, or `REFUSED` outcome instead of a
full sealed report. Under `access`, `verified`, and `unstated` trust stances, both functions run
identical body validation and write checks, returning the same `{ code, path, detail, cause? }` error
envelope on failure.

Their behavior intentionally diverges under `{ kind: 'trusted-host', reason }`:

- **`evaluateSubmission()`** always rejects host-only members (`context`, `overlay`, `access`,
  `redacted`, `sessionWrites`) in `body` at `$.<member>`, even with `trusted-host`. Pass host facts
  through `authority`.
- **`submissionVerdict()`** under `{ kind: 'trusted-host', reason }` treats `body` as a
  host-constructed `EvaluationInput`. It accepts host-only members directly inside `body` and rejects
  them in `authority` so the two sources cannot conflict.

!!! warning "Never pass raw network input (`req.body`) to `submissionVerdict()` with `trusted-host`"

    Because `submissionVerdict()` under `{ kind: 'trusted-host', reason }` accepts `context`,
    `overlay`, `access`, `redacted`, and `sessionWrites` directly inside `body`, forwarding an
    untrusted HTTP payload with `trusted-host` lets a client supply its own access overlay or
    server context. Reserve `trusted-host` on `submissionVerdict()` for host-constructed records
    (stored projections, replay harnesses, test vectors). For network requests, use
    `evaluateSubmission()` or call `submissionVerdict()` with `{ kind: 'access', entries }`.

### Common rejection paths

Every trust or validation failure is returned as structured data with `{ code, path, detail }` plus
an optional tagged `cause` (`write` with the `WriteRefusal`, `signature` with the verifier outcome,
or `dataset` with the table and expression). You can log and route malformed bodies, bad authority
inputs, and unauthorized writes through one error-handling branch.

| Input or call defect                                                                                                      | Rejection path and details                                                                           |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `body` is not an object, or `body.values` is not an object                                                                | `$` (`a submission body must be an object`) or `$.values` (`values must be an object`)               |
| Value does not match the field's declared primitive (for example, a string for an `integer`, or an object for a `string`) | `$.values.<fieldId>`, with the primitive's validation message                                        |
| Field not declared in the compiled artifact                                                                               | `$.values.<fieldId>`, referencing the artifact                                                       |
| `body` contains `context`, `overlay`, `access`, `redacted`, or `sessionWrites`                                            | `$.<member>`, because host-owned facts cannot appear in the request body                             |
| `authority` supplies both `overlay` and `access`                                                                          | `authority.access`, rejecting conflicting access sources                                             |
| `authority.overlay.accessVersion` does not match `env.accessVersion`                                                      | `$.accessVersion`, listing both versions                                                             |
| `body` contains `overrides`                                                                                               | `$`, undeclared member (pass approved overrides as the fourth argument to `evaluateGate()`)          |
| `env.tier` is neither `'client'` nor `'server'`                                                                           | `$.tier`, `tier must be "server" or "client"`                                                        |
| Unknown `trust.kind` or malformed access entry                                                                            | `trust.kind` or `trust.entries[<index>]`, with the access validation message                         |
| `body` writes to a `read_only` field under `{ kind: 'access' }`                                                           | `$.values.<fieldId>`, `ACCESS_DENIED` with the binding and access state                              |
| `body` writes to a `write_only` field omitted from `authority.sessionWrites`                                              | `$.values.<fieldId>`, `WRITE_UNRECORDED` (add the field to `authority.sessionWrites`)                |
| `body` replaces or clears non-empty held assigned record rows without `options.identity`                                  | `$.values.<path>`, `ROW_IDENTITY` (supply the persisted assigned-row manifest in `options.identity`) |
| `redacted`, `sessionWrites`, or `access` references an undeclared field                                                   | `authority.<member>[<index>].fieldId` (or `trust.entries[<index>].fieldId`)                          |
| `heldValues` includes an undeclared field key                                                                             | `authority.heldValues.<fieldId>`                                                                     |
| Per-row `read_only` entry on an assigned array with `options.identity`                                                    | `$.values.<fieldId>[<index>].<member>`, `ACCESS_DENIED` with `cause.write.rowKey`                    |
| `signature_ref` missing a capture, mismatched capture, wrong `schemaVersion`, or modified covered values                  | `$.values.<fieldId>`, `ACCESS_DENIED` or `ENGINE_ERROR` with `cause.kind: 'signature'`               |
| Rule references an undeclared table (in `expr`, parameter, screen reason, or gate item)                                   | `$.rules.<ruleId>` (or slot such as `.gate.items[0].expr`), `TABLE_NOT_DECLARED`                     |

Any other unrecognized or malformed member is rejected at its corresponding path: `authority.<member>`
(or `authority.access` for the pair), `trust.<member>`, or environment paths such as
`$.accessVersion`, `$.recordDate`, and `$.capabilities[0]`. `toSubmissionInput` does not accept
`overrides`, so clients cannot inject gate approvals through the request body.

`ROW_IDENTITY` is a server-side configuration fault, not a client payload error: the host omitted
`options.identity` for a record with held assigned record rows. Supply the persisted assigned-row
manifest in `options.identity`; do not return the refusal to the client as a validation error.

### HTTP status routing and restricted-JSON parsing

Map failure paths and codes to distinct HTTP status codes so client errors, authorization denials,
and server bugs are handled separately:

| HTTP status                 | Error paths and codes                                                                                                                                                                                                      | Recommended handling                                                                                                                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400 Bad Request`           | Client payload shape errors: `$`, `$.values.*` except `ROW_IDENTITY`, `$.<hostOnlyMember>`                                                                                                                                 | Return a safe client validation error; do not echo raw submitted values.                                                                                                                             |
| `403 Forbidden`             | Authorization, write-guard, and signature failures: `ACCESS_DENIED`, `WRITE_UNRECORDED`, `DISABLED`, or `cause.kind` of `write`/`signature`                                                                                | Reject the write without leaking hidden field names or server-held values.                                                                                                                           |
| `500 Internal Server Error` | Server misconfiguration: `authority.*`, `trust.*`, `$.tier`, `$.accessVersion`, `$.recordDate`, `TABLE_NOT_DECLARED`, and `ROW_IDENTITY` (`$.values.<path>`: missing `options.identity` / persisted assigned-row manifest) | Log `code`, `path`, `detail`, and `cause` server-side only; supply the persisted assigned-row manifest in `options.identity`; return a generic error without exposing internal paths or table names. |

On security-sensitive endpoints, enforce a maximum request body size in your HTTP server and parse
the raw request string with `parseRestrictedJson(rawText)` from `@azx-pbc/axiom-runtime` before
calling `evaluateSubmission()`. Standard `JSON.parse` silently keeps the last duplicate object key
and accepts floating-point exponents or `-0`. `parseRestrictedJson(rawText)` rejects duplicate keys
and non-restricted numbers before evaluation begins.

### Reference backend handler

```typescript
import { evaluateGate, evaluateSubmission, exportSubmission } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnvDocument,
  FormStateOptions,
  SubmissionAuthority,
  SubmissionTrust,
} from '@azx-pbc/axiom-runtime';

export type SubmissionOutcome =
  | { readonly ok: true; readonly report: string }
  | {
      readonly ok: false;
      readonly code: string;
      readonly path: string;
      readonly detail: string;
      readonly cause?: unknown;
    };

/**
 * One HTTP request, judged by the artifact, the host's facts, the stance it states and the
 * server's environment.
 *
 * The body is the client's answers and nothing else: `evaluateSubmission` refuses any host-only
 * member in it, and a value for a binding the access answer does not permit the principal to
 * write. `authority` is the host's answer about that request: the hydrated context, the access
 * overlay or projection (never both), the withheld references, the session's own writes, the
 * server's `heldValues` for the bindings the body may not state, and the table port. `trust` is
 * what this process states it has authorised (write access, server-captured signatures, or a
 * reason it already authorised the body), and `env` and the compiled artifact are the host's too.
 *
 * `ok: true` here means *accepted*: the door could read the body and `readiness.verdict` is
 * `SUBMIT`. A `BLOCKED` or `UNDETERMINED` readiness is the engine's answer too, and it is held
 * rather than stored as a submission; `report.status` is only the rules fold.
 *
 * Pass the server artifact: a client artifact at `tier: 'server'` throws `AxiomError` (its
 * server-tier rules are deferred stubs), rather than returning a refusal.
 */
export function judge(
  compiled: CompiledSchema,
  body: unknown,
  env: EvaluationEnvDocument,
  authority: SubmissionAuthority,
  trust: SubmissionTrust,
  options: FormStateOptions = {},
): SubmissionOutcome {
  const outcome = evaluateSubmission(
    compiled,
    body,
    { ...env, tier: 'server' },
    authority,
    trust,
    options,
  );
  if (outcome.outcome === 'refused') {
    // A refusal is data: log code, path, and cause, then map to 400 / 403 / 500 per the table above.
    return { ok: false, ...outcome.refusal };
  }
  // `outcome === 'evaluated'` is the parse answer; `readiness` on the envelope is the decision. A
  // record that failed, is missing a declared value, or could not be decided is held, never
  // reported to the client as accepted. `report.status` is only the rules fold and may be PASS.
  const { readiness } = outcome;
  if (readiness.verdict !== 'SUBMIT') {
    return {
      ok: false,
      code: readiness.verdict,
      path: 'readiness.verdict',
      detail: `readiness is ${readiness.verdict}, not SUBMIT; hold the record and read its blockers`,
    };
  }
  // `exportSubmission` refuses with the same code and path as the door for any value the wire
  // cannot carry, so this call cannot disagree with the report above. Adapt the reconciled
  // `outcome.rowManifest` record to each downstream boundary's expected shape.
  const hasManifest = Object.keys(outcome.rowManifest).length > 0;
  const submission = exportSubmission(compiled, outcome.input, outcome.env, {
    ...(hasManifest ? { assignedRowKeys: (fieldId: string) => outcome.rowManifest[fieldId] } : {}),
  });
  const gateOptions: FormStateOptions = hasManifest
    ? { ...options, identity: new Map(Object.entries(outcome.rowManifest)) }
    : options;
  const gate = evaluateGate(compiled, outcome.input, outcome.env, [], gateOptions);
  const verdict = gate.hasGate ? gate.outcome : 'no_gate';
  return {
    ok: true,
    report: `${outcome.report.status}/${readiness.verdict}/${verdict} ${JSON.stringify(submission)}`,
  };
}
```

The returned report is canonical. If the client evaluated with the same artifact, values, context,
overlay, and environment, its `reportHash` matches byte for byte. Because the client cannot author
server context or access policy, treat any client-supplied `reportHash` as a proposal until your
server re-evaluates with its own authority (`[ACCESS-7.1.4]`).

**`report.status` is the rules fold; `readiness` on the submission envelope is the admission
answer.** Structural constraints such as `minItems`, media limits, `rowsFrom` counts, or fields
inside hidden sections are not rule results, so `report.status` can be `PASS` while
`readiness.verdict` is `BLOCKED`. Always gate persistence on `readiness.verdict` (or
`submissionVerdict().outcome`) and inspect `readiness.blockers`.

When a readiness verdict or its blockers leave your trust boundary, project it with
`valueFreeReadiness(readiness)` first. `Readiness` carries the record's values because in-form
rendering needs them, and a blocker's `params` and their withheld flag, held `value`, row keys and
names, suggestions, option codes, source text, gate field lists and screen reasons all belong to
the respondent. The projection keeps only the allowlisted facts: kind discriminants, artifact
identifiers, artifact `messageKey`s, counts, limits, bounds, scales, indices, outcomes and causes,
and the projected `skippedChecks`, so a host never paints a skipped check as passed. A
`messageKey` arrives without its parameters, so map the key to a generic sentence in your own
catalogue and never render a respondent's value on a log line or a support ticket.

`evaluateGate()` accepts the same optional `FormStateOptions` as `submissionVerdict()` and
`describeFormState()`. If your backend holds an assigned-row manifest (`identity`) or dynamic option
domains (`optionDomains`), pass the same options to both `evaluateGate()` and readiness checks so
they evaluate identical host facts.

Each `optionDomains` entry is an `OptionDomainEntry`: a bare `readonly OptionItem[]` is shorthand
for a complete domain, and `OptionDomain` `{ items, complete }` states whether `items` exhaust the
domain. The distinction decides admission the same way it does in the browser: a held selection
absent from a complete domain reports `invalidValue` and an `invalidOption` blocker, while absence
from a domain with `complete: false` states no refusal and judges only the items the list carries.
Pass `complete: false` whenever your server holds a bounded or truncated view of the host's option
source (a top-N or windowed list, or a server that does not re-read the source at all but only
answers availability for the codes it has seen), and reserve the bare-array shorthand for a list
you know is the whole domain (`[DATA-5.1.2]`). Loaded items answer availability on either shape, so
a coded item you carry with `available: false` still blocks a held code (`RULES-7.1.5`).

Keep in mind the report hash difference between the two entry points:

- `evaluateSubmission()` returns the full sealed report (including `reportHash`) alongside
  `readiness`.
- `submissionVerdict()` returns `Omit<EvaluationReport, 'reportHash'>` because it focuses on the
  combined readiness verdict without sealing a hash.

When archiving an audit hash, take `reportHash` from `evaluateSubmission().report` (or from
`evaluate()` for trusted internal inputs).

The door is not idempotent: retrying an accepted request creates a second acceptance. Key your
persistence table on `(principalId, submissionId)` and treat duplicates as no-ops that return the
original result. The engine does not track submission IDs or deduplicate retries.

### Trusted internal evaluation: `evaluate()`

Use `evaluate(compiled, input, env)` when your own backend code already constructed a valid
`EvaluationInput` (for example, test vectors, stored records, or replay jobs). It skips outer
container validation, so never pass raw `JSON.parse(body)` directly to it.

If you need standalone parsing helpers, `toEvaluationInput(value)` and
`toEvaluationEnv(env, lookup?)` validate inputs and throw `AxiomError` with `code` and `path`;
`refusalOf(error)` converts that error into the same `{ code, path, detail }` structure returned by
`evaluateSubmission()`. Stored projections from your own database can pass through
`toEvaluationInput()`, whereas untrusted HTTP bodies must go through `evaluateSubmission()` or
`toSubmissionInput(body, authority)`.

Note how `env.tier` behaves:

- An invalid value (such as `tier: 'Server'`) is rejected explicitly.
- An omitted `tier` defaults to `'client'` (`DEFAULT_EVALUATION_TIER`), which fails closed for
  server rules.
- Always pass `tier: 'server'` explicitly on the backend and evaluate against the **server**
  compiled artifact. Passing a client artifact with `tier: 'server'` throws an error because its
  server-tier rules were compiled down to deferred stubs.

### Handling `DEFERRED` and `UNKNOWN` rules

- **`DEFERRED` (`DEFERRED_SERVER_CHECK`):** Client devices cannot evaluate server-tier rules, so
  those rules remain `DEFERRED` on the device. Your backend runs the server checks and resolves them
  (typically to `PASS` or `FAIL`). Do not turn a transient network or transport outage into a fake
  rule failure; leave the check deferred until the downstream service responds.
- **`UNKNOWN` (`CTX-2.1.4`):** When a required context root is missing, every rule that reads it
  evaluates to `UNKNOWN`. A `block`-severity rule sets `report.status` to `UNKNOWN`, while a
  `warn`-severity rule leaves `report.status` unchanged. Check individual rule statuses for
  `UNKNOWN` before accepting a submission. The report identifies which rules evaluated to `UNKNOWN`,
  and `inspectDeps(compiled)` lists the context roots each rule reads so your backend knows which
  connector to invoke.

## 2. Standalone guards: `compileExpr` and `evaluateExpr`

You can compile and run individual expressions without declaring a full form. `compileExpr` from
`@azx-pbc/axiom-compiler` compiles a single expression against a declaration set (context roots,
literals, and optional record fields), and `evaluateExpr` evaluates it statelessly.

```typescript
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  EvaluationEnv,
  EvaluationInput,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';

const declarations: ExpressionDeclarations = {
  schemaVersion: 1,
  context: {
    roots: [
      { path: 'account_state', primitive: 'string', nullability: 'required' },
      { path: 'open_count', primitive: 'integer', nullability: 'optional' },
    ],
  },
};

export function compileGuard(
  source: string,
): { readonly ok: true } | { readonly ok: false; readonly refusal: string } {
  const result = compileExpr(source, declarations);
  // A refusal is data, not a throw: the diagnostic names the path and the repair.
  return result.ok
    ? { ok: true }
    : { ok: false, refusal: result.diagnostics.map((entry) => entry.code).join(', ') };
}

export function guardVerdict(
  source: string,
  input: EvaluationInput,
  env: EvaluationEnv,
): 'PASS' | 'FAIL' | 'UNKNOWN' | 'DEFERRED' | 'refused' {
  const result = compileExpr(source, declarations);
  if (!result.ok) return 'refused';
  const guard = evaluateExpr(result.expression, input, env);
  if (guard.kind === 'failed') return 'UNKNOWN';
  return guard.kind === 'outcome' ? guard.outcome : guard.value === true ? 'PASS' : 'FAIL';
}
```

### Integrating external service facts

Pass external service lookups into Axiom as declared `context` roots. Your connector calls the
external service, maps its response to the root's declared type, and lets your rules evaluate the
decision. Axiom does not fetch, store, or authorize context (`CTX-2.1.3`), so your backend handles
retries and archives the hydrated context alongside the submission for deterministic replay. When an
expression queries a declared dataset through `env.lookup`, any missing or out-of-window table for
the record date evaluates to `STALE_DATA`.

#### Example: address lookup warning

Your connector queries an address service and sets the `address_lookup` context root to `'found'` or
`'not_found'`. A `'not_found'` result is a valid service response modeled as a `severity: 'warn'`
rule: `r_address_resolved` evaluates to `FAIL`, while `report.status` remains `PASS` so the
submission can proceed with a visible warning.

#### Example: duplicate check that blocks or routes to review

Your connector sets `duplicate_service` to `'none'`, `'probable'`, or `'confirmed'`:

- `'confirmed'` triggers a `block` validation rule (`r_no_confirmed_duplicate`).
- `'probable'` triggers a `screen` rule's `referWhen` condition, producing `SCREEN_REFER` (meaning
  manual review is required under `RULES-2.1.3`). Your backend routes the submission to a reviewer
  instead of rejecting it.
- If the connector did not respond, omit `duplicate_service` instead of substituting `'none'`. An
  omitted required root evaluates to `UNKNOWN` (`CTX-2.1.4`), holding the submission until the fact
  is available.

```typescript
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, EvaluationReport } from '@azx-pbc/axiom-runtime';

/** The connector's answers, one declared root each. Every root is required: an answer is a fact. */
export type ExternalFacts = {
  readonly address_lookup: 'found' | 'not_found';
  readonly duplicate_service: 'none' | 'probable' | 'confirmed';
};

const DOCUMENT = {
  schemaId: 'service_request',
  schemaVersion: 1,
  exprVersion: 1,
  primaryScreenId: 'r_duplicate_review',
  context: {
    roots: [
      { path: 'address_lookup', primitive: 'string', nullability: 'required' },
      { path: 'duplicate_service', primitive: 'string', nullability: 'required' },
    ],
  },
  fields: [
    { fieldId: 'f_postcode', primitive: 'string', control: 'text' },
    { fieldId: 'f_service_ref', primitive: 'string', control: 'text' },
  ],
  rules: [
    {
      ruleId: 'r_address_resolved',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_postcode',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.address_resolved',
      expr: 'context.address_lookup != "not_found"',
    },
    {
      ruleId: 'r_no_confirmed_duplicate',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service_ref',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.no_confirmed_duplicate',
      expr: 'context.duplicate_service != "confirmed"',
    },
    {
      ruleId: 'r_duplicate_review',
      kind: 'screen',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'screen.duplicate_review',
      expr: 'true',
      referWhen: 'context.duplicate_service == "probable"',
    },
  ],
  messages: {
    'validate.address_resolved': { en: 'The address service found no match for this address.' },
    'validate.no_confirmed_duplicate': { en: 'A service already exists for this address.' },
    'screen.duplicate_review': { en: 'A possible duplicate needs a manual review.' },
  },
};

/** The artifact the rules above compile to, or the diagnostics that refused the document. */
export function externalFactRules(): CompiledSchema {
  const result = compile(JSON.stringify(DOCUMENT));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} at ${entry.path}`).join('; '));
  }
  return result.schema;
}

export type ExternalRuling = 'blocked' | 'refer' | 'warned' | 'undecided' | 'deferred' | 'open';

/** What the host does with one report: an unsettled rule is never read as a pass. */
export function externalRuling(report: EvaluationReport): ExternalRuling {
  // A referral is a decision, not a pass (`RULES-2.1.3`), and it never masks an undecided rule.
  if (report.rules.some((rule) => rule.status === 'UNKNOWN')) return 'undecided';
  // A server-owned check this tier did not run is the backend's work, never a pass: the rule
  // reports `DEFERRED` and the report carries `DEFERRED_SERVER_CHECK` (`ENGINE-3.1.7`).
  if (report.rules.some((rule) => rule.status === 'DEFERRED')) return 'deferred';
  if (Object.values(report.screens ?? {}).some((screen) => screen.outcome === 'SCREEN_REFER')) {
    return 'refer';
  }
  if (report.rules.some((rule) => rule.status === 'FAIL' && rule.severity === 'block')) {
    return 'blocked';
  }
  if (report.rules.some((rule) => rule.status === 'FAIL' && rule.severity === 'warn')) {
    return 'warned';
  }
  return 'open';
}

const RULES = externalFactRules();

export function decide(
  facts: ExternalFacts,
  values: Readonly<Record<string, unknown>>,
): ExternalRuling {
  const input: EvaluationInput = { values, context: facts };
  return externalRuling(evaluate(RULES, input, { tier: 'server' }));
}
```

| Connector response               | Report output                                                   | Backend action               |
| -------------------------------- | --------------------------------------------------------------- | ---------------------------- |
| `address_lookup: 'found'`        | `r_address_resolved` is `PASS`                                  | Submit                       |
| `address_lookup: 'not_found'`    | `r_address_resolved` is `FAIL` (`warn`); `status` is `PASS`     | Submit and display warning   |
| `duplicate_service: 'none'`      | `r_no_confirmed_duplicate` is `PASS`                            | Submit                       |
| `duplicate_service: 'confirmed'` | `r_no_confirmed_duplicate` is `FAIL` (`block`); `status` `FAIL` | Reject submission            |
| `duplicate_service: 'probable'`  | `screens.r_duplicate_review` is `SCREEN_REFER`; `status` `FAIL` | Route to manual review       |
| Omitted (root not hydrated)      | Reading rule is `UNKNOWN`                                       | Hold until fact is available |

Note two cases where `report.status` alone is insufficient:

1. **Manual review (`SCREEN_REFER`):** A referral sets `report.status` to `FAIL` (`RULES-2.1.3`).
   Inspect `report.screens` to distinguish routing to a reviewer from rejecting a confirmed
   duplicate.
2. **Deferred server checks (`DEFERRED`):** A server-only rule evaluated on a client tier reports
   `DEFERRED` with `DEFERRED_SERVER_CHECK`, setting `report.status` to `DEFERRED` and mapping to
   `deferred` in the `externalRuling` helper above. Run the check on the server and re-evaluate. Neither
   unsettled state is `open`.

### Replaying a decision from archived facts

Archive the complete `input` (including `input.context`) alongside `reportHash`. Replaying the same
artifact and archived `input` reproduces the exact `reportHash`. If any external fact changes, both
the ruling and `reportHash` change, so always replay against the archived facts instead of calling
live external services again.

```typescript
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput } from '@azx-pbc/axiom-runtime';

/** The decision a host archives: the whole input the report was decided from, and its digest. */
export interface ArchivedDecision {
  readonly input: EvaluationInput;
  readonly reportHash: string;
}

export function replay(
  rules: CompiledSchema,
  archived: ArchivedDecision,
): { readonly reproduced: boolean; readonly reportHash: string } {
  // `archived.input.context` is the connector's answer as it stood when the report was
  // decided: a replay never re-asks the service, because a second answer is a second decision.
  const report = evaluate(rules, archived.input, { tier: 'server' });
  return { reproduced: report.reportHash === archived.reportHash, reportHash: report.reportHash };
}
```

## 3. Agent loops: `describeFormState` and `docs/llms.txt`

AI agents filling forms need structured per-field state instead of UI markup. `describeFormState()`
runs one evaluation and returns a `FormState` describing visibility, writability, current values,
and active blockers. Give your agent [the authoring contract](../llms.txt) for schema and expression
semantics.

```typescript
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  FormState,
} from '@azx-pbc/axiom-runtime';

export function agentView(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
): FormState {
  const state = describeFormState(compiled, input, env);
  // Publish the state, not the record: a field the principal may not read stays in
  // `state.fields` with a `withheld` value and the access answer, and that field's own
  // value is not spelled. A writer's derived value can still travel; see below.
  return state;
}
```

`describeFormState()` never exposes raw values for fields the principal cannot read (`[ACCESS-7.1.6]`):

- Masked, hidden, or redacted fields remain present in `state.fields` with `value.kind: 'withheld'`
  and their resolved access state. This lets an agent distinguish a withheld field from an
  undeclared field.
- Fields the agent cannot edit report `enabled: false`. Every write proposed by an agent must still
  pass through your backend API for authorization (`[ACCESS-7.1.3]`).
- **Derived values from `allowMaskedRead`:** If a `compute` or `defaultCompute` rule reads a field
  listed in `overlay.allowMaskedRead`, its computed output is written to the target field and
  included in `FormState` whenever the target field's own access allows reading. Message parameters,
  lookup keys, and presentation readouts quoting the lifted field are still dropped, and stored
  `write_only` values are never lifted. If a derived value must stay confidential, restrict access
  to the target field as well.

Re-run evaluation on the server using the server's overlay when the agent submits; every client
submission (human or agent) is treated as an unverified proposal (`[ACCESS-7.1.4]`).

## Errors and fixes

| Signal                                       | Where to find the cause                                      | How to fix                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `compileExpr` returns `ok: false`            | `diagnostics[].code` and `path`                              | Fix the expression syntax or types; invalid expressions never reach runtime evaluation.                                                   |
| `UNKNOWN_IDENTIFIER`                         | Undeclared field or context root                             | Add the root to your compilation declarations. Reserved roots (`context.record_date`, `context.schema_version`) do not need declarations. |
| `UNKNOWN` from a required context root       | Rule ID in the report; context root path via `inspectDeps()` | Hydrate the missing root before accepting the submission. Check rule statuses directly instead of relying on `report.status` alone.       |
| `STALE_DATA`                                 | `tableId` and stale reason                                   | Install the dataset versions covering `recordDate`; do not substitute neighboring versions.                                               |
| `DEFERRED_SERVER_CHECK`                      | Rule ID in the report                                        | Execute the server-tier check on the backend and re-evaluate.                                                                             |
| Gate rejected despite a well-formed override | Override validation reason                                   | Submit approved overrides through `evaluateGate()`'s fourth argument; overrides waive a gate check and do not authorize the caller.       |

## What your backend owns

Your backend owns external connectors, mapping external results to declared context roots, side
effects, idempotency keys, and archiving evaluation inputs so replays reproduce `reportHash`. The
runtime depends only on `LookupPort` (it holds no database connection), and `reportHash` is a
deterministic digest of canonical report bytes (not an authorization signature).
