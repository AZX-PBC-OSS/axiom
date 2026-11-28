# Authoring a document

One document describes one form: its fields, its rules, its layout and its text. These pages teach
the document itself; the integration guides teach the code that hosts it.

| Read it when you want to                                                                    | Page                                                     |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Write your first document, run `check`, `compile` and `test`, and publish it                | [`getting-started.md`](./getting-started.md)             |
| Look up which control a field kind admits, and which kind has no control yet                | [`fields-and-controls.md`](./fields-and-controls.md)     |
| State when an option may be chosen, offer an alternative, and confirm a write               | [`configurators.md`](./configurators.md)                 |
| Name every rule kind, scope, severity and gate fold                                         | [`rules-and-validation.md`](./rules-and-validation.md)   |
| Tell an absent value from `null` and `""`, and what each presence test answers              | [`absence.md`](./absence.md)                             |
| Learn the expression language: values, operators, precedence and the functions you will use | [`../expr/language.md`](../expr/language.md)             |
| Write a total, a reference or a derived status, and know what the client sees               | [`computed-fields.md`](./computed-fields.md)             |
| Translate a catalogue, select plurals and answer RTL correctly                              | [`localisation.md`](./localisation.md)                   |
| Declare what a signature covers, and the rule that verifies it                              | [`signature-capture.md`](./signature-capture.md)         |
| Hold one photo or a list of attachments, with a count                                       | [`media-and-attachments.md`](./media-and-attachments.md) |
| Choose between `date`, `instant` and `timeslot`, and know what is read-only                 | [`dates-and-times.md`](./dates-and-times.md)             |
| Place fields in sections, steps, headings, callouts and summary cards                       | [`layout.md`](./layout.md)                               |
| Give an array rows, and tell row identity from business uniqueness                          | [`arrays-and-row-keys.md`](./arrays-and-row-keys.md)     |
| State a document in TypeScript and get typed field bindings                                 | [`typed-bindings.md`](./typed-bindings.md)               |
| Prove a rule has been seen both ways before calling the form published                      | [`publishing.md`](./publishing.md)                       |

Two companions sit outside this directory:

- [`docs/expr/guide.md`](../expr/guide.md) — the expression language, by task.
- [`docs/llms.txt`](../llms.txt) — the whole authoring contract on one generated page.

Every fenced `axiom` and `axiom-schema` block on these pages is executed by `pnpm docs:check`, so a
statement that the engine contradicts fails the build rather than waiting for a reader. The TypeScript
blocks in [`configurators.md`](./configurators.md) are extracted and typechecked against the packed
packages by `pnpm test`, so the hosting snippet an adopter copies is compiled code.
