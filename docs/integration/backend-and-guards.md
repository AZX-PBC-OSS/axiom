# Backend evaluation, form rules and agent loops

`@azx-pbc/axiom-runtime` is target-neutral: the same evaluation a device runs is a pure function
a backend calls. There is no service to deploy and no state to hold — you supply the artifact, the
environment and the authority (the hydrated context, the access answer, the withheld references,
the session's own writes and the table port); the body supplies only the record. The engine returns
the canonical report and its `reportHash`.

Read with [the authoring contract](../llms.txt) (the schema and expression contract an artifact was
compiled from) and [Context semantics](../../spec/semantics/context-v1.md) (what an evaluation may
read).

## 1. An untrusted submission: `evaluateSubmission()` and `evaluateGate()`

A request body is `unknown`: it came from the network, so the backend cannot assume its shape.
`evaluateSubmission(compiled, body, env?, authority?, trust?, options?)` is the door for it. The
body carries **the principal's answers only**: `context`, `overlay`, `access`, `redacted` and
`sessionWrites` in it are refused at `$.<member>`, and so is a value for a binding the access
answer does not let the principal write. The host passes those facts through `authority:
SubmissionAuthority`, which also carries the `lookup` port and the server's `heldValues` for the
bindings the body may not state; its access source is `authority.overlay` or `authority.access`,
never both, and supplying both is refused at `authority.access`. A client must not author the
access answer or the server-owned context it is judged by.

That closure is also the body's type. A document the host has not narrowed is `unknown` and states
no members, so it crosses the door and is judged by the refusal above; a value whose _type_ can
state one of those members — a stored projection, a request the host merged its authority into —
does not compile at the call, because a body is never something a host has already answered.

### What the process trusts: the fifth argument

Closing the body's shape does not answer three questions its claims depend on, so the door takes a
`trust: SubmissionTrust` and never assumes one:

| Stance                               | What the door enforces                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ kind: 'access', entries }`        | The host's resolved access projection, for the whole call: the evaluation reads through it and every value the body carries is judged by `checkWrite`. A `read_only`, `masked` or `hidden` binding is refused with the predicate's own `ACCESS_DENIED` naming the binding and the access; an `enabled` rule that does not pass is `DISABLED`. Stating `authority.overlay`/`authority.access` beside it is refused (`trust.entries`), because the two answers could disagree. |
| `{ kind: 'verified', signatures }`   | Every `signature_ref` the body carries must be the blob the host captured, cover exactly the field's declared `covers`, name the record's `schemaVersion`, and recompute to the digest the record holds. A body signature with no stated capture is refused.                                                                                                                                                                                                                 |
| `{ kind: 'trusted-host', reason }`   | The caller authorised the body before this call. The reason is required and travels beside the decision, so the omission is not what states the trust. `evaluateSubmission()` still refuses host-only members (`context`, `overlay`, `access`, `redacted`, `sessionWrites`) in `body` even under `trusted-host`; `submissionVerdict()` treats `body` as a host-constructed `EvaluationInput` under `trusted-host` (see the warning below).                                   |
| `{ kind: 'unstated' }` (the default) | The door refuses every `signature_ref` the body carries (no capture was stated) and every table the artifact did not declare, and it does **not** claim to have checked write authority. The answer states `trust: 'unstated'`; a server that stores the record states `access` or `trusted-host`.                                                                                                                                                                           |

`{ kind: 'access' }` also admits `signatures`, so a server that both authorises writes and captures
attestations states one stance. The artifact's `datasets` list is the allow-list for every table an
expression reads, in every stance: a rehydrated artifact has no compiler in front of it, so a rule
naming a table it did not declare is refused with `TABLE_NOT_DECLARED`, the rule id and the table.
The allow-list walks every slot a rule can read from — its expression, a parameter, a screen reason
and its parameters, a gate's `activeWhen`, and every gate item's expression and parameters — because
a gate item that reads a table is a read the rule performed.

**`outcome === 'evaluated'` is the parse answer; the decision is `readiness.verdict`.** A body the
door could read comes back with a sealed report whose `status` is the rules fold and a separate
`readiness` field on the envelope. A declared count, a media constraint or a hidden section can
leave `status` `PASS` while `readiness.verdict` is `BLOCKED`. A handler that stores on
`outcome === 'evaluated'`, or on `status` alone, stores a record readiness refused.

### The server's record: `authority.heldValues`

A non-writable binding is the server's record, not the client's claim, so the client's body leaves
it out. `authority.heldValues` is the record the server already holds, keyed by `fieldId`; the door
validates it like a body value and merges it **beneath** the body's answers. A rule that reads a
`read_only` binding therefore reads the server's value, and a body that states a value for a binding
the access stance refuses is refused with `ACCESS_DENIED` naming the binding and the access — never
silently overridden. `heldValues` is read only under `{ kind: 'access' }`, because that is the stance
that names what the principal may write; a `write_only` value the body carries and
`authority.sessionWrites` does not record is refused as `WRITE_UNRECORDED` rather than dropped from
the stored projection.

The same arguments serve `submissionVerdict(compiled, body, env?, authority?, trust?, options?)`, the
stateless door that answers the folded `SUBMIT`/`BLOCKED`/`UNDETERMINED`/`REFUSED` decision instead of
the whole report. Under every non-`trusted-host` stance (`access`, `verified`, `unstated`), both
doors run the same body admission and write checks, so an untrusted body refused at one door is
refused at the other with the same `{ code, path, detail, cause? }`.

The two doors intentionally differ under `{ kind: 'trusted-host', reason }`:

- **`evaluateSubmission()`** always refuses host-only members (`context`, `overlay`, `access`,
  `redacted`, `sessionWrites`) in `body` at `$.<member>`, even with `trusted-host`. Pass host facts
  through `authority` instead.
- **`submissionVerdict()`** under `{ kind: 'trusted-host', reason }` treats `body` as a
  host-constructed `EvaluationInput` — accepting host-only members directly inside `body` and
  refusing them in `authority` so the two sources cannot disagree.

!!! warning "Never pass raw network input (`req.body`) to `submissionVerdict()` with `trusted-host`"

    Because `submissionVerdict()` under `{ kind: 'trusted-host', reason }` admits `context`,
    `overlay`, `access`, `redacted`, and `sessionWrites` directly inside `body`, forwarding an
    untrusted HTTP payload with `trusted-host` lets a caller supply its own access overlay or
    server context. Reserve `trusted-host` on `submissionVerdict()` for host-constructed records
    (stored projections, replay harnesses, test vectors). For network requests, use
    `evaluateSubmission()` or call `submissionVerdict()` with `{ kind: 'access', entries }`.

Every trust refusal is data, with the door's `{ code, path, detail }` envelope plus a tagged
`cause` — `write` (the `WriteRefusal`), `signature` (the verifier's outcome) or `dataset` (the
table and the expression) — so one branch handles a bad body, a bad authority and an unauthorised
write.

Every refusal names the member and the reason, with a path a log can be searched by. The ones a
first integration meets:

| Body or call                                                                                                              | Refusal                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| not an object, or `values` not an object                                                                                  | `$` (`a submission body must be an object`) or `$.values` (`values must be an object`)        |
| a declared field whose value the wire cannot carry (a string where an `integer` is declared, an object where `string` is) | `$.values.<fieldId>`, the primitive's own wording                                             |
| a member the artifact does not declare                                                                                    | `$.values.<fieldId>`, naming the artifact                                                     |
| a body stating `context`, `overlay`, `access`, `redacted` or `sessionWrites`                                              | `$.<member>`, the host's answer about this submission, never a member of its body             |
| an `authority` supplying both `overlay` and `access`                                                                      | `authority.access`, the overlay-or-projection refusal                                         |
| an `authority.overlay` whose `accessVersion` disagrees with `env.accessVersion`                                           | `$.accessVersion`, naming both versions                                                       |
| a body stating `overrides`                                                                                                | `$`, an undeclared member; the approval set is `evaluateGate`'s fourth argument               |
| an `env.tier` that is not exactly `client` or `server`                                                                    | `$.tier`, `tier must be "server" or "client"`                                                 |
| a `trust` value of an unknown kind, or a malformed access entry                                                           | `trust.kind` or `trust.entries[<index>]`, the access vocabulary's own wording                 |
| a body value for a `read_only` binding under `{ kind: 'access' }`                                                         | `$.values.<fieldId>`, `ACCESS_DENIED` naming the binding and the access                       |
| a `write_only` value the session did not record                                                                           | `$.values.<fieldId>`, `WRITE_UNRECORDED` naming the binding; add `authority.sessionWrites`    |
| a `redacted`, `sessionWrites` or `access` reference naming no declaration                                                 | `authority.<member>[<index>].fieldId` (or `trust.entries[<index>].fieldId`), naming the field |
| a `heldValues` key naming no declaration                                                                                  | `authority.heldValues.<fieldId>`, naming the field                                            |
| a per-row `read_only` entry on an assigned array, with `options.identity`                                                 | `$.values.<fieldId>[<index>].<member>`, `ACCESS_DENIED` with `cause.write.rowKey`             |
| a body `signature_ref` with no capture, the wrong capture, a different `schemaVersion` or changed covered values          | `$.values.<fieldId>`, `ACCESS_DENIED`/`ENGINE_ERROR` with a `cause.kind: 'signature'`         |
| a rule naming a table the artifact does not declare (in `expr`, a parameter, a screen reason or a gate item)              | `$.rules.<ruleId>` (or the slot, e.g. `.gate.items[0].expr`), `TABLE_NOT_DECLARED`            |

The same reader refuses every other member it does not admit. A malformed authority is refused at
`authority.<member>` (or `authority.access` for the pair), a malformed trust stance at
`trust.<member>`, and a malformed environment member at its own path (`$.accessVersion`,
`$.recordDate`, `$.capabilities[0]`). The body cannot state an approval: `overrides` is not a member
`toSubmissionInput` admits, so a forwarded record cannot nominate one.

### HTTP status routing and restricted-JSON ingestion

Do not return `400 Bad Request` blindly for every refusal — refusals distinguish client mistakes,
authorisation failures, and server misconfiguration:

| HTTP status                 | Refusal paths and codes                                                                                                                     | Handling                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400 Bad Request`           | Client body/input shape defects: `$`, `$.values.*`, `$.<hostOnlyMember>`                                                                    | Return a safe client validation error; never echo raw values.                                                                                        |
| `403 Forbidden`             | Authorisation, write-guard, and signature refusals: `ACCESS_DENIED`, `WRITE_UNRECORDED`, `DISABLED`, or `cause.kind` of `write`/`signature` | Reject the write without revealing hidden field names or server-held values.                                                                         |
| `500 Internal Server Error` | Server/host misconfiguration: `authority.*`, `trust.*`, `$.tier`, `$.accessVersion`, `$.recordDate`, `TABLE_NOT_DECLARED`                   | Log `code`, `path`, `detail`, and `cause` server-side only; return a generic error and never echo internal paths or table names to external callers. |

