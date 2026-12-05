// @vitest-environment jsdom
/**
 * The React Hook Form parity claim, proved through the public surface.
 *
 * Axiom is offered to a team that knows `react-hook-form`. This file walks the behaviours such a
 * team reaches for and asserts what Axiom actually does: the four validation modes, the
 * `formState` members, `reset`, programmatic writes and reads, `handleSubmit`, the focus target
 * of a failed submit, the array operations, and how a deferred server check is represented. A
 * behaviour Axiom deliberately does not have is asserted as absent here and listed in the
 * package README's parity table — the point is that no difference is silent.
 */
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessEntry, CompiledRule, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  fieldDomId,
  FormProvider,
  useField,
  useFieldArray,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type {
  FieldArray,
  FieldError,
  FieldProps,
  FormHandle,
  FormSummary,
  ShowErrorsPolicy,
} from '@azx-pbc/axiom-react';

afterEach(cleanup);

const BAD = 'bad';

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

/** One naming rule that fails on the value the session opens with. */
const MODES_SCHEMA: CompiledSchema = {
  schemaId: 'react_parity_modes',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_other', primitive: 'string', control: 'text' },
  ],
  rules: [
    {
      ruleId: 'r_name_not_bad',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.name',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_name' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
  ],
};

const MODES_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_name', access: 'read_write' },
  { fieldId: 'f_other', access: 'read_write' },
];

const REQUIRED_ACCESS: readonly AccessEntry[] = [
  ...MODES_ACCESS,
  { fieldId: 'f_note', access: 'read_write' },
];

const ARRAY_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

const MODES_VALUES: Readonly<Record<string, WireValue>> = { f_name: BAD, f_other: 'fine' };

const REQUIRED_RULE: CompiledRule = {
  ruleId: 'r_note_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_note',
  evaluateOn: 'client',
  expr: { kind: 'literal', domain: 'boolean', value: true },
};

/** A failing name, a missing note: the first blocker in declaration order is the name. */
const REQUIRED_SCHEMA: CompiledSchema = {
  schemaId: 'react_parity_required',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...MODES_SCHEMA.fields, { fieldId: 'f_note', primitive: 'string', control: 'text' }],
  rules: [...(MODES_SCHEMA.rules ?? []), REQUIRED_RULE],
};

/** The same form, with the required note behind a failed `enabled` rule. */
const DISABLED_REQUIRED_SCHEMA: CompiledSchema = {
  ...REQUIRED_SCHEMA,
  schemaId: 'react_parity_disabled_required',
  rules: [
    ...(REQUIRED_SCHEMA.rules ?? []),
    {
      ruleId: 'r_note_enabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
};

/** A record-scope failure: it blocks the submission and names no control. */
const RECORD_SCHEMA: CompiledSchema = {
  schemaId: 'react_parity_record',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_record',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.record',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
};

/** A natural-key array with one item rule, so a failure belongs to a row. */
const ARRAY_SCHEMA: CompiledSchema = {
  schemaId: 'react_parity_array',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_row_ok',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_row_value',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row_ok',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: '$it.f_row_value' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
  ],
};

function row(key: string, value: string): WireValue {
  return { f_row_key: key, f_row_value: value };
}

/** A check this device hands to the server: `DEFERRED`, never a decided pass or failure. */
const DEFERRED_SCHEMA: CompiledSchema = {
  schemaId: 'react_parity_deferred',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_name_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.name_server',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_name' },
          { kind: 'literal', domain: 'string', value: BAD },
        ],
      },
    },
  ],
};

/** A requirement the device cannot settle: the record is undecided, not wrong. */
const UNDETERMINED_SCHEMA: CompiledSchema = {
  schemaId: 'react_parity_undetermined',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
};

/**
 * An undecided record with no redacted requirement: a block `validate` reads the value the server
 * withheld, so the rule cannot decide and the form cannot submit. A redacted *requirement* is a
 * different fact and now submits with the check deferred (`ACCESS-3.1.2`).
 */
