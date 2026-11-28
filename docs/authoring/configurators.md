# Configurators: conditional options and authored alternatives

A configurator is a form whose offers and prices depend on other answers: memory that needs a
bigger processor, a carrier that cannot reach one state, a tax rate read from the ZIP code. Two
document members cover it without a solver. An option states when it may be chosen, and a failing
rule or an unavailable option states the alternatives that would clear it. The engine evaluates
both, states both, and applies neither.

The worked example on this page is the laptop document committed at
[`spec/corpus/business-process/laptop/`](../../spec/corpus/business-process/laptop/), with its
compiled artifact, its tax table and its sealed report vectors. Its five vectors are the California,
Texas, Oregon, unknown-ZIP and Hawaii cases, and the corpus gates compare the artifact and those
reports byte for byte. Every `axiom-schema` block below is executed by `pnpm docs:check`, and every
TypeScript block is extracted and typechecked against the packed packages by `pnpm test`.

## The engine never rewrites a choice

Four facts decide how a configurator behaves, and every other section on this page follows from them.

- A chosen value is retained when its option becomes unavailable. Readiness says that the code may
  not be used and states why; the record, the draft, the submission projection and any recorded
  approval keep the value that was chosen (`[ENGINE-7.1.7]`).
- The engine applies no alternative. It reports each alternative's operations as wire values, and
  the host applies exactly the operations a person accepted, as one batch (`[RULES-6.1.1]`).
- An accepted alternative is not chained into a second alternative. Applying it is one evaluation of
  the new record, and whatever that evaluation decides is reported as it is.
- Declining a change set writes nothing.

So a configurator's story is always the same. A person chooses, the engine states what the choice
costs and what it refuses, and the host asks before anything moves.

## An option that is only sometimes available

A declared option may state four members. `availableWhen` is the condition itself; the other three
say what a reader is told when it refuses a code, and what they may do instead.

| Member                  | What it declares                                                        |
| ----------------------- | ----------------------------------------------------------------------- |
| `availableWhen`         | The Expr v1 boolean under which this code may be chosen                 |
| `unavailableMessageKey` | The sentence a reader sees beside a code that may not be chosen         |
| `unavailableParams`     | Expressions binding that sentence's arguments                           |
| `suggests`              | The alternatives offered while the code the record holds is unavailable |

The laptop's memory field declares three codes, and the largest one asks for the 40 core processor:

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

The condition is a boolean read in the scope of the field that declares it, through the same reader a
rule on that field uses. It names fields the way a rule does, and the compiler refuses an undeclared
field, a non-boolean expression and an unresolved message key. It is also refused on a field whose
domain comes from `optionSource` (`[RULES-7.1.3]`).

Availability has three states, and the difference between the second and the third is the point:

| State        | When                                          | What a reader sees                                  |
| ------------ | --------------------------------------------- | --------------------------------------------------- |
| available    | The condition decides `true`                  | The code may be chosen                              |
| unavailable  | The condition decides `false`                 | The code, the declared reason, and any alternatives |
| undetermined | The condition decides `UNKNOWN` or `DEFERRED` | The code with its cause; never offered as available |

An undetermined option is never silently blocked and never quietly allowed. The answer is held on
the form snapshot rather than in the sealed report, because it states what a control may offer now,
while the report carries the decisions the record was judged by (`[RULES-7.1.2]`). A field's answer
travels on `FieldProps.unavailableOptions`, one entry per refused or undecided code, each with its
`state`, its `messageKey` and `params` where the declaration stated them, and its `cause` when it is
undetermined. `@azx-pbc/axiom-web` paints supported choice fields as a choice list whose refused
entries stay focusable and state their reason; a host with its own control reads the same list.

