# Getting started: from an empty file to a published form

## If you think in spreadsheets, start here

Axiom describes one form as one document. If your working picture is a spreadsheet, you already know
most of the model — the rest of this page is that table, worked through.

| What you call it                                                              | What the document calls it                             | Where it sits                                                         |
| ----------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| the form                                                                      | the document, named by `schemaId` and `schemaVersion`  | one JSON or YAML file                                                 |
| a column                                                                      | a field, named by `fieldId`                            | `fields[]`                                                            |
| what the column holds — text, whole number, amount, date, yes/no, a sub-table | the field's `primitive`                                | `primitive`                                                           |
| the box the person fills — a line, a large box, a dropdown, a tick box        | the field's `control`                                  | `control`                                                             |
| the column heading, and the note beside a cell                                | a message, one entry per language                      | `messages`                                                            |
| "this column is required"                                                     | `required: true`                                       | the field                                                             |
| "at least three characters", "no more than 1,000", "greater than zero"        | `minLength` / `maximum`, or a `validate` rule          | the field, or `rules[]`                                               |
| "show this only when …", "lock this after …"                                  | `visibleWhen`, or a `visible` / `enabled` rule         | the field, or `rules[]`                                               |
| a lookup sheet the form reads (a VLOOKUP target)                              | a table, in its own document, pinned by id and version | `datasets[]`                                                          |
| one filled-in row                                                             | a record — never part of the document                  | what the host sends to evaluate                                       |
| a sample row that should be rejected                                          | a test case — the values, and the outcome expected     | a declaration's `<member>TestCases`, a rule's `testCases`, or a suite |
| "it is ready to go live"                                                      | `ready: true` in a publish report                      | `axiom-cli test`                                                      |

Three sentences cover the whole job. You write one document; `axiom-cli compile` turns it into an
artifact the application ships; `axiom-cli test` proves each rule has been seen both ways before you
call the form published. You write no JavaScript, and none of it needs a server.

Underneath, Axiom is a data contract plus an engine: the document is written as restricted JSON or,
when a person maintains it, as YAML with comments, the compiler turns it into an artifact, and a host
evaluates and renders that artifact. Nothing in the artifact needs a locale database, a clock or a
network.

Every document this page links to is under [`examples/schemas/`](../../examples/schemas/) and is
compiled by `examples/schemas/examples.test.ts`, so an example cannot drift into something the
compiler refuses — and the smallest one is compared byte for byte with the block below. The rung-1
document is written out in full here because it is the one the publish commands below run on.

## What you need

Node 24 or newer runs the packages. This repository pins Node `26.13.1` and pnpm `12.22.0` for
its own build, so use those when you run the gates below, and one checkout of the repository:

```sh
pnpm install
pnpm typecheck                  # builds the packages once, on a clean checkout
pnpm exec axiom-cli --help      # the six commands, before you need them
```

`axiom-cli` is the binary `@azx-pbc/axiom-compiler` provides. Install that package in the project
that uses it and run its binary through the package manager — `pnpm exec axiom-cli`,
`npm exec axiom-cli`, `yarn axiom-cli` — so the copy the project resolved is the one that runs,
and a missing install fails instead of downloading anything. The compiler is **not on the public
registry yet** — `pnpm add @azx-pbc/axiom-compiler` answers `404` today — so every command on this
page is one that runs inside a checkout, where `pnpm install` links the binary.

Never run `npx axiom-cli`, and never run `npx axiom`. Neither name is a package this project
publishes: both are unscoped packages on the public registry, and `axiom-cli@0.1.24` — published
from an unrelated repository — installs a binary named `axiom`. `npx axiom-cli` would fetch and
execute that third-party code under a name that looks like this compiler's. Install the
scoped package and invoke `axiom-cli` through the package manager that installed it.

## The ladder

Start at the rung that matches what you are doing. Each rung adds members to the one before it; none
of them is a prerequisite for a later one, and a document that never adds `messages`, `locales` or
`datasets` gains no obligation from them.

| Rung | What it adds                                                     | Document                                                        |
| ---- | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| 0    | an id, a version and one field                                   | [`smallest.json`](../../examples/schemas/smallest.json)         |
| 1    | a title, a label and a rule message                              | [`minimal.json`](../../examples/schemas/minimal.json)           |
| 2    | a declared locale set, complete for every message, with a plural | [`multi-locale.json`](../../examples/schemas/multi-locale.json) |
| 3    | a reference table the rules read                                 | [`dataset.json`](../../examples/schemas/dataset.json)           |

### Rung 0 — the smallest document that compiles