const UNDETERMINED_BY_RULE_SCHEMA: CompiledSchema = {
  schemaId: 'react_parity_undetermined_rule',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_name_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_name' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------------------------

interface Log {
  fields: Map<string, FieldProps>;
  summaries: Map<string, FormSummary>;
  handles: Set<FormHandle>;
  lists: Map<string, FieldArray>;
}

function createLog(): Log {
  return { fields: new Map(), summaries: new Map(), handles: new Set(), lists: new Map() };
}

function SummaryReader({ log }: { readonly log: Log }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function HandleReader({ log }: { readonly log: Log }): ReactElement {
  log.handles.add(useForm());
  return <span data-testid="handle" />;
}

function FieldReader({
  fieldId,
  rowKey,
  log,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  log.fields.set(field.bindingKey, field);
  return <span data-testid={field.bindingKey} />;
}

function RowsReader({
  fieldId,
  memberFieldId,
  log,
}: {
  readonly fieldId: string;
  readonly memberFieldId: string;
  readonly log: Log;
}): ReactElement {
  const list = useFieldArray(fieldId);
  log.lists.set('current', list);
  return (
    <ul>
      {list.rows.map((entry) => (
        <li key={entry.bindingKey}>
          <FieldReader fieldId={memberFieldId} rowKey={entry.rowKey} log={log} />
        </li>
      ))}
    </ul>
  );
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.get('current');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

function handleOf(log: Log): FormHandle {
  const [handle] = [...log.handles];
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

function listOf(log: Log): FieldArray {
  const list = log.lists.get('current');
  if (list === undefined) throw new Error('the array never rendered');
  return list;
}

function fieldOf(log: Log, fieldId: string): FieldProps {
  for (const field of log.fields.values()) {
    if (field.fieldId === fieldId && field.rowKey === undefined) return field;
  }
  throw new Error(`${fieldId} never rendered`);
}

function rowFieldOf(log: Log, fieldId: string, rowKey: string): FieldProps {
  for (const field of log.fields.values()) {
    if (field.fieldId === fieldId && field.rowKey === rowKey) return field;
  }
  throw new Error(`${fieldId} row ${rowKey} never rendered`);
}

interface MountOptions {
  readonly schema: CompiledSchema;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly access?: readonly AccessEntry[];
  readonly display?: ShowErrorsPolicy;
  readonly fields?: readonly { readonly fieldId: string; readonly rowKey?: string }[];
  readonly array?: string;
  readonly redacted?: readonly { readonly fieldId: string }[];
  readonly mountHandle?: boolean;
}

/** Mounts one session with a summary, an optional handle and the bindings the case reads. */
function mount(options: MountOptions): Log {
  const log = createLog();
  render(
    <FormProvider
      compiled={options.schema}
      initialValues={options.values}
      access={options.access ?? MODES_ACCESS}
      idPrefix="parity"
      {...(options.display === undefined ? {} : { showErrors: options.display })}
      {...(options.redacted === undefined ? {} : { redacted: options.redacted })}
    >
      <SummaryReader log={log} />
      {options.mountHandle === false ? null : <HandleReader log={log} />}
      {options.array === undefined ? null : (
        <RowsReader fieldId={options.array} memberFieldId="f_row_value" log={log} />
      )}
      {(options.fields ?? []).map((entry) => (
        <FieldReader
          key={`${entry.fieldId}@${String(entry.rowKey)}`}
          fieldId={entry.fieldId}
          {...(entry.rowKey === undefined ? {} : { rowKey: entry.rowKey })}
          log={log}
        />
      ))}
    </FormProvider>,
  );
  return log;
}

// ---------------------------------------------------------------------------------------------
// 1. Validation modes
// ---------------------------------------------------------------------------------------------

interface ModeCase {
  readonly mode: ShowErrorsPolicy;
  readonly revealsOnChange: boolean;
  readonly revealsOnBlur: boolean;
}

/**
 * The real timing of each policy. Evaluation is live in every one of them — only the moment a
 * failure is *revealed* moves. A visit is a blur or a deliberate write, so `touched` reveals on
 * either; `submit` waits for an attempt; `always` never waits, which the first case below states
 * by asserting the reveal before any event at all.
 */
const MODE_CASES: readonly ModeCase[] = [
  { mode: 'touched', revealsOnChange: true, revealsOnBlur: true },
  { mode: 'always', revealsOnChange: true, revealsOnBlur: true },
  { mode: 'submit', revealsOnChange: false, revealsOnBlur: false },
];

describe('validation modes', () => {
  it.each(MODE_CASES)('$mode reveals on its own event, at the earliest', (entry) => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      display: entry.mode,
      fields: [{ fieldId: 'f_name' }],
    });
    const field = fieldOf(log, 'f_name');

    // The opening value fails the rule. Evaluation already decided it; only `always` announces
    // it before an event, which is what stops an untouched control being called invalid.
    expect(field.invalid).toBe(true);
    expect(field.showError).toBe(entry.mode === 'always');

    act(() => {
      fieldOf(log, 'f_name').onChange('worse');
    });
    const afterChange = fieldOf(log, 'f_name');
    expect(afterChange.showError).toBe(entry.revealsOnChange);

    act(() => {
      fieldOf(log, 'f_name').onBlur();
    });
    // A mode that revealed on change stays revealed on blur; a change is never *un*-revealed.
    expect(fieldOf(log, 'f_name').showError).toBe(entry.revealsOnChange || entry.revealsOnBlur);
  });

  it.each(MODE_CASES)('$mode reveals on a failed submit', (entry) => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      display: entry.mode,
      fields: [{ fieldId: 'f_name' }],
    });

    act(() => {
      void handleOf(log).handleSubmit(() => undefined);
    });

    // A submit attempt reveals in every mode; it is the only moment `onSubmit` waits for.
    expect(fieldOf(log, 'f_name').showError).toBe(true);
  });

  it('defaults to touched: a change or a blur reveals before any submit', async () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      fields: [{ fieldId: 'f_name' }],
    });

    act(() => {
      fieldOf(log, 'f_name').onChange('worse');
    });
    // The default policy paints a failure once the user has deliberately written the binding,
    // with no submit attempted: an untouched control is still silent.
    expect(fieldOf(log, 'f_name').showError).toBe(true);
    expect(summaryOf(log).submitCount).toBe(0);

    act(() => {
      fieldOf(log, 'f_name').onBlur();
    });
    expect(fieldOf(log, 'f_name').showError).toBe(true);

    await act(async () => {
      await handleOf(log).handleSubmit(() => undefined);
    });
    expect(summaryOf(log).isSubmitted).toBe(true);
    expect(summaryOf(log).verdict).toBe('BLOCKED');
    expect(fieldOf(log, 'f_name').invalid).toBe(true);
    expect(fieldOf(log, 'f_name').showError).toBe(true);
  });

  it('keeps evaluation live under submit: a valid edit clears invalid before any reveal', () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      display: 'submit',
      fields: [{ fieldId: 'f_name' }],
    });
    expect(summaryOf(log).isValid).toBe(false);

    act(() => {
      fieldOf(log, 'f_name').onChange('ok');
    });

    // React Hook Form's `mode` decides when validation *runs*; Axiom evaluates every pass and
    // only defers the reveal. So `invalid` and `isValid` are already correct here, with no
    // submit attempted and no error ever painted.
    expect(fieldOf(log, 'f_name').invalid).toBe(false);
    expect(fieldOf(log, 'f_name').showError).toBe(false);
    expect(summaryOf(log).isValid).toBe(true);
    expect(summaryOf(log).verdict).toBe('SUBMIT');
  });
});

