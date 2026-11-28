# Host a form — Web and React Native in 15 minutes

`@azx-pbc/axiom-react` binds a compiled artifact to controls. It renders nothing itself: you
mount one `FormProvider` per open form, bind each field with `useField`, and paint the states it
reports with your own components. The same code runs on React 19 Web and React Native — the
package has no DOM, no CSS and no compiler dependency.

Read with [`docs/llms.txt`](../llms.txt) (the whole authoring contract) and
[`spec/semantics/model-v1.md`](../../spec/semantics/model-v1.md) (the artifact wire contract).

The fastest way to see what this layer renders is the preview in this repository, before you write
any controls yourself: `pnpm preview <document.json>` compiles one document and serves it through
the example DOM adapter, with every field writable and a submit that prints the canonical report.
It is a development aid, not a host — no persistence, no authentication, loopback only.

Prerequisites:

- a compiled artifact (`compile()` from `@azx-pbc/axiom-compiler` at build time, or one your API
  serves), typed as `CompiledSchema` from `@azx-pbc/axiom-runtime`;
- the record the host loads for the current principal, keyed by `fieldId`;
- the access answer for that principal — a 4-level `overlay` or a flattened `access` projection.
  Access is fail-closed: a field neither shape mentions resolves to `read_only`, so a form you mean
  to be editable must name its editable fields;
- `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-react` installed, and `react` 19 present;
- for a TypeScript host, `@types/react` installed beside `react` (React ships no declarations) and a
  `moduleResolution` of `node16`, `nodenext` or `bundler`. The packages are exports-only, so the
  legacy `node` (`node10`) resolver sees no door and reports TS2307; see
  [`adoption-limits.md`](./adoption-limits.md#1-supported-matrix).

Every snippet below is extracted into `spec/corpus/integration/snippets.json` and typechecked
against the packed tarballs by `pnpm test`; it is code, not illustration.

## 1. Mount one session

`FormProvider` owns the engine for one open form: the compiled artifact, the record it opens
with, and the access answer your server resolved. Every hook below it reads that session. Access is
one of two first-class shapes, never both: the flattened `access` projection this sample passes, or
the 4-level `overlay` the runtime resolves. A field neither shape mentions resolves to `read_only`,
so a provider with no access source renders a form that cannot be typed into — the first `setValue`
throws `WriteRefusedError` with `ACCESS_DENIED`. A provider given both shapes throws
`AccessSourceError` (`ACCESS_SOURCE_INVALID`), because either could be the stale answer.

The session is created once per mount, so it does not adopt a new input in place: a different
artifact throws rather than evaluating against the old session, and a new starting record is
ignored — the values entered so far belong to the open form. Key the provider on both so a switch
starts a new session, or rebaseline the open one with `reset(values)` from `useForm`.

```typescript
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { ValueDisplay } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, FormBlocker, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';

/** The fields this principal may write. An unmentioned field resolves to `read_only`. */
const EDITABLE: readonly AccessEntry[] = [{ fieldId: 'f_note', access: 'read_write' }];

/** The host's text for a value no control edits. A boolean and a list have no locale-neutral
 * spelling, so the library ships none and asks the host for one. */
declare const displayValue: ValueDisplay;

/** The host's catalogue, by message key. */
declare const translate: (key: string) => string;

export function RecordPage(props: {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
}): ReactElement {
  return (
    <FormProvider
      compiled={props.compiled}
      initialValues={props.initialValues}
      access={EDITABLE}
      valueDisplay={displayValue}
    >
      <h2>Record details</h2>
      <TextField fieldId="f_note" />
      <SubmitRow />
    </FormProvider>
  );
}

function TextField(props: { readonly fieldId: string }): ReactNode {
  const field = useField(props.fieldId);
  if (!field.visible) return null;
  // One labelled wrapper in every branch: a static value keeps the same visible and accessible
  // name an editable one has. A value painted as `<output>` is still labelled by this element.
  const label = <label htmlFor={field.a11y.controlId}>Note</label>;
  const describedBy = field.showError ? field.a11y.errorId : field.a11y.descriptionId;
  // Every id `describedBy` can name is rendered in every branch. The description id exists only
  // when the declaration states a description; the failure id is an element whenever `showError`
  // is true. A description that is computed but never painted is a dangling IDREF a screen reader
  // cannot follow, which is the bug this shape exists to prevent.
  const help =
    field.a11y.descriptionId === undefined || field.descriptor.descriptionKey === undefined ? null : (
      <p id={field.a11y.descriptionId}>{translate(field.descriptor.descriptionKey)}</p>
    );
  const failure = field.showError ? (
    <p aria-live="polite" id={field.a11y.errorId}>
      {/* A sentence from your catalogue, never the code. `kind` and `messageKey` are
          machine vocabulary, and a `required` or `invalid-value` error carries no artifact
          text at all, so every one of these strings is yours to write per locale. */}
      {`${label}: <your sentence for ${field.errors[0]?.kind ?? 'no failure'}>`}
    </p>
  ) : null;
  // A masked field holds a value this device may not read. `maskedText` is the host's visible
  // placeholder: render it and no input, select or buffered control. The withholding itself is
  // a fact, so it is announced beside the placeholder rather than left as bullets alone.
  if (field.maskedText !== undefined) {
    return (
      <div>
        {label}
        <output
          id={field.a11y.controlId}
          aria-invalid={field.a11y.invalid}
          aria-describedby={describedBy}
        >
          {field.maskedText}
          <span className="visually-hidden">The value is withheld.</span>
        </output>
        {help}
        {failure}
      </div>
    );
  }
  // A text input is the one affordance that may stay focusable when the false answer is
  // exactly `read_only`; every other false answer paints static text (or `disabled`).
  if (!field.mayWrite) {
    return (
      <div>
        {label}
        {field.access === 'read_only' ? (
          <input
            id={field.a11y.controlId}
            type={field.hints.web.type}
            value={field.text}
            readOnly
            aria-required={field.a11y.required}
            aria-invalid={field.a11y.invalid}
            aria-busy={field.a11y.busy}
            aria-describedby={describedBy}
          />
        ) : (
          <output
            id={field.a11y.controlId}
            aria-invalid={field.a11y.invalid}
            aria-describedby={describedBy}
          >
            {field.text}
          </output>
        )}
        {help}
        {failure}
      </div>
    );
  }
  return (
    <div>
      {label}
      <input
        id={field.a11y.controlId}
        type={field.hints.web.type}
        value={field.text}
        disabled={field.disabled}
        readOnly={field.readOnly}
        aria-required={field.a11y.required}
        aria-invalid={field.a11y.invalid}
        aria-busy={field.a11y.busy}
        aria-describedby={describedBy}
        onChange={(event) => field.setValue(event.target.value)}
      />
      {help}
      {failure}
    </div>
  );
}

function SubmitRow(): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const submit = (): Promise<void> =>
    form.handleSubmit(async (values) => {
      await submitToHostApi(values);
    });
  return (
    <section role="alert">
      {summary.blockers.map((blocker) => (
        <p key={blockerKey(blocker)}>{blockerText(blocker)}</p>
      ))}
      <button type="button" onClick={() => void submit()} disabled={summary.isSubmitting}>
        Submit
      </button>
    </section>
  );
}

/** A stable key per blocker kind: a rule names its binding and rule, a screen its screen. */
function blockerKey(blocker: FormBlocker): string {
  switch (blocker.kind) {
    case 'rule':
      return `${bindingOf(blocker)}#${blocker.ruleId}`;
    case 'required':
      return bindingOf(blocker);
    case 'gate':
      return `${blocker.gateId}/${blocker.itemId}`;
    case 'screen':
      return blocker.screenId;
    case 'cardinality':
    case 'scale':
    case 'media':
    case 'rowCount':
    case 'invalidOption':
      return blocker.fieldId;
    case 'unavailableOption':
      return `${blocker.fieldId}@${String(blocker.rowKey ?? '')}#${String(blocker.code)}`;
  }
}

