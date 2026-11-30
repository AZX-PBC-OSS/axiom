# Output safety: what Axiom returns, and what your sink must escape

A record member is user text. The library stores and returns that text exactly as the user typed
it; it does not decide what a spreadsheet, an HTML page or a terminal should do with it. The one
exception is an artifact the library itself writes for a named consumer — `exportScenarioCsv` — and
that writer neutralises the cells a spreadsheet would execute.

This page states the boundary once, so a host knows which side owns the escaping. It applies to
both a value the user typed and a value a `compute` wrote: a writer's output is record data too.

## The one rule

**Values are data. Axiom escapes a value only when Axiom writes a file whose stated consumer needs
it escaped.** If you put a returned value into your own sink, escaping that sink is your job.

Do not try to fix this in the record: a value that begins `=`, contains `"` or holds a newline is
the value the user entered, and rewriting it in the projection would submit something else. The
canonical report is a reproduction, not a rendering, so it must never carry a spreadsheet prefix or
an HTML entity either — its `reportHash` is computed over those exact bytes.

## Every export path

| Surface                                                                                                                                                | What it returns                                                    | What happens to record text                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projectSubmission()`, `exportSubmission()`, `engine.exportSubmission()`, and the `values` member of a `submissionVerdict()` whose outcome is `SUBMIT` | a plain object of wire values — the `onHide: "exclude"` projection | **byte-exact**. Withheld, excluded, redacted and write-only-absent members are absent, not redacted in place.                                       |
| `evaluate()`, `evaluateSubmission().report`, `engine.report()` and `sealReport()`                                                                      | the canonical report object                                        | **byte-exact**. A rule's computed `value`, a message parameter and a diagnostic detail are the strings the evaluation produced.                     |
| `canonicalizeRestricted(report)`                                                                                                                       | the report as restricted RFC 8785 canonical JSON text              | **byte-exact JSON**. `"` and control characters are JSON escapes; `<`, `>`, `&` and `\u202E` stay literal.                                          |
| `captureScenario().text`                                                                                                                               | a one-scenario suite as canonical JSON text                        | **byte-exact JSON**, from the same projection the report describes.                                                                                 |
| `exportScenarioCsv()`                                                                                                                                  | a deterministic RFC 4180 scenario matrix                           | Text cells are JSON string literals; a raw cell that begins with a formula lead is prefixed with `'`. Safe for the stated spreadsheet consumer.     |
| `axiom-cli` standard output and standard error                                                                                                         | diagnostics, pretty JSON, or canonical JSON                        | A terminal gets control characters and bidi controls spelled as `<hex>` (diagnostics) or `\uXXXX` (JSON). A `--out` file gets the exact JSON bytes. |
| `@azx-pbc/axiom-react` (`renderValueText`, `useField().value`, `field.text`, labels, messages)                                                         | strings you paint                                                  | **unchanged**. React escapes a string child; the package contains no HTML sink.                                                                     |
| the preview example's `previewPage()`                                                                                                                  | a development HTML page                                            | the title is HTML-escaped and `<`, U+2028 and U+2029 in the JSON payload are escaped before the page is returned.                                   |

The `axiom-cli` is the only surface that escapes an arbitrary record value in text: it must, because
a terminal acts on the bytes it receives. That escaping is a spelling of the same value — a caller
that pipes the stream onward can parse it back — not a change to the value a file receives.

## HTML and markup

Never put a record value into HTML as markup. That means no `dangerouslySetInnerHTML`, no
`innerHTML` / `outerHTML`, no `insertAdjacentHTML`, no string-concatenated `<div>${value}</div>`,
and no template that interpolates a value into an attribute without escaping it for that attribute.

The React layer already does the right thing:

```text
renderValueText(value)        returns the value's text, not escaped
<output>{field.value}</output> React serialises it as an escaped text node
```

If you build HTML yourself, escape `&`, `<`, `>`, `"` and `'` for both text and quoted attribute
values. Escaping is not authorisation for a URL attribute: a value placed in `href` or `src` also
needs a scheme decision (for example, allow only `https:`), which is a host policy.

A record value may contain `\u202E` (right-to-left override) or another bidi control, and a
non-BMP character may follow it. Axiom preserves both. If a security-sensitive review UI must not
be reordered by user text, apply a display policy there; stripping the character from the record
would store a different value and break a later signature or hash.

## CSV and spreadsheets