When the record holds a code that decided unavailable, readiness states a blocker of kind
`unavailableOption` naming the field, the row when there is one, the code and the reason. The
blocker is a decided local failure, so the verdict is `BLOCKED` and never `UNDETERMINED` on that
count. A held code whose answer is undetermined is an open question instead: it appears in
`undeterminedChecks` with its field, row, code and cause. A code the domain no longer offers at all
stays `invalidOption`, which is how a host tells "this record may not hold your code" from "we no
longer offer that code".

## An alternative offered beside a failure

A `validate` rule may state `suggests`: an ordered list of alternatives a host may offer when the
rule decides `FAIL`. Each has a `labelKey` and at least one operation, and each operation names a
binding the document declares:

| Operation   | What it writes                                                                |
| ----------- | ----------------------------------------------------------------------------- |
| `value`     | The binding, set to the evaluated result of an expression                     |
| `null`      | The binding, set to JSON null                                                 |
| `remove`    | The binding, with its value removed so the value is absent                    |
| `append`    | One row of the named array, from a row template whose members are expressions |
| `removeRow` | One row of the named array, by a literal key or by the symbolic `current`     |

The laptop's shipping field has three codes, two of which cannot serve Hawaii or Alaska. The
declaration states that, and a block rule states the same condition for the record that already
holds one of them:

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

`not (f_state in ["HI", "AK"])` is deliberate. Membership reads a decided value, so a cleared state
answers `UNKNOWN` rather than "not Hawaii and not Alaska": a destination nobody chose must not make
both carriers available. The rule reads `absent` and `null` first, so an empty control is left to the
field's `required` rule instead of being reported as a carrier that does not serve it.

Alternatives are evaluated only when the rule decides `FAIL`, against the record as it is, and only
for the code the record holds on an option (`[RULES-6.1.3]`, `[RULES-7.1.4]`). Evaluation produces
concrete wire values, so a report carries data a host applies rather than source text. The rule
blocker readiness states for the same failure carries the same alternatives, so the report and the
readiness view cannot offer two different ways to clear one failure. An option suggestion is not a
rule result: it travels on the `unavailableOption` blocker, and that is the whole of its contract.

The compiler refuses these, each naming the member, the cause and the repair: a target the document
does not declare; a value expression whose type does not match the target's declaration; a target a
`compute` or `defaultCompute` writer owns; a target that is a `signature_ref`; two operations of one
alternative writing one binding; an `append` whose row template omits the array's declared natural
key; a `removeRow` on an assigned array whose key is not `current`; a `current` reference outside an
item-scoped rule; an empty list; and `suggests` on any kind other than `validate`.

## The laptop, one decision at a time

The document declares seven input fields, five computed ones and one host-loaded domain. The parts
are `f_chassis`, `f_cpu`, `f_ram` and `f_storage`; `f_state` and `f_zip` describe delivery and
`f_shipping` chooses how. `f_subtotal`, `f_shipping_cost`, `f_tax_rate`, `f_tax` and `f_total` are
`compute` writers, so every price the page shows is a derived fact the report states rather than
arithmetic a control performed.

### A priced option is a derived field

An option carries a label and, when it needs one, an availability condition. It carries no price. A
configurator prices a choice by writing a rule against the code, which keeps the document's money
one declaration and lets the delta show what the choice moved:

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

The value is computed from the held code even when that code is unavailable. Holding expedited in
Hawaii retains `expedited` and still prices it at 25.00, so a reader who is told what is wrong with
their choice can also see what it would have cost.

### The tax rate comes from the ZIP code

`f_tax_rate` is a declared `decimal` field with a compute rule, so the report states the rate the
table actually resolved instead of burying it inside the tax:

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

The table is a client-tier `data` dataset, pinned in the document by id and version and supplied at
compile time. Its key is the first three digits of the ZIP, and its output is one decimal. The tax is
charged on the subtotal alone, and the total is the sum of the three parts:

```json
{ "expr": "money_from_minor(round(money_minor(f_subtotal) * f_tax_rate, 2), \"USD\", 2, \"half_up\")" }
{ "expr": "f_subtotal + f_shipping_cost + f_tax" }
```

