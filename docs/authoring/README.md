# Authoring a document

One document describes one form: its fields, its rules, its layout, and its localised text. These
pages cover authoring the document itself; the [integration guides](../integration/README.md) cover
hosting it in an application.

## From zero to published

1. **Install the compiler:** add `@azx-pbc/axiom-compiler` as a devDependency (`pnpm add -D @azx-pbc/axiom-compiler`).
2. **Author the document:** write a JSON or YAML schema by hand, or build one in [Admin Studio](../integration/admin-studio.md).
3. **Validate the schema:** run `pnpm exec axiom-cli check <file>` to catch schema, control, locale, and expression errors.
4. **Prove every rule branch:** run `pnpm exec axiom-cli test <file>` over embedded test cases and optional scenario suites to produce a publish report.
5. **Compile artifacts:** emit a server artifact (`axiom-cli compile <file> --target server --out form.server.json`) for backend enforcement and a client artifact (`axiom-cli compile <file> --target client --out form.client.json`) for devices.

## Authoring guides

| Read it when you want to                                                           | Page                                                |
| ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| Write your first document, run `check`, `compile`, and `test`, and publish it      | [Getting started](./getting-started.md)             |
| Look up which controls each field primitive admits                                 | [Fields and controls](./fields-and-controls.md)     |
| State when an option may be chosen, offer an alternative, and confirm a write      | [Configurators](./configurators.md)                 |
| Learn every rule kind, scope, severity, and gate fold                              | [Rules and validation](./rules-and-validation.md)   |
| Distinguish absent values from `null` and `""`, and pick the right presence test   | [Absence](./absence.md)                             |
| Learn the expression language: values, operators, precedence, and common built-ins | [Expression language overview](../expr/language.md) |
| Write a total, a reference, or a derived status, and see what the client receives  | [Computed fields](./computed-fields.md)             |
| Translate a catalogue, select plurals, and handle RTL direction                    | [Localisation](./localisation.md)                   |
| Declare what a signature covers, and write the rule that verifies it               | [Signature capture](./signature-capture.md)         |
| Capture a single photo or a list of attachments, with type, size, and count limits | [Media and attachments](./media-and-attachments.md) |
| Choose among `date`, `time`, `instant`, `duration`, and `timeslot`                 | [Dates and times](./dates-and-times.md)             |
| Place fields in sections, steps, headings, callouts, and summary cards             | [Layout](./layout.md)                               |
| Define array row identity and separate it from business uniqueness                 | [Arrays and row keys](./arrays-and-row-keys.md)     |
| Author a document literal in TypeScript for typed React field bindings             | [Typed bindings](./typed-bindings.md)               |
| Prove every rule branch before publishing and verify the report on the server      | [Publishing](./publishing.md)                       |

Two companions sit outside this directory:

- [Expression author guide](../expr/guide.md) — writing rules in Axiom Expr, organised by task.
- [Authoring contract reference](../llms.txt) — the complete authoring contract on one page.