On security-sensitive HTTP endpoints, enforce a request body byte limit at your HTTP layer and parse
the raw request text with `parseRestrictedJson(rawText)` from `@azx-pbc/axiom-runtime` before
calling `evaluateSubmission()`. Standard `JSON.parse` silently keeps the last duplicate key in an
object and accepts floating-point exponents or `-0`; `parseRestrictedJson(rawText)` refuses
duplicate keys and non-restricted numbers before any field value reaches evaluation.

```typescript
import { evaluateGate, evaluateSubmission, exportSubmission } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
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
 * what this process states it has authorised — write access, server-captured signatures, or a
 * reason it already authorised the body — and `env` and the compiled artifact are the host's too.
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
  env: EvaluationEnv,
  authority: SubmissionAuthority,
  trust: SubmissionTrust,
): SubmissionOutcome {
  const outcome = evaluateSubmission(compiled, body, { ...env, tier: 'server' }, authority, trust);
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
  // cannot carry, so this call cannot disagree with the report above.
  const submission = exportSubmission(compiled, outcome.input, outcome.env);
  const gate = evaluateGate(compiled, outcome.input, outcome.env);
  const verdict = gate.hasGate ? gate.outcome : 'no_gate';
  return {
    ok: true,
    report: `${outcome.report.status}/${readiness.verdict}/${verdict} ${JSON.stringify(submission)}`,
  };
}
```