/** One sentence per blocker. The counts and limits are the engine's numbers. */
function blockerText(blocker: FormBlocker): string {
  switch (blocker.kind) {
    case 'rule':
      return `${bindingOf(blocker)}: <your sentence for ${blocker.messageKey}>`;
    case 'required':
      return `${bindingOf(blocker)}: <your sentence for a missing required value>`;
    case 'gate':
      return blocker.messageKey;
    case 'screen':
      return blocker.messageKey ?? `${blocker.screenId}: ${blocker.outcome}`;
    case 'cardinality':
      return `${blocker.fieldId}: <your sentence for ${String(blocker.count)} entries against ${String(blocker.limit)}>`;
    case 'scale':
      return `${blocker.fieldId}: <your sentence for ${String(blocker.scale)} fraction digits against ${String(blocker.limit)}>`;
    case 'rowCount':
      return `${blocker.fieldId}: <your sentence for ${String(blocker.actual)} rows, expected ${String(blocker.expected)} from ${blocker.source}>`;
    case 'media':
      return `${blocker.fieldId}: <your sentence for media outside ${blocker.member}>`;
    case 'invalidOption':
      return `${blocker.fieldId}: <your sentence for a stale option>`;
    case 'unavailableOption':
      return `${blocker.fieldId}: <your sentence for ${String(blocker.code)}, offered and not available to this record>`;
  }
}

/** The binding a rule or required blocker names: its field, and its row when it is one row's. */
function bindingOf(blocker: Extract<FormBlocker, { kind: 'rule' | 'required' }>): string {
  if (blocker.kind === 'required') {
    return blocker.rowKey === undefined
      ? blocker.fieldId
      : `${blocker.fieldId}@${String(blocker.rowKey)}`;
  }
  if (blocker.fieldId === undefined) return 'record';
  return blocker.rowKey === undefined
    ? blocker.fieldId
    : `${blocker.fieldId}@${String(blocker.rowKey)}`;
}

