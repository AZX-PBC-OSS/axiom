# Layout

Layout is presentation only. It never appears in `values`, never takes part in rule evaluation, and
never changes `behaviorHash` or `reportHash`, so moving a field cannot change a decision. Layout
controls what the page shows and where.

The grammar is closed and has exactly ten node kinds. A document that declares none still compiles: a
host may paint the fields itself.

## The ten kinds

| `kind`         | What it is for                                             | Members that matter                                    |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| `section`      | A titled band that groups fields and chrome                | `titleKey`, `columns`, `collapsible`, `children`       |
| `group`        | A grouping like a section, whose title is optional         | `titleKey?`, `columns`, `children`                     |
| `wizard`       | The flow; holds `step` nodes and nothing else              | `children`                                             |
| `step`         | One page of the flow                                       | `stepId`, `titleKey`, `gateId?`, `columns`, `children` |
| `field`        | Places one declared field                                  | `fieldId`, `colSpan`                                   |
| `heading`      | A title with optional supporting text                      | `titleKey`, `textKey?`                                 |
| `callout`      | A short note that stands out from the form                 | `textKey`, `titleKey?`, `tone`                         |
| `divider`      | A horizontal rule between blocks                           | —                                                      |
| `sop_block`    | Standing instruction text, such as a procedure             | `titleKey`, `textKey?`                                 |
| `summary_card` | A read-only recap: calculated readouts and declared fields | `titleKey`, `readouts`, `fields`                       |

A `section`, `step`, `heading`, `sop_block` and `summary_card` require `titleKey`; a `callout`
requires `textKey`; a `divider` requires nothing but its `kind`. Every key resolves against
`messages` like any other, so an untranslated label is a compile error naming the key.

## What may hold what

- A `section` or a `group` holds fields and chrome — never a `wizard` or a `step`.
- A `wizard` holds only `step` nodes and is declared at the top level, at most once per document.
- A `step` is only a direct child of a `wizard`. Its `stepId` is unique across the document.
- A `field` is a leaf and places a declared field. An interactive field appears at most once in the
  whole layout.
- A `heading`, `callout`, `divider`, `sop_block` and `summary_card` are leaves; none admits
  `children`.
- `colSpan` must fit its parent's `columns`. `columns` is `1..4` and defaults to `1`; the top level
  lays out one column.

Each of these is a `LAYOUT_STRUCTURE` compile diagnostic reported at the node, not a runtime surprise.

## Showing chrome only sometimes

`visibleWhen` is permitted on a `section`, a `callout`, a `sop_block`, a `summary_card`, and on an
instruction-only `step` (one that places no interactive field and carries no `gateId`). It is
refused on a `group`, a `wizard`, a `field`, a `heading`, a `divider`, and on a data- or
gate-bearing step, because layout conditions cannot hide an individual interactive control or a
gate that the host evaluates.

A conditional section is the usual way to show a group of fields together:

```json
{
  "kind": "section",
  "titleKey": "layout.premium",
  "visibleWhen": "f_service == \"premium\"",
  "children": [{ "kind": "field", "fieldId": "f_notes" }]
}
```

Only a decided `false` hides. `UNKNOWN`, `DEFERRED` and an evaluation error leave the section
visible, so a presentation condition can never make data disappear. The predicate runs in a
presentation-only channel: it appends nothing to `report.access`, `report.lookups` or
`report.diagnostics`.

A hidden section's fields are not painted and **do not block readiness**: a control the page does
not show is not one a respondent can repair, so their missing-required, validation and declared-fact
blockers leave the verdict. Their values still evaluate, still project into the submission under the
field's own `onHide` policy and still appear in the report. The same is true of a field a `visible`
rule hides; a conditional section is the presentation spelling of the same rule.

If the fields must also leave the submission, declare `visibleWhen` on a `record` container with
`onHide: "exclude"` (a data-visibility rule), or put one `visible` rule on fields whose effective
policy is `onHide: "exclude"`. A section predicate is presentation, never a submission policy.

## Collapsing a container

A `section` or `group` may declare `collapsible: true` and `defaultExpanded` (default `true`).
That is data: the artifact states that the container can close and where it starts. The expanded
state belongs to the host, because it is interaction rather than a decision the record carries.
The reference adapter keeps it in local component state, toggles `aria-expanded` on the button,
and keeps the body mounted with `hidden` so a control inside does not lose focus history.

A closed container is not a hidden one. Its fields still evaluate, still project into the
submission and still carry failures; the adapter reads the failure count from the container's
layout slice so the toggle can say how many failures it hides. `hideWhenEmpty` is different: a
section or record that declares it is collapsed from the presentation channel when it places no
present value, so the chrome disappears rather than waiting for a click.

```json
{
  "kind": "section",
  "titleKey": "layout.contact",
  "columns": 2,
  "collapsible": true,
  "defaultExpanded": false,
  "children": [{ "kind": "field", "fieldId": "f_name" }, { "kind": "field", "fieldId": "f_phone" }]
}
```

A collapsed section that contains a failure the author has not visited is a real state. Do not
drop the failure from the summary because the container is closed; the summary is how a person
reaches it.

## Responsive behaviour