```json
{
  "schemaId": "smallest",
  "schemaVersion": 1,
  "exprVersion": 1,
  "fields": [{ "fieldId": "f_note", "primitive": "string", "control": "text" }]
}
```

```sh
pnpm exec axiom-cli check examples/schemas/smallest.json
```

`check` reads the document, applies the closed metaschema and the language rules, and prints every
problem with the path it occurs at. It writes nothing; `compile` writes the artifact. The field
above states three things: `fieldId` is the column's name and the only name a rule uses;
`primitive` is what kind of value the column holds (`string`, `boolean`, `integer`, `decimal`,
`money`, `date`, `instant`, `time`, `duration`, `media_ref`, `signature_ref`, `timeslot`,
`quantity`, `address`, `coordinate`, or `record`/`array` for a sub-table); and `control` is the box
the person fills. A primitive that admits a control must declare one. A `string` field without a
`control` is refused, and the refusal lists the ten a string admits.

The same document can be written in YAML when a person maintains it:

```yaml
# Comments are the point: a schema can explain itself where it is written.
schemaId: smallest
schemaVersion: 1
exprVersion: 1
fields:
  - fieldId: f_note
    primitive: string
    control: text
```

YAML is for people, the artifact is JSON, and `axiom-cli compile --out` writes the same bytes from
either spelling. The format is the file extension — `.yaml`/`.yml` for YAML, everything else as
JSON — never the content, so a document cannot change meaning because a YAML parser happened to
accept it. (A JSON file renamed to `.yaml` compiles to the same bytes; a YAML file renamed to `.json`
is read as JSON and refused at line 1.)

`check` says the document compiles; it cannot show you the form it describes. To see that, serve
the draft:

```sh
pnpm preview examples/schemas/smallest.json
```

`pnpm preview` is a script in this repository ([`examples/preview`](../../examples/preview)), not
part of the compiler package, so it exists in a checkout and not in the project that installs the
compiler. It compiles one document, serves the form it renders on a loopback port with live
validation and the error summary, and prints the canonical report when you submit. It is a
development aid, not a host: every field is writable, nothing is saved, nobody is authenticated,
and it binds only the loopback interface.

While the record is blocked, the reference host does not offer **Submit**: a submission the
engine would refuse is not offered. The summary above the form lists every reason and each reason
links to its control, and the verdict chip moves focus to the first reason. The host sends
nothing until the verdict is `SUBMIT`; there is no submit-and-jump-to-the-first-invalid path
because there is no submit.

Three members are always required: `schemaId`, `schemaVersion` and `exprVersion`; a document also
needs `fields`. Everything else is a decision you make when you need it. A document with no rules
passes `axiom-cli test` having proved nothing (`0 cases`); evidence is demanded as soon as a rule
exists — including the rules a field declaration implies, which is what
[Publishing](./publishing.md) is about.

### Rung 1 — a title, a label and a rule message

Visible text is a message key, not inline text: `titleKey`, `labelKey`, `descriptionKey`,
`placeholderKey`, `textKey` and a rule's `messageKey` all resolve against `messages`. A key you
state with no entry is a compile error naming the key, so a form cannot ship with a label that
points at nothing. (A member you leave out is a different case: `required: true` with no
`requiredMessageKey` compiles a rule with no message, and the host writes that sentence — see
below.)

If you want literal text on a field today, that is the pattern: one key, one entry, one field. A
`label` member that compiles into a default-locale entry is an open product decision, not a supported
member.

The whole rung, as one file — a title, two columns with labels, one declared requirement, one rule
and the sample rows each rule's evidence needs:

```json
{
  "schemaId": "expense_claim",
  "schemaVersion": 1,
  "exprVersion": 1,
  "titleKey": "form.title",
  "messages": {
    "form.title": { "en": "Expense claim" },
    "field.amount.label": { "en": "Amount" },
    "field.note.label": { "en": "What was the money for?" },
    "validate.amount.required": { "en": "Enter the amount." },
    "validate.amount.positive": { "en": "Enter an amount greater than zero." },
    "validate.note.required": { "en": "Say what the money was for." }
  },
  "fields": [
    {
      "fieldId": "f_amount",
      "primitive": "decimal",
      "control": "decimal",
      "labelKey": "field.amount.label",
      "required": true,
      "requiredMessageKey": "validate.amount.required",
      "requiredTestCases": [
        { "caseId": "c_amount_missing", "values": { "f_amount": null }, "expected": "PASS" }
      ]
    },
    {
      "fieldId": "f_note",
      "primitive": "string",
      "control": "textarea",
      "labelKey": "field.note.label",
      "minLength": 1,
      "minLengthMessageKey": "validate.note.required",
      "minLengthTestCases": [
        { "caseId": "c_note_blank", "values": { "f_note": "" }, "expected": "FAIL" },
        { "caseId": "c_note_filled", "values": { "f_note": "Taxi" }, "expected": "PASS" }
      ]
    }
  ],
  "rules": [
    {
      "ruleId": "r_amount_positive",
      "kind": "validate",
      "scope": "field",
      "fieldId": "f_amount",
      "severity": "block",
      "evaluateOn": "client",
      "messageKey": "validate.amount.positive",
      "expr": "f_amount > 0",
      "testCases": [
        { "caseId": "c_zero", "values": { "f_amount": "0" }, "expected": "FAIL" },
        { "caseId": "c_ten", "values": { "f_amount": "10" }, "expected": "PASS" }
      ]
    }
  ]
}
```