declare function submitToHostApi(values: Readonly<Record<string, unknown>>): Promise<void>;
```

`useField` reports the evaluated state of one binding: `value`, `visible`, `enabled`, `mayWrite`,
`disabled`, `readOnly`, `required`, `maskedText`, `errors`, `dirty`, the resolved `hints`, `a11y`,
and the stable setters. It subscribes only to that binding, so an edit to one field does not
re-render a control bound to another. `valueDisplay` on the provider is the host's text for a value
no control edits: a boolean and a list have no locale-neutral spelling, so without the port they
render as empty text. `useForm` returns the imperative handle (`handleSubmit`, whose call performs
the submit and returns its promise; the deprecated `submitHandler` returns the same call as a thunk;
`reset`, `exportSubmission`, the atomic session operations) and never subscribes; `useFormState`
returns the form-level summary (`isValid`, `isSubmitting`, `errors`, `blockers`, `ready`, `verdict`,
`undeterminedChecks`).

**Gate a submission on `summary.verdict`, not on `ready`.** `verdict` is `SUBMIT`, `BLOCKED` or
`UNDETERMINED`, and it folds every gate’s verdict and local readiness into one answer. `SUBMIT` means
nothing this device can see blocks or leaves undecided; `BLOCKED` names its decided causes in
`blockers`; `UNDETERMINED` means nothing decided is wrong, but a block check could not be decided, and
`undeterminedChecks` names each open question. A gate item the engine could not decide is one of
those open questions — `{ kind: 'gate', gateId, itemId? }` — not a blocker, even though the gate’s own
surface verdict stays `BLOCKED` (`evaluateGate` has no undecided arm). `ready` is the local half of that fold and is stated so
a control can explain itself; it is not permission, and a clean record with a deferred server check is
`ready: true` with `verdict: SUBMIT` while the server still decides. The imperative handle already
tells the truth this way: `handleSubmit` calls `onInvalid` for `BLOCKED` and `UNDETERMINED`, and
`onValid` only for `SUBMIT`. An `UNDETERMINED` call may carry no `errors` and no `blockers` — the
open questions are in `getState().undeterminedChecks`, because they are not failures — so a host that
wants to explain the refusal reads the summary rather than only the callback arguments. **A stateless
evaluate states readiness on its own.** `evaluate(compiled, input, env)` returns the sealed report
whose `status` is the rules fold. `evaluateReadiness(compiled, input, env, options)` returns the
admission answer — `verdict` (`SUBMIT`/`BLOCKED`/`UNDETERMINED`), `blockers` and
`undeterminedChecks` — and `evaluateSubmission().readiness` is the same field on a body this process
did not construct. A declared `minItems`, a media constraint, a `rowsFrom` count or a field inside a
hidden section can leave `status` `PASS` while `readiness.verdict` is `BLOCKED`; gate a server
handler on `readiness.verdict` or `submissionVerdict().outcome`, never on `report.status`.
`report.status` is the rules fold and is never readiness: a declared count, a media constraint or a
hidden section can leave it `PASS` while `evaluateReadiness()` answers `BLOCKED`; gate on that answer,
never on `status`.

**A submission body carries the principal's answers only.** `handleSubmit` hands your callback
`exportSubmission({ writableOnly: true })`: exactly the values the session's access permits the
principal to write, plus a natural row-key member (the row's identity) and a `signature_ref` (the
evidence the server verifies). A non-writable binding — a `read_only` total, a `write_only` value
the session did not write, a masked value — is the server's record, not the client's claim, so it
does not travel. Your API authorises each value itself: the body is a proposal, never permission
(`[ACCESS-7.1.4]`). `exportSubmission()` without the option is still the full readable projection,
which is the record a server stores; the writable projection is the body a client posts.

A stateless backend that needs the folded answer calls
`submissionVerdict(compiled, body, env, authority, trust, options)` — the same door as
`evaluateSubmission` with the same arguments, the same `SubmissionTrust` and the same refusal
vocabulary. A body may not state `context`, `overlay`, `access`, `redacted` or `sessionWrites`:
those are the host's facts, and a request that states one is refused at `$.<member>`. The one
exception is explicit: `trust: { kind: 'trusted-host', reason }` says the caller constructed the
document (a stored record, a vector, a test) rather than forwarding a request, so its host-only
members are the caller's own. The safe default is `{ kind: 'unstated' }`: it admits no
body-supplied host fact and claims no write check.

`authority.heldValues` is the server's record for the bindings the principal may not write. The
door merges it beneath the body's answers, so a rule that reads a `read_only` binding reads the
server's value and a forged body cannot flip a verdict; a body that states a value for a binding
the access stance refuses is a refusal naming the binding and the access, never a silent override.
`evaluateSubmission` refuses a `write_only` value the session did not record (`WRITE_UNRECORDED`)
rather than dropping it from the projection, and `authority.sessionWrites` is how the host says
this request may fill it. Both doors take the host's assigned-row `identity` through the same
`FormStateOptions`, so a per-row write lock on an assigned array is enforceable when the host names
the rows.

`submissionVerdict`'s `report` member is `Omit<EvaluationReport, 'reportHash'>`: the verdict runs
one evaluation and returns the facts, not the sealed bytes. When the archive needs the canonical
hash, call `evaluateSubmission` (or `evaluate` for a value already in the wire contract) and read
`report.reportHash` from that result. The verdict's report and the evaluate call describe the same
evaluation; the hash is the seal over it, and the host never computes or re-seals one itself. The
`REFUSED` arm is the same `{ code, path, detail, cause? }` a bad wire value or a refused write gets
from `evaluateSubmission`, so one handler covers both.

`mayWrite` is the one affordance answer. It is the runtime's `fillable`: the access permits a user
write, every `enabled` rule passes, no writer owns the value, the field is not a `signature_ref`, and
the binding is visible. A `<select>`, checkbox, `Pressable` or any other control with no read-only
state gates on it: when it is false, paint `field.text` as static text (or set `disabled` on a
control that has that state) rather than offering a write the session will refuse. `enabled` is not
that answer: a writer-owned value and a `signature_ref` are `enabled` and still `mayWrite: false`. A
text input is the one exception, and only when the reason is access exactly `read_only`: it may stay
focusable and copyable with `readOnly`. Every other false answer — `masked`, a computed value, a
signature, a failed `enabled` rule or a hidden binding — paints static or disabled.

`maskedText` is present exactly when the resolved access is `masked`; when it is present, render it
as static text and never an input, `<select>` or `useBufferedInput`. It is the provider's
`maskedDisplay` text for that `fieldId`, or `''` when the host supplied none, and it is never derived
from the withheld value or its length. It is the **visible placeholder**, not the announcement: the
withholding itself has to be said programmatically — a visually-hidden sentence inside the labelled
output, or `aria-description` — because bullets alone tell a screen-reader user nothing about why
the value is absent. `field.text` carries the same text for a display path; a control that branches
on `maskedText` first has one place to enforce the rule.

Accessibility is your markup, informed by the binding: the example uses a semantic heading, a
`label` tied to the control by `field.a11y.controlId` (never `bindingKey`: a natural row key is user
text, and an HTML id may not carry its whitespace), `aria-describedby` pointing at
`a11y.errorId` (rendered politely with `aria-live="polite"`, not assertive `role="alert"`) when
`showError` is true and otherwise at `a11y.descriptionId`, and one `role="alert"` region reserved
for the submission-time blocking summary. A static value keeps those relations too: the
`<output>` a read-only field paints carries the same label, `aria-describedby` and `aria-invalid`,
so a failure is attached to the value instead of standing beside it unattached. `a11y.descriptionId` is present only when the field
declares a `descriptionKey`, so a control never points at an element nothing renders.
`field.a11y` and `field.hints` carry the state and input hints the control announces; `a11y.busy`
is true only while a submission that can settle a deferred check is in flight — at rest the deferred
check is an `errors` entry, not a loading state — and `field.text` is the display text for every
domain. `getInputHints(control)` resolves those platform hints from a declared control kind alone,
for a host that paints its own control outside a binding.

`showErrors` (`'touched' | 'always' | 'submit'`) decides when an already-evaluated failure is
revealed, and a provider that names none uses `'touched'`. Evaluation stays live under every
policy. A write the session refused is shown immediately under every policy: it answers
something the user just did.

The region renders `summary.visibleBlockers`, the painted blocking reasons, because each entry
names its own rule, gate item or required binding: the key is the binding plus the rule id (a
row-scoped rule names its row too), a gate item its gate and item id, and a missing required value
its field (or row), so no two lines collide and each line names the control it is about.
`summary.visibleBlockingErrors` states the painted binding reasons without the binding, so two
failing `validate` rules can share a `kind` — use it for a count or a validity flag, not for one
rendered line per failure. `summary.blockers` and `summary.errors` keep the engine's full lists;
`summary.unansweredBlockers` names the reasons the policy is still holding back.

Submit is a proposal, not an authorisation: `handleSubmit` hands your callback the writable
projection — the principal's answers only, with `read_only` values left to the server — and your
API validates and authorises it itself ([`ACCESS-7.1.4`]).

## When errors appear

`FormProvider` takes one policy for the whole session:

```text
showErrors?: 'touched' | 'always' | 'submit' // default: 'touched'
```

The engine is unchanged by it. Every rule is evaluated on every pass, `BLOCKED` and
`UNDETERMINED` remain facts of the record, and `verdict` is still the one answer a submission
gates on. The policy decides only which decided failure a control paints.

- **`'touched'`** (the default) paints a failure once the user has visited the binding **and** no
  operand the rule reads is still unanswered. A binding is _touched_ when it is blurred or when a
  deliberate user write changes its value; a write of the value it already held is not a change.
  `FieldProps.touched` and `FormSummary.touchedFields` report it, and `dirty` remains the separate
  question of whether the record moved from the one the session opened with.
- A rule whose operands are **incomplete** shows nothing even on a touched binding: the rule is
  `UNKNOWN`/`DEFERRED`, or it reads a field that holds no value and that the user has neither
  visited nor written. A comparison with an unanswered operand is the common case — the engine
  may already have decided a failure from a coalesced default, but the message would accuse the
  user of a fact they have not supplied.
- Once a failure is painted for a touched binding it stays painted while that failure is true,
  even if the question of whether to paint it changes, so the sentence does not flicker around a
  keystroke. Correcting the value (the rule passes, the requirement is satisfied) or `reset()`
  clears it.
- A failure on a hidden binding is never painted. `FieldProps.visibleErrors` is the list to render;
  `FieldProps.errors` remains the engine's fact list, including reasons the policy is holding back.
- **`'always'`** paints every decided failure as soon as the engine states it.
- **`'submit'`** paints nothing until a submission is attempted, then everything.

The state the policy does not paint is not lost. `FormSummary.visibleBlockingErrors`,
`visibleBlockers` and `visibleMissingRequiredFields` are the painted reasons, and
`visibleErrorCount` is the number of failure lines a summary states. `FormSummary.unansweredBlockers`
holds the blocking facts that are still waiting to be answerable; state those as "not yet answered"
rather than as failures. A refused submit still refuses: the verdict is unchanged, `onInvalid`
receives the same blockers, and the host moves focus to the summary. Because the submit marks the
bindings it names as visited, a required value becomes paintable at that moment; a rule still
missing an operand stays in `unansweredBlockers` instead.

One policy answers that question, so there is no second spelling of it to honour.

## 2. Rows, buffered text and loaded options

Three hooks cover the controls guides usually hand-roll:

```typescript
import {
  useAsyncOptions,
  useBufferedInput,
  useField,
  useFieldArray,
} from '@azx-pbc/axiom-react';
import type { ReactElement, ReactNode } from 'react';

/**
 * The host's catalogue. A buffered refusal is a stable reason key plus the values it
 * interpolates; the words belong to the host, so they are translated before rendering.
 */
declare function translate(
  key: string,
  params?: Readonly<Record<string, string | number>>,
): string;

/** One row of `f_measures`: its natural row key (`f_measure_id`) and the value. */
function emptyMeasure(position: number): Record<string, string | null> {
  return { f_measure_id: `m_${String(position + 1)}`, f_measure: null };
}

function MeasureRows(): ReactNode {
  const rows = useFieldArray('f_measures');
  return (
    <fieldset>
      <legend>Measures</legend>
      {rows.rows.map((row) => (
        <TextField key={row.bindingKey} fieldId="f_measure" rowKey={row.rowKey} />
      ))}
      <button
        type="button"
        onClick={() => rows.append(emptyMeasure(rows.rows.length))}
        disabled={!rows.mutations.append}
      >
        Add a row
      </button>
      <button
        type="button"
        onClick={() => {
          const first = rows.rows[0];
          if (first !== undefined) rows.remove(first.rowKey);
        }}
        disabled={rows.rows.length === 0 || !rows.mutations.remove}
      >
        Remove first row
      </button>
    </fieldset>
  );
}

function TextField(props: { readonly fieldId: string; readonly rowKey?: string | number }): ReactNode {
  const field = useField(props.fieldId, props.rowKey);
  return (
    <label>
      Measure
      <input value={field.text} onChange={(event) => field.setValue(event.target.value)} />
    </label>
  );
}