The rates here are illustrative and keyed by a prefix, which the document's own heading says. The
record date is part of the lookup, so a table version with an effective window answers for the date
the record is evaluated at, and a rate never resolves from a table version whose window had not
started.

The block below is a smaller document: it keeps the rate, the tax and the total, drops the parts and
the shipping cost, and carries the table inline. It compiles and evaluates a California record, so
the numbers are the runtime's rather than this page's:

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

These are different answers, and a total must never confuse them. A row whose rate is `"0"` resolved,
so the tax is zero and nothing blocks. A ZIP with no row resolves no rate at all, so the tax and the
total are absent from the submission, and the rule that asks about the table decides `FAIL`.

The other two answers are sealed beside the document, and the corpus gates execute them. The Oregon
vector resolves the `972` row to rate `"0"`, tax `0` and total `144800`, and it passes: the row
resolved, and zero is a rate. The unknown-ZIP vector holds `10001` and fails `r_zip_in_table`, with
the rate, the tax and the total undecided rather than zero, so a record whose table has no row is
never read as a zero-tax record.

The rule reads `present(f_tax_rate)` rather than the tax, so its question depends on the ZIP alone.
Testing the tax would make a half-completed record blame its ZIP code for a missing processor, and
the guards in front of it do two more jobs: `empty(f_zip)` leaves a cleared control to `required`,
and `absent(f_zip)` is `false` for a redacted or masked path, so a withheld ZIP stays undecided
instead of passing a check the device was never given the answer for.

### The availability matrix

The shipping options are the same condition on two codes and none on the third, and the answers a
reader meets are these:

| Record                                  | `standard`                    | `expedited`                   | `pickup`  | Readiness                                                                                                              |
| --------------------------------------- | ----------------------------- | ----------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------- |
| No state chosen, no method held         | undetermined, cause `unknown` | undetermined, cause `unknown` | available | The `required` state and shipping choices decide `BLOCKED`; the undecided methods add no availability blocker          |
| No state chosen, a method held          | undetermined                  | undetermined                  | available | The `required` state decides `BLOCKED`; the held code and the shipping rule are undetermined checks                    |
| A mainland state                        | available                     | available                     | available | Nothing about delivery blocks                                                                                          |
| Hawaii or Alaska, no method held        | unavailable with the reason   | unavailable with the reason   | available | `BLOCKED` on the `required` shipping choice; the shipping rule passes and the unheld codes add no availability blocker |
| Hawaii or Alaska, a carrier method held | unavailable                   | unavailable                   | available | `BLOCKED` on `unavailableOption`, and on the rule while the carrier stays held                                         |
| Hawaii or Alaska, `pickup` held         | unavailable with the reason   | unavailable with the reason   | available | The rule passes and the unavailability blocks nothing                                                                  |

The mid-checkout case starts on the mainland row and lands on the Hawaii row that holds a carrier. A
mainland order takes a carrier, the state changes to Hawaii, and the choice the reader already made
is still there: the record keeps `standard`, the field's answer says it may not be used and why,
readiness states the blocker with the pickup alternative, and a host that stages writes reports that
new blocker in the delta. Choosing pickup then clears both the unavailability and the shipping rule
in one committed change, and the shipping cost recomputes in the same evaluation.

## What access does to an alternative

The access answer filters alternatives at report assembly, because an alternative is data about
values a reader may not see (`[RULES-6.1.3]`).

- An alternative whose operation targets a `hidden`, `masked` or `redacted` binding is omitted whole.
  A disabled stub would still be an answer about a value across the access boundary.
- An alternative whose value expression reads a withheld value is omitted for the same reason, so no
  value the device may not read travels in an operation.
- An alternative whose target is visibly `read_only` stays, with `disabledReason: "read_only"`. A
  reader learns that the alternative exists, and the write guard remains authoritative at apply.
- No withheld value appears in a label, a param or an operation.

Availability is evaluated on the same access-safe reader the rules use, so a withheld field makes the
condition undetermined rather than false, and a reader is never told a code is unavailable because
the device was not allowed to look.

