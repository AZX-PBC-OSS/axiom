# Authoring a document

Each Axiom document defines one form: its fields, validation and computation rules, layout, and localized text. These guides cover how to write and test documents. When you are ready to run a compiled document inside an application, see the [integration guides](../integration/README.md).

## From zero to published

1. **Install the compiler:** add `@azx-pbc/axiom-compiler` as a devDependency (`pnpm add -D @azx-pbc/axiom-compiler`).
2. **Write the document:** author a JSON or YAML schema by hand, or build one visually in [Admin Studio](../integration/admin-studio.md).
3. **Validate the schema:** run `pnpm exec axiom-cli check <file>` to catch schema, control, locale, and expression errors early.
4. **Test every rule branch:** run `pnpm exec axiom-cli test <file>` against your embedded test cases and optional scenario suites to generate a publish report.
5. **Compile artifacts:** build a server artifact (`axiom-cli compile <file> --target server --out form.server.json`) for backend enforcement and a client artifact (`axiom-cli compile <file> --target client --out form.client.json`) for browsers and mobile apps.

## Authoring guides

| Read this guide when you want to                                                   | Page                                                |
| ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| Write your first document, run `check`, `compile`, and `test`, and publish it      | [Getting started](./getting-started.md)             |
| Look up which controls work with each field primitive                              | [Fields and controls](./fields-and-controls.md)     |
| Control when an option is selectable, suggest fixes, and confirm writes            | [Configurators](./configurators.md)                 |
| Learn every rule kind, scope, severity level, and gate behavior                    | [Rules and validation](./rules-and-validation.md)   |
| Tell the difference between missing fields, `null`, and `""`, and pick a check     | [Absence](./absence.md)                             |
| Learn the expression language: values, operators, precedence, and common built-ins | [Expression language overview](../expr/language.md) |
| Compute totals, references, or derived statuses, and see how clients handle them   | [Computed fields](./computed-fields.md)             |
| Translate text catalogues, use plural forms, and support right-to-left languages   | [Localisation](./localisation.md)                   |
| Define what a signature covers and write the rule that verifies it                 | [Signature capture](./signature-capture.md)         |
| Capture a single photo or a list of attachments with type, size, and count limits  | [Media and attachments](./media-and-attachments.md) |
| Choose between `date`, `time`, `instant`, `duration`, and `timeslot`               | [Dates and times](./dates-and-times.md)             |
| Organize fields into sections, steps, headings, callouts, and summary cards        | [Layout](./layout.md)                               |
| Define array row identity and keep it separate from business uniqueness            | [Arrays and row keys](./arrays-and-row-keys.md)     |
| Author a document in TypeScript for strongly typed React field bindings            | [Typed bindings](./typed-bindings.md)               |
| Test every rule branch before publishing and verify the report on the server       | [Publishing](./publishing.md)                       |

Two related references live outside this directory:

- [Expression author guide](../expr/guide.md): task-oriented recipes for writing rules in Axiom Expr.
- [Authoring contract reference](../llms.txt): the full authoring contract on a single page.
