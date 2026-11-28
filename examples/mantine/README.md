# Axiom with Mantine

A Vite + React 19 page that renders a committed Axiom artifact with **Mantine 9** for every
control, every layout container and every sentence. Nothing from Axiom's UI layer is imported:
there is no `@azx-pbc/axiom-form-builder`, no `@azx-pbc/axiom-ui`, no `@azx-pbc/example-shared`,
no Radix primitive, no Lucide icon and no Axiom stylesheet. The only CSS in the bundle is
Mantine's own.

This page is the proof of the integration claim in
[`docs/integration/custom-components.md`](../../docs/integration/custom-components.md): a host's
component library plus the headless hooks is enough.

## Who owns what

| The host (this page) owns                                                                  | Axiom supplies                                                           |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Every pixel: the theme, the layout chrome, the draft panel and the receipt panel           | The compiled artifact: fields, controls, options, messages and rules     |
| Every interaction: pickers, steppers, the coordinate capture and the row actions           | `FormProvider`: one session over the artifact, the record and access     |
| The country list, the slot list, the digest of a file and the local draft store            | `useField` / `useFieldArray`: the value, the ids, the labels, the writes |
| The English sentences for a missing value, a count and a host capability failure           | `useLayout` / `renderLayout`: the container tree and its headings        |
| The map, if the host has one: Mantine ships none, so the page paints the coordinate editor | `useForm` / `useFormState`: the submission projection and the verdict    |
| The position port, when a host wants one (`navigator.geolocation` here)                    | `useAsyncOptions`: the host-loaded domain for a `timeslot`               |
| The receipt: an id and a digest over the bytes the host would send                         | `useFormatMessage`: the artifact's own messages in its locale            |

Nothing in `src/` imports an Axiom component, an Axiom CSS class or an Axiom theme token. The
`FormProvider` is the whole integration.

## Run it

```sh
pnpm --dir examples/mantine run dev
pnpm --dir examples/mantine run build
pnpm exec vitest run examples/mantine test/packaging/custom-ui-independence.test.ts
pnpm exec tsc -b examples/mantine
pnpm exec oxlint examples/mantine --deny-warnings
```

The packaging case builds the page into a scratch directory, reads the emitted bytes and fails if
the host's independence is not what this README states. The example's own suite drives the
controls by role and accessible name in jsdom: no test reads a store or calls a hook directly.

## The bundle proof

`test/packaging/custom-ui-independence.test.ts` asserts three facts:

1. **The manifest.** `examples/mantine/package.json` declares `@azx-pbc/axiom-react` and
   `@azx-pbc/axiom-runtime`, and none of `@azx-pbc/axiom-form-builder`, `@azx-pbc/axiom-ui`,
   `@azx-pbc/axiom-web`, `@azx-pbc/example-shared`, any `@radix-ui/*` package or
   `lucide-react`.
2. **The bytes.** A production `vite build` into a temp output directory emits JavaScript and
   CSS whose text names no `radix`, no `lucide`, no `axiom-form-builder` and no `--ax-` theme
   token.
3. **The module graph.** Every `@azx-pbc/` marker in the bundle, and every Axiom file the
   bundler's module map read, is `axiom-react` or `axiom-runtime`.

The case reports the size it measured rather than asserting it: the number moves with Mantine's
own release, and the contract is that Axiom contributes no CSS and no components to it. Measured
on the committed artifact with Vite 8.3.8 and Mantine 9.8.2:

| Asset        | Files | Size        | gzip        |
| ------------ | ----- | ----------- | ----------- |
| JavaScript   | 1     | 1,106,969 B | 325,358 B   |
| CSS          | 1     | 284,619 B   | 40,525 B    |
| `index.html` | 1     | 403 B       | 287 B (CLI) |

The JavaScript carries React 19, Mantine, `dayjs`, the two headless Axiom packages and the
committed artifact. The CSS is Mantine's component sheet; Axiom contributes no bytes. The CLI
build emits the same 1,106,969-byte JavaScript and 284,619-byte CSS; its reporter rounds them to
`1,106.96 kB` / `284.61 kB` and estimates the gzip sizes at `328.38 kB` / `40.29 kB`. The byte
counts above are the packaging test's own measurement and gzip.

The test's programmatic build states `NODE_ENV=production` itself: a Vitest process is `test`,
and a development React build would make the number a different measurement.

## The app on one screen

The page opens on one scrollable screen, not a control gallery:

- a **multi-section form** — Visit, Details, Site, Evidence and Line items, each painted from the
  artifact's layout tree;
- a **conditional branch** — the “Why is it urgent?” field appears only when the `visible` rule
  over the switch passes;