## Server-tier rules

A `validate` rule with `evaluateOn: "server"` reports `DEFERRED` on a device. That is a handoff, not
a failure: it evaluates no alternative, it does not block a client submission, and readiness states
it as a deferred check. Availability is a client fact read from the snapshot, so a control always has
an answer about what it may offer, while the rules the server owns stay the server's. A server-tier
rule's alternatives do not travel in the client stub, because the device cannot decide the failure
that would offer them.

## Host-loaded options

A field whose domain comes from `optionSource` takes its codes from outside its own declaration: a
host loader, or another field. The compiler refuses `availableWhen` and `suggests` on either, because
availability is a declaration about codes the document declares and a dynamically sourced code has
none to evaluate (`[RULES-7.1.3]`). A domain taken from another field inherits no availability
answer of its own; the codes it offers are the values in that field's delivered recorded array.

A host loader's page answers availability itself: an item may state `available: false` with
`unavailableMessageKey` and optional `unavailableParams`, and the engine takes that answer as given
(`[RULES-7.1.5]`). It evaluates no declaration for a code it does not know, and the merged answer
reaches `unavailableOptions` and the `unavailableOption` blocker exactly as a declared one does. A
page's availability is never re-decided client-side, and a page item that states no reason produces a
blocker with no `messageKey` so the host writes the sentence.

Three limits belong to this cut and are deliberate:

- No `optionSource` field declares `availableWhen` or `suggests`; the refusal names the member, the
  cause and the repair.
- A host page's items carry no `suggests`. An alternative is a change set the document authored, and
  a host-supplied one would be a second place change sets are written.
- A `money`, `media_ref` or `timeslot` item has no code spelling, so its `available: false` appears
  in no `unavailableOptions` entry and produces no blocker.

## Hosting the confirmation

A form becomes a configurator when the host asks before it writes. `FormProvider` takes
`onWriteProposed`; with it present every user write is previewed, a write whose change set adds a
blocker carrying alternatives is staged instead of committed, and the callback receives the change
set. A write that adds no such blocker commits immediately, exactly as it does when the prop is
absent, so an ordinary keystroke in the same form is untouched.

```typescript
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { FormProvider, renderValueText, useForm, useFormState, useWizard } from '@azx-pbc/axiom-react';
import type { OptionLoader, RenderTranslate, ValueDisplay, WriteProposal } from '@azx-pbc/axiom-react';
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
        <Confirmation
          proposal={stage.proposal}
          display={props.display}
          wording={props.wording}
        />
      )}
    </FormProvider>
  );
}

/** The host owns wizard movement; the renderer paints only the step the cursor selects. */
function WizardActions(props: {
  readonly previous: string;
  readonly next: string;
}): ReactElement {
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
        disabled={position < 0 || position >= wizard.visibleStepIds.length - 1 || !wizard.canAdvance}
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
    return refusalCode === undefined ? null : <p role="alert">{props.wording.refused(refusalCode)}</p>;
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
      <p>
        {props.wording.changes(delta.addedBlockers.length, delta.clearedBlockers.length)}
      </p>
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

A host that would rather offer an alternative than accept an unavailable code derives that change set
itself. `propose` is the same preview the interceptor performs, and `toEngineOperations` is the runtime's
one projection of a reported alternative onto the engine's operations, so the host never re-implements
the mapping:

```typescript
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

Pass the staged write that offered the alternative as `from`. The merge keeps the reader's chosen
code while replacing any binding the alternative decides. The callback shows the derived proposal
without committing it. When the reader accepts that proposal, construct a `WriteProposal` carrying
the derived proposal's `outcome`, `operations`, `candidate` and `addedBlockers`, `delta` kept as a getter over
`proposal.delta`, and `sequence` and `binding` taken from `from`; then call `applyProposal` with it.
Keeping `delta` a getter is part of the contract: `[ENGINE-8.2.1]` builds the delta, sealing both
reports, on the first read of that member, so spreading the proposal charges a host that confirmed
from `addedBlockers` alone for a member it never showed. Carrying the staged
sequence and binding lets that one apply retire the original pending write and commit the combined
candidate with one publish; a separate discard would publish before the commit. Declining the
derived proposal needs no engine call, so the original staged write remains pending for its own
answer.