Save it as `expense_claim.json` (`check` prints `valid (schemaId expense_claim, schemaVersion 1)`).
A hand-written `validate` rule states five members beyond its `ruleId`, `kind` and `expr`, and a
rule that omits one is refused: `scope` (`field` or `record`), the `fieldId` a `field`-scope rule
judges, `severity` (`block`, `warn` or `info`), `evaluateOn` (`client` or `server`) and `messageKey`,
the sentence the person sees. `testCases` is covered on [the publishing page](./publishing.md).

A rule's kind is not its question. `required` does not mean "the value must be present": a `required`
rule's expression states whether the field is required _now_, and it fires when that expression is
`true` (a `visible` or `enabled` rule reads the same way). A value that must always be there is the
field's `required: true` declaration, which compiles to the `required` rule you would write by hand —
named `r_<fieldId>_required`, and carrying no `messageKey` unless you also state
`requiredMessageKey`. A value with a minimum length is `minLength: 1`, which needs its
`minLengthMessageKey` beside it (a `minLength` without one is refused), and a value that must be
non-empty is `minLength: 1` too, the declaration that states "at least one character".
`empty(f_note)` is `true` for `""` and for an empty list, so it tests whether the value has content
rather than requesting a minimum. A
`requiredWhen` must name a condition: an empty or blank one is refused (`SCHEMA_INVALID`) because it
would compile to a rule that is never the requirement you meant; write `f_service == "premium"`, or
use `required: true` when the field is always required. The rule a declaration compiles carries its
evidence in the sibling `<member>TestCases` (`requiredTestCases`, `minLengthTestCases`, …), so a
bound and the sample rows that prove it live together; the
[publish section](#publish-the-gate-that-says-ready) runs the gate over them.

A declared count, byte limit or `rowsFrom` mismatch is a readiness blocker, not a rule result: it
moves `evaluateReadiness()` and `submissionVerdict()`, never `report.status`. `report.status` is the
rules fold and is never readiness: a declared count, a media constraint or a hidden section can leave
it `PASS` while `evaluateReadiness()` answers `BLOCKED`; gate on that answer, never on `status`.

Three names begin with "min", and they are not interchangeable:

| Name                    | What it is             | In one sentence                                                                   |
| ----------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| `minItems` / `maxItems` | a field declaration    | How many entries the list is allowed to hold.                                     |
| `minimum` / `maximum`   | a field declaration    | The smallest and largest value the field is allowed to hold.                      |
| `min(...)` / `max(...)` | an expression built-in | The aggregate an expression calls to get the smallest or largest value in a list. |

### Rung 2 — more than one locale

Declaring `locales` is a commitment, and the document keeps it:

```json
{ "locales": ["en", "es", "pt", "fr"], "defaultLocale": "en" }
```

Every message then states **exactly** those locales. A missing entry, an undeclared locale and a
`defaultLocale` outside the set are compile errors naming the key and the locale. Adding the two
members to a document that already has messages therefore fails until every message is complete: the
refusal names the message and the locales it is missing, which is the point of declaring them.
Locales are written in canonical BCP-47 form (`pt-BR`, `es-419`, `zh-Hant`); a non-canonical spelling
is refused with the canonical one named, so catalogue keys and the declared set compare as exact
strings.

Without `locales`, a document is single-locale: every message states one locale, and a catalogue
whose entries together name several is refused rather than left for a renderer to guess a default.

Plural text is resolved from CLDR data the runtime carries, so `{count, plural, one {# item} other
{# items}}` renders the same bytes on Node, in a browser and on a device, whatever the host's ICU
version. Plural branches are validated against the categories the declared locales can actually
select (`two` is refused where no declared locale selects it, and the refusal lists the categories
they do select). A message that interpolates a parameter states where the value comes from: the rule
that carries it binds every placeholder in `params`, as
[`multi-locale.json`](../../examples/schemas/multi-locale.json) does with
`"params": { "count": "f_count" }`. A plural message on a rule that binds nothing is refused at the
rule's `messageKey`, naming the parameter.

### Rung 3 — a reference table

A table is a separate document with its own version, compiled to a declaration (with no `--out`, the
declaration is printed to standard output):

```sh
pnpm exec axiom-cli compile-dataset examples/schemas/categories.set.json
```

The schema pins it in its own `datasets` member, by id and version:
`"datasets": [{ "tableId": "t_categories", "tableVersion": 1 }]`. A store serving any other version
of that table is refused rather than answering from data the artifact was never checked with.
`lookup(t_categories, [f_category])` returns the matching rows; a rule decides what an empty result
means.

A schema that reads a table also needs the table's compiled declaration at compile time, on every
command — the pin alone is not enough:

```sh
pnpm exec axiom-cli check examples/schemas/dataset.json --dataset examples/schemas/categories.set.json
pnpm exec axiom-cli compile examples/schemas/dataset.json --dataset examples/schemas/categories.set.json --out dataset.artifact.json
pnpm exec axiom-cli test examples/schemas/dataset.json --dataset examples/schemas/categories.set.json
```

Omit `--dataset` and the refusal names both the document member that pins the table and the
flag that supplies it:

```
$: DATASET_DECLARATION_MISSING: this expression reads table `t_categories`, which the document's `datasets` member pins but no compiled declaration describes; pass that declaration with `--dataset <file>` on `check`, `compile` or `test`, or `options.datasets` to `compile()`
```

`--dataset` is the command-line spelling of `options.datasets`.

## Publish: the gate that says ready

`compile` answers "is this a well-formed form". `test` answers "has every rule been seen firing, and
not firing". The rung-1 document answers the second question from the cases it carries:

```sh
pnpm exec axiom-cli test expense_claim.json
```

```
expense_claim.json: 5 cases, 5 passed, 0 failed
```

Five cases: the two embedded in `r_amount_positive`, the one `required: true` carries in
`requiredTestCases`, and the two `minLength: 1` carries in `minLengthTestCases`. `test` exits `0`
and, with `--out`, writes the report.

Each field declaration compiles to a rule with a deterministic name — `required: true` becomes
`r_f_amount_required`, `minLength: 1` becomes `r_f_note_min_length`, and the pattern is
`r_<fieldId>_` plus the declaration: `required`, `visible`, `minimum`, `maximum`, `min_length`,
`max_length`. `requiredWhen` states the same `r_<fieldId>_required` as `required: true`.

The cases for such a rule sit beside the member that produces it, in `<member>TestCases`:
`requiredTestCases`, `visibleWhenTestCases`, `minimumTestCases`, `maximumTestCases`,
`minLengthTestCases`, `maxLengthTestCases`. The compiler copies the list onto the synthesized rule
as that rule's own `testCases`, so you write the bound and its samples together and never type the
id. A declaration whose evidence is missing a branch is refused naming the field and the member:

```
expense_claim.json: $.fields[1].minLengthTestCases: not ready to publish: field `f_note` declares `minLength`, which compiles to rule `r_f_note_min_length`, and that rule has no embedded vector and no scenario assertion; requires one firing and one non-firing case to publish (a validate rule fires FAIL) — write it in `minLengthTestCases` beside `minLength`
```

`minItems` and `maxItems` are the exception: they state a decided fact about the list rather than a
rule (`MODEL-2.1.17`), so they carry no evidence member. `minItems: 1` on the note's list would
block a form with no rows without a case ever running.

A **suite** is still the shape for evidence about whole records — several rules and a screen
asserted on one sample row — and the gate unions it with the declared cases:

```json
{
  "suiteVersion": 1,
  "description": "The two rules the field declarations compile, on whole records.",
  "scenarios": [
    {
      "scenarioId": "s_always_required",
      "given": { "values": {} },
      "expect": { "rules": [{ "ruleId": "r_f_amount_required", "outcome": "PASS" }] }
    },
    {
      "scenarioId": "s_blank_note",
      "given": { "values": { "f_note": "" } },
      "expect": { "rules": [{ "ruleId": "r_f_note_min_length", "outcome": "FAIL" }] }
    },
    {
      "scenarioId": "s_filled_note",
      "given": { "values": { "f_note": "Taxi to the site" } },
      "expect": { "rules": [{ "ruleId": "r_f_note_min_length", "outcome": "PASS" }] }
    }
  ]
}
```

Save it beside the document as `expense_claim.suite.json` and run the gate that writes the report:

```sh
pnpm exec axiom-cli test expense_claim.json --suite expense_claim.suite.json --out expense_claim.report.json
```

```
expense_claim.suite.json: 3 assertions, 3 passed, 0 failed (suite passed)
expense_claim.json: 5 cases, 5 passed, 0 failed
wrote expense_claim.report.json
```

The report is one line of canonical JSON. The member that answers the question is `ready`:

```
{ "behaviorHash": "a703705b…", "coverage": [ … ], "ready": true }
```

A rule you hand-write carries its own cases in `testCases`; a rule a declaration compiles carries
the cases beside the declaration. Either way one file can publish the form, and a suite is additive
rather than required: `r_amount_positive` publishes from the rung document alone, and so do the two
rules its declarations compiled. A suite supplies the same branches for the rules it asserts, and a
branch covered twice is still one branch — the gate counts evidence, not sources. Two files leave
your hand — the artifact from `compile`, the report from `test` — and a report whose `ready` member
is `true` is the release gate. The report is an unauthenticated proposal: it records what one run
decided, and the server re-derives the answer over the artifact it will serve
([`publishing.md` §5](./publishing.md#5-what-the-server-re-derives)).

## From artifact to screen

`axiom-cli compile` emits the artifact; a host ships that and never the compiler. If you are the
author rather than the integrator, the artifact and the report are what you hand over — the rest of
this page is what the developer does with them. Rendering one message is one call:

```ts
import { formatMessage } from '@azx-pbc/axiom-runtime/messages';

const entry = artifact.messages?.['field.note']?.['en'];
// A compiled artifact's entry is a `CompiledMessage`; the catalogue type also admits authored
// source text, which a runtime never parses.
const text = entry === undefined || typeof entry === 'string' ? 'field.note' : formatMessage(entry);
```

`formatMessage(entry)` without a locale uses the locale the compiler recorded on the entry, so a
renderer cannot pair `pt` text with the host's `pt-PT` rules. A locale passed beside a different
recorded one is refused rather than preferred, because `pt` and `pt-PT` select different plural
branches and choosing the argument would render one catalogue's text through another's grammar.
Parameters are canonical scalars (text, an integer or an exact decimal). A value the engine cannot
render without `Intl` — a money amount or a timeslot object — is refused; a date or instant travels
as its canonical text and is rendered **as written**, because the engine will not pass wire spelling
off as display prose. A host that wants a currency symbol or a spelled date formats that argument
itself (the bindings' `useFormatMessage` display port does exactly that).

The two client examples (`examples/web`, `examples/mobile-rn-expo`) ship compiler-produced artifacts
and a `messageText` that renders them; each example's test asserts its committed artifact equals what
`compile()` emits.

## Before you deploy

The document decides what the form _asks_. The API decides what the user _may see and change_ — in
spreadsheet terms, the document is the sheet and its checks, and the API is who may open the sheet
and which cells they may edit. That split is not optional: the client is untrusted code, so an
overlay only keeps the controls and the rules consistent with a decision the server made. Redact or
omit a value on read before it reaches the device, and validate and authorise every write on the
server — a client `reportHash`, `accessVersion`, projection or gate verdict is a proposal the server
re-derives, never evidence (`[ACCESS-7.1.1]`–`[ACCESS-7.1.6]`).

## Where to read next

- [`docs/authoring/README.md`](./README.md) — every authoring page, and when to read it.
- [`docs/authoring/fields-and-controls.md`](./fields-and-controls.md) — which control a field kind
  admits, and which kinds have no control yet.
- [`docs/authoring/layout.md`](./layout.md) — sections, steps, headings, callouts and summary cards.
- [`docs/authoring/arrays-and-row-keys.md`](./arrays-and-row-keys.md) — row identity and business
  uniqueness.
- `pnpm exec axiom-cli --help` — the six commands and every option, including `diff` (what a change
  would alter) and `explain-deps` (what each rule reads).
- [`docs/authoring/publishing.md`](./publishing.md) — the evidence a rule needs, scenario suites, the
  report a release keeps, and what the server re-derives.
- [`spec/semantics/model-v1.md`](../../spec/semantics/model-v1.md) — the normative model contract.
- [`docs/expr/guide.md`](../expr/guide.md) — the expression language, by task.
- [`docs/adr/`](../adr/) — why the engine is built the way it is.