function AmountField(): ReactElement {
  // The buffer holds the keystroke; a complete entry writes, a partial one waits.
  const amount = useBufferedInput('f_amount', { kind: 'decimal' });
  return (
    <label>
      Amount
      <input
        value={amount.text}
        onChange={(event) => amount.setText(event.target.value)}
        onBlur={amount.onBlur}
      />
      {amount.parseError === undefined ? null : (
        <span role="alert">{translate(amount.parseError, amount.parseErrorParams)}</span>
      )}
    </label>
  );
}

function RegionPicker(): ReactElement {
  const options = useAsyncOptions('f_region');
  return (
    <label>
      Region
      <select>
        {options.items.map((item) => (
          <option key={String(item.value)} value={String(item.value)}>
            {item.labelKey}
          </option>
        ))}
      </select>
      {options.hasMore ? <button type="button" onClick={options.loadMore}>Load more</button> : null}
    </label>
  );
}
```

`useFieldArray(fieldId)` reports the rows (`rowKey`, `bindingKey`) and the structural operations
the committed state permits — `append`, `insert`, `remove`, `move` — so a control the access
answer locks cannot offer a mutation. `append` and `insert` parse their argument against the
item declaration: `f_measures` is a natural-keyed record array, so the payload carries its row key
(`f_measure_id`) and every member, and an empty object is refused with `IDENTITY_UNSUPPORTED`. A
scalar array takes the element itself (`rows.append('a')`), and one keyed by
`{ mode: 'assigned' }` refuses a payload whose id the host's factory already minted. That factory
is the provider's `idFactory` — required when the artifact declares such an array, and the scope
of the ids is the seed you give it, so two records that may be merged must not share one. A
draft loaded with its saved row ids replays them as `rowManifest`. A member control binds the
member's own `fieldId` with the row's key — `useField('f_measure', 'm_1')` — not the array's,
which would hand the control the whole row record.

An empty array is a **present** value: a `required` rule on `f_measures` is satisfied by `[]`,
because `required` asks whether the record holds a value, not how many rows it holds. A form that
must have at least one row states that on the declaration with `minItems: 1`; a count outside the
declared range is a decided, blocking fact carried as `cardinality` on the field state, with a
`countViolation` on the binding (`{ kind: "belowMin", count, limit }`) and a `cardinality` blocker in
the summary. The host writes the sentence — the library ships no artifact text for a count. An
absent array is zero entries, so a declared `minItems` decides the count and a value outside it
blocks submission. A refused natural-key rename — writing a key another row already holds —
records a non-blocking `row-key` field error on that binding instead of throwing from `onChange`;
the record keeps the valid key, and `showError`/`a11y.invalid` announce the attempt immediately.

`useBufferedInput(fieldId, format, rowKey?, { locale })` keeps partial text on screen while a
complete entry writes straight through. `locale` is the punctuation the entry reads: under `es`
or `de`, `125,50` and `1.234,56` are amounts, and under `en` the same entries are a fraction and a
grouped thousand. The value written is always the canonical wire spelling, computed through the
decimal text helpers rather than float arithmetic. An ambiguous entry (`12,3,4`) or one the locale
cannot group is refused: nothing is written, the text stays on screen, and `parseError` names the
reason for the control to paint. Omit the locale for the canonical `.` decimal and `,` group.

`onBlur` commits the entry and then records the visit, while `commit` (Enter) writes a deliberate
change, which is also a visit under `showErrors: 'touched'`. A refused entry carries a stable
`parseError` reason key and the
values it interpolates in `parseErrorParams`; the layer has no locale and never emits English, so
the control translates the key through its own catalogue, as `translate` does above.
`useAsyncOptions(fieldId)` pages a loader your host registered on `FormProvider` through
`optionSources`; the engine keys each request by the source, the declared dependencies, the row
identity, the record date and the access version, so a page is never served for inputs it was not
loaded under. `list.search(text)` publishes the reader's search text for a `combobox` declaration:
the request carries it as `query` (trimmed, capped at 200 code points), and the pages that
answered the previous text are dropped at the edit. The loader is asked once the text has settled
for 250 ms, so pass `defer` to `FormProvider` (`browserDefer` from `@azx-pbc/axiom-web` is the
browser's timer). A search without that port is refused before the pages move or a loader is
called; a host whose controls never search needs none.

## 3. Layout, wizard and messages

The artifact also carries the presentation channel. `useLayout` reports the folded node tree;
`useWizard` walks its wizard steps; `useFormatMessage` renders declared messages through the
artifact's own catalogue, so two devices on different ICU releases produce the same text.

```typescript
import { useFormatMessage, useLayout, useWizard } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';

export function WizardChrome(): ReactElement {
  const nodes = useLayout();
  const wizard = useWizard();
  const format = useFormatMessage('en');
  return (
    <section>
      <h2>{wizard.stepId === undefined ? 'Loading' : `Step ${wizard.stepId}`}</h2>
      {nodes
        .filter((node) => node.visible)
        .map((node) => (
          <p key={node.nodeId}>{node.kind}</p>
        ))}
      <p>{format('validate.note', { limit: 200 })}</p>
      <button type="button" onClick={wizard.next}>Next</button>
      <button type="button" onClick={wizard.previous}>Back</button>
    </section>
  );
}
```

`useLayout` reports what the artifact's visibility and access answers folded the authored layout
to; a host paints the nodes, it never re-derives visibility. `useWizard`'s cursor is host state:
`next` and `previous` move to the nearest visible step, and a step the presentation channel hides
— an empty `hideWhenEmpty` step, or one under a hidden container — is never landed on. A step's
`gateId` travels with its view and `useStep(stepId)` reports its gate, but a closed gate does not
hide the step: the gate is the host's decision about whether to move there, not a visibility rule.
`useStep(stepId)` also reports the page's own `blockers` — the summary's field-scoped blocking
reasons whose field that step places, row and item failures included — and `ready`, true only when
none remain and the step's declared gate, if any, is open.

### A conditional section

A group of fields that appears together is a layout `section` with `visibleWhen`. The section is
presentation: its fields keep their values and their submission policy, but the page paints neither
the heading nor the controls, and readiness leaves their blockers out of the verdict.

```json
{
  "fields": [
    { "fieldId": "f_has_vehicle", "primitive": "boolean", "control": "switch" },
    { "fieldId": "f_vin", "primitive": "string", "control": "text" },
    { "fieldId": "f_plate", "primitive": "string", "control": "text" }
  ],
  "layout": [
    { "kind": "field", "fieldId": "f_has_vehicle" },
    {
      "kind": "section",
      "titleKey": "layout.vehicle",
      "visibleWhen": "f_has_vehicle",
      "children": [
        { "kind": "field", "fieldId": "f_vin" },
        { "kind": "field", "fieldId": "f_plate" }
      ]
    }
  ]
}
```

If the hidden values must also leave the submission, declare `visibleWhen` on a `record` container
with `onHide: "exclude"` (a data-visibility rule), or put one `visible` rule on the fields. The
section predicate is presentation and never changes what a submission carries.

The record spelling remains useful when the hidden fields are one value: the rule hides the record's
members exactly as it hides a record array's members, and the record's `onHide` decides what a
hidden record contributes to the submission. The author writes one rule and one placement rather
than one `visible` rule per member plus an `is_relevant` guard on every dependent rule:

```json
{
  "fields": [
    { "fieldId": "f_has_vehicle", "primitive": "boolean", "control": "switch" },
    {
      "fieldId": "f_vehicle",
      "primitive": "record",
      "onHide": "exclude",
      "labelKey": "field.vehicle",
      "fields": [
        { "fieldId": "f_vin", "primitive": "string", "control": "text" },
        { "fieldId": "f_plate", "primitive": "string", "control": "text" }
      ]
    }
  ],
  "rules": [
    {
      "ruleId": "r_vehicle_visible",
      "kind": "visible",
      "scope": "field",
      "fieldId": "f_vehicle",
      "evaluateOn": "client",
      "expr": "f_has_vehicle"
    }
  ],
  "layout": [
    {
      "kind": "section",
      "titleKey": "layout.vehicle",
      "children": [{ "kind": "field", "fieldId": "f_vehicle" }]
    }
  ]
}
```

`renderLayout` paints that placement as one group (`kind: "record"`) whose heading is the
record's own label, nested under the section or group title the layout already placed it in. Each
member is a control bound by its own `fieldId` — `useField("f_vin")`, not a dotted spelling — the
same identifier the reader resolves under the container's path (`f_vehicle.f_vin`). There is no
row key and no add/remove: a single record has exactly one value. While the rule fails the
placement is hidden and no member control exists; when it passes, the members paint and their
own `required` and `validate` rules bind. A member may still carry its own `visible` rule — the
engine folds it into that member's `visible` — but the record rule is the one rule that hides the
group.

### Wizard focus and document direction are page obligations

The library holds no focus and sets no `dir`: a branching form must get both from the host.
`useWizard` moves a host-owned cursor and `useLayout` states the step's title, but neither writes
focus. After a step change, the page focuses the new step's heading (given a tabIndex of -1 so a
heading can receive focus) and announces the move in a `role="status"` region; without that, a
keyboard user's next Tab starts where the previous page left off and a screen reader never learns
the page changed. Direction is the same split:
`useDirection(locale)` resolves the script of the locale the form actually renders, and the host
paints the answer as `dir` (with `lang`) on its own container. The library never mutates the
document element, so two forms in different directions can share a page. A form that omits both
still works; it is simply not keyboard- or RTL-ready.

```tsx
import { useEffect, useRef } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { useDirection, useFormatMessage, useLayout, useWizard } from '@azx-pbc/axiom-react';

