# Your first form in ten minutes

In this quickstart, you will compile a schema document, evaluate a record against it, and render an interactive form using Axiom's headless React hooks. For production patterns including repeating rows, wizards, error policies, styling, and React Native, continue to [Host a form](./host-a-form.md).

## Prerequisites

- Node 24 or later and a package manager (such as pnpm).
- React 19 (plus `@types/react` if you use TypeScript).
- A TypeScript or bundler `moduleResolution` setting that supports package `exports` (`bundler`, `node16`, or `nodenext`).

Install the runtime and headless React bindings as runtime dependencies, and add the compiler and React types as dev dependencies:

```sh
pnpm add @azx-pbc/axiom-runtime @azx-pbc/axiom-react react@^19
pnpm add -D @azx-pbc/axiom-compiler @types/react
```

All Axiom packages are ESM-only and target Node 24+. Keep `@azx-pbc/axiom-compiler` in `devDependencies`: compile schemas at build time or on the server, and ship only the compiled JSON artifact to browsers and mobile apps.

## 1. Define the schema document

An Axiom form starts as a restricted-JSON document with four required top-level properties: `schemaId`, `schemaVersion`, `exprVersion`, and `fields`.

```json
{
  "schemaId": "s_first_form",
  "schemaVersion": 1,
  "exprVersion": 1,
  "fields": [{ "fieldId": "f_note", "primitive": "string", "control": "text" }]
}
```

Any scalar field whose primitive supports a UI control must specify `control`. Validation constraints like bounds and patterns are declared as rules or field constraints, separate from the control type. For the complete schema reference, see [llms.txt](../llms.txt).

## 2. Compile and evaluate

`compile()` takes the raw JSON **string**, so serialize your object with `JSON.stringify` (or pass file contents directly). Check `result.ok` before reading `result.schema`.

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

Two important details before moving on:

- **Compiling checks validity, while the publish gate checks test coverage.** When `result.ok` is `true`, your schema is structurally valid, and `result.declaredEvidence` lists any rule branches still missing test cases. To verify that every rule has passing and failing test evidence before release, see [Publishing](../authoring/publishing.md).
- **Use `evaluateSubmission()` for untrusted input.** `evaluate()` expects a typed record that already conforms to the wire format. When validating incoming API payloads, call `evaluateSubmission(artifact, body)` instead: it accepts `unknown`, rejects unexpected authority fields at their exact JSON path, and returns a structured result instead of throwing.

## 3. Render with the headless React hooks

`@azx-pbc/axiom-react` is completely headless and renders no markup of its own. Mount one `FormProvider` per form session, bind each field with `useField`, and connect the state to your own UI components. The example below compiles cleanly with TypeScript; swap the plain HTML elements for your design system components when ready.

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

`handleSubmit` runs validation and invokes your callback only when the form can be submitted, returning a Promise that resolves when submission finishes (`void` marks the click handler as intentionally fire-and-forget).

Pass the compiled artifact from step 2 as `compiled` and your loaded record as `initialValues`, and give `FormProvider` a React `key` whenever the artifact or record identity changes. Four rules of thumb to remember when building field components:

- **Access fails closed.** Mounting `FormProvider` without `overlay` or `access` makes every field `read_only`, and attempting to write throws an access error.
- **Display `field.text`, store `field.value`.** `field.text` gives you a display-ready string, while `field.value` holds the raw wire value (for example, `null` when empty, or an object for `money` fields).
- **Check `field.mayWrite` before allowing edits.** For controls without a native read-only mode (like a dropdown or checkbox), render static text or disable the control when `field.mayWrite` is `false`.
- **Gate submission on `summary.verdict`.** `summary.verdict` is `SUBMIT`, `BLOCKED`, or `UNDETERMINED`. It accounts for visibility and readiness, so a hidden field that fails a rule will not falsely block a form when nothing on screen needs user action.

## 4. What your application still owns

Axiom handles schema compilation, rule evaluation, and reactive form state. Your application remains responsible for loading records, deciding who can read and write each field, persisting submissions, and rendering the surrounding UI. Client-side access overlays control presentation and UX consistency; always redact sensitive fields before sending data to the client and authorize every write on your server. See [Architecture: boundaries](../architecture/boundaries.md) and [Adoption limits](./adoption-limits.md) for the full responsibility split.

## Next steps

- [Host a form](./host-a-form.md): Production patterns for hooks, error display, repeating rows, wizards, and styling.
- [Rules and validation](../authoring/rules-and-validation.md): Learn all rule types and how they evaluate.
- [Publishing](../authoring/publishing.md): Add the test coverage required to pass the publish gate.
- [Capabilities](../capabilities.md): Check supported v1 features before designing your form.