- a **table of rows** with add/remove by the engine's natural row key, and a **computed total**
  from `sum(r in f_rows: r.f_row_quantity)` that follows every edit without a save;
- a **required field with a message**, and a **core validation error** (`len(f_contact_name) >= 3`
  and `f_visit_count <= 5`) painted under the control each names;
- an **offline draft** — `Save draft locally` writes the live record to `localStorage`, and
  `Restore draft` reads it back through the runtime's wire reader before `reset`;
- a **submission receipt** — after the engine accepts a submission, the page issues an id and an
  RFC 8785 digest over the exact projection `handleSubmit` handed over, plus the field count and
  the time of acceptance. The server still re-derives every decision.

A refused submit is explained from the engine's blocker list, sentence by sentence, before it
becomes a receipt. The record panel shows every binding live, including the lists and the
structured values, through the host's `valueDisplay` port.

## The control table

Every hint in the language is painted by a composition of Mantine components. The artifact
declares the hint; the host chooses the markup.

| Declared hint                               | Mantine composition                                                                                                                                                                                                 | Value written                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `text`, `email`, `phone`, `url`, `password` | `TextInput`, with `type`, `autoComplete` and `inputMode` from the binding's hints                                                                                                                                   | string                                                         |
| `textarea`                                  | `Textarea` (autosize)                                                                                                                                                                                               | string                                                         |
| `integer`                                   | `NumberInput`                                                                                                                                                                                                       | safe integer                                                   |
| `decimal`                                   | `NumberInput`                                                                                                                                                                                                       | canonical decimal text                                         |
| `money`                                     | `NumberInput` with the declared currency as a suffix                                                                                                                                                                | `{ minor, currency, scale }`                                   |
| `quantity`                                  | `NumberInput` + `Select` of the declared units                                                                                                                                                                      | `{ value, unit }`                                              |
| `percentage`                                | `NumberInput` with a `%` suffix                                                                                                                                                                                     | the primitive's own number                                     |
| `slider`                                    | `Slider` over the declared bounds                                                                                                                                                                                   | the primitive's own number                                     |
| `select`, `combobox`                        | `Select`                                                                                                                                                                                                            | the option code (typed by the primitive)                       |
| `multiselect`                               | `MultiSelect`                                                                                                                                                                                                       | the selected codes                                             |
| `checkbox`, `switch`                        | `Checkbox`, `Switch`                                                                                                                                                                                                | JSON boolean                                                   |
| `radio`                                     | `Radio.Group`                                                                                                                                                                                                       | the option code                                                |
| `date`                                      | `DateInput` (`@mantine/dates`)                                                                                                                                                                                      | `YYYY-MM-DD`                                                   |
| `datetime`                                  | `DateTimePicker` (`@mantine/dates`)                                                                                                                                                                                 | canonical UTC instant                                          |
| `time`                                      | `TimeInput` (`@mantine/dates`)                                                                                                                                                                                      | `HH:MM` (or `HH:MM:SS`)                                        |
| `duration`                                  | `NumberInput` + `Select` of the declared unit                                                                                                                                                                       | `{ amount, unit }`                                             |
| `address`                                   | `Fieldset` + `TextInput`s + `Select` of alpha-2 codes                                                                                                                                                               | the closed record, only when complete                          |
| `map`                                       | Mantine ships no map. The page paints the **coordinate editor** (a `NumberInput` pair with range hints and an optional accuracy), and the host may add its own map component above it. The manual path always works | `{ latitude, longitude, accuracy? }` as canonical decimal text |
| `tags`                                      | `TagsInput`                                                                                                                                                                                                         | ordered array of strings                                       |
| `rank`                                      | `Pill` list with `Move up` / `Move down` buttons + a `Select` to add a declared code                                                                                                                                | ordered array of codes                                         |
| `rating`                                    | `Rating`, with the declared option count and labels                                                                                                                                                                 | integer                                                        |
| `likert`                                    | `Radio.Group` over the declared points                                                                                                                                                                              | integer                                                        |
| `timeslot`                                  | `Select` over the slots the host loads through `useAsyncOptions`                                                                                                                                                    | `{ slotId, localDate, start, end }`                            |
| `media_capture`                             | `FileInput`; the host reads the bytes and computes the digest                                                                                                                                                       | the host's closed media reference                              |
| `signature_capture`                         | the host's ceremony, written as a `system` operation                                                                                                                                                                | the signature record                                           |

Two wire rules shape the compositions rather than being worked around:

- A `duration` declaration fixes **one** unit, and the wire refuses a value naming another
  (`MODEL-2.1.24`). The unit `Select` therefore offers exactly the declared unit; a document
  declared in `hours` or `seconds` changes it with no code change here.