/**
 * The host's heading for one wizard step.
 *
 * Moving focus to the new heading tells a keyboard or screen-reader user that the page changed;
 * the status region announces the move without taking focus a second time.
 */
function StepHeading(): ReactElement {
  const wizard = useWizard();
  const views = useLayout();
  const format = useFormatMessage();
  const heading = useRef<HTMLHeadingElement>(null);
  const wizardNode = views.find((node) => node.kind === 'wizard');
  const steps = wizardNode?.kind === 'wizard' ? wizardNode.children : [];
  const stepId = wizard.stepId;
  const current = steps.find((step) => step.stepId === stepId);
  const position = steps.findIndex((step) => step.stepId === stepId);
  const title = current === undefined ? '' : format(current.titleKey);
  const announcement =
    position < 0 ? '' : `Step ${String(position + 1)} of ${String(steps.length)}`;
  useEffect(() => {
    // Runs on arrival at a step: focus its heading so the next Tab starts inside this page.
    heading.current?.focus();
  }, [stepId]);
  return (
    <>
      <h2 ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p role="status">{announcement}</p>
    </>
  );
}

/** The host's locale and direction shell: both are the page's state, not the artifact's. */
function LocaleShell(props: {
  readonly locale: string;
  readonly children: ReactNode;
}): ReactElement {
  const direction = useDirection(props.locale);
  return (
    <div lang={props.locale} dir={direction}>
      {props.children}
    </div>
  );
}
```

A page that carries one form in one locale may put the direction on the `documentElement`
instead, which is what the Web example does: the scrollbar, the page's own chrome and every
logical property in the stylesheet then agree with the form. Keep `lang` on the container, not
the root, when the host's own headings are written in another language; `dir` is a layout fact
for the whole page, while `lang` is a property of the text in the subtree. A page that paints two
forms in different directions must leave the root alone and rely on each container's `dir`; the
library will not touch either.

Three rules make a mirrored layout hold. Write spacing, borders and alignment in logical
properties (`margin-inline-start`, `border-inline-end`, `text-align: start`); a physical
`margin-left` or `text-align: left` stops mirroring at that rule. Isolate a value whose own
script differs from the line — a money amount, a date, an identifier — in `<bdi>` (or
`unicode-bidi: isolate`), or the RTL paragraph will reorder the punctuation around it. And state
which glyphs mirror: a back arrow follows the direction, while a logo, a play triangle or a clock
does not; CSS must not flip a symbol just because the document did.

If the host truncates a value to one line, put the full text in `title` (or name it through
`aria-describedby`). An ellipsis is a visual affordance; without the text, a screen-reader user
hears a value that was cut and has no way to reach the rest.

## Confirming a staged write

A write that would make the record unusable can be confirmed before it commits. `FormProvider` takes
`onWriteProposed`, and with it present every user write is previewed: a write whose change set adds a
blocker that carries alternatives is staged instead of committed and the callback receives it, while
a write that adds no such blocker commits immediately, exactly as it does when the prop is absent.
The change set comes with a delta stating what applying it would move, so a dialog can show the
effect instead of asking a person to accept one unseen; the configurator recipe paints one.

```typescript
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { useForm, useFormState } from '@azx-pbc/axiom-react';
import type { WriteProposal } from '@azx-pbc/axiom-react';

/**
 * The staged write, held above the provider that stages it.
 *
 * `FormProvider` takes the interceptor as a prop, so the state lives above the session and the
 * callback is handed to it. A write that stages nothing re-renders nothing here.
 */
export function useStagedWrite(): {
  readonly proposal: WriteProposal | undefined;
  readonly onWriteProposed: (proposal: WriteProposal) => void;
} {
  const [proposal, setProposal] = useState<WriteProposal | undefined>(undefined);
  const onWriteProposed = useCallback((next: WriteProposal) => {
    setProposal(next);
  }, []);
  return { proposal, onWriteProposed };
}

/**
 * Accepts or declines one staged write.
 *
 * Accepting commits the state the store derived, with the dirty and touched marks a keystroke
 * records. Declining writes nothing at all: no value, no mark, no draft change, and every control
 * that showed the declined write repaints its committed value.
 */