The report this returns is canonical. When the device evaluated with the same artifact, record,
context, overlay and environment, its `reportHash` is this one: two evaluations of the same inputs
produce the same bytes. The body could not supply the context or the access answer, so the client's
hash is a proposal until the server re-derives with its own authority (`[ACCESS-7.1.4]`).

**`report.status` is the rules fold; `readiness` on the submission envelope is the admission
answer.** A declared `minItems`, a media constraint, a `rowsFrom` count or a field inside a hidden
section is not a rule result, so `status` can be `PASS` while `readiness.verdict` is `BLOCKED`. A
backend gates on `readiness.verdict` (or `submissionVerdict().outcome`) and names
`readiness.blockers`; it never reads `status` as permission to store.

`evaluateGate()` takes the same optional `FormStateOptions` as `submissionVerdict()` and
`describeFormState()`: when this process holds an assigned-row manifest (`identity`) or a loaded host
option domain (`optionDomains`), pass the same value to the gate call it passes to readiness, so the
two doors fold one set of host facts. Called without them, a door states only the facts the artifact
alone decides.

`evaluateSubmission()` returns the sealed report with `readiness` beside its rules-only `status`,
`reportHash` included. `submissionVerdict()` is the readiness door: its `report` is
`Omit<EvaluationReport, 'reportHash'>`, because the verdict folds readiness into one answer and does
not re-seal. Under every untrusted stance (`access`, `verified`, `unstated`), both doors run the
same body admission and write checks; only under `{ kind: 'trusted-host', reason }` does
`submissionVerdict()` admit host-only members directly in `body` (while `evaluateSubmission()` still
refuses them). A backend that archives a hash takes it from `evaluateSubmission().report` (or
`evaluate()` for a typed input), never from `submissionVerdict().report`.

