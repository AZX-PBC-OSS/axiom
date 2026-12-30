# Host a form: Web and React Native in 15 minutes

`@azx-pbc/axiom-react` connects a compiled Axiom artifact to your UI controls. It is completely headless: you mount one `FormProvider` per open form, bind each field with `useField`, and render the resulting state with your own components. Because the package has zero DOM, CSS, or compiler dependencies, the exact same hooks work on both React 19 Web and React Native.

Read alongside [the authoring contract](../llms.txt) and [Model semantics](../../spec/semantics/model-v1.md) (the compiled artifact wire format).

## Prerequisites

- A compiled schema artifact (`CompiledSchema` from `@azx-pbc/axiom-runtime`), produced at build time via `compile()` from `@azx-pbc/axiom-compiler` or fetched from your API.
- The initial record values for the current user, keyed by `fieldId`.
- The user's access policy: either a rule-based `overlay` or a flattened `access` list. Access fails closed: any field not mentioned defaults to `read_only`, so explicitly grant `read_write` to editable fields.
- `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, and React 19 installed.
- For TypeScript projects: `@types/react` installed alongside React, and `moduleResolution` set to `node16`, `nodenext`, or `bundler`. Axiom packages are exports-only, so legacy `node` (`node10`) resolution reports TS2307; see [Adoption limits: supported matrix](./adoption-limits.md#1-supported-matrix).
- Hosting the form in Vite under pnpm? Name the runtime's subpath exports in `optimizeDeps.include` so the dev server pre-bundles them before the first browser load; see [Adoption limits: Vite and pnpm strict-tree pre-bundling](./adoption-limits.md#vite-and-pnpm-strict-tree-pre-bundling).

## 1. Mount one session

`FormProvider` manages the evaluation engine for a single open form session, holding the compiled artifact, initial values, and access policy resolved by your backend. All hooks inside the subtree subscribe to that session. Pass either the flattened `access` array (shown below) or a rule-based `overlay`, never both. Omitting both makes every field `read_only` (the first `setValue` throws `WriteRefusedError` with `ACCESS_DENIED`), while passing both throws `AccessSourceError` (`ACCESS_SOURCE_INVALID`).

`FormProvider` initializes its engine once on mount. Passing a new `compiled` artifact on a subsequent render throws an error, and passing a new `initialValues` object is ignored to protect unsaved user edits in the active session. Give `FormProvider` a React `key` tied to the artifact and record ID when switching records, or call `reset(values, rowManifest?, sessionWrites?)` from `useForm` to rebaseline the current session in place. Pass the saved row manifest to keep assigned row identities. When reconciling a sealed snapshot within the same session, also pass its session writes so submitted `write_only` values remain readable; an ordinary reset omits them and clears that access. Pass the exact `SessionWriteSnapshot` returned by `getSessionWrites()` on this session, untouched: a copied or hand-built array, or one from another session, is refused with `AxiomError` before any state changes, and a captured snapshot stays replayable across earlier resets.

```tsx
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
      <TextField fieldId="f_note" translate={translate} />
      <SubmitRow />
    </FormProvider>
  );
}

