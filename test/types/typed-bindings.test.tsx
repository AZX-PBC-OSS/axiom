// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { defineDocument } from '@azx-pbc/axiom-builder';
import {
  FormProvider,
  seededIdFactory,
  useField,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type {
  BindingKeyOf,
  Proposal,
  ProposalRefusal,
  SubmitOptions,
  TypedFieldProps,
  TypedFormHandle,
  TypedFormSummary,
} from '@azx-pbc/axiom-react';
import type {
  EngineOutcome,
  FieldIdsOf,
  MoneyValue,
  QuantityValue,
  RecordOf,
  RowKeyRequirementOf,
  RuleIdsOf,
  SessionRefusal,
  ShapeOfArtifact,
  WireValue,
  WireValueOf,
} from '@azx-pbc/axiom-runtime';

/**
 * The typed definition lane.
 *
 * `defineDocument` compiles an authored literal and remembers its shape in the type. Every
 * `@ts-expect-error` below is a pin: a refactor that widens a field id back to `string`, drops a
 * row-key requirement, or states the record as `Record<string, unknown>` makes its directive
 * unused and `pnpm typecheck` fails. Each pin sits beside a legal call of the same shape, so a
 * type that became too narrow fails here too.
 *
 * The same tests then call each refused combination. The directives prove the compiler refuses
 * it; the render proves the runtime does, with the artifact's own refusal rather than a plausible
 * default. `useField`'s untyped door is pinned separately in `cannot-state.test.ts` and
 * `test/usability/naming-and-typing.test.ts`; it is unchanged.
 */

const DOCUMENT = {
  schemaId: 's_typed_bindings',
  schemaVersion: 1,
  exprVersion: 1,
  messages: {
    'field.total.label': { en: 'Total' },
    'field.note.label': { en: 'Note' },
    'field.due.label': { en: 'Due' },
    'field.rows.label': { en: 'Rows' },
    'field.row_id.label': { en: 'Row id' },
    'field.row_name.label': { en: 'Row name' },
    'field.tags.label': { en: 'Tags' },
    'field.flags.label': { en: 'Flags' },
    'field.moments.label': { en: 'Moments' },
    'field.clock.label': { en: 'Clock' },
    'field.mass.label': { en: 'Mass' },
    'field.weights.label': { en: 'Weights' },
    'rule.note.message': { en: 'Write a note' },
  },
  fields: [
    {
      fieldId: 'f_total',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      labelKey: 'field.total.label',
    },
    { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note.label' },
    { fieldId: 'f_due', primitive: 'date', control: 'date', labelKey: 'field.due.label' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      labelKey: 'field.rows.label',
      rowKey: { mode: 'natural', fieldId: 'f_row_id' },
      fields: [
        {
          fieldId: 'f_row_id',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.row_id.label',
        },
        {
          fieldId: 'f_row_name',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.row_name.label',
        },
      ],
    },
    {
      fieldId: 'f_tags',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.tags.label',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
    },
    {
      fieldId: 'f_flags',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.flags.label',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'boolean' },
    },
    {
      fieldId: 'f_moments',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.moments.label',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'instant' },
    },
    {
      fieldId: 'f_clock',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.clock.label',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'time' },
    },
    {
      fieldId: 'f_mass',
      primitive: 'quantity',
      control: 'quantity',
      units: ['kg'],
      labelKey: 'field.mass.label',
    },
    {
      fieldId: 'f_weights',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.weights.label',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'quantity', units: ['kg'] },
    },
  ],
  layout: [],
  rules: [
    {
      ruleId: 'r_note',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'rule.note.message',
      expr: 'len(f_note) >= 1',
    },
  ],
} as const;

const def = defineDocument(DOCUMENT);
type Shape = ShapeOfArtifact<typeof def>;

const EXPORT_REFUSAL_DOCUMENT = {
  schemaId: 's_typed_export_refusal',
  schemaVersion: 1,
  exprVersion: 1,
  messages: {},
  fields: [
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_hidden'],
    },
  ],
  layout: [],
  rules: [],
} as const;
const exportRefusalDef = defineDocument(EXPORT_REFUSAL_DOCUMENT);
type ExportRefusalShape = ShapeOfArtifact<typeof exportRefusalDef>;

/** The record the session opens with: one addressed row, so a row binding can be read. */
const INITIAL_VALUES: Readonly<Record<string, WireValue>> = {
  f_total: { minor: '1250', currency: 'AUD', scale: 2 },
  f_note: 'hello',
  f_due: '2026-01-31',
  f_rows: [{ f_row_id: 'row_1', f_row_name: 'One' }],
  f_tags: ['a'],
  f_flags: [true, false],
  f_moments: ['2026-01-31T00:00:00.000Z'],
  f_clock: ['09:30'],
  f_mass: { value: '2', unit: 'kg' },
  f_weights: [{ value: '2', unit: 'kg' }],
};

afterEach(cleanup);

function Provider({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <FormProvider
      compiled={def}
      initialValues={INITIAL_VALUES}
      idFactory={seededIdFactory('typed-bindings')}
    >
      {children}
    </FormProvider>
  );
}

describe('the definition carries the declared shape', () => {
  it('states the declared field ids, not a widened string', () => {
    expectTypeOf<FieldIdsOf<Shape>>().toEqualTypeOf<
      | 'f_total'
      | 'f_note'
      | 'f_due'
      | 'f_rows'
      | 'f_row_id'
      | 'f_row_name'
      | 'f_tags'
      | 'f_flags'
      | 'f_moments'
      | 'f_clock'
      | 'f_mass'
      | 'f_weights'
    >();
    // If an id widened to `string` this assertion fails and every `@ts-expect-error` on a
    // misspelled id below becomes unused, so widening cannot pass the gate.
    expectTypeOf<FieldIdsOf<Shape>>().not.toEqualTypeOf<string>();
  });

  it('states each field row-key requirement from its position and primitive', () => {
    expectTypeOf<RowKeyRequirementOf<Shape, 'f_total'>>().toEqualTypeOf<'forbidden'>();
    expectTypeOf<RowKeyRequirementOf<Shape, 'f_note'>>().toEqualTypeOf<'forbidden'>();
    expectTypeOf<RowKeyRequirementOf<Shape, 'f_rows'>>().toEqualTypeOf<'optional'>();
    expectTypeOf<RowKeyRequirementOf<Shape, 'f_tags'>>().toEqualTypeOf<'optional'>();
    expectTypeOf<RowKeyRequirementOf<Shape, 'f_row_name'>>().toEqualTypeOf<'required'>();
  });

  it('states the declared rule ids', () => {
    expectTypeOf<RuleIdsOf<Shape>>().toEqualTypeOf<'r_note'>();
    expectTypeOf<RuleIdsOf<Shape>>().not.toEqualTypeOf<string>();
  });

  it('states the record member types the primitives make knowable', () => {
    expectTypeOf<RecordOf<Shape>['f_total']>().toEqualTypeOf<MoneyValue | null | undefined>();
    expectTypeOf<RecordOf<Shape>['f_note']>().toEqualTypeOf<string | null | undefined>();
    // A date is canonical text, not a `Date`: the wire contract states a spelling, not a class.
    expectTypeOf<RecordOf<Shape>['f_due']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<NonNullable<RecordOf<Shape>['f_tags']>[number]>().toEqualTypeOf<string | null>();
    expectTypeOf<NonNullable<RecordOf<Shape>['f_flags']>[number]>().toEqualTypeOf<boolean | null>();
    expectTypeOf<NonNullable<RecordOf<Shape>['f_moments']>[number]>().toEqualTypeOf<
      string | null
    >();
    expectTypeOf<NonNullable<RecordOf<Shape>['f_clock']>[number]>().toEqualTypeOf<string | null>();
    // A quantity declares a unit and a scale at runtime; the typed value is the exact wire shape
    // rather than the open `WireValue` union the table used to fall back to.
    expectTypeOf<
      NonNullable<RecordOf<Shape>['f_weights']>[number]
    >().toEqualTypeOf<QuantityValue | null>();
    expectTypeOf<RecordOf<Shape>['f_mass']>().toEqualTypeOf<QuantityValue | null | undefined>();
    expectTypeOf<NonNullable<RecordOf<Shape>['f_rows']>[number]['f_row_name']>().toEqualTypeOf<
      string | null | undefined
    >();
    // The record is the declaration, not an open bag of unknown members.
    expectTypeOf<RecordOf<Shape>>().not.toEqualTypeOf<Record<string, unknown>>();
  });

  it('states one field wire value, or the empty null', () => {
    expectTypeOf<WireValueOf<Shape, 'f_total'>>().toEqualTypeOf<MoneyValue>();
    expectTypeOf<WireValueOf<Shape, 'f_flags'>[number]>().toEqualTypeOf<boolean | null>();
    expectTypeOf<WireValueOf<Shape, 'f_moments'>[number]>().toEqualTypeOf<string | null>();
    expectTypeOf<WireValueOf<Shape, 'f_clock'>[number]>().toEqualTypeOf<string | null>();
    expectTypeOf<WireValueOf<Shape, 'f_weights'>[number]>().toEqualTypeOf<QuantityValue | null>();
    expectTypeOf<WireValueOf<Shape, 'f_mass'>>().toEqualTypeOf<QuantityValue>();
    expectTypeOf<WireValueOf<Shape, 'f_rows'>[number]['f_row_name']>().toEqualTypeOf<
      string | null | undefined
    >();
  });
});

describe('the typed bindings accept only a declared combination', () => {
  it('refuses a field id the document does not declare', () => {
    function WrongId(): null {
      // @ts-expect-error `f_typo` is not a declared field id
      useField(def, 'f_typo');
      return null;
    }

    expect(() => render(<Provider>{<WrongId />}</Provider>)).toThrow(
      /"f_typo" is not a field of schema s_typed_bindings/,
    );
  });

  it('requires a row key on a member of an array', () => {
    function MissingRow(): null {
      // @ts-expect-error a member of `f_rows` holds one value per row, so a row key is required
      useField(def, 'f_row_name');
      return null;
    }

    expect(() => render(<Provider>{<MissingRow />}</Provider>)).toThrow(
      /"f_row_name" is declared inside array "f_rows"; a row value needs a row binding/,
    );
  });

  it('refuses a row key on a field that holds no rows', () => {
    function StrayRow(): null {
      // @ts-expect-error `f_total` is a scalar, so a row key names nothing
      useField(def, 'f_total', 'row-x');
      return null;
    }

    expect(() => render(<Provider>{<StrayRow />}</Provider>)).toThrow(
      /"f_total" holds no rows, so a row key cannot name one/,
    );
  });

  it('refuses a misspelled record member at the value and in the submit callback', () => {
    // @ts-expect-error the record has no `f_missing` member
    const stray: RecordOf<Shape> = { f_missing: null };
    expect(stray).toEqual({ f_missing: null });

    function readMember(record: RecordOf<Shape>): unknown {
      // @ts-expect-error the record has no `f_missing` member
      return record.f_missing;
    }
    expect(readMember({ f_note: 'x' })).toBeUndefined();

    function Handle(): ReactElement {
      const handle = useForm(def);
      // The callback's parameter type is the pin. `handleSubmit` performs the submit, so the call
      // sits behind a handler rather than in the render body.
      const submit = (): void => {
        void handle.handleSubmit((values) => {
          expectTypeOf(values).toEqualTypeOf<RecordOf<Shape>>();
          // @ts-expect-error the submission record has no `f_missing` member
          const missing: unknown = values.f_missing;
          expect(missing).toBeUndefined();
        });
      };
      return <button type="button" onClick={submit} />;
    }
    expect(() => render(<Provider>{<Handle />}</Provider>)).not.toThrow();
  });

  it('refuses a definition the provider did not compile', () => {
    const other = defineDocument({ ...DOCUMENT, schemaId: 's_other_bindings' } as const);

    function Mismatch(): null {
      useField(def, 'f_note');
      return null;
    }

    expect(() =>
      render(
        <FormProvider
          compiled={other}
          initialValues={INITIAL_VALUES}
          idFactory={seededIdFactory('other-bindings')}
        >
          <Mismatch />
        </FormProvider>,
      ),
    ).toThrow(
      /is bound to schema s_typed_bindings version 1, but the provider renders s_other_bindings version 1/,
    );
  });

  it('accepts every legal combination and reads the same binding as the untyped door', () => {
    function Legal(): ReactElement {
      const total = useField(def, 'f_total');
      const container = useField(def, 'f_rows');
      const row = useField(def, 'f_rows', 'row_1');
      const member = useField(def, 'f_row_name', 'row_1');
      const scalarArray = useField(def, 'f_tags');
      const summary = useFormState(def);
      const handle = useForm(def);

      expectTypeOf(total).toEqualTypeOf<TypedFieldProps<Shape, 'f_total'>>();
      expectTypeOf(row).toEqualTypeOf<TypedFieldProps<Shape, 'f_rows'>>();
      expectTypeOf(member.value).toEqualTypeOf<string | null | undefined>();
      expectTypeOf(summary).toEqualTypeOf<TypedFormSummary<Shape>>();
      expectTypeOf(handle).toEqualTypeOf<TypedFormHandle<Shape>>();
      expectTypeOf(handle.exportSubmission()).toEqualTypeOf<RecordOf<Shape>>();
      // The typed door is the same handle: a confirmation reads and answers a proposal here too.
      expectTypeOf(handle.propose).returns.toEqualTypeOf<Proposal | SessionRefusal>();
      expectTypeOf(handle.applyProposal).returns.toEqualTypeOf<EngineOutcome | ProposalRefusal>();
      expectTypeOf(handle.discardProposal).returns.toBeVoid();

      // @ts-expect-error a binding key names a declared field, or a declared field's row
      const strayKey: BindingKeyOf<Shape> = 'f_typo';
      expect(strayKey).toBe('f_typo');

      expect(summary.dirtyFields).toEqual([]);
      // The projection is the session's record, not an empty object: a member the record holds
      // is typed by the declaration and carries the value the session opened with.
      expect(handle.exportSubmission().f_note).toBe('hello');
      return (
        <span>
          {total.fieldId}:{container.fieldId}:{row.rowKey}:{member.value}:{scalarArray.fieldId}:
          {String(def.schemaId)}
        </span>
      );
    }

    expect(() => render(<Provider>{<Legal />}</Provider>)).not.toThrow();
  });

  it('carries the submit options through the typed door', async () => {
    // The typed door narrows the callback's record, not the options: the third argument is the
    // same one the untyped handle takes, and passing it must not disturb a valid submit.
    expectTypeOf<Parameters<TypedFormHandle<Shape>['handleSubmit']>[2]>().toEqualTypeOf<
      SubmitOptions | undefined
    >();
    const handles: TypedFormHandle<Shape>[] = [];
    function Handle(): ReactElement {
      handles.push(useForm(def));
      return <span />;
    }
    render(<Provider>{<Handle />}</Provider>);
    const [handle] = handles;
    if (handle === undefined) throw new Error('the handle never rendered');
    const calls: string[] = [];

    await act(async () => {
      await handle.handleSubmit(
        () => {
          calls.push('valid');
        },
        undefined,
        {
          onExportRefused: (error) => {
            calls.push(error.code);
          },
        },
      );
    });

    expect(calls).toEqual(['valid']);
  });

  it('routes a real export refusal through the typed handle', async () => {
    const handles: TypedFormHandle<ExportRefusalShape>[] = [];
    function Handle(): ReactElement {
      handles.push(useForm(exportRefusalDef));
      return <span />;
    }
    render(
      <FormProvider
        compiled={exportRefusalDef}
        initialValues={{
          f_hidden: 'withheld from the writable projection',
          f_signature: {
            id: 'sig_typed',
            mediaRefId: 'media_typed',
            signerRole: 'RESPONDENT',
            signedAt: '2026-01-01T00:00:00.000Z',
            schemaVersion: 1,
            dataHash: 'a'.repeat(64),
            status: 'CAPTURED',
            coveredTargets: [{ fieldId: 'f_hidden' }],
          },
        }}
        access={[
          { fieldId: 'f_hidden', access: 'hidden' },
          { fieldId: 'f_signature', access: 'read_only' },
        ]}
      >
        <Handle />
      </FormProvider>,
    );
    const [handle] = handles;
    if (handle === undefined) throw new Error('the handle never rendered');
    let validCalls = 0;
    const refusalCodes: string[] = [];

    await act(async () => {
      await handle.handleSubmit(
        () => {
          validCalls += 1;
        },
        undefined,
        {
          onExportRefused: (error) => {
            refusalCodes.push(error.code);
          },
        },
      );
    });

    expect(validCalls).toBe(0);
    expect(refusalCodes).toEqual(['SIGNATURE_COVER_EXCLUDED']);
    expect(handle.getState()).toMatchObject({
      isSubmitSuccessful: false,
      verdictStated: true,
      verdictSequence: 1,
    });
  });

  it('keeps the row binding reading the row the declaration addresses', () => {
    function Row(): ReactElement {
      const member = useField(def, 'f_row_name', 'row_1');
      return <span>{String(member.value)}</span>;
    }
    expect(render(<Provider>{<Row />}</Provider>).getByText('One')).toBeTruthy();
  });
});