- An `address` and a `coordinate` are **closed records**. A partial one is kept as a local draft
  and never written, so a half-typed value cannot overwrite a stored one.
- A `multiselect`, `tags` or `rank` over a **money, quantity or duration** item domain is painted
  as its value with a stated note. Mantine's chips name text or integer codes; those item values
  are records with no chip spelling, and writing strings into them is a value the wire refuses.
  Every item domain this page's artifact declares is a string.

## The committed artifact

`src/fixtures/mantine.schema.json` is the authored document and
`src/fixtures/mantine.artifact.json` is the bytes `axiom-cli compile` emitted from it. The page
imports the artifact, admits it through `readArtifact`, and mounts one `FormProvider`. The option
domain of the follow-up slot is a host source (`follow_up_slots`), answered by the page itself.
Regenerate after an edit to the document:

```sh
node ../../packages/compiler/dist/cli.js compile \
  src/fixtures/mantine.schema.json \
  --target client --producer-version none \
  --out src/fixtures/mantine.artifact.json
```

`--target client` keeps the device artifact free of server rules; every rule here evaluates on
the client. `--producer-version none` keeps the bytes independent of the release that wrote them,
the same convention the business-process fixtures use.

The artifact declares one field per control the page paints, the natural-keyed line-item array,
the computed decimal total, the required field and its message, and the two validation rules.

## Where to read

| File                     | What it shows                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `src/artifact.ts`        | `readArtifact`, the starting record, the flattened access answer, the display port                            |
| `src/App.tsx`            | `MantineProvider` outside one `FormProvider`, the slot source, the position port                              |
| `src/MantineControl.tsx` | the hint-to-Mantine table, the ids/error/help wiring, every structured editor                                 |
| `src/MantineForm.tsx`    | `useLayout`/`renderLayout`, the wizard (for a document that has one), rows, submit, the draft and the receipt |
| `src/draft.ts`           | the local draft boundary and the receipt digest                                                               |
| `src/host-actions.ts`    | the position capture and the online status the host supplies                                                  |
| `src/host-copy.ts`       | the sentences the host owns because the artifact states no locale                                             |
| `src/__tests__`          | jsdom tests driving the Mantine markup by role and accessible name                                            |

## Dependencies and licences

Every dependency this example adds is named here with its licence, as `AGENTS.md` requires. The
versions are pinned exactly in the root `pnpm-workspace.yaml` catalog; the manifests reference
them as `catalog:`.

### Runtime

| Package                  | Licence | Why                                                                 |
| ------------------------ | ------- | ------------------------------------------------------------------- |
| `@azx-pbc/axiom-runtime` | MIT     | `readArtifact`, wire types and readers, `signatureBinding`, SHA-256 |
| `@azx-pbc/axiom-react`   | MIT     | `FormProvider`, `useField`, `useFieldArray`, layout, options        |
| `@mantine/core`          | MIT     | inputs, layout, table, pills, rating, slider and typography         |
| `@mantine/hooks`         | MIT     | `useDisclosure` for the collapsible record panel                    |
| `@mantine/dates`         | MIT     | `DateInput`, `TimeInput`, `DateTimePicker`                          |
| `dayjs`                  | MIT     | `@mantine/dates`' peer and the host's date normaliser               |
| `react`                  | MIT     | React 19                                                            |
| `react-dom`              | MIT     | the web renderer                                                    |

Mantine's own runtime graph is also MIT: `clsx`, `type-fest`, `@floating-ui/react`,
`react-number-format` and `react-remove-scroll`. They are transitives of `@mantine/core`, not
declarations of this example. No example package is imported: the two tests prove the manifest
and the bytes.

### Development

| Package                       | Licence | Why                                  |
| ----------------------------- | ------- | ------------------------------------ |
| `@testing-library/react`      | MIT     | render and query the Mantine markup  |
| `@types/react`                | MIT     | React's declarations                 |
| `@types/react-dom`            | MIT     | React DOM's declarations             |
| `@vitejs/plugin-react`        | MIT     | the JSX transform                    |
| `@rolldown/plugin-babel`      | MIT     | hosts the React Compiler preset      |
| `babel-plugin-react-compiler` | MIT     | the compiler the examples build with |
| `jsdom`                       | MIT     | the test environment                 |
| `vite`                        | MIT     | the dev server and production build  |
| `vitest`                      | MIT     | the test runner                      |

`dayjs` is a peer of `@mantine/dates` rather than only a transitive, so it is declared and pinned
here; the example imports it directly to normalise the date and instant controls' values to the
wire's canonical spellings.
