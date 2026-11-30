# Layout

Layout controls how a form is organized on screen. It affects presentation only: layout nodes do not appear in `values`, do not participate in rule evaluation, and do not change `behaviorHash` or `reportHash`. Reordering or regrouping fields cannot change any validation decision.

Axiom supports ten layout node kinds. Defining a `layout` array is optional; if you omit it, your schema still compiles and your app can render fields however it chooses.

## The ten kinds

| `kind`         | Purpose                                                  | Key properties                                         |
| -------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| `section`      | A titled band that groups fields and UI elements         | `titleKey`, `columns`, `collapsible`, `children`       |
| `group`        | A grouping container with an optional title              | `titleKey?`, `columns`, `children`                     |
| `wizard`       | A multi-step flow containing only `step` nodes           | `children`                                             |
| `step`         | One page inside a `wizard`                               | `stepId`, `titleKey`, `gateId?`, `columns`, `children` |
| `field`        | Places one declared field                                | `fieldId`, `colSpan`                                   |
| `heading`      | A heading with optional supporting text                  | `titleKey`, `textKey?`                                 |
| `callout`      | A highlighted note or warning                            | `textKey`, `titleKey?`, `tone`                         |
| `divider`      | A horizontal rule separating blocks                      | None                                                   |
| `sop_block`    | Standing instructions, such as a standard procedure      | `titleKey`, `textKey?`                                 |
| `summary_card` | A read-only recap showing calculated readouts and fields | `titleKey`, `readouts`, `fields`                       |

`section`, `step`, `heading`, `sop_block`, and `summary_card` require `titleKey`. `callout` requires `textKey`. `divider` requires only `kind`. Every message key must exist in `messages`; missing keys fail compilation.

## What may hold what

The compiler enforces layout nesting rules at build time and reports violations as `LAYOUT_STRUCTURE` diagnostics:

- `section` and `group` can contain fields, nested sections/groups, and non-interactive elements, but cannot contain `wizard` or `step`.
- `wizard` must appear at the top level, at most once per document, and can contain only `step` nodes.
- `step` must be a direct child of `wizard`, and its `stepId` must be unique across the document.
- `field` is a leaf node referencing a declared field. Each interactive field can appear at most once in the layout.
- `heading`, `callout`, `divider`, `sop_block`, and `summary_card` are leaf nodes and cannot have `children`.
- `columns` accepts `1` through `4` (default `1`), and `colSpan` must fit within its parent's `columns`. The top level uses one column.

## Showing chrome only sometimes

You can set `visibleWhen` on `section`, `callout`, `sop_block`, `summary_card`, and instruction-only `step` nodes (steps that contain no interactive fields and no `gateId`). The compiler rejects `visibleWhen` on `group`, `wizard`, `field`, `heading`, `divider`, and steps that contain fields or a `gateId`. To conditionally hide an individual field, put `visibleWhen` on the field declaration itself or write a `visible` rule.

A conditional section is the standard way to show or hide a group of fields together:

```json
{
  "kind": "section",
  "titleKey": "layout.premium",
  "visibleWhen": "f_service == \"premium\"",
  "children": [{ "kind": "field", "fieldId": "f_notes" }]
}
```

A layout node hides **only** when `visibleWhen` evaluates to `false`. If the expression evaluates to `UNKNOWN`, `DEFERRED`, or encounters an error, the node stays visible so uncertain data is never hidden from view. Layout visibility runs in a presentation-only pass and does not add entries to `report.access`, `report.lookups`, or `report.diagnostics`.

When a section is hidden:

- Its fields are not rendered and **do not block readiness** (users are never blocked by controls they cannot see).
- Missing required values, validation errors, and cardinality limits inside the hidden section are excluded from the readiness verdict.
- The underlying field values still evaluate, appear in the report, and follow each field's `onHide` policy during submission projection.

If hidden fields should also be omitted from the submitted payload, place `visibleWhen` on a `record` container with `onHide: "exclude"`, or attach a `visible` rule to fields configured with `onHide: "exclude"`. Section visibility controls presentation only.

## Collapsing a container

A `section` or `group` can declare `collapsible: true` and `defaultExpanded` (defaults to `true`). The compiled artifact stores whether the container can collapse and its initial state, while your app tracks live expanded/collapsed interaction state. The reference web adapter stores that toggle in local React state, updates `aria-expanded` on the trigger button, and hides the body with the `hidden` attribute so mounted controls retain focus history.

A collapsed container is still visible to validation and submission. Its fields continue to evaluate, appear in the submission, and report errors. The reference adapter reads the section's error count from the layout slice so the toggle header can show how many errors sit inside a collapsed section.

By contrast, `hideWhenEmpty: true` on a section or record automatically omits the section from presentation whenever none of its fields contain a value.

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

Keep errors from collapsed sections in your top-level error summary. The summary gives users a direct way to spot and jump to errors inside sections they have not opened.

## Responsive behaviour

`columns` declares the intended column count as data, leaving viewport breakpoints to the renderer.

- **`@azx-pbc/axiom-web`:** writes `columns` as an inline `grid-template-columns` style and includes one responsive breakpoint in its default stylesheet: below `34rem`, every `.ax-grid` collapses to a single column; at `34rem` and wider, multi-column grids render as declared. The stylesheet uses logical CSS properties so right-to-left locales mirror automatically. If you bring your own stylesheet or custom renderer, you control the breakpoints directly.
- **`@azx-pbc/axiom-native`:** uses wrapping flexbox rows where each child's width is a percentage derived from `columns` and `colSpan`. On narrow screens, cells shrink proportionally unless your app overrides the column count for the device width.

Across all renderers, node structure, nesting rules, `colSpan` validation, and visibility outcomes remain identical.

## Readouts and summary cards

A `summary_card` displays a read-only recap built from two properties:

- `readouts`: a list of `{ labelKey, value }` objects where `value` is an expression evaluated for display.
- `fields`: a list of `fieldId` strings to display read-only without rendering another interactive control.

Readouts run in the presentation-only projection. If a readout references a redacted or `write_only` field, or evaluates to an undetermined value, the readout is omitted instead of leaking data or displaying a wrong value. Although layout nodes are excluded from `behaviorHash`, any field read by a readout becomes an input during presentation evaluation.

Because an interactive field can be placed only once in `layout`, `summary_card.fields` lets you repeat that value in as many recaps as needed.

When a readout or read-only field displays a UTC `instant`, `@azx-pbc/axiom-web` formats it using the active locale's date order plus an explicit `UTC` clock time (for example, `4 March 2026, 09:30 UTC` in `en`, `4. März 2026, 09:30 UTC` in `de`, or `2026年3月4日 09:30 UTC` in `zh`, showing seconds only when non-zero). Instants stay in UTC without calling platform `Intl` or reading the device time zone, so output is identical on Node, browsers, and Hermes.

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

A step's `gateId` links that step to a declared `gate` rule so your app can check readiness before advancing to the next page. Referencing a nonexistent `gateId` or repeating a `stepId` fails compilation. The layout defines which steps exist and their order, while your app tracks which step is currently active.

## Where to go next

- [Host a form](../integration/host-a-form.md) §3: rendering the layout tree, managing wizard navigation, and formatting messages.
- [Arrays and row keys](./arrays-and-row-keys.md): placing a record array with a `field` node.
- [Model specification](../../spec/semantics/model-v1.md) §3: the normative layout grammar and conditional visibility rules.
