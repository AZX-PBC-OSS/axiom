// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { artifactBehaviour, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { createAuthoringStore, createEmptySchema, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { compile, publishReport, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { CompileSuccess, PublishReport } from '@azx-pbc/axiom-compiler';
import { FormProvider, useForm, useFormState } from '@azx-pbc/axiom-react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The builder's own commands, all the way to a rendered and submittable form.
 *
 * The Playwright persona lane drives this pipeline through a browser; this file proves the same
 * pipeline programmatically. Every case starts from a document authored only through
 * `@azx-pbc/axiom-builder` commands, compiles the store's own bytes with
 * `@azx-pbc/axiom-compiler`, publishes what the evidence proves, and paints the published
 * artifact with `RenderedForm`. Nothing is hand-assembled between those steps.
 *
 * A fact asserted here is a fact the pipeline produced: remove the compile, the publish fold or
 * the renderer and the case fails rather than passing on a fixture that agreed with itself.
 */

afterEach(cleanup);

const SCHEMA_ID = 'journey_builder_to_form';
const VALIDATE_MESSAGE = 'The amount must not exceed 5000.00';
const VALIDATE_RULE_ID = 'r_amount_limit';
const COMPUTE_RULE_ID = 'r_line_total';

/** A money wire value, spelled the way the record carries one. */
function money(minor: string): WireValue {
  return { minor, currency: 'USD', scale: 2 };
}

/**
 * Every command the author issued, oldest first.
 *
 * The list is the document: the store starts from `createEmptySchema` and reaches the finished
 * form through these intents and no other. Rules carry the two branch vectors publishing asks
 * for (`RULES-3.1.2`), written on the rule the author added.
 */
const COMMANDS: readonly AuthoringCommand[] = [
  {
    kind: 'addField',
    field: {
      fieldId: 'f_reference',
      label: 'Case reference',
      primitive: 'string',
      control: 'text',
    },
  },
  {
    kind: 'addField',
    field: {
      fieldId: 'f_amount',
      label: 'Amount',
      primitive: 'money',
      currency: 'USD',
      scale: 2,
      control: 'money',
    },
  },
  {
    kind: 'addField',
    field: {
      fieldId: 'f_kind',
      label: 'Kind',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'STANDARD', label: 'Standard' },
        { code: 'EXCEPTION', label: 'Exception' },
      ],
    },
  },
  {
    kind: 'addRecordArray',
    array: {
      fieldId: 'f_lines',
      label: 'Lines',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      members: [
        {
          kind: 'field',
          field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
        },
        {
          kind: 'field',
          field: { fieldId: 'f_qty', label: 'Quantity', primitive: 'integer', control: 'integer' },
        },
        {
          kind: 'field',
          field: { fieldId: 'f_rate', label: 'Rate', primitive: 'integer', control: 'integer' },
        },
        {
          kind: 'field',
          field: {
            fieldId: 'f_line_total',
            label: 'Line total',
            primitive: 'integer',
            control: 'integer',
          },
        },
      ],
    },
  },
  {
    kind: 'addRule',
    rule: {
      ruleId: VALIDATE_RULE_ID,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      message: VALIDATE_MESSAGE,
      expression: { mode: 'advanced', source: 'money_minor(f_amount) <= 500000' },
      testCases: [
        { caseId: 'c_within', values: { f_amount: money('100') }, expected: 'PASS' },
        { caseId: 'c_over', values: { f_amount: money('600000') }, expected: 'FAIL' },
      ],
    },
  },
  {
    kind: 'addRule',
    rule: {
      ruleId: COMPUTE_RULE_ID,
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_total',
      expression: { mode: 'advanced', source: '$it.f_qty * $it.f_rate' },
      testCases: [
        {
          caseId: 'c_row',
          values: { f_lines: [{ f_code: 'A', f_qty: 2, f_rate: 3 }] },
          expected: 6,
        },
        {
          caseId: 'c_incomplete',
          values: { f_lines: [{ f_code: 'B' }] },
          expected: 'UNKNOWN',
        },
      ],
    },
  },
];

/** The labels the author wrote, by the field that carries them. */
const LABELS: Readonly<Record<string, string>> = {
  f_reference: 'Case reference',
  f_amount: 'Amount',
  f_kind: 'Kind',
  f_lines: 'Lines',
  f_code: 'Code',
  f_qty: 'Quantity',
  f_rate: 'Rate',
  f_line_total: 'Line total',
};

