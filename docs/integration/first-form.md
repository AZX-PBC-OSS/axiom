# Your first form in ten minutes

This page compiles one document, evaluates one record and paints the result with the headless
hooks. It is the shortest path through the three packages a hosted form needs. The longer task
guide beside it, [Host a form](./host-a-form.md), covers rows, wizard, errors, styling and React
Native.

Prerequisites:

- Node 24 or newer and a package manager.
- `react` 19 and, for a TypeScript host, `@types/react` installed beside it.
- A module resolver that reads an `exports` map (`bundler`, `node16` or `nodenext`).

Install the runtime and headless bindings as dependencies, and the compiler and React types as
build-time dev dependencies:

```sh
pnpm add @azx-pbc/axiom-runtime @azx-pbc/axiom-react react@^19
pnpm add -D @azx-pbc/axiom-compiler @types/react
```

The packages are published as ESM-only modules for Node `>=24`. Keep `@azx-pbc/axiom-compiler` in
`devDependencies`: a client ships the compiled artifact JSON, never the compiler.

## 1. The document

One form is one restricted-JSON document. Four root members are required: `schemaId`,
`schemaVersion`, `exprVersion` and `fields`.

```json
{
  "schemaId": "s_first_form",
  "schemaVersion": 1,
  "exprVersion": 1,
  "fields": [{ "fieldId": "f_note", "primitive": "string", "control": "text" }]
}
```

A field whose primitive admits a control must declare one. Bounds and formats are rules or field
declarations, not control keywords. The whole contract, generated from the registries, is
[llms.txt](../llms.txt).

## 2. Compile, then evaluate

`compile()` takes the document's **text**, not a parsed object. The result is a union: branch on
`ok` before reading the artifact.

```typescript
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';

const document = {
  schemaId: 's_first_form',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
};

export function buildArtifact(): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      result.diagnostics
        .map((entry) => `${entry.code} at ${entry.path}: ${entry.detail}`)
        .join('; '),
    );
  }
  return result.schema;
}

export function evaluateRecord(artifact: CompiledSchema): EvaluationReport {
  // The record is the values member; the environment states the tier. A server-tier rule
  // reports DEFERRED on a client, so a backend evaluates with its own tier.
  return evaluate(
    artifact,
    { values: { f_note: 'The lift is out of service.' } },
    { tier: 'server' },
  );
}
```

Two facts that cost first-time readers the most:

- A compile states **declared evidence**, never a publish verdict. `result.ok` means the
  document is valid; it does not mean every rule has a firing and a non-firing case. That is
  [Publishing](../authoring/publishing.md).
- `evaluate()` expects a record already in the wire contract. For a body you did not construct,
  use `evaluateSubmission(artifact, body)`: it takes `unknown`, refuses a stray authority member
  at its path, and answers a report or a refusal rather than throwing.

## 3. Paint it with the headless hooks

`@azx-pbc/axiom-react` renders nothing. Mount one `FormProvider` per open form, bind each field
with `useField`, and paint the states the binding reports. This snippet is complete enough to
typecheck; replace the plain markup with your design system.

```tsx
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';

/** The fields this principal may write. An unmentioned field resolves to `read_only`. */
const EDITABLE: readonly AccessEntry[] = [{ fieldId: 'f_note', access: 'read_write' }];

export function NotePage(props: {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
}): ReactElement {
  return (
    <FormProvider compiled={props.compiled} initialValues={props.initialValues} access={EDITABLE}>
      <h1>Note</h1>
      <NoteField />
      <SubmitButton />
    </FormProvider>
  );
}

function NoteField(): ReactNode {
  const field = useField('f_note');
  if (!field.visible) return null;
  return (
    <div>
      <label htmlFor={field.a11y.controlId}>Note</label>
      <input
        id={field.a11y.controlId}
        value={field.text}
        disabled={field.disabled}
        readOnly={!field.mayWrite}
        aria-invalid={field.a11y.invalid}
        aria-describedby={field.showError ? field.a11y.errorId : undefined}
        onChange={(event) => field.setValue(event.target.value)}
        onBlur={field.onBlur}
      />
      {field.showError ? (
        <p aria-live="polite" id={field.a11y.errorId}>
          {`Note: ${field.errors[0]?.kind ?? 'invalid'}`}
        </p>
      ) : null}
    </div>
  );
}

function SubmitButton(): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const submit = (): Promise<void> =>
    form.handleSubmit((values) => {
      console.log(values);
    });
  return (
    <div>
      <p role="status">
        {summary.verdict === 'SUBMIT'
          ? 'Ready to submit'
          : summary.verdict === 'BLOCKED'
            ? 'Fix the blocking fields'
            : 'Some checks are still open'}
      </p>
      <button type="button" onClick={() => void submit()} disabled={summary.isSubmitting}>
        Submit
      </button>
    </div>
  );
}
```

`handleSubmit` performs the submit and returns the `Promise<void>` that settles when it finishes;
`void` marks the fire-and-forget click handler.

Wire it up by passing the artifact from step 2 as `compiled` and the record your host loaded as
`initialValues`, with a stable React key when either changes. Four binding facts worth knowing
before you build a control:

- Access is fail-closed. A provider with no `overlay` and no `access` renders every field
  `read_only`; a write to one throws a refusal naming the access state.
- `field.text` is the display text; `field.value` is the wire value. A money field's value is an
  object, and an empty value is `null`.
- `field.mayWrite` is the one affordance answer. A control with no read-only state paints static
  text when it is false.
- `summary.verdict` is the submission answer: `SUBMIT`, `BLOCKED` or `UNDETERMINED`. It is not
  the report's `status`; a hidden field can fail a rule while nothing on screen needs repair.

## 4. What is still the host's

Axiom compiles, evaluates and exposes state. Your application still fetches the record, decides
who may read and write it, stores the result and paints the page. Access is presentation and
consistency, never authorisation; redact before the payload leaves the server and authorise every
write in the API. The split is stated in [Architecture: boundaries](../architecture/boundaries.md)
and in [Adoption limits](./adoption-limits.md).

## Where to go next

- [Host a form](./host-a-form.md) — the production binding surface, errors and styling.
- [Rules and validation](../authoring/rules-and-validation.md) — every rule kind and what it
  decides.
- [Publishing](../authoring/publishing.md) — the evidence a rule needs before it ships.
- [Capabilities](../capabilities.md) — check a feature before you design around it.