export function Confirmation(props: {
  readonly proposal: WriteProposal;
  readonly wording: (key: 'title' | 'accept' | 'decline') => string;
  readonly refusalSentence: (code: string) => string;
}): ReactElement | null {
  const form = useForm();
  const summary = useFormState();
  const [refusal, setRefusal] = useState<
    { readonly proposal: WriteProposal; readonly code: string } | undefined
  >(undefined);
  const refusalCode = refusal?.proposal === props.proposal ? refusal.code : undefined;
  const current = summary.pendingProposal?.sequence === props.proposal.sequence;
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!current) return;
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => {
      // A closing or superseded confirmation hands focus back to the control that opened it.
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [current, props.proposal.sequence]);
  const accept = (): void => {
    const outcome = form.applyProposal(props.proposal);
    // The code names why (a stale basis, or a newer staged write) and nothing was written.
    setRefusal(
      outcome.outcome === 'refused' ? { proposal: props.proposal, code: outcome.code } : undefined,
    );
  };
  const decline = (): void => {
    form.discardProposal(props.proposal);
    setRefusal(undefined);
  };
  // Apply, decline, reset and a newer write all retire the pending sequence. A refusal remains
  // visible as an alert, and a newer proposal does not inherit it.
  if (!current) {
    return refusalCode === undefined ? null : <p role="alert">{props.refusalSentence(refusalCode)}</p>;
  }
  return (
    <section ref={dialog} role="dialog" aria-label={props.wording('title')} tabIndex={-1}>
      {refusalCode === undefined ? null : <p role="alert">{props.refusalSentence(refusalCode)}</p>}
      <button type="button" onClick={accept}>
        {props.wording('accept')}
      </button>
      <button type="button" onClick={decline}>
        {props.wording('decline')}
      </button>
    </section>
  );
}
```

`form.propose(operations)` derives the same shape without writing anything, for a change set the host
builds itself, and `toEngineOperations(suggestion.operations, 'user')` is the runtime's one projection
of an alternative a report states onto the operations the engine applies. A session holds one pending
proposal: a newer qualifying write replaces it and the older is then refused with
`PROPOSAL_SUPERSEDED`, while an apply whose basis has moved is refused with `STALE_BASIS` and writes
nothing. `useFormState().pendingProposal` states the waiting `sequence` and `binding` without carrying
the change set, so a bar can paint "awaiting confirmation" and disable submit.

The whole recipe, including the availability matrix that decides when a write is worth confirming, is
in [`docs/authoring/configurators.md`](../authoring/configurators.md).

## A record the backend only partly holds

Access is not only permission to write. A server may hold a value and not send it, an overlay may
mask one, and a `write_only` field may accept a value it never delivers. Each of those is a
**handoff**: the record has an answer, this device does not, and the server settles it on
submission. A control that painted an empty box would report a gap the respondent cannot close;
a required mark on it would announce a question the page does not ask.

The runtime answers the question per binding. `field.withheld` reports the runtime's withheld
value state, and `field.withheldReason` names why. Render from those two members; never infer a
withholding from `field.value === undefined`, which also states a genuinely empty value.

| `withheldReason`                                 | What the page paints                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hidden`                                         | Nothing. No label, no mark, no placeholder and no sentence: naming a field the server did not deliver is an existence oracle (`ACCESS-1.3.3`).    |
| `masked`                                         | The host's `maskedDisplay` text, the deferral sentence, and no required mark. Never an input: there is nothing the device may bind.               |
| `redacted`                                       | The deferral sentence and no required mark. An access answer that still permits a write may keep an ordinary control; a `read_only` one does not. |
| `write_only` (stored)                            | The deferral sentence, no required mark and no editable control: the page cannot show what a write would replace.                                 |
| `write_only` (empty, or written in this session) | An editable control. It is marked required only in the empty case, because that is the only case the respondent can settle.                       |

```typescript
import type { FieldProps } from '@azx-pbc/axiom-react';

/** What a control paints for a value the record did not deliver. */
export type Settlement = 'hidden' | 'settled' | 'editable';

/**
 * `hidden` means paint nothing, `settled` means paint static text, the host's deferral sentence
 * and no required mark, and `editable` means paint the control the binding names. A masked or
 * stored `write_only` value is never editable, and a redacted one only when the access answer
 * still permits a write.
 */
export function settlementOf(field: FieldProps): Settlement {
  if (!field.visible || field.withheldReason === 'hidden') return 'hidden';
  if (field.withheld !== true) return 'editable';
  return field.withheldReason === 'redacted' && field.mayWrite ? 'editable' : 'settled';
}

/** The required mark a control carries. The runtime has already answered for a withheld value. */
export function markedRequired(field: FieldProps): boolean {
  return field.a11y.required;
}
```

A projection that does not deliver a value names why in one of two lists, and the distinction is
the host's to keep: `redacted` names a value the server holds under an overlay that otherwise
permits a read, and `withheld` names one the overlay itself withholds (`masked` or a stored
`write_only`). A hidden field appears in neither list. Pass both to `FormProvider` as `redacted`
references, because the device cannot read either value, and let the overlay keep the access state
that says how to paint it.

A check whose only undecided cause is a read this device may not perform is neither a pass nor a
failure: `Readiness.skippedChecks` (and `FormState.skippedChecks`) names it, and a host that paints
the report's rule results leaves it out instead of counting it as unanswered. A server-tier check
is the other handoff: it is `DEFERRED` on the device, `hasDeferredChecks` is true, and the sealed
report states the server's own answer after submission.

The demo serves one such record for two principals:
`/?fixture=access-handover&principal=referrer` withholds a client name, masks a case reference,
stores a write-only triage note, hides a capability-gated staff section and leaves the summary
empty, which is the one gap the page can fix; `&principal=supervisor` adds the staff capability.
Submit the referrer's record after filling the summary and the receipt states what the server
settled, with no rule id, field id or verdict token.

## 4. React Native

The bindings are target-neutral, so the same `useField` state paints a React Native control. The
only platform decision is which half of `field.hints` to apply: `hints.native` carries the
`keyboardType`, `textContentType` and `autoCapitalize` a `TextInput` takes, and `a11y` carries the
same required/invalid answer the Web control announces.

```typescript
import { useField } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';

/** The props this binding needs from React Native's `TextInput`. */
interface NativeTextInputProps {
  readonly value: string;
  readonly editable: boolean;
  readonly onChangeText: (text: string) => void;
  readonly onBlur: () => void;
  readonly keyboardType: string;
  readonly textContentType: string;
  readonly autoCapitalize: string;
}

export function NativeNoteField(props: {
  readonly TextInput: (input: NativeTextInputProps) => ReactElement;
}): ReactElement {
  const field = useField('f_note');
  if (!field.visible) return <></>;
  const { TextInput } = props;
  return (
    <TextInput
      value={field.text}
      editable={!field.disabled}
      onChangeText={field.onChange}
      onBlur={field.onBlur}
      {...field.hints.native}
    />
  );
}
```

`TextInput` is React Native's; it is passed in so this page typechecks against the packages
rather than a platform's types, and your app imports it from `react-native` and passes it straight
through. The access source, the session lifetime and the submit proposal are unchanged from §1.
[`examples/mobile-rn-expo`](../../examples/mobile-rn-expo) is the same bindings exported for iOS
and Android through Expo, with Metro reading the runtime's `react-native` export condition.

## Styling

`@azx-pbc/axiom-web` is the reference renderer. It paints semantic markup with stable `.ax-*` class
hooks and ships two stylesheet doors, both optional:

- `@azx-pbc/axiom-web/tokens.css` declares the `--ax-*` custom properties (colour roles, type
  scale, spacing, control heights, motion) and no component rules.
- `@azx-pbc/axiom-web/styles.css` is the component sheet: it styles the `.ax-*` hooks and state
  attributes and carries no literal colour (`theme-contract.test.ts` rejects a hex colour). It still
  has literal `px`/`rem` dimensions, so not every size is a token yet (`quality-plan.md` §6).

A host with its own design system imports neither sheet and keeps the hooks. A host that wants the
reference look imports both and calls `applyTheme`:

```js
import '@azx-pbc/axiom-web/tokens.css'; // tokens only
import '@azx-pbc/axiom-web/styles.css'; // the .ax-* rules
import { applyTheme } from '@azx-pbc/axiom-web';

applyTheme(document.documentElement, { scheme: 'auto', density: 'comfortable' });
```

`applyTheme(root?, options)` writes `data-ax-scheme` (`light`, `dark`, `auto`) and `data-ax-density`
(`comfortable`, `compact`), mirrors the density onto `data-density`, and removes inline radius
values an older build left behind. `applyTheme` has no accent axis and no radius option (the sheet
ships one default accent and a square shape), and it leaves any brand accent written by
`applyBrandAccent` intact. With no document the call is a no-op, so a server render may call
it (`packages/web/src/__tests__/theme-ssr.test.ts`).

To rebrand the accent role, call `applyBrandAccent(element, brand)` from `@azx-pbc/axiom-web` (see
"Example: a brand accent" below). `applyTheme` and `applyBrandAccent` are the two imperative theme
entries; the renderer's `RenderedForm` reads the theme through those attributes and scoped tokens
rather than through props.