/** Plays the commands against a fresh initial document. */
function build(commands: readonly AuthoringCommand[]): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: SCHEMA_ID, defaultLocale: 'en', locales: ['en'] }),
  );
  for (const command of commands) {
    const outcome = store.dispatch(command);
    if (!outcome.ok) {
      throw new Error(
        `${command.kind} was refused at ${outcome.refusal.path}: ${outcome.refusal.detail}`,
      );
    }
  }
  return store;
}

/** The store's own bytes, compiled for the server tier the publish door admits. */
function compileOrThrow(source: string): CompileSuccess {
  const result = compile(source);
  if (!result.ok) {
    throw new Error(
      `the document did not compile:\n${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  return result;
}

interface Authored {
  readonly store: AuthoringStore;
  readonly document: AuthoringDocument;
  readonly compiled: CompileSuccess;
}

/** The whole authoring-and-compile step, from the initial document. */
function authored(commands: readonly AuthoringCommand[] = COMMANDS): Authored {
  const store = build(commands);
  const document = store.getState().document;
  return { store, document, compiled: compileOrThrow(serializeDocument(document)) };
}

interface Journey extends Authored {
  readonly report: PublishReport;
}

/** Author, compile and publish; every rendered case begins here. */
function journey(commands: readonly AuthoringCommand[] = COMMANDS): Journey {
  const flow = authored(commands);
  const verification = verifyPublishReadiness(flow.compiled.schema, {
    declarations: flow.compiled.declarationOrigins,
  });
  if (!verification.ready) {
    throw new Error(
      `the artifact is not ready to publish:\n${verification.gaps
        .map((gap) => `${gap.kind} ${gap.path}: ${gap.detail}`)
        .join('\n')}`,
    );
  }
  return { ...flow, report: publishReport(verification) };
}

/** The artifact's canonical bytes, the identity an undo has to restore. */
function artifactBytes(schema: CompiledSchema): string {
  return canonicalizeRestricted(schema);
}

/** One declared field at any nesting depth. */
function fieldById(schema: CompiledSchema, fieldId: string): CompiledField | undefined {
  const visit = (fields: readonly CompiledField[]): CompiledField | undefined => {
    for (const field of fields) {
      if (field.fieldId === fieldId) return field;
      if (field.fields !== undefined) {
        const nested = visit(field.fields);
        if (nested !== undefined) return nested;
      }
    }
    return undefined;
  };
  return visit(schema.fields);
}

/**
 * Every declared binding as writable.
 *
 * An absent access source fails closed to `read_only`, so a form the host means to fill states
 * `read_write` for every declaration, row container and row member included.
 */
function writableAccess(schema: CompiledSchema): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(schema.fields);
  return entries;
}

type Translate = (key: string, params?: Readonly<Record<string, WireValue>>) => string;

/** The artifact's own catalogue, so a rendered label is the message the document stated. */
function translatorFor(schema: CompiledSchema): Translate {
  const locale = schema.defaultLocale ?? 'en';
  return (key) => {
    const entry = schema.messages?.[key]?.[locale];
    if (entry === undefined) return key;
    return typeof entry === 'string' ? entry : entry.source;
  };
}

/** The submit-and-record harness. The verdict and the outcome are observables, not internals. */
function Harness({
  schema,
  translate,
}: {
  readonly schema: CompiledSchema;
  readonly translate: Translate;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const [outcome, setOutcome] = useState('idle');
  const submit = (): void => {
    void form.handleSubmit(
      (values) => {
        setOutcome(JSON.stringify({ kind: 'valid', values }));
      },
      (errors) => {
        setOutcome(
          JSON.stringify({
            kind: 'invalid',
            rules: errors.map((error) =>
              error.kind === 'validate' || error.kind === 'deferred' ? error.ruleId : error.kind,
            ),
          }),
        );
      },
    );
  };
  return (
    <>
      <ErrorSummary fields={schema.fields} translate={translate} />
      <RenderedForm fields={schema.fields} translate={translate} />
      <button
        type="button"
        onClick={() => {
          submit();
        }}
      >
        Submit
      </button>
      <output data-testid="verdict">{summary.verdict}</output>
      <output data-testid="outcome">{outcome}</output>
    </>
  );
}

/** Mounts the published artifact as a real session. */
function mount(schema: CompiledSchema): HTMLElement {
  const translate = translatorFor(schema);
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={{ f_lines: [] }}
      access={writableAccess(schema)}
      idPrefix="journey"
      showErrors="touched"
    >
      <Harness schema={schema} translate={translate} />
    </FormProvider>,
  );
  return container;
}

function buttonByText(container: HTMLElement, label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === label,
  );
  if (!(button instanceof HTMLButtonElement)) throw new Error(`no ${label} button`);
  return button;
}

function inputFor(container: HTMLElement, fieldId: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`[data-binding="${fieldId}"] input`);
  if (input === null) throw new Error(`no input for ${fieldId}`);
  return input;
}

function selectFor(container: HTMLElement, fieldId: string): HTMLSelectElement {
  const select = container.querySelector<HTMLSelectElement>(`[data-binding="${fieldId}"] select`);
  if (select === null) throw new Error(`no select for ${fieldId}`);
  return select;
}

/** A mandatory edit: the value commits on change. */
function writeImmediately(element: HTMLInputElement | HTMLSelectElement, value: string): void {
  fireEvent.change(element, { target: { value } });
}

/** A buffered edit: the control writes the committed value when it loses focus. */
function writeOnBlur(element: HTMLInputElement, value: string): void {
  fireEvent.change(element, { target: { value } });
  fireEvent.blur(element);
}

function rowOf(container: HTMLElement): HTMLElement {
  const row = container.querySelector<HTMLElement>('[data-records="f_lines"] [data-row]');
  if (row === null) throw new Error('no line row');
  return row;
}

/**
 * Fills every control the authored document declares, with the amount the caller states.
 *
 * The natural key is written last: changing it re-keys the row, and an input captured from the
 * row before that move is a binding for the row's old identity.
 */
function fillRecord(container: HTMLElement, amount: string): void {
  fireEvent.click(buttonByText(container, 'Add row'));
  const row = rowOf(container);
  writeOnBlur(inputFor(row, 'f_qty'), '2');
  writeOnBlur(inputFor(row, 'f_rate'), '3');
  writeImmediately(inputFor(row, 'f_code'), 'A');
  writeImmediately(inputFor(container, 'f_reference'), 'CASE-1');
  writeOnBlur(inputFor(container, 'f_amount'), amount);
  writeImmediately(selectFor(container, 'f_kind'), 'STANDARD');
}

describe('from builder commands to a rendered, submittable form', () => {
  it('compiles and publishes the authored document with no diagnostics', () => {
    const flow = journey();
    const { store, compiled, report } = flow;

    // The store accepted every command as a compilable draft, and its own reported diagnostics
    // are empty before the build compiles the same bytes.
    expect(store.getState().diagnostics).toEqual([]);
    expect(compiled.warnings).toEqual([]);
    // The embedded vectors state both reachable branches for both rules, so declared evidence
    // has no gap before the publish fold executes them.
    expect(compiled.declaredEvidence.gaps).toEqual([]);

    // Publishing is an executed verdict, not a declaration: both rules earned both branches.
    expect(report.ready).toBe(true);
    if (!report.ready) return;
    expect(
      [...report.coverage].sort((left, right) =>
        left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0,
      ),
    ).toEqual([
      { ruleId: VALIDATE_RULE_ID, kind: 'validate', attempts: 2, firing: true, nonFiring: true },
      { ruleId: COMPUTE_RULE_ID, kind: 'compute', attempts: 2, firing: true, nonFiring: true },
    ]);

    // The report names the artifact the evidence was executed against: the one the document
    // compiled to, not a hash the caller supplied.
    expect(report.behaviorHash).toBe(artifactBehaviour(compiled.schema).behaviorHash);
    // Publishing reads the artifact; it does not rewrite it, and the same document still
    // compiles to the same bytes.
    expect(artifactBytes(compiled.schema)).toBe(artifactBytes(flow.compiled.schema));
    expect(artifactBytes(compileOrThrow(serializeDocument(store.getState().document)).schema)).toBe(
      artifactBytes(compiled.schema),
    );
  });

  it('paints one labelled control per declared field', () => {
    const { compiled } = journey();
    const container = mount(compiled.schema);
    fireEvent.click(buttonByText(container, 'Add row'));

    // The array container is a region, not a control; its four members are one control each.
    const bindings = [...container.querySelectorAll<HTMLElement>('[data-binding]')]
      .map((element) => element.getAttribute('data-binding'))
      // The selector matches on the attribute's presence, so no element here lacks it.
      .filter((binding): binding is string => binding !== null)
      .sort();
    expect(bindings).toEqual([
      'f_amount',
      'f_code',
      'f_kind',
      'f_line_total',
      'f_qty',
      'f_rate',
      'f_reference',
    ]);

    for (const fieldId of bindings) {
      const controls = container.querySelectorAll(
        `[data-binding="${fieldId}"] input, [data-binding="${fieldId}"] select, ` +
          `[data-binding="${fieldId}"] textarea, [data-binding="${fieldId}"] output[data-readonly]`,
      );
      expect(controls, fieldId).toHaveLength(1);
    }

    // Every control is named with the label the document authored, not an id or a key.
    expect(screen.getByLabelText(LABELS['f_reference'] ?? '')).toBe(
      inputFor(container, 'f_reference'),
    );
    expect(screen.getByLabelText(LABELS['f_amount'] ?? '')).toBe(inputFor(container, 'f_amount'));
    expect(screen.getByLabelText(LABELS['f_kind'] ?? '')).toBe(
      container.querySelector('[data-binding="f_kind"] select'),
    );
    expect(container.querySelector('[data-records="f_lines"] legend')?.textContent).toBe(
      LABELS['f_lines'],
    );
    expect(screen.getByLabelText(LABELS['f_code'] ?? '')).toBe(
      inputFor(rowOf(container), 'f_code'),
    );
    expect(screen.getByLabelText(LABELS['f_qty'] ?? '')).toBe(inputFor(rowOf(container), 'f_qty'));
    expect(screen.getByLabelText(LABELS['f_rate'] ?? '')).toBe(
      inputFor(rowOf(container), 'f_rate'),
    );
    expect(screen.getByLabelText(LABELS['f_line_total'] ?? '')).toBe(
      container.querySelector('[data-binding="f_line_total"] output'),
    );

    // The two option labels the document stated are the two a reader can choose.
    const select = container.querySelector<HTMLSelectElement>('[data-binding="f_kind"] select');
    const options = [...(select?.querySelectorAll('option') ?? [])]
      .map((option) => option.textContent)
      .filter((text): text is string => text === 'Standard' || text === 'Exception');
    expect(options).toEqual(['Standard', 'Exception']);
  });

  it('shows the computed member only once its inputs are filled', async () => {
    const { compiled } = journey();
    const container = mount(compiled.schema);
    fireEvent.click(buttonByText(container, 'Add row'));

    const total = (): string | null =>
      container.querySelector('[data-binding="f_line_total"] output')?.textContent ?? null;

    // A fresh row has no quantity, so the writer has no value to decide.
    expect(total()).toBe('—');

    const row = rowOf(container);
    writeOnBlur(inputFor(row, 'f_qty'), '2');
    expect(total()).toBe('—');
    writeOnBlur(inputFor(row, 'f_rate'), '3');

    // The engine recomputed the member from the two inputs the user supplied.
    await waitFor(() => expect(total()).toBe('6'));
  });

  it('blocks an invalid amount and shows the rule’s message', async () => {
    const { compiled } = journey();
    const container = mount(compiled.schema);

    fireEvent.click(buttonByText(container, 'Add row'));
    const row = rowOf(container);
    writeOnBlur(inputFor(row, 'f_qty'), '2');
    writeOnBlur(inputFor(row, 'f_rate'), '3');
    writeImmediately(inputFor(row, 'f_code'), 'A');
    writeImmediately(inputFor(container, 'f_reference'), 'CASE-1');
    writeOnBlur(inputFor(container, 'f_amount'), '6000.00');
    writeImmediately(selectFor(container, 'f_kind'), 'STANDARD');

    fireEvent.click(buttonByText(container, 'Submit'));
    await waitFor(() =>
      expect(screen.getByTestId('outcome').textContent).toContain('"kind":"invalid"'),
    );

    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    expect(screen.getByTestId('outcome').textContent).toContain(`"${VALIDATE_RULE_ID}"`);
    // The control paints the sentence the author wrote, resolved through the artifact catalogue.
    const failure = container.querySelector('[data-binding="f_amount"] .ax-error');
    expect(failure?.textContent).toContain(VALIDATE_MESSAGE);
  });

  it('submits the corrected form and exports exactly the declared record', async () => {
    const { compiled } = journey();
    const container = mount(compiled.schema);
    // The first attempt is over the bound, so the session refuses it.
    fillRecord(container, '6000.00');
    fireEvent.click(buttonByText(container, 'Submit'));
    await waitFor(() =>
      expect(screen.getByTestId('outcome').textContent).toContain('"kind":"invalid"'),
    );
    // The handle returns an in-flight attempt rather than posting twice; let the refused one
    // settle before asking for the corrected one.
    await Promise.resolve();

    // The user corrects the one value the rule named and submits the same session again.
    writeOnBlur(inputFor(container, 'f_amount'), '100.00');
    fireEvent.click(buttonByText(container, 'Submit'));
    await waitFor(() =>
      expect(screen.getByTestId('outcome').textContent).toContain('"kind":"valid"'),
    );

    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    const outcome = JSON.parse(screen.getByTestId('outcome').textContent ?? '{}') as {
      readonly kind: string;
      readonly values: Readonly<Record<string, unknown>>;
    };
    expect(outcome).toEqual({
      kind: 'valid',
      values: {
        f_reference: 'CASE-1',
        f_amount: { minor: '10000', currency: 'USD', scale: 2 },
        f_kind: 'STANDARD',
        // The computed member travels with the row the writer produced it for.
        f_lines: [{ f_code: 'A', f_qty: 2, f_rate: 3, f_line_total: 6 }],
      },
    });
  });

  it('undoing the last builder command restores the compiled artifact to its previous bytes', () => {
    const last = COMMANDS[COMMANDS.length - 1];
    if (last === undefined) throw new Error('the journey states no commands');
    const store = build(COMMANDS.slice(0, -1));
    const beforeDocument = serializeDocument(store.getState().document);
    const before = compileOrThrow(beforeDocument);

    const applied = store.dispatch(last);
    expect(applied.ok).toBe(true);
    const after = compileOrThrow(serializeDocument(store.getState().document));
    // The last command moved behaviour, so the two artifacts are not one artifact.
    expect(artifactBytes(after.schema)).not.toBe(artifactBytes(before.schema));

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    const restoredDocument = serializeDocument(store.getState().document);
    expect(restoredDocument).toBe(beforeDocument);
    expect(artifactBytes(compileOrThrow(restoredDocument).schema)).toBe(
      artifactBytes(before.schema),
    );
  });

  it('round-trips every label, bound and rule through compile, publish and render', () => {
    const { compiled, document, store } = journey();
    const schema = compiled.schema;
    const beforeBytes = artifactBytes(schema);
    const beforeDocument = serializeDocument(document);
    const translate = translatorFor(schema);

    // Compile -> publish -> a second compile of the same document: byte-identical.
    expect(artifactBytes(compileOrThrow(serializeDocument(store.getState().document)).schema)).toBe(
      beforeBytes,
    );

    // Rendering the published artifact changes neither the artifact nor the document it came from,
    // and the rendered label is still the one the document stated.
    mount(schema);
    expect(screen.getByLabelText(LABELS['f_reference'] ?? '')).toBeDefined();
    expect(artifactBytes(schema)).toBe(beforeBytes);
    expect(serializeDocument(store.getState().document)).toBe(beforeDocument);

    // No label moved: each compiled declaration resolves to the words the author wrote.
    for (const [fieldId, label] of Object.entries(LABELS)) {
      const field = fieldById(schema, fieldId);
      expect(field, fieldId).toBeDefined();
      if (field?.labelKey === undefined) throw new Error(`${fieldId} states no label key`);
      expect(translate(field.labelKey), fieldId).toBe(label);
    }

    // No bound moved: the rule still targets the money field, carries the authored sentence and
    // the bound the author wrote.
    const validate = (schema.rules ?? []).find((rule) => rule.ruleId === VALIDATE_RULE_ID);
    expect(validate?.kind).toBe('validate');
    expect(validate?.fieldId).toBe('f_amount');
    if (validate?.messageKey === undefined) throw new Error('the validate rule states no message');
    expect(translate(validate.messageKey)).toBe(VALIDATE_MESSAGE);
    expect(canonicalizeRestricted(validate.expr)).toContain('f_amount');
    expect(canonicalizeRestricted(validate.expr)).toContain('500000');

    // No rule moved: the writer still owns the row member the author named.
    const compute = (schema.rules ?? []).find((rule) => rule.ruleId === COMPUTE_RULE_ID);
    expect(compute).toMatchObject({
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_total',
    });
  });
});