The door is not idempotent: a retried request is a second acceptance. Key your store row on
`(principalId, submissionId)` and treat a duplicate as a no-op returning the first answer; the
engine holds no submission id and will not detect the replay for you.

**The typed door.** `evaluate(compiled, input, env)` takes an `EvaluationInput` — a value already in
the wire contract — and is the call for a record your own code constructed: a vector, a stored
record, a test. It does not re-validate the container, so do not hand it `JSON.parse(body)`.
`toEvaluationInput(value)` and `toEvaluationEnv(env, lookup?)` are the two parsers it assumes the
caller ran; they throw `AxiomError` carrying `code` and `path`, and `refusalOf(error)` turns one into
the same `{ code, path, detail }` the door returns. A stored projection from your own store may
carry every member, because it is not an untrusted body; an HTTP body goes through
`toSubmissionInput(body, authority)`. An unparseable `tier` is refused there rather than
defaulted (`tier: 'Server'` is a typo, not a tier). An omitted `tier` is `client` — the fail-closed
local default (`DEFAULT_EVALUATION_TIER`) — so a backend states `tier: 'server'` explicitly, and
states it against the server artifact: the runtime refuses a device artifact at that tier.

A `DEFERRED` verdict on a device is the server's queue, not its answer: the client cannot run a
server-tier check, so the rule stays `DEFERRED` (`DEFERRED_SERVER_CHECK`) and the server settles it —
typically to a report `status` of `FAIL` when the check does not pass, or `PASS` when it does. Never fake a transport
failure as a rule outcome; the check stays deferred until your connector answers. A required
context root you could not hydrate reads as `UNKNOWN` (`CTX-2.1.4`): every rule that read it
reports `UNKNOWN`, a block-severity one takes the report's `status` to `UNKNOWN`, and a `warn`
one leaves the status where it was — so hold on the rule's `UNKNOWN`, never on the status alone.
The report names the rule; `inspectDeps(compiled)` names the context roots that rule reads, which
is how your handler names the connector it has to call.

## 2. Standalone guards: `compileExpr` + `evaluateExpr`

A standalone form rule or check rarely needs a whole form. `compileExpr` from
`@azx-pbc/axiom-compiler` compiles one expression against a declaration set — context roots and
literals only, unless you declare record fields — and `evaluateExpr` answers it statelessly.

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

The one host/server channel is a declared `context` root judged by a rule: your connector fetches
the external fact, maps it to the declared root's wire value, and the rule expresses the decision.
Axiom does not fetch, persist or authorise context (`CTX-2.1.3`); a transient transport failure
stays a host-owned concern, archived by you so a replay reproduces the report. `evaluateExpr`
resolves declared datasets through `env.lookup`; a table it cannot resolve at the record date is
`STALE_DATA`, never a silently chosen row.

### Worked: an address lookup is a warning

The connector asks the address service and writes its answer into the declared `address_lookup`
root. A miss is the service answering, not a failure of the call: the rule states it at
`severity: 'warn'`, so that rule reports `FAIL` while the report `status` stays `PASS` and the
submit proceeds with the message shown. `not_found` is the only value that fires the warning, so
`found` and `not_found` are the connector's two answers and neither of them is the absence of an
answer.

### Worked: a duplicate service blocks or refers

The same shape carries the duplicate answer in the declared `duplicate_service` root. `confirmed` is
a `block` violation; `probable` is a `screen` rule's `referWhen`, which reports `SCREEN_REFER` —
the engine's own "needs manual review", a decision rather than a pass (`RULES-2.1.3`) — so the host
routes the submission to a reviewer instead of refusing it. When the connector has not answered, do
not write `none` for it: an unhydrated root reads `UNKNOWN` (`CTX-2.1.4`), the rule that read it
decides nothing, and the submission is held rather than reported as open.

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