// ---------------------------------------------------------------------------------------------
// 2. formState parity
// ---------------------------------------------------------------------------------------------

function isValidAgreesWithTheErrors(summary: FormSummary): boolean {
  return (
    summary.isValid ===
    (!summary.errors.some((error) => error.blocking) &&
      !summary.blockers.some((blocker) => blocker.kind === 'gate'))
  );
}

describe('the form summary', () => {
  it('states every documented member with the meaning it names', () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      fields: [{ fieldId: 'f_name' }],
    });
    const summary = summaryOf(log);

    // The per-binding error is a tagged object: `kind` and the artifact's `messageKey`, never
    // React Hook Form's `{ type, message }`. The host translates the key.
    expect(summary.errors).toEqual([
      {
        kind: 'validate',
        blocking: true,
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.name',
        ruleId: 'r_name_not_bad',
      },
    ]);
    expect(summary.isDirty).toBe(false);
    expect(summary.dirtyFields).toEqual([]);
    expect(summary.touchedFields).toEqual([]);
    expect(summary.isValid).toBe(false);
    expect(summary.isSubmitted).toBe(false);
    expect(summary.isSubmitting).toBe(false);
    expect(summary.isSubmitSuccessful).toBe(false);
    expect(summary.submitCount).toBe(0);
    expect(isValidAgreesWithTheErrors(summary)).toBe(true);

    act(() => {
      fieldOf(log, 'f_name').onChange('worse');
      fieldOf(log, 'f_name').onBlur();
    });

    const edited = summaryOf(log);
    expect(edited.isDirty).toBe(true);
    expect(edited.dirtyFields).toEqual(['f_name']);
    expect(edited.touchedFields).toEqual(['f_name']);
    expect(isValidAgreesWithTheErrors(edited)).toBe(true);
  });

  it('isValid is the field-error fold, not a second submission verdict', () => {
    // A record-scope rule fails. Nothing a control shows is invalid and `errors` is empty, so
    // `isValid` is true — while the verdict is BLOCKED and the blocker names the rule. The two
    // answer different questions on purpose; `verdict` is the one to gate a submission on.
    const log = mount({
      schema: RECORD_SCHEMA,
      values: { f_name: 'ok' },
      fields: [{ fieldId: 'f_name' }],
    });
    const summary = summaryOf(log);

    expect(summary.errors).toEqual([]);
    expect(summary.isValid).toBe(true);
    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_record', messageKey: 'validate.record' },
    ]);
    expect(isValidAgreesWithTheErrors(summary)).toBe(true);
  });

  it('sets isSubmitSuccessful on a valid submit and clears it on the next attempt', async () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      fields: [{ fieldId: 'f_name' }],
    });
    act(() => {
      fieldOf(log, 'f_name').onChange('ok');
    });

    await act(async () => {
      await handleOf(log).handleSubmit(() => undefined);
    });
    const succeeded = summaryOf(log);
    expect(succeeded.isSubmitted).toBe(true);
    expect(succeeded.submitCount).toBe(1);
    expect(succeeded.isSubmitting).toBe(false);
    expect(succeeded.isSubmitSuccessful).toBe(true);

    // A new attempt clears the flag before it decides, so a previous success is never shown
    // beside this attempt's failure.
    act(() => {
      fieldOf(log, 'f_name').onChange(BAD);
    });
    await act(async () => {
      await handleOf(log).handleSubmit(() => undefined);
    });
    const failed = summaryOf(log);
    expect(failed.submitCount).toBe(2);
    expect(failed.isSubmitSuccessful).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. reset