export function TextField(props: {
  readonly fieldId: string;
  /** The host's catalogue, by message key; the description beside the control is its text. */
  readonly translate: (key: string) => string;
}): ReactNode {
  const field = useField(props.fieldId);
  if (!field.visible) return null;
  // One labelled wrapper in every branch: a static value keeps the same visible and accessible
  // name an editable one has. A value painted as `<output>` is still labelled by this element.
  const labelText = 'Note';
  const label = <label htmlFor={field.a11y.controlId}>{labelText}</label>;
  const describedBy = field.showError ? field.a11y.errorId : field.a11y.descriptionId;
  // Every id `describedBy` can name is rendered in every branch. The description id exists only
  // when the declaration states a description; the failure id is an element whenever `showError`
  // is true. A description that is computed but never painted is a dangling IDREF a screen reader
  // cannot follow, which is the bug this shape exists to prevent.
  const help =
    field.a11y.descriptionId === undefined ||
    field.descriptor.descriptionKey === undefined ? null : (
      <p id={field.a11y.descriptionId}>{props.translate(field.descriptor.descriptionKey)}</p>
    );
  const failure = field.showError ? (
    <p aria-live="polite" id={field.a11y.errorId}>
      {/* A sentence from your catalogue, never the code. `kind` and `messageKey` are
          machine vocabulary, and a `required` or `invalid-value` error carries no artifact
          text at all, so every one of these strings is yours to write per locale. */}
      {`${labelText}: <your sentence for ${field.errors[0]?.kind ?? 'no failure'}>`}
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
    <div>
      {summary.visibleBlockers.length > 0 ? (
        <section role="alert">
          {summary.visibleBlockers.map((blocker) => (
            <p key={blockerKey(blocker)}>{blockerText(blocker)}</p>
          ))}
        </section>
      ) : null}
      <button type="button" onClick={() => void submit()} disabled={summary.isSubmitting}>
        Submit
      </button>
    </div>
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

Here is how the core hooks divide responsibilities:

- **`useField(fieldId)`** returns the evaluated state for a single binding: `value`, `text`, `visible`, `enabled`, `mayWrite`, `disabled`, `readOnly`, `required`, `maskedText`, `errors`, `dirty`, `hints`, `a11y`, and stable setters. Each call subscribes only to its own field, preventing sibling controls from re-rendering on keystrokes. Pass `valueDisplay` on `FormProvider` to format non-editable booleans and lists into localized strings (without it, a headless control renders them as empty strings and the reference renderers fall back to their own copy catalogue).
- **`useFormFields()`** returns the session's compiled field declarations, the same array `useFields()` answers under either `FormProvider` or `<PreviewFormProvider>`. A renderer reads it when its `fields` prop is omitted, which is how the Web `RenderedForm` and `ErrorSummary` paint a compiled schema and a draft preview with one component.
- **`useFormValueDisplay()`** returns the `valueDisplay` prop the enclosing provider was given. A host with a zone-aware service label states it once there instead of cloning a copy context: on Web the reference renderers consult it before `FormCopy.display` and then a `timeslot`'s UTC window, and on React Native they consult it before `HostCopy.display`.
- **`useForm()`** returns imperative session actions (`handleSubmit`, `reset`, `exportSubmission`, `tryExportSubmission`, `getValues`, `getSessionWrites`, `getRowManifest`, `getRowIdentity`, and atomic batch/proposal methods) and never triggers re-renders. `getSessionWrites()` returns a per-capture `SessionWriteSnapshot`, the exact value `reset(values, rowManifest?, sessionWrites?)` accepts for same-session snapshot replay.
- **`useFormState()`** subscribes to form-level summary state (`isValid`, `isSubmitting`, `errors`, `blockers`, `ready`, `verdict`, and `undeterminedChecks`).

### Forward hydrated host context

A rule, gate, or layout expression that reads `context.<root>` only sees the facts the form session is given in `FormProvider`'s `context` prop. Hydrate the host facts the compiled artifact declares and pass them there. `toContextRoots(compiled, value)` converts a nested host object into the flat record evaluation reads, keyed by each declared root's whole path without the `context.` prefix; a host that already holds that flat record can pass it directly instead. Reserved roots such as `record_date` and `schema_version` come from the environment, not from this prop.

```tsx
import { FormProvider } from '@azx-pbc/axiom-react';
import { toContextRoots } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';

export function HydratedForm(props: {
  readonly compiled: CompiledSchema;
  readonly initialValues: WireRecord;
  readonly access: readonly AccessEntry[];
  /** The host's hydrated facts, nested or already flat without the `context.` prefix. */
  readonly hydrated: Readonly<Record<string, unknown>>;
  readonly children: ReactNode;
}): ReactElement {
  const context = toContextRoots(props.compiled, props.hydrated);
  return (
    <FormProvider
      compiled={props.compiled}
      initialValues={props.initialValues}
      access={props.access}
      {...(context === undefined ? {} : { context })}
    >
      {props.children}
    </FormProvider>
  );
}
```

`toContextRoots` copies and validates the input through the restricted JSON profile, keeps declared structured roots (`money`, `address`, an open `record`, arrays, and the rest) whole, and refuses a reserved root, an undeclared key, or a root supplied twice rather than dropping it silently. Scope the object to the roots this artifact declares when the host holds facts for several artifacts.

`declaredContextRoots(compiled)` lists the artifact's non-reserved roots in code-point order with each normalized `key`, whether it is `required`, and the authored `declaration`, while `declaredContextKeys(compiled)` returns just the keys and `declaredFieldIds(compiled)` lists every declared field id at any depth. When a host must not mount the form until every required root is hydrated, `admitContextRoots(compiled, value, path?)` converts through `toContextRoots` and returns a Result: `{ ok: true, context }` with the converted record (`context: undefined` for an optional-only artifact given `undefined`), `{ ok: false, refusal: { kind: 'required_roots_missing', roots } }` naming absent required roots in code-point order, or `{ ok: false, refusal: { kind: 'context_refused', refusal } }` carrying the `code`, `path` and `detail` when `toContextRoots` refuses the record. A declared root supplied with value `null` counts as present; a `null` context envelope remains a refusal, and leaf-domain validation stays with the wire reader.

```ts
import { admitContextRoots, declaredContextRoots } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

declare const compiled: CompiledSchema;
declare const hydrated: Readonly<Record<string, unknown>>;

const admission = admitContextRoots(compiled, hydrated);
if (!admission.ok) throw new Error(JSON.stringify(admission.refusal));
const requiredKeys = declaredContextRoots(compiled)
  .filter((root) => root.required)
  .map((root) => root.key);
// Pass `admission.context` to FormProvider; `requiredKeys` names what the host must hydrate.
```

`<PreviewFormProvider>` accepts the same `context` prop beside its `PreviewFormSource` handle, and a React Native screen passes it to the `<FormProvider>` wrapping `@azx-pbc/axiom-native`'s `RenderedForm`; see [React Native integration](./react-native.md#2-mount-a-form-screen) and, for draft previews, [Embedding an Admin Studio](./admin-studio.md#3-preview-drafts-and-run-strict-builds).

Omitting context is not a syntax error: a read of a required root the host has not supplied evaluates `UNKNOWN` (`CTX-2.1.4`), so a rule that cannot settle without that root reports `UNKNOWN` instead of passing or failing. If the client is missing a root the server hydrates, or the reverse, the two evaluations of one submission can diverge and their sealed reports' `reportHash` values can differ even when neither side raises a rule failure; nothing compares the two reports automatically. Hydrate the same declared roots on both client and server, and compare the reports or independently re-evaluate the submission on the server before accepting it.

### Gate submission on `verdict`, not `ready` or `report.status`

Always check `summary.verdict` before submitting. It combines all gate verdicts and local readiness into three values:

- **`SUBMIT`**: No local blockers or open questions remain. (Deferred server checks still need server-side verification.)
- **`BLOCKED`**: One or more blocking checks failed; inspect `summary.blockers`.
- **`UNDETERMINED`**: No check failed, but at least one blocking check could not be evaluated; inspect `summary.undeterminedChecks` (including undecided gate items `{ kind: 'gate', gateId, itemId? }`).

`handleSubmit` enforces this automatically, invoking `onValid` only on `SUBMIT` and `onInvalid` on `BLOCKED` and `UNDETERMINED`. When `verdict` is `UNDETERMINED`, `errors` and `blockers` may be empty, so read `getState().undeterminedChecks` to explain why submission was held back.

On your backend, `evaluate(compiled, input, env)` returns the sealed report whose `status` summarizes rule outcomes alone, while `evaluateReadiness(compiled, input, env, options)` computes full admission readiness (`verdict`, `blockers`, and `undeterminedChecks`). Constraints such as `minItems`, media limits, `rowsFrom` counts, or hidden sections can leave `report.status` as `PASS` while `readiness.verdict` is `BLOCKED`. Always gate server acceptance on `readiness.verdict` (from `evaluateSubmission().readiness`) or `submissionVerdict().outcome`.

### Sealing host uploads before `handleSubmit`

When your application runs background or resumable media uploads in a host-owned manager outside individual controls (see [Custom components: host-owned resumable and background uploads](./custom-components.md#host-owned-resumable-and-background-uploads)), coordinate pending transfers **before** calling `form.handleSubmit(onValid, onInvalid)`:

- **Waiting inside `onValid` is too late:** `form.handleSubmit` evaluates committed state, computes `readiness.verdict` (including `required`, `minItems`, `accept`, and `maxBytes`), and runs `exportSubmission({ writableOnly: true })` before invoking `onValid`. Any `media_ref` that finishes uploading inside `onValid` misses both readiness validation and the exported payload.
- **A bare pending-count check races:** Checking `uploads.pendingCount > 0` without first closing admission leaves a race window where an open file picker, drop handler, or retry can admit a new upload between the check (or during a drain) and `form.handleSubmit`.

Wrap `form.handleSubmit` in a host submit coordinator that synchronously seals upload admission before any `await`, applies your host completion policy, and keeps admission sealed until `handleSubmit` settles:

- **Block:** If any upload is still in flight after sealing admission, immediately report an accessible status/alert message and unseal so the user can wait or cancel.
- **Bounded drain:** Wait up to a fixed host deadline for already-in-flight uploads to finish and commit their closed `media_ref` records (using safe array appends). If the deadline expires, unseal and report the remaining uploads to the user.
- **Exclude:** Cancel or detach optional in-flight uploads after sealing admission so Axiom evaluates readiness against only the already-committed `media_ref` records.

```ts
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { WireRecord } from '@azx-pbc/axiom-runtime';

interface HostUploadCoordinator {
  /** Synchronously rejects new pickers and queues for the active form generation. */
  sealAdmission(): () => void;
  /** Waits up to `timeoutMs` for in-flight uploads to commit their `media_ref` records. */
  drainInFlight(timeoutMs: number): Promise<'drained' | 'timed-out'>;
}

export async function submitWithUploadDrain(
  form: FormHandle,
  uploads: HostUploadCoordinator,
  timeoutMs: number,
  onValid: (values: WireRecord) => Promise<void>,
  onDrainTimeout: () => void,
): Promise<void> {
  // Seal admission synchronously before any await so pickers and drop targets cannot race submit.
  const unseal = uploads.sealAdmission();
  try {
    const settled = await uploads.drainInFlight(timeoutMs);
    if (settled === 'timed-out') {
      onDrainTimeout();
      return;
    }
    await form.handleSubmit(onValid);
  } finally {
    unseal();
  }
}
```

If submission succeeds and you reset the form afterward, detach the upload manager's current form-attachment generation before calling `form.reset(...)` so no cancelled or late upload can land in the next draft. For the full foreground-versus-background contract, see [Media and attachments: foreground capture vs host-owned resumable uploads](../authoring/media-and-attachments.md#foreground-capture-vs-host-owned-resumable-uploads).

### Writable projections and server-side verification

`handleSubmit` passes `exportSubmission({ writableOnly: true })` to your submit callback: only fields the user is allowed to write, plus natural row-key fields (for row identity) and `signature_ref` values (which your server verifies). Non-writable fields (`read_only` totals, untouched `write_only` fields, and `masked` fields) stay on the server and are omitted from client payloads. Treat every client payload as an untrusted proposal and authorize each write on your API (`[ACCESS-7.1.4]`). Calling `exportSubmission()` with no options returns the full readable projection used for server persistence.

On a stateless backend, call `submissionVerdict(compiled, body, env, authority, trust, options)` (using the same `SubmissionTrust` and error format as `evaluateSubmission`). Under non-`trusted-host` trust modes, `body` may contain only field values; including `context`, `overlay`, `access`, `redacted`, or `sessionWrites` in `body` fails at `$.<member>`. Under `trust: { kind: 'trusted-host', reason }`, `submissionVerdict` treats `body` as a host-constructed `EvaluationInput` and accepts host-only properties directly in `body`, whereas `evaluateSubmission` always rejects host-only properties inside `body` even under `trusted-host` (see [Backend evaluation, form rules, and agent loops](./backend-and-guards.md#1-an-untrusted-submission-evaluatesubmission-and-evaluategate)). The default trust stance is `{ kind: 'unstated' }`, which blocks client-supplied host metadata and skips write checks.

Pass server-stored values for non-writable fields in `authority.heldValues`. Under `{ kind: 'access' }`, Axiom reconciles `heldValues` beneath the client body by declaration. Nested `record` fields merge member-wise, keeping protected held members intact. In keyed record arrays, omitting a non-writable row, a row whose populated direct members are all withheld, or a row whose natural key is non-readable preserves that row in predecessor-anchored order and in the reconciled assigned `rowManifest`, while matched rows merge member-wise to keep protected row members.

Unauthorized writes and destructive edits over protected held content are refused. Clearing a container (`record: null`, `array: null`, or replacing a scalar or value array with `[]`), omitting a visible row with a protected descendant, or replacing a nested `assigned` or unkeyed array that holds protected content fails with `ACCESS_DENIED`, including for un-written held `write_only` members. A direct present unattested `write_only` claim in `body.values` continues to fail with `WRITE_UNRECORDED`. For `write_only` fields written during the request, declare them in `authority.sessionWrites`. Intentional destructive clears or deletions over held `write_only` descendants require exact wire-typed descendant references in `authority.sessionWrites` (a container-only snapshot is not sufficient).

Pass the persisted assigned-row manifest in `options.identity`, send `tryExportSubmission({ writableOnly: true }).rowManifest` as optional `body.rowManifest` when performing structural edits (add, delete, reorder) on top-level `assigned` arrays, and read the reconciled manifest back from `evaluateSubmission()`'s `outcome.rowManifest`. The same export carries `rowIdentity`, which describes each exported repeating array row by row: assigned ids, a natural row's own key, or `withheld`/`unresolved` when policy forbids or cannot name it; use it to synchronize a natural-key body, and keep `rowManifest` for the assigned-only persistence door.

Note that `submissionVerdict`'s `report` property is `Omit<EvaluationReport, 'reportHash'>` because it skips canonical sealing. When you need the canonical `reportHash` for audit storage, call `evaluateSubmission` (or `evaluate` for internal trusted records) and read `report.reportHash`. Both functions share the same `{ code, path, detail, cause? }` error structure when returning `REFUSED`.

### Explain a binding and what an override displaced

`form.explainField(fieldId, rowKey?)` returns the rules, reads, lookup provenance, and witness behind one binding without staging a write. When a document declares a `defaultCompute` with an `overrideFieldId` companion (`RULES-2.1.8`), an active companion keeps the stored value and the default expression never runs. Pass the opt-in to see what it would have written:

```ts
import type { FormHandle } from '@azx-pbc/axiom-react';

declare const form: FormHandle;

const explanation = form.explainField('f_total', undefined, {
  includePreOverrideDefaults: true,
});
const defaultRule = explanation.rules.find((rule) => rule.ruleId === 'r_total');
if (defaultRule?.preOverrideDefault?.outcome === 'value') {
  console.log(defaultRule.preOverrideDefault.value, defaultRule.preOverrideDefault.canonicalDigest);
}
```

The evidence states three outcomes: `outcome: 'value'` with the value and its canonical SHA-256 digest, `outcome: 'undetermined'` with the reason it could not produce a value (`absent`, `sentinel`, or `error` with its diagnostic code), or `outcome: 'withheld'` when producing the value required a binding the report may not quote. Omitting the option or passing `false` evaluates no overridden default expression for evidence. The opt-in runs on an isolated fork of committed state, so the sealed report, its `reportHash`, the committed values, and `lastPass()` do not move. A preview accepts the same option and still states neither deployment digest.

### Check `mayWrite`, `maskedText`, and accessibility attributes

- **`field.mayWrite`** is the single check for whether a control should accept user input. It is `true` only when access permits writes, every `enabled` rule passes, no `compute` rule owns the field, the field is not a `signature_ref`, and the field is visible. Controls without a read-only state (dropdowns, checkboxes, buttons) should disable or render `field.text` statically when `mayWrite` is `false`. Text inputs are the sole exception when access is `read_only`, where keeping `<input readOnly>` allows users to focus and copy text.
- **`field.maskedText`** is defined when access is `masked`. Render it as static text (never inside an `<input>`, `<select>`, or `useBufferedInput`), using the provider's `maskedDisplay` value for that field (or `''` if unset), and pair it with visually hidden text or `aria-description` so screen-reader users know the value is withheld.
- **Accessibility attributes:** Connect `<label htmlFor>` to `field.a11y.controlId` (which is encoded and safe even when natural row keys contain spaces). Point `aria-describedby` to `field.a11y.errorId` (using polite `aria-live="polite"`) when `showError` is `true`, and to `field.a11y.descriptionId` otherwise (`descriptionId` is defined only when the field declares `descriptionKey`). Keep these attributes on `<output>` elements for read-only fields too, and reserve one `role="alert"` region for the form-level blocker summary. `field.a11y.busy` is `true` only while a submission settling a deferred check is in flight. If you need platform input hints outside a `useField` binding, call `getInputHints(control)` directly.
- **Blocker summaries:** Render `summary.visibleBlockers` for your submit-time alert list because every entry has a unique key by rule, gate item, or required binding. (`summary.visibleBlockingErrors` is useful for counts or flags, while `summary.blockers` and `summary.errors` contain all evaluated items and `summary.unansweredBlockers` lists blockers still waiting on user input.)

## When errors appear

Configure the form-wide error display timing on `FormProvider`:

```text
showErrors?: 'touched' | 'always' | 'submit' // default: 'touched'
```

This setting controls UI visibility only: rules always evaluate live on every change, and `summary.verdict` always reflects the true record state.

- **`'touched'` (default):** Reveals a field's errors once the user has visited the field (on blur or after changing its value) **and** every operand the rule reads has a value or has been visited. Rules that depend on unanswered fields stay quiet until the user reaches them, avoiding premature cross-field errors. Once revealed on a touched field, an error stays visible until fixed or cleared by `reset()`.
- **`'always'`:** Shows every evaluated error immediately.
- **`'submit'`:** Hides errors until the user attempts to submit, then reveals them.

Rejected writes (such as duplicate natural row keys) appear immediately under all policies, and errors on hidden fields never appear. Render `FieldProps.visibleErrors` on each control (`FieldProps.errors` preserves the full unfiltered list). At the form level, `FormSummary.visibleBlockingErrors`, `visibleBlockers`, `visibleMissingRequiredFields`, and `visibleErrorCount` track revealed issues, while `FormSummary.unansweredBlockers` lists blocking rules still waiting on unanswered fields. On a blocked submit, `handleSubmit` marks referenced fields as visited so missing required values become visible right away.

## 2. Rows, buffered text, and async options

Three specialized hooks handle repeating arrays, locale-aware numeric entry, and paginated option lists:

```tsx
import {
  useAsyncOptions,
  useBufferedInput,
  useField,
  useFieldArray,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { ReactElement, ReactNode } from 'react';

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
        <TextField key={row.renderKey} fieldId="f_measure" rowKey={row.rowKey} />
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

function TextField(props: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
}): ReactNode {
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
  const translate = useFormatMessage('en');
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
  const field = useField('f_region');
  const options = useAsyncOptions('f_region');
  const translate = useFormatMessage('en');
  const held = typeof field.value === 'string' ? field.value : undefined;
  const heldIsOffered = options.offered.some((item) => item.value === held);
  const displayedItems =
    held !== undefined && !heldIsOffered && !options.domainComplete
      ? [...options.offered, { value: held, labelKey: '' }]
      : options.offered;
  return (
    <label htmlFor={field.a11y.controlId}>
      Region
      <select
        id={field.a11y.controlId}
        value={held ?? ''}
        disabled={!field.mayWrite}
        onChange={(event) => field.setValue(event.target.value === '' ? null : event.target.value)}
        onBlur={field.onBlur}
      >
        <option value="">Select a region</option>
        {displayedItems.map((item) => (
          <option key={String(item.value)} value={String(item.value)}>
            {item.labelKey === '' ? String(item.value) : translate(item.labelKey)}
          </option>
        ))}
      </select>
      {options.hasMore ? (
        <button type="button" onClick={options.loadMore}>
          Load more
        </button>
      ) : null}
    </label>
  );
}
```

- **Repeating arrays (`useFieldArray`):** Returns each row's `rowKey`, `bindingKey` and `renderKey`, plus permission flags (`append`, `insert`, `remove`, `move`) under `rows.mutations`. Key each row by `renderKey`, not by `rowKey` or `bindingKey`: editing a natural key in place moves the committed address on every keystroke, while `renderKey` names the row's mounted lifetime and keeps the row and its controls mounted through the edit. `append` and `insert` validate payloads against the item schema: a natural-keyed record array requires its key field (passing `{}` fails with `IDENTITY_UNSUPPORTED`), a scalar array accepts raw values (`rows.append('a')`), and an `assigned` array requires `idFactory` on `FormProvider` (with unique seeds across records that might merge; capture live row IDs with `form.getRowManifest()` alongside `form.getValues()` and restore them via `rowManifest`, noting that `getRowManifest()` is host session bookkeeping rather than an access-filtered view and must be aligned with projected rows if saved beside `exportSubmission()`). To address the rows a submission actually carries, whether natural-key or assigned, read `form.getRowIdentity({ writableOnly: true })` or `tryExportSubmission({ writableOnly: true }).rowIdentity`, which states one entry per exported row rather than the session's full assigned-id manifest. Bind each child cell with its own member `fieldId` and `rowKey` (`useField('f_measure', 'm_1')`). Note that `[]` satisfies `required`; enforce minimum row counts with `minItems`, which surfaces `countViolation` (`{ kind: "belowMin", count, limit }`) and a `cardinality` blocker. Attempting to rename a natural key to an existing key records a `row-key` error on the binding instead of throwing and keeps the previous valid key. Each structural method also has a non-throwing `try` sibling (`tryAppend`, `tryInsert`, `tryRemove`, `tryMove`, `tryMoveRow`, `tryReplace`) returning `EngineOutcome` as data: an expected refusal keeps the same code, fields and origin, an invalid item value returns `{ outcome: "refused", code: "INVALID_VALUE", origin: "user", fieldId }`, and a write staged by `onWriteProposed` returns `{ outcome: "queued" }` with no state change until `form.applyProposal`.
- **Lists the engine does not address:** An array declared inside a repeating record row has no row identity of its own (its rows would need the parent row as a cursor), so `useFieldArray` refuses it and `renderLayout` paints a "move the inner list to the top level" hint for a nested record list. A nested `media_ref[]` is still editable, because the reference renderers read and write it through its row binding. A host rendering such a list itself keys its rows with `useUnaddressedRowKeys(values)` and calls `expectRemoval(index)` or `expectAppend(value)` immediately before the write that removes or appends a row. The survivors keep their keys, so removing one of two identical references does not remount the player that is still on screen.
- **Buffered numeric input (`useBufferedInput`):** Preserves intermediate typing (such as `12.` or locale-formatted numbers) while writing canonical decimal strings without floating-point rounding. Pass `{ locale }` to accept locale-specific separators (for example, `1.234,56` under `de` or `es`, or omit `locale` for `.` decimal and `,` grouping). Invalid or ambiguous input stays in the input box without mutating the record, setting a localized `parseError` key and `parseErrorParams` for your catalogue. Wire `onBlur` to `amount.onBlur` (which commits and marks the field touched) and Enter to `amount.commit`.
- **Async and searchable options (`useAsyncOptions`):** Calls the loader registered in `FormProvider`'s `optionSources`. Requests are keyed by `sourceId`, `dependsOn` values, row identity, the session `context` roots, `recordDate`, and `accessVersion` so stale pages are never displayed. Loaders read those roots as `request.context` and cancel through `request.signal` (or `request.signal.abortSignal` on platforms with `AbortSignal`). For `combobox` fields, call `list.search(text)` to debounce search queries (trimmed, capped at 200 code points, debounced 250 ms). Supply a `defer` timer on `FormProvider` (such as `browserDefer` from `@azx-pbc/axiom-web`) whenever your form uses searchable comboboxes. `hasMore` says whether the current query has more pages; `list.domainComplete` says whether the pages loaded so far exhaust the binding's option domain. While the domain is incomplete, a held selection whose value sits on a page you have not loaded yet stays eligible, and it refuses with `invalidOption` only once the domain completes. A loader that intentionally returns a bounded, windowed, or top-N subset states `domainComplete: false` on its `nextCursor: null` page so the subset never refuses a held value; a loader whose filtered response carries the whole domain may state `domainComplete: true`.

## 3. Layout, wizards, and localized messages

Use `useLayout` to read the evaluated presentation tree, `useWizard` to manage wizard step navigation, and `useFormatMessage` to format schema messages consistently across devices regardless of platform ICU versions:

```tsx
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
      <button type="button" onClick={wizard.next}>
        Next
      </button>
      <button type="button" onClick={wizard.previous}>
        Back
      </button>
    </section>
  );
}
```

`useLayout` already accounts for visibility rules and access overlays, so render its output directly. `useWizard`'s `next` and `previous` skip hidden steps (such as empty `hideWhenEmpty` steps). `useStep(stepId)` returns that step's gate status, field-scoped `blockers` (including row and item errors), and a step-level `ready` boolean. A closed gate does not hide a step; your app decides whether to restrict navigation when a step gate is closed.

### Conditional sections and records

To show or hide a visual group of fields together, add `visibleWhen` to a layout `section`. Hidden sections omit their controls from the UI and exclude their blockers from readiness, while leaving underlying field values intact:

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

If hidden values should also be stripped from exported submissions, group them inside a `record` field with `onHide: "exclude"` and attach a single `visible` rule to the record (or individual `visible` rules to the fields):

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

`renderLayout` renders a `record` placement as a single group (`kind: "record"`) titled with the record's label. Bind each child using its own `fieldId` (`useField("f_vin")`), without a dotted path or row key. When the record's `visible` rule is false, all member controls stay hidden; when true, member rules and individual member `visible` rules apply normally.

Hosts omit hidden members at both levels: leaf controls guard on `field.visible`, and container members (`record`, `records`) guard on `useFieldVisible(member.fieldId, rowKey)` so edits to child values do not re-render container subtrees.

### Wizard focus and document direction are page obligations

Axiom does not move DOM focus or mutate `document.documentElement`. In multi-step wizards and RTL locales, your app handles both:

- **Wizard focus:** On step transitions, move focus to the new step's heading (`tabIndex={-1}`) and announce the step change in a `role="status"` region so keyboard and screen-reader users start inside the new step.
- **Locale and direction:** Call `useDirection(locale)` to determine `'ltr'` or `'rtl'` for the rendered locale, and apply `dir` and `lang` to your form container (or `documentElement` for single-locale pages).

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

For single-form pages, setting `dir` on `documentElement` aligns page scrollbars and chrome with the form, while keeping `lang` on the form container when surrounding chrome uses a different language. When rendering multiple forms in different directions on one page, apply `dir` to each container individually.

Three CSS practices keep RTL layouts clean: use CSS logical properties (`margin-inline-start`, `border-inline-end`, `text-align: start`), wrap embedded LTR values (money amounts, dates, IDs) in `<bdi>` or `unicode-bidi: isolate`, and mirror only directional icons (arrows) while keeping logos and clocks unflipped. Whenever you visually truncate text with an ellipsis, provide the full text in `title` or via `aria-describedby`.

## Confirming a staged write

When an edit would introduce a blocker that offers suggested alternatives (common in product configurators), you can intercept and confirm it before committing. Pass `onWriteProposed` to `FormProvider`: qualifying writes are staged instead of immediately applied, and your callback receives the proposal along with a delta showing what would change. Non-conflicting edits continue to commit immediately.

```tsx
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
    return refusalCode === undefined ? null : (
      <p role="alert">{props.refusalSentence(refusalCode)}</p>
    );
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

Use `form.propose(operations)` to preview a custom set of operations without committing, and `toEngineOperations(suggestion.operations, 'user')` to convert a rule's suggested alternative into engine operations. Only one pending proposal exists per session: a newer staged write supersedes the previous one (`PROPOSAL_SUPERSEDED`), and applying against a changed state returns `STALE_BASIS` without mutating the record. Read `useFormState().pendingProposal` to show a confirmation banner or disable submit while a confirmation is open. See [Configurators and alternatives](../authoring/configurators.md) for the full recipe.

## A record the backend only partly holds

Sometimes the server holds a field's value without sending it to the browser: a field might be `masked`, redacted for the current user, or a `write_only` value already saved earlier. Rendering an empty input or a required marker for such a field would mislead the user into thinking they need to fill in data they cannot see.

Check `field.withheld` and `field.withheldReason` on every binding instead of inferring withheld state from `field.value === undefined` (which is also true for genuinely blank fields):

| `withheldReason`                               | How to render it                                                                                                                                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hidden`                                       | Render nothing: no label, required marker, placeholder, or note, so you never leak that the field exists (`ACCESS-1.3.3`).                                                                |
| `masked`                                       | Display `field.maskedText` and a withheld notice, with no required marker and no editable input.                                                                                          |
| `redacted`                                     | Display a deferral notice with no required marker. Keep an input only if `field.mayWrite` is `true`; otherwise render static text.                                                        |
| `write_only` (already stored)                  | Display a deferral notice with no required marker. Keep an empty editable input when `field.mayWrite` is `true`, so the reader can replace the value blind; otherwise render static text. |
| `write_only` (empty, or typed in this session) | Render an editable input. Show a required marker only when empty, since the user can supply it now.                                                                                       |

```typescript
import type { FieldProps } from '@azx-pbc/axiom-react';

/** What a control paints for a value the record did not deliver. */
export type Settlement = 'hidden' | 'settled' | 'editable';

/**
 * `hidden` means paint nothing, `settled` means paint static text, the host's deferral sentence
 * and no required mark, and `editable` means paint the control the binding names. A masked value
 * is never editable; a redacted or stored `write_only` value is editable exactly when the access
 * answer still permits a write, so a blind replacement never has to disclose what it replaces.
 */
export function settlementOf(field: FieldProps): Settlement {
  if (!field.visible || field.withheldReason === 'hidden') return 'hidden';
  if (field.withheld !== true) return 'editable';
  const replaceable = field.withheldReason === 'redacted' || field.withheldReason === 'write_only';
  return replaceable && field.mayWrite ? 'editable' : 'settled';
}

/** The required mark a control carries. The runtime has already answered for a withheld value. */
export function markedRequired(field: FieldProps): boolean {
  return field.a11y.required;
}
```

When sending a partially held record from your server, keep track of `redacted` fields (values withheld by the backend even though the overlay allows reading) and `withheld` fields (`masked` or stored `write_only` values), leaving `hidden` fields out of both lists. Pass both sets to `FormProvider`'s `redacted` prop alongside the overlay so the UI knows the device does not hold those values. On export, `tryExportSubmission().withheld` includes still-redacted references even when their values are absent from the record, so stripping a value before export does not erase its withholding; an exact typed `sessionWrites` reference still unlocks it. A row-scoped redaction is honoured only at the nearest enclosing array that addresses that row, so if that list cannot address its rows (an unkeyed record array, an `assigned` array without a reconciled `rowManifest`, or a natural array with a row missing its key), that list is withheld whole instead of exported under its declaration.

Checks that remain undecided solely because the client cannot read a withheld field are listed in `Readiness.skippedChecks` (and `FormState.skippedChecks`) so you can exclude them from unanswered-field counts. Server-tier rules report `DEFERRED` with `hasDeferredChecks: true` until settled on your backend.

## 4. React Native

Because `@azx-pbc/axiom-react` is platform-neutral, `useField` works the same way on React Native. Spread `field.hints.native` (`keyboardType`, `textContentType`, `autoCapitalize`) onto your TextInput, and use `field.a11y` for accessibility states:

```tsx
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

The snippet above accepts TextInput as a prop so it typechecks cleanly in a platform-neutral test environment; in your mobile app, import TextInput directly from `react-native` (or use the reference renderer in `@azx-pbc/axiom-native`; see [React Native integration](./react-native.md)). For a complete Expo project running on iOS and Android with Metro's `react-native` export condition, see [`examples/mobile-rn-expo`](../../examples/mobile-rn-expo).

## Styling

`@azx-pbc/axiom-web` provides a reference Web renderer with semantic HTML, stable `.ax-*` class hooks, and two optional CSS entry points:

- `@azx-pbc/axiom-web/tokens.css`: `--ax-*` CSS custom properties (colors, typography scale, spacing, heights, motion) without component rules.
- `@azx-pbc/axiom-web/styles.css`: Component styles targeting `.ax-*` classes and `data-*` state attributes using the color tokens (some layout dimensions remain literal `px`/`rem` values).

If you use your own design system, skip both stylesheets and use the headless hooks directly. To use the reference theme, import both stylesheets and call `applyTheme`:

```js
import '@azx-pbc/axiom-web/tokens.css'; // tokens only
import '@azx-pbc/axiom-web/styles.css'; // the .ax-* rules
import { applyTheme } from '@azx-pbc/axiom-web';

applyTheme(document.documentElement, { scheme: 'auto', density: 'comfortable' });
```

`applyTheme(root?, options)` sets `data-ax-scheme` (`light`, `dark`, `auto`), sets `data-ax-density` (`comfortable`, `compact`) mirrored to `data-density`. It returns a tagged result: `{ kind: 'applied' }`, `{ kind: 'skipped' }` when there is no root and no `document` (SSR), or `{ kind: 'refused', token, reason }`. It preserves any scoped brand accent applied via `applyBrandAccent`. When unmounting a hosted form or tearing down a scoped subtree, call `clearTheme(root?)` to restore prior host attributes, controlled token overrides, and brand accent roles while preserving any values the host wrote after `applyTheme` or `applyBrandAccent` (`null` or SSR without `document` is a safe no-op).

`scheme` defaults to `'auto'`: omitting it writes `data-ax-scheme="auto"`, which `tokens.css` maps to `color-scheme: light dark` and pairs with the dark token values while the device is in dark mode. A host applying a token-only light palette, or a density-only override on a light host, should pass `scheme: 'light'` explicitly. With the default, native user-agent controls (scrollbars, inputs, selects, checkboxes, date pickers) can paint dark inside a light-token theme on dark-mode sessions. `<ThemeScope>` behaves differently: omitting its `scheme` prop inherits the enclosing scheme instead of writing `auto`.

Pass `tokens` (a partial map of active `--ax-*` tokens) to override palette or layout tokens on the target element. The full map is validated before any write; an unknown key or invalid value refuses the update atomically without modifying the element. Omitting `tokens` leaves existing inline tokens untouched; omitting a previously set key (or passing `tokens: {}`) restores the element's previous inline value (including any host value or `applyBrandAccent` override). Use `<ThemeScope>` to scope validated tokens declaratively on a React subtree without modifying `document.documentElement`. It is intentionally a pure wrapper: valid tokens merge over the wrapper's `style`, and removing a token removes that wrapper declaration rather than tracking and restoring earlier imperative writes.

A token may also bind to one of your own CSS custom properties, so a design system stays the single source of the palette instead of a mirrored list of hex values: `tokens: { '--ax-accent': 'var(--ui-primary)', '--ax-radius-md': 'var(--ui-radius, 0.5rem)' }`. The reference grammar is closed: one non-empty custom-property name, an optional fallback that satisfies the token's own literal grammar, no nested `var()` or `url()`, no declaration delimiters, no unbalanced parentheses, and no loop through the restated token or the sheet's font alias. A refused reference leaves the whole map unwritten, exactly like any other invalid value.

Corner radii and focus-ring geometry are customizable the same way: restate `--ax-radius-sm` / `--ax-radius-md` / `--ax-radius-lg` / `--ax-radius-full` or `--ax-focus-ring-width` / `--ax-focus-ring-offset` through the `tokens` map or `<ThemeScope>`, and every control, card, dialog and pill in the reference stylesheet follows. Focus rings follow them too, except under `forced-colors: active`, where the platform owns the ring and paints its own outline whatever the geometry tokens say:

```js
applyTheme(document.querySelector('[data-brand-panel]'), {
  scheme: 'light',
  tokens: { '--ax-radius-sm': '8px', '--ax-focus-ring-width': '3px' },
});
```

The two customization paths split cleanly. `applyTheme` and `<ThemeScope>` validate grammar only: an unknown token name or a value that does not match the token's grammar (a colour, a length, a unitless number) refuses the whole map, but neither path judges how colours look together. A refused `applyTheme` call writes nothing; a refused `ThemeScope` map renders no token overrides and reports the refusal through `onRefused`. WCAG AA contrast is enforced by `applyBrandAccent`, which measures the brand pairs before writing, and by the shipped `tokens.css` pairings themselves.

When overriding both a surface color and a brand accent, call `applyTheme(root, { scheme, tokens })` before `applyBrandAccent(root, brand)` so brand contrast is measured against the active `--ax-surface`.

To customize the brand accent color, call `applyBrandAccent(element, brand)` from `@azx-pbc/axiom-web` (shown in "Example: a brand accent" below). `RenderedForm` reads theme settings from those DOM attributes and CSS custom properties.

### Width

`RenderedForm` accepts a `width` prop mapped to `data-width` on `.ax-form`:

| `width`             | `data-width` | Computed inline size                         |
| ------------------- | ------------ | -------------------------------------------- |
| omitted / `measure` | `measure`    | `min(100%, 46rem)` (standard reading column) |
| `'fill'`            | `fill`       | `min(100%, 72rem)` (container width, capped) |
| `'narrow'`          | `narrow`     | `390px`, capped at the container width       |
| a number (rem)      | `custom`     | `min(100%, <n>rem)`                          |

The schema's `columns` setting controls the multi-column grid, except under `'narrow'`, which forces a single column for accurate mobile previews.

### Override individual controls and layout containers

Pass `components` to `RenderedForm` or `LayoutTree` to replace specific controls while keeping the built-in label, description, and error wrapper. Attach `controlId` to your focusable element, list `descriptionId` and `errorId` in `aria-describedby`, and read validity from `field.a11y.invalid`:

```tsx
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';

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
  // Omit `fields` and the form reads the session's declarations; pass it when the host holds an
  // array of its own.
  return <RenderedForm translate={translate} components={{ date: CustomDate }} />;
}
```

Valid keys in `components` are every built-in `Control` plus `signature` and `media`. Unspecified slots use the default renderer, and computed or masked fields always use the default static display. Each slot receives `constraints` (`minimum`, `maximum`, `step`, `units`, `accept`, `maxBytes`, `scale`, `currency`) and `options`, making it straightforward to drop in a Mantine `DateInput`, Radix calendar, or custom widget. A slot that paints its own group caption (a `fieldset` and `legend`, as a custom `address` control usually does) keeps that caption: the adapter does not add a second outer `<label>` for it.

A custom control over an async option source reads `useAsyncOptions` and should keep a held value selectable while the domain is incomplete: continue to render the held value while `!list.domainComplete` even when the current page window omits it, and read `list.offered` (the evidence accumulated across this basis, searches included) to restore that value's label after the reader pages or searches. Use `list.hasMore` to decide whether the current query has a continuation and `list.domainComplete` to decide whether an omission from the loaded pages means anything; the shipped controls follow exactly that split.

A custom address control can reuse Axiom's ISO 3166-1 alpha-2 table instead of restating it: `ALPHA2_COUNTRY_CODES` is exported from `@azx-pbc/axiom-web` as a frozen, alphabetically sorted list of upper-case codes. `postalCode` is optional in the wire shape `{ line1, line2?, city, region?, postalCode?, country }`, and the built-in address control treats it that way: a blank postal code commits a record without the key, the postal code input is never marked required even when the enclosing field is, and display formatting omits the segment rather than rendering a dangling separator.

Pass `layout` to wrap or replace structural containers (`section`, `group`, `wizard`, `step`, `record`, `records`, `heading`, `callout`, `divider`, `summary_card`, `error_summary`). Each layout slot receives `node`, `translate`, `level`, and the default rendering as `children`.

Typography roles use dedicated CSS tokens (`--ax-text-label`, `--ax-text-hint`, `--ax-text-error`, `--ax-text-body`, `--ax-text-control`, `--ax-text-question`, `--ax-text-group`, `--ax-text-section`, `--ax-text-page`) with weights `--ax-weight-regular` (400), `--ax-weight-medium` (600), and `--ax-weight-semibold` (600). Labels default to 11px uppercase (0.06em tracking) while control values render at 16px regular weight so labels and user input stay visually distinct.

### Design tokens

`./tokens.css` defines the complete token set (see the [Web theme token reference](../../packages/web/src/theme/README.md) for light and dark values):

| Group             | Tokens                                                                                                                                 | Role                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Canvas and ink    | `--ax-bg`, `--ax-surface`, `--ax-surface-2`, `--ax-surface-3`, `--ax-fg`, `--ax-fg-muted`, `--ax-fg-subtle`                            | Page background, form surfaces, body and secondary text                                                         |
| Boundaries        | `--ax-border`, `--ax-border-strong`, `--ax-divider`                                                                                    | Control borders (3:1 contrast), hover states, dividers                                                          |
| Accent            | `--ax-accent`, `--ax-accent-hover`, `--ax-accent-soft`, `--ax-accent-contrast`, `--ax-fg-on-accent`                                    | Single brand accent per color scheme                                                                            |
| Status            | `--ax-ok`, `--ax-warn`, `--ax-danger`, `--ax-info` and their `-soft` fills                                                             | Success, warning, error, and info feedback                                                                      |
| Focus             | `--ax-focus-ring`, `--ax-focus-ring-width`, `--ax-focus-ring-offset`                                                                   | Focus outline colour, thickness and offset (>=3:1 contrast on all surfaces)                                     |
| Shape and spacing | `--ax-radius-0` to `--ax-radius-full`, `--ax-space-0` to `--ax-space-8`, `--ax-row-height`, `--ax-control-height`, `--ax-touch-height` | Token-driven corners (4px controls, 8px cards, 12px dialogs, full pills), 4px spacing scale, 36/40/44px heights |
| Typography        | `--ax-font-sans`, `--ax-font-mono`, `--ax-text-*`, `--ax-leading-body`, `--ax-letter-label`, `--ax-weight-*`                           | Font stacks, sizes, line height, and weights                                                                    |
| Motion            | `--ax-duration-fast`, `--ax-duration-base`, `--ax-ease`                                                                                | Transition durations and easing curve                                                                           |

Use `applyBrandAccent(element, brand)` to verify WCAG AA 4.5:1 contrast automatically before writing accent tokens, or override the five accent custom properties directly in CSS if your design system handles contrast checks separately:

```css
[data-brand="acme"] {
  --ax-accent: #6a1b9a;
  --ax-accent-hover: #55147e;
  --ax-accent-soft: #f3e8fb;
  --ax-accent-contrast: #4a126b;
  --ax-fg-on-accent: #ffffff;
}
```

### CSS classes and state attributes

| Class                             | Applied to                                      | Notes                                        |
| --------------------------------- | ----------------------------------------------- | -------------------------------------------- |
| `.ax-form`                        | Form root element                               | Theme scoping root                           |
| `.ax-section`                     | Layout section                                  | Sets `aria-labelledby` when titled           |
| `.ax-group`                       | Layout group                                    | Same structure as section                    |
| `.ax-grid`                        | Section or step grid                            | Preserves authored column count              |
| `.ax-field`                       | Single field wrapper                            | Holds `data-*` state attributes below        |
| `.ax-label`                       | Field label                                     | Contains required marker span                |
| `.ax-hint`                        | Help text, deferral note, or option status      | -                                            |
| `.ax-error`                       | Revealed error, parse error, or loader error    | Uses `role="alert"` when live                |
| `.ax-control`                     | Every input, select, textarea, and output       | -                                            |
| `.ax-control--<kind>`             | Same element (`<kind>` is the schema `control`) | Style individual control types               |
| `.ax-rows`                        | Repeating array container                       | Labelled by the array's label                |
| `.ax-row`                         | Individual repeating row                        | `data-row` holds the row key                 |
| `.ax-row-key`                     | Visible natural row key                         | `aria-hidden`; group label announces it      |
| `.ax-actions`                     | Row actions, signature capture, submit bar      | Layout hook for button groups                |
| `.ax-summary`                     | Form error summary                              | `role="alert"`, focused on blocked submit    |
| `.ax-summary-item`                | Single error summary entry                      | Links to the corresponding control           |
| `.ax-wizard`                      | Wizard container                                | Contains step navigation                     |
| `.ax-step`                        | Active wizard step                              | Heading receives focus on step change        |
| `.ax-readout`                     | Summary card                                    | Definition list (`dl`) of computed values    |
| `.ax-rank`                        | Ordered list control (`rank`)                   | Stored in ranked order                       |
| `.ax-rank-list` / `.ax-rank-item` | Rank list and individual item                   | Move/remove buttons sit inside `.ax-actions` |
| `.ax-rank-label`                  | Label inside a ranked item                      | -                                            |
| `.ax-callout`                     | Callout banner                                  | `data-tone`: info, warning, danger, success  |
| `.ax-sop`                         | Standard operating procedure block              | -                                            |
| `.ax-visually-hidden`             | Screen-reader-only text                         | Visually hidden without `display: none`      |

Legacy classes `axiom-grid-item` and `axiom-visually-hidden` are retained alongside `.ax-*` for backwards compatibility.

| State attribute | Applied to                         | Meaning                                                      |
| --------------- | ---------------------------------- | ------------------------------------------------------------ |
| `data-invalid`  | `.ax-field`                        | An error is visible (`aria-invalid` is set on the control)   |
| `data-required` | `.ax-field`                        | Field is required (`aria-required` is set on the control)    |
| `data-readonly` | `.ax-field` and read-only output   | Field is non-writable (computed, `read_only`, or restricted) |
| `data-withheld` | Hidden notice inside masked output | Value exists on the server and is withheld from this client  |
| `data-density`  | Theme root                         | `comfortable` or `compact`, mirrored from `data-ax-density`  |

### Example: apply a brand accent

`applyBrandAccent(element, brand)` writes scoped accent CSS custom properties onto a single element after verifying that every text-bearing color pair meets the WCAG 2.1 AA 4.5:1 contrast ratio. If any pair falls below 4.5:1, it returns `{ kind: 'refused', reason, ratio }` without modifying the element:

```typescript
import { applyBrandAccent } from '@azx-pbc/axiom-web';

export function mountBrandAccent(panel: HTMLElement): void {
  const result = applyBrandAccent(panel, {
    accent: '#1f46cc',
    accentHover: '#1a3aa8',
    accentSoft: '#eef2ff',
    accentContrast: '#1b2f6e',
    onAccent: '#ffffff',
  });
  if (result.kind === 'refused') {
    console.warn(result.reason);
  }
}
```

Because overrides are scoped to the target element, multiple forms on one page can use different brand accents, and subsequent `applyTheme` calls keep them intact. A brand restates the accent role, and the information role with it (`--ax-info` / `--ax-info-soft` track the accent by design), but never touches the semantic status colours: `--ax-ok` / `--ax-ok-soft` keep their distinct green, so success states stay recognizable under any brand. A brand whose accent sits in the success green's own hue family is the one exception: it leaves `--ax-info` / `--ax-info-soft` to the shipped sheet, whose information hue is distinct from success and meets the same AA contrast, so a green brand never makes information and success the same colour.

### Example: compact density for field tablets

Compact density tightens spacing and padding while preserving `--ax-control-height` (40px) and `--ax-touch-height` (44px) for touch usability. A light host states its scheme explicitly so user-agent controls stay light on dark-mode devices (see the scheme default above):

```js
applyTheme(document.documentElement, { density: 'compact', scheme: 'light' });

// Or scope it to one panel when host chrome surrounds the form:
applyTheme(document.querySelector('[data-field-tablet]'), { density: 'compact', scheme: 'light' });
```

## Troubleshooting common errors

| Error or behavior                                              | Likely cause                                                  | How to fix                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `useField` throws "`...` must be called inside a FormProvider" | Hook rendered outside a provider                              | Wrap the component subtree in `FormProvider`                                                               |
| `AccessSourceError` (`ACCESS_SOURCE_INVALID`) on mount         | Both `overlay` and `access` passed to `FormProvider`          | Pass only one access source                                                                                |
| Field is read-only and `setValue` throws `ACCESS_DENIED`       | Missing access entry for the field                            | Grant `read_write` in `access` or via an `overlay` rule                                                    |
| `SessionRefusedError` on mount                                 | Duplicate row key in initial array data                       | Ensure every natural, value, and assigned row key is unique                                                |
| `rows.append(...)` throws                                      | Payload shape does not match array item schema                | Include the natural key and required members for record arrays, or pass the scalar value for scalar arrays |
| Natural-key rename fails silently in `onChange`                | Duplicate key recorded as a `row-key` error in `field.errors` | Render `field.visibleErrors`; the valid key is preserved and `onChange` does not throw                     |
| Masked field displays placeholder text                         | `maskedDisplay` configured on `FormProvider`                  | Provide static placeholder text per `fieldId` without leaking value length or content                      |
| `useAsyncOptions` sets `error`                                 | Host `optionSources` loader rejected                          | Handle auth, network errors, and filtering inside your loader                                              |
| `readOnlyDiagnostics` non-empty while `showError` is false     | Field is read-only                                            | Display-only informational state; server owns the rule                                                     |
| Message displays its `messageKey` instead of formatted text    | A rule parameter references an undecided computed value       | Expected fallback when a parameter is missing; once decided, the formatted message appears                 |

When a rule's `params` reference a computed field that is still undecided (for instance, right after adding a row), `useFormatMessage` safely falls back to rendering the `messageKey` instead of throwing. By contrast, passing an undeclared key to `useMessage` still throws, catching typos early.

You can also pass `renderError={(error) => ...}` on `FormProvider` as an error boundary for rendering bugs inside child components. The session preserves all entered form values while showing your fallback UI. Axiom's own configuration errors (such as AxiomError or `AccessSourceError`) continue to propagate so invalid field IDs or broken setup are never hidden.

`<RenderedForm>` already states a localized fallback for a Web host that passes none: the sentence is `formRenderError` from the active `FormCopy`, painted with the form's `lang` and `dir`. The adapter installs its own boundary only when `FormProvider` was given no `renderError` of its own, so a host fallback is never shadowed. A host painting a subtree outside `<RenderedForm>` can pass the same function explicitly: `<FormProvider renderError={renderWebFormError}>`.

## What your application owns

Axiom performs no network or storage I/O (see [Architecture: boundaries](../architecture/boundaries.md)). Your application owns fetching and caching artifacts and records, authentication and authorization, draft persistence, submission queues, retry and conflict policies, signing, file uploads, and option loaders. Treat `FormProvider`'s engine as ephemeral UI state and persist records and API results in your own store.

### Media capture, signatures, and time zones

The reference web adapter accepts four capture callbacks via host actions: signatures, media, barcode scanning, and geolocation. `captureMedia` receives the field's `accept`, `minBytes`, and `maxBytes` constraints, lets your UI pick and upload the file, and returns the resulting `media_ref` (`id`, `sha256`, `mime`, `byteSize`, `status`, `tags`). Axiom writes that reference directly for a single `media_ref` field or appends it for `media_ref[]`, enforcing `minItems`, `accept`, `minBytes`, and `maxBytes` across single fields, arrays, and keyed array rows (row violations include `fieldId`, `rowKey`, and the offending `mime` or `byteSize`). Your application owns file upload and durable storage.

`scanBarcode` is optional in the same way: an editable `barcode` binding renders a text input for manual entry, and the scan button beside it appears only when your app provides the callback. It receives the field ID (plus an optional `label` naming the field), resolves with the decoded code, and the adapter treats `undefined` or an empty string as a cancel. If the callback throws or rejects, the adapter shows the localized failure copy in a `role="alert"` node and leaves the text input editable.

Every one of those four requests, signatures, media, barcode scans and position fixes, also carries an optional `signal`. Register an `'abort'` listener, check `signal?.aborted` before opening a camera, scanner, signing dialog or permission prompt, close that foreground UI or release the hardware when it fires, and remove the listener on every exit. Axiom aborts the signal when the control leaves the page (including `access: 'hidden'` and a keyed rebind) or when `handle.reset()` replaces the record. An ordinary answer never aborts it, and a host that ignores the member keeps the earlier behaviour, because the adapter still drops a late answer. The reference panels below carry a second, independent signal for the work inside the panel; the request's signal is the one that says the capture as a whole no longer matters.

`@azx-pbc/axiom-web` also exports reference dialog panels you can mount: `MediaCapture` (camera, microphone, elapsed timer, and file picker fallback) and `SignatureCapture` (drawing pad, typed name, and image upload). Both take an async `store` callback with an `AbortSignal`: `MediaCapture` supplies `CapturedMedia`, while `SignatureCapture` supplies its PNG `Blob`. The callback resolves to a `media_ref` or `undefined`; the signal aborts when the reader abandons the capture or leaves the panel. The panels request device permissions only on explicit user action, keep the file picker usable if permissions are denied, and release media tracks on unmount. Omitting these host actions leaves the controls in read-only mode.

Audio attachments play back inline: when your app supplies `mediaSrc` and a reference's MIME type is `audio/*`, the rendered preview includes an `<audio controls>` player so recorded speech notes and other audio play in place. Omitting `mediaSrc` keeps the stored reference visible without a player.

Media lines (`mediaLine`, `mediaDisplayLine`) state the reference's host-supplied name when there is one, then its friendly type and human size. The closed `media_ref` wire shape carries no display name, so a stored reference shows the type and size only: the internal storage `id` never appears in a visible line, a `title`, or an accessible label. A reference your app passes to either helper with a `name` or `filename` before it crosses the wire shows that name; adding such a member to the stored record is refused by the metaschema.

`instant`/`datetime` fields render as `datetime-local` inputs in the browser's local time zone and convert to canonical UTC instants at the wire boundary. Your app defines any business-level time zone semantics.

### Error summary companion

`RenderedForm` renders the compiled layout tree. The compiled layout grammar has no
`error_summary` declaration, so a host that mounts `<RenderedForm>` alone paints no announcement
and gets no focus handoff when a submit is refused.

Mount the adapter's `ErrorSummary` above the form, with the same `translate` the body receives:
`<ErrorSummary translate={translate} />`. Both components read `fields` from the session through
`useFormFields()` when the prop is omitted, and an explicit `fields` array still wins. `ErrorSummary`
derives the same blocking list the session uses, paints it as `role="alert"` once a failure is
decided, links each entry to the control it names, accepts host-stated `extraItems`, and after a
refused submit moves focus to the first painted target named by its list in document order whose
`targetId` starts with the session's id prefix (`fieldDomId(idPrefix, '')`). Arbitrary host ids
outside that session prefix are skipped during refused-submit focus so a refusal never pulls focus
outside the owning form session; host `extraItems` entries that should participate in refused-submit
focus must use a session-prefixed `targetId` (for example via `fieldDomId(idPrefix, ...)`). A
`fieldId`-only entry already defaults to its control's session-prefixed id, so it participates
without an explicit `targetId`. A target
that cannot take focus itself, such as a container your own `ControlComponents` slot painted or a
disabled group, hands focus to the first enabled, visible focusable control inside it. For a refused
submit (including after expanding a collapsed section), the summary itself is the fallback when no
eligible target exists or nothing in that target can take focus.

A summary link follows any painted `targetId` and resolves a focusable target or descendant (and any
collapsed section or reachable wizard step) the same way, preventing default link navigation when
focus or a cross-step reveal is handled so a wrapper painted without `tabIndex` sends the reader to
the control inside it. When a summary link's painted target holds no focusable descendant, the link
does not move focus to the summary or container and instead leaves default browser fragment
navigation (`#targetId`) in place.

A host constructing `RenderNode[]` itself may include an `error_summary` node in a custom
`LayoutTree`. That node renders the presentation tree's list but does not perform the refused-submit
focus handoff, so that custom composition owns the focus behaviour and must not also mount the
standalone companion beside it.

---

New to Axiom? Start with [Integrate Axiom](./README.md) for a quick walkthrough covering installation, compilation, evaluation, rendering, and the publish gate.