| Connector answer                  | Report                                                        | Host action              |
| --------------------------------- | ------------------------------------------------------------- | ------------------------ |
| `address_lookup: 'found'`         | `r_address_resolved` `PASS`                                   | submit                   |
| `address_lookup: 'not_found'`     | `r_address_resolved` `FAIL` at `warn`; `status` `PASS`        | submit and show the miss |
| `duplicate_service: 'none'`       | `r_no_confirmed_duplicate` `PASS`                             | submit                   |
| `duplicate_service: 'confirmed'`  | `r_no_confirmed_duplicate` `FAIL` at `block`; `status` `FAIL` | refuse                   |
| `duplicate_service: 'probable'`   | `screens.r_duplicate_review` `SCREEN_REFER`; `status` `FAIL`  | route to a reviewer      |
| no answer: the root is unhydrated | the rule that read it is `UNKNOWN`                            | hold; the fact is absent |

Two things the `status` column cannot say on its own. A referral reports `status` `FAIL`, because
`RULES-2.1.3` makes it a decision rather than a pass: the screen outcome, not the status, is what
separates routing from refusing. And a check this tier cannot run is not a connector answer at
all — a rule the artifact declares server-only reports `DEFERRED` on a device
(`DEFERRED_SERVER_CHECK`), the report's own `status` is `DEFERRED`, and the ruling above is
`deferred`: run the check and re-evaluate, as section 1 says. Neither unsettled state is `open`.

### Replaying a decision from archived facts

The facts are part of the input, not a cache: archive `input` beside `reportHash`, and a replay
reproduces the same hash. Changing a fact a rule reads changes the ruling and the hash, which is
why the archived facts — not only the record — are what make a replay a reproduction.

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

An agent filling a form needs a description, not a render tree. `describeFormState` evaluates
once and derives the per-field state an agent plans over: what is visible, what is writable, what
blocks. The artifact-side contract an agent reads is published in
[the authoring contract](../llms.txt).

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

`describeFormState` never amplifies a field's own value: a masked, hidden or redacted value is not
spelled as that field's `value` (`[ACCESS-7.1.6]`). The entry itself stays — `state.fields` carries
the field with `value.kind: 'withheld'` and its access answer — so an agent plans over every declared
field and sees which values are not its to read, rather than confusing a withheld field with one the
artifact never declared. A field the agent may not write reports `enabled: false`; the
agent's proposed writes still cross your API, which authorises each one itself
(`[ACCESS-7.1.3]`).

The one value a derived state can spell is a writer's output. A `compute` or `defaultCompute` whose
expression reads a field the overlay's `allowMaskedRead` lifts produces a value the engine treats as
the writer's own: the report and the derived state carry it on its target wherever that target's
access permits delivery. Message parameters, lookup keys and presentation readouts that would quote
the lifted read are still dropped, and a stored `write_only` value is never lifted. A host that puts
a secret in `allowMaskedRead` is choosing to let a writer derive it; withhold the writer's target as
well if the derived value must not reach the device.

The same rule as `describeFormState` re-run on the server with the server's
overlay decides what a submitted value is worth — a client answer, agent or human, is a proposal
(`[ACCESS-7.1.4]`).

## Refusals and repairs

| Signal                                   | Where it names the cause                                           | Repair                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `compileExpr` returns `ok: false`        | the diagnostic's code and path                                     | fix the source; a construct that cannot be proved valid never reaches evaluation                                                         |
| `UNKNOWN_IDENTIFIER`                     | an undeclared record field or context root                         | declare the root in the compilation's declarations; reserved roots (`context.record_date`, `context.schema_version`) need no declaration |
| `UNKNOWN` from a required root           | the rule the report names, and the root `inspectDeps` names for it | hydrate the root before the submission counts; hold the submission, and never read the status alone                                      |
| `STALE_DATA`                             | the `tableId` and reason                                           | install the table versions the record date needs; never fall back to a neighbouring version                                              |
| `DEFERRED_SERVER_CHECK`                  | the rule the report names                                          | run the server-owned check and re-evaluate; a device cannot settle it                                                                    |
| gate refused with a well-formed override | the override boundary's refusal reason                             | submit approved overrides as declared; an override waives, it does not authorise                                                         |

## What the host owns

The connector that fetches each external fact, the mapping of a connector result to a declared
context root, side effects, and archiving those facts so a replay reproduces the `reportHash`
are yours. The engine holds a `LookupPort`, never a database; a `reportHash` is a digest of the
canonical report, not a signature of authority.