### Width

The reference adapter's `RenderedForm` takes a `width` prop. It maps to `data-width` on the
`.ax-form` root, and `base.css` owns one rule per named value:

| `width`             | `data-width` | Computed inline size                       |
| ------------------- | ------------ | ------------------------------------------ |
| omitted / `measure` | `measure`    | `min(100%, 46rem)` — a reading column      |
| `'fill'`            | `fill`       | `min(100%, 72rem)` — the container, capped |
| `'narrow'`          | `narrow`     | `390px`, capped at the container           |
| a number (rem)      | `custom`     | `min(100%, <n>rem)`                        |

The authored `columns` still governs the field grid. `narrow` forces one column at every width,
which is what makes a phone preview honest rather than a wide grid squeezed into a small box.

### BYO control slots

`RenderedForm` and `LayoutTree` also take a `components` map. A slot replaces one default entry and
receives the controlled facts the default entry has; the adapter still paints the label, the hint
and the failure around it. Put `controlId` on the focusable element and name `errorId` and
`descriptionId` in `aria-describedby`; the invalid state is `field.a11y.invalid`, not a prop.

```tsx
import type { ReactElement } from 'react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';

declare const artifact: CompiledSchema;
declare const translate: (key: string) => string;

function CustomDate({
  controlId,
  descriptionId,
  errorId,
  field,
  required,
  value,
  setValue,
}: ControlComponentProps): ReactElement {
  const invalid = field.a11y.invalid;
  return (
    <input
      id={controlId}
      type="text"
      aria-required={required}
      aria-invalid={invalid}
      aria-describedby={[descriptionId, invalid ? errorId : undefined].filter(Boolean).join(' ')}
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => setValue(event.currentTarget.value)}
    />
  );
}

export function FormBody(): ReactElement {
  return (
    <RenderedForm
      fields={artifact.fields}
      translate={translate}
      components={{ date: CustomDate }}
    />
  );
}
```

The keys are every `Control`, plus `signature` and `media` for the two host-domain captures. A
missing slot falls back to the reference adapter, and a computed or masked binding always uses the
default. `constraints` carries `minimum`, `maximum`, `step`, `units`, `accept`, `maxBytes`, `scale`
and `currency`; `options` is the declared option domain. The same map can carry a Mantine
`DateInput`, a Radix calendar, a `react-aria` picker or a company widget without teaching
`@azx-pbc/axiom-web` about any of them.

`layout` is the container map: `section`, `group`, `wizard`, `step`, `record`, `records`, `heading`,
`callout`, `divider`, `summary_card` and `error_summary`. A slot receives the painted `node`, the
`translate` function, the heading `level` and the adapter's own rendering as `children`; return
`children` to keep the default, wrap it, or ignore it and paint from `node`.

The type scale is tokenised too: `--ax-text-label`, `--ax-text-hint`, `--ax-text-error`,
`--ax-text-body`, `--ax-text-control`, `--ax-text-question`, `--ax-text-group`,
`--ax-text-section` and `--ax-text-page` name the roles, and the weight tokens are
`--ax-weight-regular` (400), `--ax-weight-medium` (600) and `--ax-weight-semibold` (600). A label is
11px uppercase at 0.06em; a control's answer is 16px at weight 400, so the two are never read as the
same kind of text.

### Tokens

`./tokens.css` is the contract; the full table, with both schemes' values, is
[`packages/web/src/theme/README.md`](../../packages/web/src/theme/README.md). The groups:

| Group            | Tokens                                                                                                             | Role                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Canvas and ink   | `--ax-bg`, `--ax-surface`, `--ax-surface-2`, `--ax-surface-3`, `--ax-fg`, `--ax-fg-muted`, `--ax-fg-subtle`        | page, form area, a background step, body and secondary text |
| Boundaries       | `--ax-border`, `--ax-border-strong`, `--ax-divider`                                                                | a control's edge (3:1), hover, hairlines                    |
| The one accent   | `--ax-accent`, `--ax-accent-hover`, `--ax-accent-soft`, `--ax-accent-contrast`, `--ax-fg-on-accent`                | a single accent per scheme, never a hue per component       |
| Status           | `--ax-ok`, `--ax-warn`, `--ax-danger`, `--ax-info` and their `-soft` fills                                         | success, warning, failure, information                      |
| Focus            | `--ax-focus-ring`                                                                                                  | ≥3:1 on every surface                                       |
| Shape and rhythm | `--ax-radius-0`/`xs`, `--ax-space-0`…`--ax-space-8`, `--ax-row-height`, `--ax-control-height`, `--ax-touch-height` | square corners, the 4px scale, 36/40/44px heights           |
| Type             | `--ax-font-sans`, `--ax-font-mono`, `--ax-text-*`, `--ax-leading-body`, `--ax-letter-label`, `--ax-weight-*`       | one stack, two weights                                      |
| Motion           | `--ax-duration-fast`, `--ax-duration-base`, `--ax-ease`                                                            | one easing curve                                            |

There is one accent and a square shape; there are no accent presets and no shadow tokens. A host
that needs a different accent calls `applyBrandAccent(element, brand)` so contrast is checked
against the 4.5:1 WCAG AA minimum before any token is written (see the example below), or restates
the five accent tokens in its own stylesheet when owning contrast verification itself:

```css
[data-brand="acme"] {
  --ax-accent: #6a1b9a;
  --ax-accent-hover: #55147e;
  --ax-accent-soft: #f3e8fb;
  --ax-accent-contrast: #4a126b;
  --ax-fg-on-accent: #ffffff;
}
```

### Classes and state

| Class                             | Painted on                                          | Notes                                       |
| --------------------------------- | --------------------------------------------------- | ------------------------------------------- |
| `.ax-form`                        | The render-tree root                                | Theming scope                               |
| `.ax-section`                     | A layout section                                    | `aria-labelledby` when titled               |
| `.ax-group`                       | A layout group                                      | Same element shape as a section             |
| `.ax-grid`                        | A section or step body                              | Inline columns keep the authored count      |
| `.ax-field`                       | One control wrapper                                 | Carries the state attributes below          |
| `.ax-label`                       | The control's label                                 | The required marker is its only span        |
| `.ax-hint`                        | A description, deferred note or option status       | —                                           |
| `.ax-error`                       | A visible failure, buffer refusal or option failure | `role="alert"` where live                   |
| `.ax-control`                     | Every input, select, textarea and output            | —                                           |
| `.ax-control--<kind>`             | The same element; `<kind>` is the declared control  | Size one affordance at a time               |
| `.ax-rows`                        | A repeating record's list                           | Named by the record's label                 |
| `.ax-row`                         | One record row                                      | `data-row` is the row key                   |
| `.ax-row-key`                     | The visible natural key in a row                    | `aria-hidden`; the group name states it     |
| `.ax-actions`                     | Add/remove, signature capture, your submit bar      | A layout hook, not an owned control         |
| `.ax-summary`                     | The error summary                                   | `role="alert"`, focused after a refusal     |
| `.ax-summary-item`                | Each error-summary item                             | Holds the link to its control               |
| `.ax-wizard`                      | The wizard root                                     | Holds the step nav                          |
| `.ax-step`                        | The current step                                    | Heading is focusable after a change         |
| `.ax-readout`                     | A summary card                                      | Its `dl` rows are computed evidence         |
| `.ax-rank`                        | An ordered list control (`rank`)                    | A ranking is a list in stored order         |
| `.ax-rank-list` / `.ax-rank-item` | The order and one entry                             | Move/remove actions live in `.ax-actions`   |
| `.ax-rank-label`                  | The label of one ranked entry                       | —                                           |
| `.ax-callout`                     | A callout                                           | `data-tone`: info, warning, danger, success |
| `.ax-sop`                         | A standard-operating-procedure block                | —                                           |
| `.ax-visually-hidden`             | Text for assistive technology only                  | Not `display: none`                         |