`exportScenarioCsv(suite, compiled)` is the only writer in the library that produces CSV. Its
contract is the one a spreadsheet needs:

- records end in CRLF, and a field containing `"`, a comma, CR or LF is quoted;
- `"` inside a quoted field is doubled (RFC 4180);
- a text cell is a JSON string literal, so its decoded form begins `"`; a spreadsheet reads it as
  text and the value's own characters are never rewritten. `=1+1` re-imports as the string `=1+1`;
- a raw numeric cell that begins with `-` is written with one leading `'` (apostrophe), so a
  spreadsheet treats it as text rather than a formula. `parseScenarioCsv` removes exactly that
  prefix from a raw numeric cell, so `-5` round-trips;
- nothing is written lossily: a suite carrying a fact the matrix has no column for returns
  `{ ok: false, diagnostics }` and no text at all.

The prefix is the apostrophe `'`, and it is applied **before** RFC 4180 quoting. Do not implement a
different prefix in your own importer; the round-trip contract is described in
[Embedding an Admin Studio: scenario suites](./admin-studio.md#6-scenario-suites-captured-written-and-imported-from-a-spreadsheet).

The scenario matrix is not a general-purpose export for an arbitrary record map. If you build your
own CSV from `exportSubmission()`:

1. quote every field containing `"`, `,`, CR or LF, and double `"`;
2. end records with CRLF;
3. prefix a cell that begins with `=`, `+`, `-`, `@`, a tab or a CR with `'`, before quoting; and
4. document the prefix for whoever imports it back.

A cell that begins with a raw `"` is text in the spreadsheets this contract targets, which is why
the JSON-literal text cell does not need the prefix. Do not rely on that if you rewrite text cells
into raw values: apply the prefix to the raw spelling.

## The CLI

The compiler's binary is the one surface that writes untrusted document text to a terminal. It
spells every C0, C1 and DEL code point and every Unicode bidi control as text, so a document cannot
rewrite the screen, set a title, inject an OSC 8 link or forge an extra diagnostic line. A
`--out` file is data: it receives the exact JSON, not the terminal spelling. If you build your own
CLI on the library, apply the same separation — escape for the terminal, write the exact bytes to
the file.

## What this page does not cover

- SQL, shell, LDAP, XML and every other sink: form your own query/argument there; the library never
  interpolates a record into one.
- URL validation, allow-listing and redirect policy.
- Authoring text. A schema's message catalogue is untrusted author input at compile time too; the
  compiler's diagnostics are terminal-escaped, but a host that renders a catalogue in its admin UI
  still escapes it as text.

## The proofs

| Guarantee                                                                                                                                                                                                | Test                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| a hostile value survives `exportSubmission`, `submissionVerdict` and the canonical report unchanged; an excluded member's value is absent                                                                | [`packages/runtime/src/__tests__/output-safety.test.ts`](../../packages/runtime/src/__tests__/output-safety.test.ts)         |
| formula leads, quotes, newlines, `<script>`, non-BMP text and U+202E round-trip through the CSV writer as data; raw negative cells carry the `'` prefix; RFC 4180 quoting keeps a comma inside one field | [`packages/compiler/src/__tests__/scenario-csv.test.ts`](../../packages/compiler/src/__tests__/scenario-csv.test.ts)         |
| React writes a `<script>` value as escaped text and the package exposes the value unchanged                                                                                                              | [`packages/react/src/__tests__/output-safety.test.tsx`](../../packages/react/src/__tests__/output-safety.test.tsx)           |
| the preview page escapes a title and a payload that try to close its markup                                                                                                                              | [`examples/preview/src/__tests__/preview.test.tsx`](../../examples/preview/src/__tests__/preview.test.tsx)                   |
| a hostile value in a captured suite stays data in the canonical capture text                                                                                                                             | [`packages/compiler/src/__tests__/scenario-capture.test.ts`](../../packages/compiler/src/__tests__/scenario-capture.test.ts) |
| no production source in `packages/` or `examples/` writes through an HTML-parsing sink                                                                                                                   | [`test/packaging/html-sinks.test.ts`](../../test/packaging/html-sinks.test.ts)                                               |
| the CLI never emits a terminal control sequence from a document, while `--out` keeps the exact bytes                                                                                                     | `packages/compiler/src/__tests__/cli.test.ts` and `cli-suites.test.ts`                                                       |