// ---------------------------------------------------------------------------------------------

describe('reset', () => {
  it('restores the opening record and clears dirty, touched and the submit facts', async () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      fields: [{ fieldId: 'f_name' }],
    });
    act(() => {
      fieldOf(log, 'f_name').onChange('ok');
      fieldOf(log, 'f_name').onBlur();
    });
    await act(async () => {
      await handleOf(log).handleSubmit(() => undefined);
    });
    expect(summaryOf(log).isDirty).toBe(true);
    expect(summaryOf(log).isSubmitSuccessful).toBe(true);

    act(() => {
      handleOf(log).reset();
    });

    const reset = summaryOf(log);
    expect(fieldOf(log, 'f_name').value).toBe(BAD);
    expect(fieldOf(log, 'f_name').dirty).toBe(false);
    expect(fieldOf(log, 'f_name').touched).toBe(false);
    expect(reset.isDirty).toBe(false);
    expect(reset.dirtyFields).toEqual([]);
    expect(reset.touchedFields).toEqual([]);
    expect(reset.isSubmitted).toBe(false);
    expect(reset.submitCount).toBe(0);
    expect(reset.isSubmitSuccessful).toBe(false);
  });

  it('re-baselines from new values, so the reset record is not itself an edit', () => {
    const log = mount({
      schema: ARRAY_SCHEMA,
      values: { f_rows: [row('r0', BAD)] },
      access: ARRAY_ACCESS,
      array: 'f_rows',
    });
    act(() => {
      rowFieldOf(log, 'f_row_value', 'r0').onChange('ok');
      listOf(log).append(row('r1', 'ok'));
    });
    expect(summaryOf(log).isDirty).toBe(true);

    act(() => {
      handleOf(log).reset({
        f_rows: [row('r0', 'fresh'), row('r1', 'fresh')],
      });
    });

    // The row baselines are the new record: neither row is dirty or touched.
    expect(rowFieldOf(log, 'f_row_value', 'r0').value).toBe('fresh');
    expect(rowFieldOf(log, 'f_row_value', 'r0').dirty).toBe(false);
    expect(rowFieldOf(log, 'f_row_value', 'r0').touched).toBe(false);
    expect(rowFieldOf(log, 'f_row_value', 'r1').dirty).toBe(false);
    expect(summaryOf(log).dirtyFields).toEqual([]);
    expect(summaryOf(log).touchedFields).toEqual([]);
  });

  it('does not fire the submit path', async () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      fields: [{ fieldId: 'f_name' }],
    });
    act(() => {
      fieldOf(log, 'f_name').onChange('ok');
    });
    const onValid = vi.fn<(values: Readonly<Record<string, unknown>>) => void>();
    const onInvalid =
      vi.fn<(errors: readonly FieldError[], blockers: readonly unknown[]) => void>();
    await act(async () => {
      await handleOf(log).handleSubmit(onValid, onInvalid);
    });
    expect(onValid).toHaveBeenCalledTimes(1);

    act(() => {
      handleOf(log).reset();
    });

    expect(onValid).toHaveBeenCalledTimes(1);
    expect(onInvalid).not.toHaveBeenCalled();
    expect(summaryOf(log).submitCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 4. setValue / getValues
// ---------------------------------------------------------------------------------------------

describe('a programmatic write', () => {
  it('is consistent between the control and the handle', () => {
    // React Hook Form offers `shouldValidate` / `shouldDirty` / `shouldTouch`. Axiom has one
    // behaviour instead of three flags, and it must be the same one through either entry point:
    // evaluation is live, dirty is derived from the record's baseline, and a write is not a
    // visit. A deliberate write is what `touched` reveals on, and the two entry points are the
    // one place they used to disagree.
    const viaControl = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      display: 'touched',
      fields: [{ fieldId: 'f_name' }],
    });
    const viaHandle = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      display: 'touched',
      fields: [{ fieldId: 'f_name' }],
    });

    act(() => {
      fieldOf(viaControl, 'f_name').onChange('worse');
      handleOf(viaHandle).setValue('f_name', 'worse');
    });

    for (const log of [viaControl, viaHandle]) {
      expect(fieldOf(log, 'f_name').value).toBe('worse');
      // Evaluated: the new value is still a failure, so `invalid` holds in both.
      expect(fieldOf(log, 'f_name').invalid).toBe(true);
      // Revealed by the `onChange` rule in both: a programmatic write is a write to the binding.
      expect(fieldOf(log, 'f_name').showError).toBe(true);
      // Dirty in both, because the record moved from its baseline.
      expect(fieldOf(log, 'f_name').dirty).toBe(true);
      expect(summaryOf(log).dirtyFields).toEqual(['f_name']);
      // Touched in both: a deliberate write is a visit, whether it came from the control or
      // the handle. `dirty` still answers whether the record moved.
      expect(fieldOf(log, 'f_name').touched).toBe(true);
      expect(summaryOf(log).touchedFields).toEqual(['f_name']);
    }
  });

  it('evaluates live and marks dirty, and a write equal to the baseline is not dirty', () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      fields: [{ fieldId: 'f_name' }],
    });

    act(() => {
      handleOf(log).setValue('f_name', 'ok');
    });
    expect(fieldOf(log, 'f_name').invalid).toBe(false);
    expect(summaryOf(log).isValid).toBe(true);
    expect(summaryOf(log).dirtyFields).toEqual(['f_name']);

    act(() => {
      handleOf(log).setValue('f_name', BAD);
    });
    expect(fieldOf(log, 'f_name').dirty).toBe(false);
    expect(summaryOf(log).isDirty).toBe(false);
  });

  it('getValues is the committed record, and a copy of it', () => {
    const log = mount({
      schema: REQUIRED_SCHEMA,
      values: { ...MODES_VALUES, f_note: 'note' },
      access: REQUIRED_ACCESS,
      fields: [{ fieldId: 'f_name' }],
    });

    act(() => {
      handleOf(log).setValue('f_name', 'ok');
    });
    const values = handleOf(log).getValues();
    expect(values['f_name']).toBe('ok');
    expect(values['f_note']).toBe('note');

    // A caller that edits the answer cannot move the session under its next pass.
    Reflect.set(values, 'f_name', 'edited-outside');
    expect(handleOf(log).getValues()['f_name']).toBe('ok');
  });

  it('getValues keeps what the submission projection excludes', () => {
    // `getValues` is the host's own draft state; `exportSubmission` is the projection to send.
    // A hidden value and a write_only value the session wrote are in the first and not the
    // second, which is the difference a host persisting a draft depends on.
    const schema: CompiledSchema = {
      schemaId: 'react_parity_values',
      schemaVersion: 1,
      exprVersion: 1,
      onHide: 'exclude',
      fields: [
        { fieldId: 'f_open', primitive: 'string', control: 'text' },
        { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    };
    const log = mount({
      schema,
      values: { f_open: 'shown', f_hidden: 'HIDDEN-SENTINEL', f_secret: 'STORED-SECRET' },
      access: [
        { fieldId: 'f_open', access: 'read_write' },
        { fieldId: 'f_hidden', access: 'hidden' },
        { fieldId: 'f_secret', access: 'write_only' },
      ],
      fields: [{ fieldId: 'f_open' }],
    });

    const values = handleOf(log).getValues();
    expect(values['f_hidden']).toBe('HIDDEN-SENTINEL');
    expect(values['f_secret']).toBe('STORED-SECRET');
    expect(handleOf(log).exportSubmission()).not.toHaveProperty('f_hidden');
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Submit
// ---------------------------------------------------------------------------------------------

describe('handleSubmit', () => {
  it('runs onValid only on SUBMIT, and onInvalid names the blockers otherwise', async () => {
    const log = mount({
      schema: RECORD_SCHEMA,
      values: { f_name: 'ok' },
      fields: [{ fieldId: 'f_name' }],
    });
    const onValid = vi.fn();
    const onInvalid =
      vi.fn<(errors: readonly FieldError[], blockers: readonly unknown[]) => void>();

    await act(async () => {
      await handleOf(log).handleSubmit(onValid, onInvalid);
    });

    expect(onValid).not.toHaveBeenCalled();
    expect(onInvalid).toHaveBeenCalledTimes(1);
    const [errors, blockers] = onInvalid.mock.calls[0] ?? [[], []];
    expect(errors).toEqual([]);
    expect(blockers).toEqual([{ kind: 'rule', ruleId: 'r_record', messageKey: 'validate.record' }]);
  });

  it('does not run onValid for an undecided record, and names the open question in state', async () => {
    // A requirement the server must settle is `UNDETERMINED`: nothing decided is wrong and no
    // blocker can name a control, so `onInvalid` is called with empty lists. `verdict` is what
    // says the submission may not proceed, and `undeterminedChecks` says why.
    const log = mount({
      schema: UNDETERMINED_BY_RULE_SCHEMA,
      // No reading: the block check cannot decide, which is `UNKNOWN`, not a server handoff.
      values: {},
      fields: [{ fieldId: 'f_name' }],
    });
    const onValid = vi.fn();
    const onInvalid =
      vi.fn<(errors: readonly FieldError[], blockers: readonly unknown[]) => void>();

    await act(async () => {
      await handleOf(log).handleSubmit(onValid, onInvalid);
    });

    expect(onValid).not.toHaveBeenCalled();
    expect(onInvalid).toHaveBeenCalledTimes(1);
    const [errors, blockers] = onInvalid.mock.calls[0] ?? [[], []];
    expect(errors).toEqual([]);
    expect(blockers).toEqual([]);

    const summary = summaryOf(log);
    expect(summary.verdict).toBe('UNDETERMINED');
    expect(summary.undeterminedChecks.length).toBeGreaterThan(0);
    expect(summary.undeterminedChecks).toEqual([
      { kind: 'rule', ruleId: 'r_name_check', fieldId: 'f_name', messageKey: 'm.check' },
    ]);
  });

  it('coalesces a second submit while one is in flight', async () => {
    const log = mount({
      schema: MODES_SCHEMA,
      values: MODES_VALUES,
      fields: [{ fieldId: 'f_name' }],
    });
    act(() => {
      fieldOf(log, 'f_name').onChange('ok');
    });
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onValid = vi.fn(async () => {
      await gate;
    });
    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = handleOf(log).handleSubmit(onValid);
      second = handleOf(log).handleSubmit(onValid);
    });
    expect(second).toBe(first);
    expect(onValid).toHaveBeenCalledTimes(1);
    expect(summaryOf(log).isSubmitting).toBe(true);

    release();
    await act(async () => {
      await Promise.all([first, second]);
    });
    expect(summaryOf(log).isSubmitting).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 6. Focus management
// ---------------------------------------------------------------------------------------------

describe('the focus target of a failed submit', () => {
  it('names the first visible blocking binding, whose control id a host focuses', async () => {
    const log = mount({
      schema: REQUIRED_SCHEMA,
      values: MODES_VALUES,
      access: REQUIRED_ACCESS,
      display: 'submit',
      fields: [{ fieldId: 'f_name' }, { fieldId: 'f_note' }],
    });

    await act(async () => {
      await handleOf(log).handleSubmit(() => undefined);
    });

    const summary = summaryOf(log);
    const name = fieldOf(log, 'f_name');
    // Declaration order: the failing name blocks first, ahead of the missing note.
    expect(summary.firstErrorBindingKey).toBe(name.bindingKey);
    expect(name.visible).toBe(true);
    // This control can genuinely take focus: it is enabled and a user write reaches it.
    expect(name.enabled).toBe(true);
    expect(name.mayWrite).toBe(true);
    expect(name.a11y.disabled).toBe(false);
    // The id a host focuses is the one the control rendered.
    expect(fieldDomId('parity', summary.firstErrorBindingKey ?? '')).toBe(name.a11y.controlId);
  });

  it('names a row binding when the first blocker is one row', async () => {
    const log = mount({
      schema: ARRAY_SCHEMA,
      values: { f_rows: [row('r0', BAD), row('r1', 'ok')] },
      access: ARRAY_ACCESS,
      array: 'f_rows',
    });

    await act(async () => {
      await handleOf(log).handleSubmit(() => undefined);
    });

    const failing = rowFieldOf(log, 'f_row_value', 'r0');
    expect(summaryOf(log).firstErrorBindingKey).toBe(failing.bindingKey);
    expect(fieldDomId('parity', failing.bindingKey)).toBe(failing.a11y.controlId);
  });

  it('is absent when only a record-scope reason blocks', () => {
    const log = mount({
      schema: RECORD_SCHEMA,
      values: { f_name: 'ok' },
      fields: [{ fieldId: 'f_name' }],
    });
    expect(summaryOf(log).firstErrorBindingKey).toBeUndefined();
    expect(summaryOf(log).verdict).toBe('BLOCKED');
  });

  it('still names a visible blocker a failed enabled rule makes unfocusable', () => {
    // Axiom reports the truth rather than hiding a blocker the user cannot act on. The artifact
    // asked for a value behind a failed `enabled` rule; the host renders it disabled and must
    // explain the design error rather than silently focus something else.
    const log = mount({
      schema: DISABLED_REQUIRED_SCHEMA,
      values: MODES_VALUES,
      access: REQUIRED_ACCESS,
      fields: [{ fieldId: 'f_note' }],
    });

    const note = fieldOf(log, 'f_note');
    // The name's validate rule blocks first here, so read the note itself rather than the
    // summary's first target.
    expect(note.visible).toBe(true);
    expect(note.enabled).toBe(false);
    expect(note.disabled).toBe(true);
    expect(note.required).toBe(true);
    expect(note.errors.map((error) => error.kind)).toContain('required');
    expect(summaryOf(log).missingRequiredFields).toContain(note.bindingKey);
  });
});

// ---------------------------------------------------------------------------------------------
// 7. Arrays
// ---------------------------------------------------------------------------------------------

describe('array operations', () => {
  it('offers append, insert, remove, move, moveRow and replace', () => {
    const log = mount({
      schema: ARRAY_SCHEMA,
      values: { f_rows: [row('r0', 'ok')] },
      access: ARRAY_ACCESS,
      array: 'f_rows',
    });
    const list = listOf(log);
    for (const name of ['append', 'insert', 'remove', 'move', 'moveRow', 'replace'] as const) {
      expect(typeof list[name]).toBe('function');
    }
    expect(list.mutations).toEqual({
      append: true,
      insert: true,
      remove: true,
      move: false,
      replace: true,
    });
  });

  it('keeps a row object across a move and a failure on the row it names', () => {
    const log = mount({
      schema: ARRAY_SCHEMA,
      values: { f_rows: [row('r0', BAD), row('r1', 'ok'), row('r2', BAD)] },
      access: ARRAY_ACCESS,
      array: 'f_rows',
    });
    const before = listOf(log).rows;
    const [r0, r1, r2] = before;
    expect(r0).toBeDefined();
    expect(r1).toBeDefined();
    expect(r2).toBeDefined();
    if (r0 === undefined || r1 === undefined || r2 === undefined) return;

    act(() => {
      listOf(log).move(0, 2);
    });

    // The row objects are the identities that moved, not new objects at new positions.
    const after = listOf(log).rows;
    expect(after[0]).toBe(r1);
    expect(after[1]).toBe(r2);
    expect(after[2]).toBe(r0);
    expect(rowFieldOf(log, 'f_row_value', 'r0').errors.map((error) => error.kind)).toEqual([
      'validate',
    ]);
    expect(rowFieldOf(log, 'f_row_value', 'r1').errors).toEqual([]);
  });

  it('replace keeps the identity of a surviving natural key and each failure on its row', () => {
    const log = mount({
      schema: ARRAY_SCHEMA,
      values: { f_rows: [row('r0', BAD), row('r1', 'ok'), row('r2', BAD)] },
      access: ARRAY_ACCESS,
      array: 'f_rows',
    });
    const before = listOf(log).rows;
    const [r0, , r2] = before;
    expect(r0).toBeDefined();
    expect(r2).toBeDefined();
    if (r0 === undefined || r2 === undefined) return;

    act(() => {
      listOf(log).replace([row('r0', 'ok'), row('r2', BAD), row('r3', 'ok')]);
    });

    // r1 is gone, r3 is new, and the two surviving keys keep the objects they had.
    const after = listOf(log).rows;
    expect(after.map((entry) => String(entry.rowKey))).toEqual(['r0', 'r2', 'r3']);
    expect(after[0]).toBe(r0);
    expect(after[1]).toBe(r2);

    // The failure follows the key: r0 was replaced with a passing value, r2 still fails, and
    // the new r3 starts clean.
    expect(rowFieldOf(log, 'f_row_value', 'r0').errors).toEqual([]);
    expect(rowFieldOf(log, 'f_row_value', 'r2').errors.map((error) => error.kind)).toEqual([
      'validate',
    ]);
    expect(rowFieldOf(log, 'f_row_value', 'r3').errors).toEqual([]);
  });

  it('advertises no structural write on a read_only container', () => {
    const log = mount({
      schema: ARRAY_SCHEMA,
      values: { f_rows: [row('r0', 'ok')] },
      access: [
        { fieldId: 'f_rows', access: 'read_only' },
        { fieldId: 'f_row_key', access: 'read_only' },
        { fieldId: 'f_row_value', access: 'read_write' },
      ],
      array: 'f_rows',
    });
    expect(listOf(log).mutations).toEqual({
      append: false,
      insert: false,
      remove: false,
      move: false,
      replace: false,
    });
  });
});

// ---------------------------------------------------------------------------------------------
// 8. Async
// ---------------------------------------------------------------------------------------------

describe('a deferred server check', () => {
  it('is pending, never a decided pass, and is not announced as busy at rest', () => {
    const log = mount({
      schema: DEFERRED_SCHEMA,
      values: { f_name: 'ok' },
      fields: [{ fieldId: 'f_name' }],
    });
    const field = fieldOf(log, 'f_name');
    const summary = summaryOf(log);

    // The check exists and is not a failure. It is `DEFERRED`, not a decided pass or fail.
    expect(field.errors).toEqual([
      {
        kind: 'deferred',
        blocking: false,
        severity: 'block',
        status: 'DEFERRED',
        messageKey: 'validate.name_server',
        ruleId: 'r_name_server',
      },
    ]);
    expect(field.invalid).toBe(false);
    expect(field.showError).toBe(false);
    // At rest the control is not loading: the handoff is a fact, not a spinner.
    expect(field.a11y.busy).toBe(false);
    expect(summary.hasDeferredChecks).toBe(true);
    // `isValid`/`verdict` speak about what this device decided; the pending check is the
    // separate `hasDeferredChecks` fact, so neither claims the server answered.
    expect(summary.isValid).toBe(true);
    expect(summary.verdict).toBe('SUBMIT');
  });

  it('reports the one moment the answer is in flight as busy', async () => {
    const log = mount({
      schema: DEFERRED_SCHEMA,
      values: { f_name: 'ok' },
      fields: [{ fieldId: 'f_name' }],
      mountHandle: true,
    });
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onValid = vi.fn(async () => {
      await gate;
    });
    let run: Promise<void> = Promise.resolve();
    act(() => {
      run = handleOf(log).handleSubmit(onValid);
    });

    expect(summaryOf(log).isSubmitting).toBe(true);
    expect(fieldOf(log, 'f_name').a11y.busy).toBe(true);

    release();
    await act(async () => {
      await run;
    });
    expect(summaryOf(log).isSubmitting).toBe(false);
    expect(fieldOf(log, 'f_name').a11y.busy).toBe(false);
  });

  it('hands a redacted required value to the server without accusing the user', () => {
    const log = mount({
      schema: UNDETERMINED_SCHEMA,
      values: { f_name: 'stored' },
      redacted: [{ fieldId: 'f_name' }],
      access: [{ fieldId: 'f_name', access: 'read_write' }],
      fields: [{ fieldId: 'f_name' }],
    });
    const summary = summaryOf(log);
    const field = fieldOf(log, 'f_name');

    // No decided failure is accused of the user, and no value is claimed: the server holds it,
    // so the requirement is the server's to enforce and the record submits with a handoff.
    expect(field.errors).toEqual([]);
    expect(field.invalid).toBe(false);
    expect(summary.errors).toEqual([]);
    expect(summary.blockers).toEqual([]);
    expect(summary.isValid).toBe(true);
    expect(summary.verdict).toBe('SUBMIT');
    expect(summary.hasDeferredChecks).toBe(true);
    expect(summary.undeterminedChecks).toEqual([]);
  });
});