The delta is what makes the confirmation honest, because every member is a fact read from the two
derived states rather than a second evaluation:

| Member                | What it states                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseReportHash`      | The sealed report the committed state decided                                                                                                                                                                                                                                                                                                                                                                                                  |
| `candidateReportHash` | The sealed report the change set would decide                                                                                                                                                                                                                                                                                                                                                                                                  |
| `addedBlockers`       | Blockers the candidate states that committed state does not                                                                                                                                                                                                                                                                                                                                                                                    |
| `clearedBlockers`     | Blockers committed state states that the candidate does not                                                                                                                                                                                                                                                                                                                                                                                    |
| `changedComputations` | Every moved computed value; `withheld` replaces both sides when either is withheld                                                                                                                                                                                                                                                                                                                                                             |
| `pendingChecks`       | A candidate `DEFERRED` or `UNKNOWN` status committed state did not already state                                                                                                                                                                                                                                                                                                                                                               |
| `overwrittenValues`   | Every value, `null` or `remove` target whose committed value the change set replaces                                                                                                                                                                                                                                                                                                                                                           |
| `structuralChanges`   | Every row the change set appends (`append`) or removes (`removeRow`), with the key the array addresses it by. Per `[ENGINE-8.2.1]`, `insert` is excluded from `structuralChanges` in v1 (and `move` only reorders rows); a host that must inspect inserted or moved rows reads the proposal's `operations` array directly (`kind: 'insert'` carries `fieldId`, `index` and `value`; `kind: 'move'` carries `fieldId`, `rowKey` and `toIndex`). |
| `staleDomains`        | Every host option source whose `dependsOn` names a written field                                                                                                                                                                                                                                                                                                                                                                               |

The comparison rests on blocker identity, and the held code is part of it (`[ENGINE-8.2.2]`):
replacing unavailable code A with unavailable code B on one binding is one cleared blocker and one
added blocker, even when the reason is identical or absent. A failure that survives the change set is
neither added nor cleared, and a new blocker the change set does not clear is reported in
`addedBlockers` rather than hidden.

One proposal is pending at a time. A newer qualifying write replaces the staged one and the older is
then refused with `PROPOSAL_SUPERSEDED`, which is the store's own code; `STALE_BASIS` keeps meaning
what the engine says it means. `useFormState().pendingProposal` is a value-free projection of the
wait, so a bar can say "awaiting confirmation" without holding the change set, and
`discardProposal` clears it.

## Declining

Declining is the whole point of asking, so it is worth stating exactly: `discardProposal` commits
nothing to the engine, records no dirty or touched mark, and leaves the draft, the autosave and the
offline queue as they were. The store publishes, so a control that showed the declined write in its
own state paints the committed value again. Nothing about the record changes, including the value the
reader was told they may not use.

## Where to go next

- [`fields-and-controls.md`](./fields-and-controls.md): which control a primitive admits.
- [`rules-and-validation.md`](./rules-and-validation.md): every rule kind, scope and severity.
- [`../integration/host-a-form.md`](../integration/host-a-form.md): the bindings, the blocker
  vocabulary and the renderer.
- [`spec/corpus/business-process/laptop/`](../../spec/corpus/business-process/laptop/): the
  committed document, artifact, table and reports behind this page.
- [`spec/semantics/rules-v1.md`](../../spec/semantics/rules-v1.md) §6 and §7: the normative clauses
  for alternatives and availability.
- [`spec/semantics/engine-v1.md`](../../spec/semantics/engine-v1.md) §8: the candidate, the delta
  and the commit.
