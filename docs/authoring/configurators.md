# Configurators: conditional options and authored alternatives

A configurator is a form where available options and calculated prices depend on other selections,
such as RAM that requires a larger CPU, a shipping method unavailable in certain states, or a tax
rate looked up by ZIP code. Axiom handles this declaratively without a constraint solver using two
schema properties: `availableWhen` specifies when an option can be selected, and `suggests` offers
concrete changes to clear a blocker when a rule fails or an option becomes unavailable. The engine
evaluates and reports both while leaving every edit up to your app and the user.

> **Looking for the React hosting code?** Skip ahead to [Hosting the confirmation](#hosting-the-confirmation)
> for `onWriteProposed`, staged write previews, and applying or declining alternatives.

The examples on this page follow the [laptop configurator example](../../spec/corpus/business-process/laptop/).

## The engine never rewrites a choice

Four design rules govern configurator behaviour:

- **Selected values stay put.** When a previously selected option becomes unavailable, the engine
  keeps the value in the record, draft, submission projection, and approval state, and reports a
  readiness blocker explaining why the selection cannot be used.
- **Alternatives are never auto-applied.** The engine evaluates each suggestion into concrete JSON
  operations, and your app applies an alternative as a single batch only after the user accepts it.
- **No chained rewrites.** Applying an accepted alternative runs one evaluation of the updated
  record and returns the result as-is without triggering further automatic suggestions.
- **Declining writes nothing.** Discarding a proposed change leaves the form state completely
  untouched.

The user makes a choice, the engine reports the price impact and any blockers, and your app asks
before changing any value.

## An option that is only sometimes available

A declared option accepts five properties for conditional availability and recovery:

| Property                        | Purpose                                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `availableWhen`                 | Expr v1 boolean expression specifying when this code can be selected                            |
| `unavailableMessageKey`         | Message key shown beside the code when it cannot be selected                                    |
| `unavailableParams`             | Expressions binding parameters for `unavailableMessageKey`                                      |
| `unavailableWithheldMessageKey` | Parameter-free message key shown instead of the reason when its arguments read a withheld value |
| `suggests`                      | Alternatives offered when the record currently holds this unavailable code                      |

In the laptop schema, the 128 GB RAM option requires the 40-core processor:

```json
{
  "code": 128,
  "labelKey": "option.ram.gb_128",
  "availableWhen": "f_cpu == \"core_40\"",
  "unavailableMessageKey": "option.ram.gb_128_reason",
  "suggests": [
    {
      "labelKey": "suggest.cpu_40",
      "operations": [{ "kind": "value", "ref": { "fieldId": "f_cpu" }, "value": "\"core_40\"" }]
    }
  ]
}
```

`availableWhen` is evaluated as a boolean expression in the scope of the field declaring it. The
compiler rejects undeclared fields, non-boolean expressions, unresolved message keys, and any
`availableWhen` placed on a field whose options come from `optionSource`.

An option may also declare `unavailableWithheldMessageKey`, the parameter-free sentence shown in
place of the reason when one of `unavailableParams` reads a value the reader may not see. It
requires the reason and its arguments, which it replaces, so it also requires the `availableWhen`
that reason answers; it may not interpolate anything.

Option availability has three distinct states:

| State        | Condition result        | UI and readiness behaviour                          |
| ------------ | ----------------------- | --------------------------------------------------- |
| available    | `true`                  | The option can be selected                          |
| unavailable  | `false`                 | Shown with its declared reason and any alternatives |
| undetermined | `UNKNOWN` or `DEFERRED` | Shown with its cause; not offered as available      |

Undetermined options are kept separate from both available and unavailable states. Option
availability lives on the form snapshot (leaving the sealed evaluation report focused on rule
decisions). Each field exposes `FieldProps.unavailableOptions`, containing one entry per
unavailable or undetermined code with its `state`, optional `messageKey` and `params`, and `cause`
when undetermined. `@azx-pbc/axiom-web` renders choice controls so unavailable options remain
focusable with their explanation, and custom controls can read the same array.

If the record holds a code that evaluates to `unavailable`, readiness emits an `unavailableOption`
blocker identifying the field, row (if inside an array), code, and reason, setting the readiness
verdict to `BLOCKED`. If the held code is `undetermined`, readiness lists it in `undeterminedChecks`
with its field, row, code, and cause. A code removed from the schema's option list entirely still
reports `invalidOption`, keeping "temporarily unavailable under current choices" distinct from
"discontinued option".

## An alternative offered beside a failure

Any `validate` rule can declare `suggests`, an ordered list of repair alternatives offered when the
rule evaluates to `FAIL`. Each suggestion has a `labelKey` and one or more operations targeting
declared fields:

| Operation   | Effect                                                                       |
| ----------- | ---------------------------------------------------------------------------- |
| `value`     | Sets the target binding to the evaluated result of an expression             |
| `null`      | Sets the target binding to JSON `null`                                       |
| `remove`    | Removes the target binding so it becomes absent                              |
| `append`    | Appends a row to an array using a row template whose members are expressions |
| `removeRow` | Removes a row from an array by literal row key or symbolic `current`         |

In the laptop schema, two shipping methods cannot serve Hawaii or Alaska. Alongside `availableWhen`
on those options, a blocking validation rule covers records that already hold one of those methods:

```json
{
  "ruleId": "r_shipping_serves_state",
  "kind": "validate",
  "scope": "field",
  "fieldId": "f_shipping",
  "severity": "block",
  "evaluateOn": "client",
  "messageKey": "validate.shipping_unavailable",
  "expr": "absent(f_shipping) or f_shipping == null or f_shipping == \"pickup\" or not (f_state in [\"HI\", \"AK\"])",
  "suggests": [
    {
      "labelKey": "suggest.pickup",
      "operations": [{ "kind": "value", "ref": { "fieldId": "f_shipping" }, "value": "\"pickup\"" }]
    }
  ]
}
```

Using `not (f_state in ["HI", "AK"])` is intentional: when `f_state` is blank, membership returns
`UNKNOWN`, preventing carrier methods from appearing available before a state is chosen. Checking
`absent(f_shipping)` and `f_shipping == null` first lets the field's `required` rule handle an
empty selection cleanly.

Suggestions evaluate only when their rule evaluates to `FAIL` (or for an option suggestion, only
when that unavailable code is currently selected). Evaluation produces concrete values ready for
your app to apply. Both the evaluation report and the readiness blocker carry the exact same
evaluated alternatives for a failing rule; option suggestions travel on the `unavailableOption`
blocker.

The compiler rejects invalid `suggests` definitions with the exact path, cause, and fix, including:

- undeclared target fields;
- value expressions whose type does not match the target field;
- targets owned by a `compute` or `defaultCompute` rule;
- targets with primitive `signature_ref`;
- multiple operations in one suggestion writing the same binding;
- `append` templates missing a record array's natural key;
- `removeRow` on an assigned array with any key other than `current`;
- `current` references outside an item-scoped rule;
- empty `suggests` arrays, or `suggests` placed on any rule kind other than `validate`.

## The laptop, one decision at a time

The laptop schema declares seven editable input fields (`f_chassis`, `f_cpu`, `f_ram`, `f_storage`,
`f_state`, `f_zip`, `f_shipping`), five computed fields (`f_subtotal`, `f_shipping_cost`,
`f_tax_rate`, `f_tax`, `f_total`), and one host-loaded option source. Every displayed price is
computed by the engine from schema rules.

### A priced option is a derived field

Options declare labels and availability conditions without embedded prices. Pricing lives in
`compute` rules over the chosen option codes, keeping money declarations unified and letting staged
write deltas show exact price changes:

```json
{
  "ruleId": "r_shipping_cost",
  "kind": "compute",
  "scope": "field",
  "fieldId": "f_shipping_cost",
  "evaluateOn": "client",
  "expr": "if(f_shipping == \"expedited\", money \"25.00\" \"USD\", money \"0.00\" \"USD\")"
}
```

Shipping cost still computes even if the selected method becomes unavailable. If a user holds
`expedited` and switches the state to Hawaii, the form keeps `expedited` priced at `$25.00` while
explaining that it cannot ship to Hawaii.

### The tax rate comes from the ZIP code

Declaring `f_tax_rate` as its own `decimal` computed field keeps the resolved rate visible in the
report alongside the final tax amount:

```json
{
  "ruleId": "r_tax_rate",
  "kind": "compute",
  "scope": "field",
  "fieldId": "f_tax_rate",
  "evaluateOn": "client",
  "expr": "lookup(t_zip_tax_rates, [substring(f_zip, 0, 3)], context.record_date).rate"
}
```

`t_zip_tax_rates` is a client-tier `data` dataset pinned by ID and version at compile time. It maps
a three-digit ZIP prefix to a decimal tax rate. Tax applies to the subtotal, and the grand total
sums all three amounts:

```json
{ "expr": "money_from_minor(round(money_minor(f_subtotal) * f_tax_rate, 2), \"USD\", 2, \"half_up\")" }
{ "expr": "f_subtotal + f_shipping_cost + f_tax" }
```

Passing `context.record_date` ensures the lookup resolves against the dataset version effective on
that date.

This trimmed, runnable schema keeps the rate lookup, tax, and total with an inline dataset so you
can see the exact runtime outputs for a California ZIP code:

```axiom-schema
{
  "schema": {
    "schemaId": "s_zip_tax",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_zip_tax_rates", "tableVersion": 1 }],
    "fields": [
      { "fieldId": "f_subtotal", "primitive": "money", "control": "money", "currency": "USD", "scale": 2 },
      { "fieldId": "f_zip", "primitive": "string", "control": "text", "required": true },
      { "fieldId": "f_tax_rate", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_tax", "primitive": "money", "control": "money", "currency": "USD", "scale": 2 },
      { "fieldId": "f_total", "primitive": "money", "control": "money", "currency": "USD", "scale": 2 }
    ],
    "rules": [
      {
        "ruleId": "r_tax_rate",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_tax_rate",
        "evaluateOn": "client",
        "expr": "lookup(t_zip_tax_rates, [substring(f_zip, 0, 3)], context.record_date).rate"
      },
      {
        "ruleId": "r_tax",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_tax",
        "evaluateOn": "client",
        "expr": "money_from_minor(round(money_minor(f_subtotal) * f_tax_rate, 2), \"USD\", 2, \"half_up\")"
      },
      {
        "ruleId": "r_total",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_total",
        "evaluateOn": "client",
        "expr": "f_subtotal + f_tax"
      },
      {
        "ruleId": "r_zip_in_table",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_zip",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.zip_not_in_table",
        "params": { "zip": "f_zip" },
        "expr": "absent(f_zip) or f_zip == null or empty(f_zip) or present(f_tax_rate)"
      }
    ],
    "messages": {
      "validate.zip_not_in_table": { "en": "The demonstration tax table has no row for ZIP code {zip}." }
    }
  },
  "datasets": [
    {
      "tableId": "t_zip_tax_rates",
      "tableVersion": 1,
      "binding": "data",
      "kind": "lookup",
      "columns": [
        { "columnId": "zip_prefix", "primitive": "string", "role": "key" },
        { "columnId": "rate", "primitive": "decimal", "role": "output" }
      ],
      "rows": [
        { "rowId": "row_902", "key": ["902"], "output": { "rate": "0.0725" } },
        { "rowId": "row_972", "key": ["972"], "output": { "rate": "0" } }
      ],
      "hitPolicy": "UNIQUE",
      "effectiveFrom": "2026-01-01",
      "effectiveTo": "2027-01-01"
    }
  ],
  "input": { "values": { "f_subtotal": { "minor": "144800", "currency": "USD", "scale": 2 }, "f_zip": "90210" } },
  "env": { "tier": "client", "recordDate": "2026-03-15" },
  "expect": {
    "status": "PASS",
    "rules": { "r_zip_in_table": "PASS" },
    "submission": {
      "f_subtotal": { "minor": "144800", "currency": "USD", "scale": 2 },
      "f_zip": "90210",
      "f_tax_rate": "0.0725",
      "f_tax": { "minor": "10498", "currency": "USD", "scale": 2 },
      "f_total": { "minor": "155298", "currency": "USD", "scale": 2 }
    }
  }
}
```

### A zero rate and a missing row

A `0` tax rate and a missing table row behave very differently:

- **Zero rate (`972` in Oregon):** The lookup matches a row with rate `"0"`. Tax computes to `0`,
  total equals `144800`, and `r_zip_in_table` passes.
- **Missing row (`10001`):** No row matches, so `f_tax_rate`, `f_tax`, and `f_total` stay
  undetermined and are omitted from the submission. `r_zip_in_table` fails, preventing an unknown
  ZIP from silently being treated as tax-free.

Checking `present(f_tax_rate)` keeps `r_zip_in_table` focused strictly on the ZIP lookup (testing
`f_tax` would falsely blame the ZIP code if the subtotal were incomplete). Leading with
`absent(f_zip) or f_zip == null or empty(f_zip)` lets `required` handle blank inputs while keeping
a redacted or masked ZIP undetermined (because `absent(f_zip)` is `false` for withheld values).

### The availability matrix

The shipping field puts the same `availableWhen` condition on `standard` and `expedited`, leaving
`pickup` always available. Here is how every combination settles:

| Record                                  | `standard`                    | `expedited`                   | `pickup`  | Readiness                                                                                                              |
| --------------------------------------- | ----------------------------- | ----------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------- |
| No state chosen, no method held         | undetermined, cause `unknown` | undetermined, cause `unknown` | available | The `required` state and shipping choices decide `BLOCKED`; the undecided methods add no availability blocker          |
| No state chosen, a method held          | undetermined                  | undetermined                  | available | The `required` state decides `BLOCKED`; the held code and the shipping rule are undetermined checks                    |
| A mainland state                        | available                     | available                     | available | Nothing about delivery blocks                                                                                          |
| Hawaii or Alaska, no method held        | unavailable with the reason   | unavailable with the reason   | available | `BLOCKED` on the `required` shipping choice; the shipping rule passes and the unheld codes add no availability blocker |
| Hawaii or Alaska, a carrier method held | unavailable                   | unavailable                   | available | `BLOCKED` on `unavailableOption`, and on the rule while the carrier stays held                                         |
| Hawaii or Alaska, `pickup` held         | unavailable with the reason   | unavailable with the reason   | available | The rule passes and the unavailability blocks nothing                                                                  |

Consider a user who starts with a mainland state and `standard` shipping, then changes the state to
Hawaii. The form keeps `standard` selected, marks it unavailable with the reason, emits a blocker
with the `pickup` suggestion, and surfaces that new blocker in the staged write delta. Accepting
`pickup` clears both the `unavailableOption` blocker and `r_shipping_serves_state` in a single
commit while recomputing shipping cost in the same pass.

## What access does to an alternative

Access control filters alternatives during report assembly so suggestions cannot leak protected
values:

- Any suggestion targeting a `hidden`, `masked`, or `redacted` binding is dropped completely.
- Any suggestion whose expression reads a withheld value is also dropped.
- A suggestion targeting a `read_only` field stays visible with `disabledReason: "read_only"`, and
  the write guard still blocks applying it.
- Withheld values never appear in suggestion labels, parameters, or operations.

Option `availableWhen` expressions run through the same access-safe reader, so an option depending
on a withheld field resolves to `undetermined` instead of revealing whether the condition was false.

## Server-tier rules

A `validate` rule with `evaluateOn: "server"` returns `DEFERRED` on clients. It evaluates no
alternatives, does not block client-side readiness, and appears as a deferred check. Option
`availableWhen` always evaluates on the client snapshot so controls immediately know which choices
to display. Server-tier rule suggestions are stripped from client artifacts because the device
cannot evaluate the failure condition that triggers them.

## Host-loaded options

Fields using `optionSource` load options dynamically from your app's loader or from another field's
array. Because their codes are not known at compile time, the compiler rejects `availableWhen` and
`suggests` on `optionSource` fields. Field-sourced options simply expose the values currently
recorded in the source array.

For host-loaded options, your loader can mark individual items with `available: false`, an optional
`unavailableMessageKey`, and optional `unavailableParams`. The engine merges those flags directly
into `unavailableOptions` and emits `unavailableOption` blockers if an unavailable code is held. If
a loader omits `unavailableMessageKey`, the blocker has no `messageKey` and your app renders a
fallback message.

Eligibility waits for the whole domain. Axiom treats the pages your loader has returned as the
whole domain once an unfiltered request reaches its final page (`nextCursor: null`), so a held
code the accumulated domain omits reports `invalidOption` and blocks readiness. While more pages may
exist, a held code that lives on a page you have not loaded stays eligible, and the pages loaded so
far still answer `available: false` exactly as above. If your endpoint returns a bounded or top-N
subset and ends the response with `nextCursor: null`, state `domainComplete: false` on that page so
the subset is never mistaken for the whole domain (`[DATA-5.1.2]`).

Four intentional v1 limits apply to `optionSource`:

- `availableWhen` and `suggests` cannot be declared on `optionSource` fields.
- Loader items cannot include `suggests`; repair change sets are authored in schemas.
- `money`, `media_ref`, and `timeslot` option items do not have scalar code keys, so setting
  `available: false` on them does not emit `unavailableOptions` entries or `unavailableOption`
  blockers.
- `optionSource` is admitted on scalar `string`, `integer`, and `timeslot` fields, and on arrays
  whose `items.primitive` is `string`, `integer`, `decimal`, `money`, `date`, or `media_ref`
  (`quantity`, `duration`, `boolean`, `instant`, and `time` arrays are excluded in v1).

## Hosting the confirmation

Pass `onWriteProposed` to `FormProvider` to intercept edits that introduce new blockers with
alternatives. Whenever a user write would add a blocker that includes `suggests`, the store stages
the write and calls `onWriteProposed` with the proposed change set instead of committing immediately.
Normal edits that do not introduce suggested blockers commit immediately with zero overhead.

```tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  FormProvider,
  renderValueText,
  useForm,
  useFormState,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  OptionLoader,
  RenderTranslate,
  ValueDisplay,
  WriteProposal,
} from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, EvaluationEnv, WireValue } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';

/** Every binding the reader may write; a binding named nowhere resolves to `read_only`. */
const EDITABLE: readonly AccessEntry[] = [
  { fieldId: 'f_chassis', access: 'read_write' },
  { fieldId: 'f_cpu', access: 'read_write' },
  { fieldId: 'f_ram', access: 'read_write' },
  { fieldId: 'f_storage', access: 'read_write' },
  { fieldId: 'f_state', access: 'read_write' },
  { fieldId: 'f_zip', access: 'read_write' },
  { fieldId: 'f_shipping', access: 'read_write' },
];

/** The sentences a confirmation owns. The document owns none of them, so the host writes them. */
interface ConfirmationWording {
  readonly title: string;
  readonly accept: string;
  readonly decline: string;
  readonly previous: string;
  readonly next: string;
  readonly withheld: string;
  readonly changes: (added: number, cleared: number) => string;
  readonly refused: (code: string) => string;
}

/**
 * Holds the write the store staged, above the provider that stages it.
 *
 * `FormProvider` takes the interceptor as a prop, so the state lives above the session and the
 * answer is given below it. A write that stages nothing re-renders nothing here.
 */
function useStagedWrite(): {
  readonly proposal: WriteProposal | undefined;
  readonly onWriteProposed: (proposal: WriteProposal) => void;
} {
  const [proposal, setProposal] = useState<WriteProposal | undefined>(undefined);
  const onWriteProposed = useCallback((next: WriteProposal) => {
    setProposal(next);
  }, []);
  return { proposal, onWriteProposed };
}

/** The laptop configurator: one session, one staged-write interceptor, one confirmation. */
export function LaptopConfigurator(props: {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly env: EvaluationEnv;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly translate: RenderTranslate;
  readonly display: ValueDisplay;
  readonly wording: ConfirmationWording;
}): ReactElement {
  const stage = useStagedWrite();
  return (
    <FormProvider
      compiled={props.compiled}
      initialValues={props.initialValues}
      access={EDITABLE}
      env={props.env}
      optionSources={props.optionSources}
      valueDisplay={props.display}
      onWriteProposed={stage.onWriteProposed}
    >
      <RenderedForm fields={props.compiled.fields} translate={props.translate} />
      <WizardActions previous={props.wording.previous} next={props.wording.next} />
      {stage.proposal === undefined ? null : (
        <Confirmation proposal={stage.proposal} display={props.display} wording={props.wording} />
      )}
    </FormProvider>
  );
}

/** The host owns wizard movement; the renderer paints only the step the cursor selects. */
function WizardActions(props: { readonly previous: string; readonly next: string }): ReactElement {
  const wizard = useWizard();
  const position = wizard.visibleStepIds.indexOf(wizard.stepId ?? '');
  return (
    <div>
      <button type="button" onClick={wizard.previous} disabled={position <= 0}>
        {props.previous}
      </button>
      <button
        type="button"
        onClick={wizard.next}
        disabled={
          position < 0 || position >= wizard.visibleStepIds.length - 1 || !wizard.canAdvance
        }
      >
        {props.next}
      </button>
    </div>
  );
}

/**
 * Confirms or declines the change set the reader made.
 *
 * Accepting commits the state the store derived: one evaluation, one report, one publish, and the
 * dirty and touched marks a keystroke records. Declining writes nothing at all, so the record, the
 * draft and the marks are what they were, and the control repaints the value the record holds.
 */
function Confirmation(props: {
  readonly proposal: WriteProposal;
  readonly display: ValueDisplay;
  readonly wording: ConfirmationWording;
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
  const delta = props.proposal.delta;
  const accept = (): void => {
    const outcome = form.applyProposal(props.proposal);
    // The code names why, for the host to log: a stale basis, or a newer staged write. Nothing was
    // written either way, and every control paints its committed value again.
    setRefusal(
      outcome.outcome === 'refused' ? { proposal: props.proposal, code: outcome.code } : undefined,
    );
  };
  const decline = (): void => {
    form.discardProposal(props.proposal);
    setRefusal(undefined);
  };
  // Apply, decline, reset and a newer write all retire the pending sequence. None leaves a stale
  // dialog painted. A refusal remains as an alert, and a newer proposal does not inherit it.
  if (!current) {
    return refusalCode === undefined ? null : (
      <p role="alert">{props.wording.refused(refusalCode)}</p>
    );
  }
  return (
    <section ref={dialog} role="dialog" aria-label={props.wording.title} tabIndex={-1}>
      <dl>
        {delta.changedComputations.map((change) => (
          <div key={`${change.fieldId}@${String(change.rowKey ?? '')}`}>
            <dt>{change.fieldId}</dt>
            <dd>
              {change.withheld === true
                ? props.wording.withheld
                : `${renderValueText(change.before, props.display)} to ${renderValueText(change.after, props.display)}`}
            </dd>
          </div>
        ))}
      </dl>
      <p>{props.wording.changes(delta.addedBlockers.length, delta.clearedBlockers.length)}</p>
      {refusalCode === undefined ? null : <p role="alert">{props.wording.refused(refusalCode)}</p>}
      <button type="button" onClick={accept}>
        {props.wording.accept}
      </button>
      <button type="button" onClick={decline}>
        {props.wording.decline}
      </button>
    </section>
  );
}
```

To let the user preview and accept a suggested repair alongside their triggering edit, combine the
operations using `propose` and `toEngineOperations`:

```tsx
import { useState } from 'react';
import type { ReactElement } from 'react';
import { useForm, useFormatMessage } from '@azx-pbc/axiom-react';
import type { Proposal, WriteProposal } from '@azx-pbc/axiom-react';
import { assertNever, canonicalizeRestricted, toEngineOperations } from '@azx-pbc/axiom-runtime';
import type { EngineOperation, EvaluatedSuggestion } from '@azx-pbc/axiom-runtime';

/** One reported alternative, derived as a change set before anything is committed. */
export function AlternativeButton(props: {
  readonly suggestion: EvaluatedSuggestion;
  readonly from: WriteProposal | undefined;
  readonly onProposed: (proposal: Proposal) => void;
  readonly refusalSentence: (code: string) => string;
}): ReactElement {
  const form = useForm();
  const format = useFormatMessage();
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const choose = (): void => {
    const alternative = toEngineOperations(props.suggestion.operations, 'user');
    const decided = new Set(alternative.map(operationTarget));
    // Keep the choice that raised the confirmation, except where this alternative decides the
    // same binding. The reader accepts one combined change set, not a repair that loses the choice.
    const retained = (props.from?.operations ?? []).filter(
      (operation) => !decided.has(operationTarget(operation)),
    );
    const proposed = form.propose([...retained, ...alternative]);
    switch (proposed.outcome) {
      case 'refused':
        setRefusal(proposed.code);
        return;
      case 'proposed':
        setRefusal(undefined);
        props.onProposed(proposed);
        return;
      default:
        return assertNever(proposed);
    }
  };
  // A `read_only` target stays visible with its reason, and the write guard refuses it at apply.
  const blocked = props.suggestion.disabledReason === 'read_only';
  return (
    <>
      <button type="button" onClick={choose} disabled={blocked}>
        {format(props.suggestion.labelKey)}
      </button>
      {refusal === undefined ? null : <p role="alert">{props.refusalSentence(refusal)}</p>}
    </>
  );
}

/**
 * One operation's identity when an alternative replaces it.
 *
 * Scalar writes and row removals name their exact binding. Row creation also names its payload,
 * so composing an alternative never discards an unrelated row write; an exact duplicate is one
 * write. Canonical values keep numeric and textual row keys distinct.
 */
function operationTarget(operation: EngineOperation): string {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return `binding\u0000${operation.ref.fieldId}\u0000${canonicalizeRestricted(operation.ref.rowKey ?? null)}`;
    case 'append':
      return `append\u0000${operation.fieldId}\u0000${canonicalizeRestricted(operation.value)}`;
    case 'insert':
      return `insert\u0000${operation.fieldId}\u0000${String(operation.index)}\u0000${canonicalizeRestricted(operation.value)}`;
    case 'removeRow':
      return `removeRow\u0000${operation.fieldId}\u0000${canonicalizeRestricted(operation.rowKey)}`;
    case 'move':
      return `move\u0000${operation.fieldId}\u0000${canonicalizeRestricted(operation.rowKey)}\u0000${String(operation.toIndex)}`;
    case 'context':
      return `context\u0000${operation.root}`;
    case 'env':
    case 'access':
      return operation.kind;
    default:
      return assertNever(operation);
  }
}
```

Pass the original staged write as `from`. Merging keeps the user's triggering selection while
replacing any binding updated by the alternative. When the user accepts the derived proposal, build
a `WriteProposal` containing the derived `outcome`, `operations`, `candidate`, and `addedBlockers`,
forwarding `delta` as a lazy getter over `proposal.delta`, and copying `sequence` and `binding`
from `from`, then call `applyProposal`. Keeping `delta` as a getter avoids sealing both reports if
your UI only reads `addedBlockers`. Copying `sequence` and `binding` retires the original pending
write and commits the combined candidate in a single publish. Declining the derived preview leaves
the original staged write pending without calling the engine.

The `delta` object is computed directly from the committed and candidate states without running an
extra evaluation:

| Property              | Meaning                                                                                                                                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseReportHash`      | Sealed report hash of the current committed state                                                                                                                                                                                                                                  |
| `candidateReportHash` | Sealed report hash of the proposed candidate state                                                                                                                                                                                                                                 |
| `addedBlockers`       | Blockers present in the candidate state that were absent in committed state                                                                                                                                                                                                        |
| `clearedBlockers`     | Blockers present in committed state that are absent in the candidate state                                                                                                                                                                                                         |
| `changedComputations` | Computed values that changed; `withheld` masks both sides if either side is withheld                                                                                                                                                                                               |
| `pendingChecks`       | New `DEFERRED` or `UNKNOWN` statuses introduced by the candidate state                                                                                                                                                                                                             |
| `overwrittenValues`   | Every `value`, `null`, or `remove` target whose committed value changes                                                                                                                                                                                                            |
| `structuralChanges`   | Rows appended (`append`) or removed (`removeRow`) with their row keys. In v1, `insert` is excluded from `structuralChanges` and `move` only reorders rows; read `operations` directly to inspect `insert` (`fieldId`, `index`, `value`) or `move` (`fieldId`, `rowKey`, `toIndex`) |
| `staleDomains`        | Host option sources whose `dependsOn` list includes a modified field                                                                                                                                                                                                               |

Blocker comparison includes the selected code: switching from unavailable code A to unavailable
code B on the same field reports one cleared blocker and one added blocker, even if both share the
same reason. Persistent failures appear in neither list, and any new blocker introduced by the
change appears in `addedBlockers`.

Only one proposal can be pending at a time. A newer qualifying write replaces the pending proposal,
and attempting to apply the superseded proposal fails with `PROPOSAL_SUPERSEDED` (distinct from the
engine's `STALE_BASIS`). `useFormState().pendingProposal` provides a value-free summary so status
bars can indicate a pending confirmation without holding the full change set, and `discardProposal`
clears it.

## Declining

Calling `discardProposal` writes nothing to the engine, leaves dirty and touched flags unchanged,
and does not touch drafts, autosave, or the offline queue. The store notifies subscribers so any
input displaying the unconfirmed value resets to the committed value.

## Where to go next

- [Fields and controls](./fields-and-controls.md): supported controls for every primitive type.
- [Rules and validation](./rules-and-validation.md): all rule kinds, scopes, and severities.
- [Host a form](../integration/host-a-form.md): bindings, blockers, and rendering setup.
- [Laptop configurator example](../../spec/corpus/business-process/laptop/): full schema, compiled
  artifact, tax dataset, and report vectors.
- [Rules specification](../../spec/semantics/rules-v1.md) §6 to §7: normative clauses for
  alternatives and option availability.
- [Engine specification](../../spec/semantics/engine-v1.md) §8: candidate proposals, deltas, and
  commits.
