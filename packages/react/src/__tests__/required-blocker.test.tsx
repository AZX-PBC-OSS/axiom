// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * The React shape of an attributed missing requirement.
 *
 * A summary used to read a second list of binding-key strings to find the row a missing
 * required value belongs to. The blocker now names the field and row, the summary derives the
 * key from it, and the field's own error carries the same identity.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const ROW_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    ],
  },
];

const ROW_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_key', access: 'read_write' },
  { fieldId: 'f_amount', access: 'read_write' },
];

const REQUIRED_AMOUNT: CompiledRule = {
  ruleId: 'r_amount_required',
  kind: 'required',
  scope: 'item',
  fieldId: 'f_rows',
  targetFieldId: 'f_amount',
  evaluateOn: 'client',
  expr: TRUE,
};

const ROW_SCHEMA: CompiledSchema = {
  schemaId: 'react_required_blocker_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: ROW_FIELDS,
  rules: [REQUIRED_AMOUNT],
};

const ROW_VALUES: Readonly<Record<string, WireValue>> = {
  f_rows: [{ f_key: 'r1', f_amount: '10' }, { f_key: 'r2' }],
};

interface Log {
  readonly summaries: Map<string, FormSummary>;
  readonly fields: Map<string, FieldProps>;
}

function createLog(): Log {
  return { summaries: new Map(), fields: new Map() };
}

function SummaryReader({ log }: { readonly log: Log }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function FieldReader({
  fieldId,
  rowKey,
  log,
}: {
  readonly fieldId: string;
  readonly rowKey?: string;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  log.fields.set(rowKey === undefined ? fieldId : `${fieldId}@${rowKey}`, field);
  return <span data-testid={rowKey === undefined ? fieldId : `${fieldId}@${rowKey}`} />;
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.get('current');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

describe('a summary of a missing required member', () => {
  it('finds the row from the blocker, names its control, and submits once it is filled', () => {
    const log = createLog();
    render(
      <FormProvider compiled={ROW_SCHEMA} initialValues={ROW_VALUES} access={ROW_ACCESS}>
        <SummaryReader log={log} />
        <FieldReader fieldId="f_amount" rowKey="r2" log={log} />
      </FormProvider>,
    );

    const summary = summaryOf(log);
    expect(summary.blockers).toEqual([
      { kind: 'required', fieldId: 'f_amount', rowKey: 'r2', rowName: 'r2' },
    ]);
    // The binding key is the link from the blocker to that row's control, and the summary
    // derives it from the blocker rather than folding the fields a second time.
    expect(summary.missingRequiredFields).toEqual(['f_amount@string:r2']);
    expect(summary.verdict).toBe('BLOCKED');

    const row = log.fields.get('f_amount@r2');
    expect(row?.errors.find((error) => error.kind === 'required')).toMatchObject({
      kind: 'required',
      blocking: true,
      status: 'FAIL',
      missing: 'missing',
      fieldId: 'f_amount',
      rowKey: 'r2',
    });
    expect(row?.invalid).toBe(true);

    act(() => {
      log.fields.get('f_amount@r2')?.setValue('12');
    });

    const after = summaryOf(log);
    expect(after.blockers).toEqual([]);
    expect(after.missingRequiredFields).toEqual([]);
    expect(after.verdict).toBe('SUBMIT');
  });

  it('carries the sentence a required rule declared, when it declared one', () => {
    const schema: CompiledSchema = {
      schemaId: 'react_required_message_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'r_note_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          messageKey: 'required.note',
          expr: TRUE,
        },
      ],
    };
    const log = createLog();
    render(
      <FormProvider
        compiled={schema}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
      >
        <SummaryReader log={log} />
        <FieldReader fieldId="f_note" log={log} />
      </FormProvider>,
    );

    expect(summaryOf(log).blockers).toEqual([
      { kind: 'required', fieldId: 'f_note', messageKey: 'required.note' },
    ]);
    expect(
      log.fields.get('f_note')?.errors.find((error) => error.kind === 'required'),
    ).toMatchObject({ kind: 'required', fieldId: 'f_note', messageKey: 'required.note' });
  });
});