The authored `columns` count is data, not a breakpoint. It states how many columns the content is
laid out in; a renderer decides how that adapts to a viewport.

The `@azx-pbc/axiom-web` renderer emits the column count as an inline `grid-template-columns` style
and ships one responsive breakpoint in its default stylesheet: below `34rem`, every `.ax-grid`
collapses to one column; above `34rem`, a two-column section stays two columns. The stylesheet also
writes spacing and alignment in logical CSS properties, so right-to-left pages mirror without a
second sheet. That breakpoint belongs to `@azx-pbc/axiom-web`'s stylesheet policy, not the schema
contract: a host with its own stylesheet or custom renderer chooses its own breakpoints, and a host
that imports no stylesheet keeps the layout nodes as data and renders them directly.

The native adapter has no CSS. It lays children out with flexbox: a wrapping row, where each
child's width is a percentage derived from the same `columns` count and `colSpan`. A narrow device
gets narrower cells rather than a different authored layout; a host that reflows the column count
at a device width owns that decision.

What the library guarantees is narrower and more useful: the node kinds, their containment, the
column span validity and the visibility fold are the same on every renderer. A responsive rule
that changes only the paint cannot change what the form decides.

## Readouts and summary cards

A `summary_card` shows two kinds of value:

- `readouts` — a list of `{ labelKey, value }`, where `value` is an expression computed for display.
- `fields` — identifiers of declared fields, listed read-only without placing a control.

A readout is not a rule result. It is evaluated in the presentation-only projection: a withheld or
write-only value reads as undetermined rather than leaking, and a readout that reads a new field is
a new evaluation input even though layout itself is excluded from `behaviorHash`. If a value cannot
be decided, the readout is absent rather than wrong.

`fields` is how a recap lists a value that already has a control elsewhere without placing a second
one — a field may be placed only once, but it may be summarised as often as you like.

When a readout or read-only field displays a canonical UTC `instant`, the reference web renderer
formats it in the active locale's date order with an explicit `UTC` clock reading (for example,
`4 March 2026, 09:30 UTC` in `en`, `4. März 2026, 09:30 UTC` in `de`, or `2026年3月4日 09:30 UTC` in
`zh`, including seconds only when non-zero). Instants stay in UTC without consulting a host time
zone or platform `Intl`, so the same record renders identical bytes on Node, in a browser, and on
Hermes.

## A whole layout

```axiom-schema
{
  "schema": {
    "schemaId": "s_layout_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_gate_ready",
    "fields": [
      { "fieldId": "f_site", "primitive": "string", "control": "text" },
      { "fieldId": "f_score", "primitive": "integer", "control": "integer" }
    ],
    "messages": {
      "layout.heading": { "en": "Site visit" },
      "layout.heading.text": { "en": "Fill in the site and the score." },
      "layout.site": { "en": "Site" },
      "layout.callout": { "en": "One score" },
      "layout.callout.text": { "en": "A score of zero or more is acceptable." },
      "layout.summary": { "en": "Summary" },
      "layout.summary.score": { "en": "Score" },
      "gate.ready": { "en": "The visit is not ready." },
      "gate.item.score": { "en": "The score is missing." }
    },
    "rules": [
      {
        "ruleId": "r_gate_ready",
        "kind": "gate",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "gate.ready",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_score", "messageKey": "gate.item.score", "expr": "f_score >= 0" }
          ]
        }
      }
    ],
    "layout": [
      { "kind": "heading", "titleKey": "layout.heading", "textKey": "layout.heading.text" },
      {
        "kind": "wizard",
        "children": [
          {
            "kind": "step",
            "stepId": "step_site",
            "titleKey": "layout.site",
            "gateId": "r_gate_ready",
            "children": [
              {
                "kind": "callout",
                "tone": "info",
                "titleKey": "layout.callout",
                "textKey": "layout.callout.text"
              },
              {
                "kind": "section",
                "titleKey": "layout.site",
                "columns": 2,
                "children": [
                  { "kind": "field", "fieldId": "f_site", "colSpan": 1 },
                  { "kind": "field", "fieldId": "f_score", "colSpan": 1 }
                ]
              }
            ]
          }
        ]
      },
      { "kind": "divider" },
      {
        "kind": "summary_card",
        "titleKey": "layout.summary",
        "readouts": [{ "labelKey": "layout.summary.score", "value": "f_score" }],
        "fields": ["f_score"]
      }
    ]
  },
  "input": { "values": { "f_site": "Rear yard", "f_score": 3 } },
  "env": { "tier": "client" },
  "expect": { "status": "PASS", "gates": { "r_gate_ready": "PASS" } }
}
```

`gateId` is the step's readiness: it names a declared gate rule, and the host can ask that gate before
letting the person leave the page. A `gateId` naming no gate rule, or a `stepId` declared twice, is a
compile error. The host owns which step is on screen; the layout owns which steps exist and in what
order.

## Where to go next

- [Host a form](../integration/host-a-form.md) §3 — rendering the layout tree, the wizard cursor,
  and the message formatter.
- [Arrays and row keys](./arrays-and-row-keys.md) — placing a record array with a `field` node.
- [Model specification](../../spec/semantics/model-v1.md) §3 — the normative layout grammar and
  conditional visibility rules.