`axiom-grid-item` and `axiom-visually-hidden` remain on the same elements: they are existing
names the Web example and the package tests query, and the adapter adds rather than renames.

| State attribute | On                                     | Meaning                                                           |
| --------------- | -------------------------------------- | ----------------------------------------------------------------- |
| `data-invalid`  | `.ax-field`                            | A failure is revealed; the control also carries `aria-invalid`    |
| `data-required` | `.ax-field`                            | The binding is required; the control also carries `aria-required` |
| `data-readonly` | `.ax-field` and the read-only output   | A writer, access or `read_only` owns the value                    |
| `data-withheld` | The hidden sentence in a masked output | The value exists and this device may not read it                  |
| `data-density`  | The theme root                         | `comfortable` or `compact`, mirrored from `data-ax-density`       |

### Example: a brand accent

The accent is not an axis on `applyTheme`, and there is no accent attribute. Instead,
`@azx-pbc/axiom-web` exports `applyBrandAccent(element, brand)` as a separate call that writes
scoped overrides for the accent tokens on one element and checks every text-carrying colour pair
against the WCAG 2.1 AA 4.5:1 contrast minimum before mutating the element. If any pair measures
below 4.5:1, `applyBrandAccent` returns `{ kind: 'refused', reason, ratio }` and writes nothing:

```typescript
import { applyBrandAccent } from '@azx-pbc/axiom-web';

export function mountBrandAccent(panel: HTMLElement): void {
  const result = applyBrandAccent(panel, {
    accent: '#1f46cc',
    accentHover: '#1a3aa8',
    accentSoft: '#e4e9fb',
    accentContrast: '#1b2f6e',
    onAccent: '#ffffff',
  });
  if (result.kind === 'refused') {
    console.warn(result.reason);
  }
}
```

Two forms on one page can carry different brands because the overrides are scoped to the target
element, and a subsequent `applyTheme` call leaves them in place. Success and information tokens
follow the same accent. The classes and state attributes above stay unchanged.

### Example: compact density for a field tablet

A tablet in a van is touched, so compact tightens the gaps and padding while keeping
`--ax-control-height` (40px) and `--ax-touch-height` (44px) unchanged:

```js
applyTheme(document.documentElement, { density: 'compact', scheme: 'auto' });

// Or scope it to one panel when host chrome surrounds the form:
applyTheme(document.querySelector('[data-field-tablet]'), { density: 'compact' });
```

## Refusals and repairs

| Signal                                                       | Where it names the cause                                             | Repair                                                                          |
| ------------------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `useField` throws "`…` must be called inside a FormProvider" | the hook call, at render time                                        | mount the hook's subtree under one `FormProvider`                               |
| `AccessSourceError` with `ACCESS_SOURCE_INVALID` on mount    | both `overlay` and `access` on one `FormProvider`                    | supply one access source; either could be the stale answer                      |
| a control is read-only and `setValue` throws `ACCESS_DENIED` | the provider has no `overlay` or `access` entry for the field        | name every editable field in `access`, or resolve an `overlay`                  |
| `SessionRefusedError` on open                                | an identity the artifact cannot support, such as a duplicate row key | make every natural, value and assigned key unique                               |
| `rows.append(...)` throws                                    | the payload is not the array's element                               | carry the natural row key and every member; a scalar array takes the value      |
| a natural-key rename is refused                              | `field.errors` carries a `row-key` entry                             | render the error; the record keeps the valid key, and `onChange` does not throw |
| a `masked` control shows your `maskedDisplay` text           | `maskedDisplay` on the provider                                      | set host text per `fieldId`; never derive it from the value                     |
| `useAsyncOptions` reports `error`                            | the `optionSources` loader you registered                            | the loader is host code: fetch, authorise and return only selectable options    |
| `readOnlyDiagnostics` non-empty, `showError` false           | the field's access                                                   | display-only: the server owns the rule, the control only reports it             |
| a message argument is missing from an undecided value        | the message's `messageKey` is rendered as the sentence               | a normal data state; the library never throws for it                            |

A rule's `params` name record fields. When a computed field is undecided — a row was just added
and its total has not been decided yet — that argument is absent from the message. The formatter
renders the message key, the same fallback a structured value without a host formatter uses, and
keeps the form on screen. A key the artifact never declared is still a strict refusal through
`useMessage`, because that is a compiler bug rather than a record state.

`renderError` on `FormProvider` is the last line of defence for a subtree that throws while
painting. The boundary sits inside the provider, so the session keeps the record and the values
already typed, and only the painted subtree is replaced; the host may supply its own fallback with
`renderError={(error) => …}`. The library's own stated refusals — an AxiomError, a named binding
error such as `AccessSourceError` — still propagate, so a wrong field id is never painted over.

## What the host owns

Fetching and caching the artifact and record, signing, **storage**, option loaders, **transport**
(submission and retries), offline durability and every write decision stay in your application —
Axiom performs no I/O ([boundaries](../architecture/boundaries.md)). The engine state the session
holds is UI state: persistence, workflows and transport never pass through it. Concretely, **the
host implements** the artifact and record stores, the draft store, the submit queue, the retry and
conflict policy, and the API that authorises the write; the library exposes no store, no queue and no
network call.

### Capture, uploads and time zones

The reference host adapter takes three capture actions on its host capabilities: a signature, a
media reference and the device position. The signature action signs the record as shown, and its
request carries the field's label. The media action, `captureMedia`, opens your panel and returns
the closed `media_ref` the wire defines: the host-generated `id`, the `sha256`, the `mime`, the
`byteSize`, a `status` and `tags`. Its request carries the declaration's `accept`, `minBytes` and
`maxBytes`, so your panel can name the accepted types and refuse an oversize file before it uploads.
The adapter writes that reference for a single field and appends it for a `media_ref[]` field.
**The host implements upload and durable storage.** The library never opens a file, uploads one, or
keeps a copy; the adapter only writes the reference you return. A `media_ref[]` field with `minItems` then
uses the library’s own count check: the first captured reference clears the `belowMin` blocker, and
removing the last restores it. `accept`, `minBytes` and `maxBytes` are checked on every capture the
declaration admits — a single `media_ref`, each element of a `media_ref[]`, and each row’s
`media_ref` member of a keyed array. A member’s violation is a `media` blocker carrying the member’s
`fieldId`, the row’s `rowKey` and the offending `mime` or `byteSize`, so a grid paints the row
rather than a form-level sentence with nowhere to point.

`@azx-pbc/axiom-web` exports the reference panels a host may mount inside its own dialog:
`MediaCapture` (live camera or microphone, a recorder with elapsed text, and a file picker in every
state) and `SignatureCapture` (pointer drawing plus a typed name and an uploaded image). Both take
a `store(blob)` callback that returns the `media_ref`; neither stores or digests anything. Camera
and microphone permission is requested only from the reader's explicit action, every refusal states
the browser setting to change and keeps the file picker available, and every track is stopped when
the panel closes or unmounts. A host that supplies neither host action keeps the adapter's read-only
display.

An `instant`/`datetime` field is a `datetime-local` input. The browser's local zone is the
commitment your page makes; the adapter converts the entered local date-time to the wire's
canonical UTC instant at the boundary. **The host implements** uploads, storage and the meaning of
the local zone.

---

New to Axiom? [`README.md`](./README.md) is the five-minute path from installing the packages to a
form that evaluates, renders and publishes, with the evaluation and publish-gate steps this guide
assumes.
