// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { defineDocument } from '@azx-pbc/axiom-builder';
import {
  FormProvider,
  parseBindingKey,
  seededIdFactory,
  useField,
  useFieldArray,
  useFieldValue,
  useFormState,
  useWatch,
} from '@azx-pbc/axiom-react';
import type { BindingRefOf, FieldArray, FieldValue, TypedValueState } from '@azx-pbc/axiom-react';
import type { FieldIdsOf, ShapeOfArtifact, ValueState, WireValue } from '@azx-pbc/axiom-runtime';
import { assertNever } from '@azx-pbc/axiom-runtime';

/**
 * The typed secondary doors and the binding key parser.
 *
 * `useField`'s typed door is pinned in `typed-bindings.test.tsx`; this lane pins the doors
 * that read without binding a control. `useWatch` and `useFieldValue` state the declared id
 * and row pairing, `useWatch` narrows the value arm to the declared wire value,
 * `useFieldArray` admits only a declared array field, and `parseBindingKey` turns a summary
 * key back into a binding with no cast. Every `@ts-expect-error` below is a pin: a refactor
 * that widens an id back to `string` makes its directive unused and `pnpm typecheck` fails.
 * Each pin sits beside a legal call of the same shape, so a type that became too narrow fails
 * here too.
 *
 * The value and type imports above name the package root, which is the door the follow-up
 * wires: `parseBindingKey`, `BindingRefOf` and `TypedValueState` reach the entry through
 * `index.ts`, and the secondary overloads resolve once the package is rebuilt.
 */

const DOCUMENT = {
  schemaId: 's_typed_doors',
  schemaVersion: 1,
  exprVersion: 1,
  messages: {
    'field.total.label': { en: 'Total' },
    'field.note.label': { en: 'Note' },
    'field.tags.label': { en: 'Tags' },
    'field.rows.label': { en: 'Rows' },
    'field.row_name.label': { en: 'Row name' },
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
    {
      fieldId: 'f_tags',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.tags.label',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
    },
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
          labelKey: 'field.row_name.label',
        },
        {
          fieldId: 'f_row_name',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.row_name.label',
        },
      ],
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

/** The record the session opens with: one addressed row, so a row binding can be read. */
const VALID_VALUES: Readonly<Record<string, WireValue>> = {
  f_total: { minor: '1250', currency: 'AUD', scale: 2 },
  f_note: 'hello',
  f_tags: ['a'],
  f_rows: [{ f_row_id: 'row_1', f_row_name: 'One' }],
};

/** The record with the one failure the focus test reports: an empty note. */
const INVALID_VALUES: Readonly<Record<string, WireValue>> = {
  ...VALID_VALUES,
  f_note: '',
};

afterEach(cleanup);

function ValidProvider({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <FormProvider
      compiled={def}
      initialValues={VALID_VALUES}
      idFactory={seededIdFactory('typed-doors')}
    >
      {children}
    </FormProvider>
  );
}

function InvalidProvider({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <FormProvider
      compiled={def}
      initialValues={INVALID_VALUES}
      idFactory={seededIdFactory('typed-doors-invalid')}
    >
      {children}
    </FormProvider>
  );
}

describe('the typed secondary doors', () => {
  it('states the declared value of a watched binding', () => {
    function Types(): null {
      const note = useWatch(def, 'f_note');
      expectTypeOf(note).toEqualTypeOf<TypedValueState<Shape, 'f_note'>>();
      // The value arm is the declared wire value, not the widened union.
      expectTypeOf(note).not.toEqualTypeOf<ValueState>();
      const member = useWatch(def, 'f_row_name', 'row_1');
      expectTypeOf(member).toEqualTypeOf<TypedValueState<Shape, 'f_row_name'>>();
      return null;
    }
    function WatchReader(): ReactElement {
      const note = useWatch(def, 'f_note');
      if (note.kind !== 'value') {
        return <span data-testid="watch">{note.kind}</span>;
      }
      return <span data-testid="watch">{note.value}</span>;
    }

    expect(() => render(<ValidProvider>{<Types />}</ValidProvider>)).not.toThrow();
    expect(
      render(<ValidProvider>{<WatchReader />}</ValidProvider>).getByTestId('watch').textContent,
    ).toBe('hello');
  });

  it('refuses a wrong row pairing on a watched binding', () => {
    function MissingRow(): null {
      // @ts-expect-error a member of `f_rows` holds one value per row, so a row key is required
      useWatch(def, 'f_row_name');
      return null;
    }
    function StrayRow(): null {
      // @ts-expect-error `f_note` is a scalar, so a row key names nothing
      useWatch(def, 'f_note', 'row-x');
      return null;
    }

    expect(() => render(<ValidProvider>{<MissingRow />}</ValidProvider>)).toThrow(
      /"f_row_name" is declared inside array "f_rows"; a row value needs a row binding/,
    );
    expect(() => render(<ValidProvider>{<StrayRow />}</ValidProvider>)).toThrow(
      /"f_note" holds no rows, so a row key cannot name one/,
    );
  });

  it('reads one array container by its declared id', () => {
    function Types(): null {
      const tags = useFieldArray(def, 'f_tags');
      expectTypeOf(tags).toEqualTypeOf<FieldArray>();
      const rows = useFieldArray(def, 'f_rows');
      expectTypeOf(rows).toEqualTypeOf<FieldArray>();
      return null;
    }
    function ArrayReader(): ReactElement {
      const array = useFieldArray(def, 'f_rows');
      return <span data-testid="array">{array.rows.map((row) => row.bindingKey).join(',')}</span>;
    }

    expect(() => render(<ValidProvider>{<Types />}</ValidProvider>)).not.toThrow();
    expect(
      render(<ValidProvider>{<ArrayReader />}</ValidProvider>).getByTestId('array').textContent,
    ).toBe('f_rows@string:row_1');
  });

  it('refuses a non-array id on an array container', () => {
    function Scalar(): null {
      // @ts-expect-error a scalar names no list
      useFieldArray(def, 'f_note');
      return null;
    }
    function Member(): null {
      // @ts-expect-error a member of `f_rows` names no list
      useFieldArray(def, 'f_row_name');
      return null;
    }
    function Typo(): null {
      // @ts-expect-error `f_typo` is not a declared field id
      useFieldArray(def, 'f_typo');
      return null;
    }

    expect(() => render(<ValidProvider>{<Scalar />}</ValidProvider>)).toThrow(
      /"f_note" holds no rows, so it has no array binding/,
    );
    expect(() => render(<ValidProvider>{<Member />}</ValidProvider>)).toThrow(
      /"f_row_name" is declared inside array "f_rows"; a row value needs a row binding/,
    );
    expect(() => render(<ValidProvider>{<Typo />}</ValidProvider>)).toThrow(
      /"f_typo" is not a field of schema s_typed_doors/,
    );
  });

  it('reads the tagged value of a declared binding', () => {
    function Types(): null {
      const total = useFieldValue(def, 'f_total');
      expectTypeOf(total).toEqualTypeOf<FieldValue>();
      const member = useFieldValue(def, 'f_row_name', 'row_1');
      expectTypeOf(member).toEqualTypeOf<FieldValue>();
      return null;
    }
    function MoneyReader(): ReactElement {
      const total = useFieldValue(def, 'f_total');
      if (total.kind !== 'money') {
        return <span data-testid="money">other</span>;
      }
      return (
        <span data-testid="money">{`${total.minor}:${total.currency}:${String(total.scale)}`}</span>
      );
    }

    expect(() => render(<ValidProvider>{<Types />}</ValidProvider>)).not.toThrow();
    expect(
      render(<ValidProvider>{<MoneyReader />}</ValidProvider>).getByTestId('money').textContent,
    ).toBe('1250:AUD:2');
  });

  it('refuses a wrong id or row pairing on a tagged value', () => {
    function Typo(): null {
      // @ts-expect-error `f_typo` is not a declared field id
      useFieldValue(def, 'f_typo');
      return null;
    }
    function MissingRow(): null {
      // @ts-expect-error a member of `f_rows` holds one value per row, so a row key is required
      useFieldValue(def, 'f_row_name');
      return null;
    }
    function StrayRow(): null {
      // @ts-expect-error `f_total` is a scalar, so a row key names nothing
      useFieldValue(def, 'f_total', 'row-x');
      return null;
    }

    expect(() => render(<ValidProvider>{<Typo />}</ValidProvider>)).toThrow(
      /"f_typo" is not a field of schema s_typed_doors/,
    );
    expect(() => render(<ValidProvider>{<MissingRow />}</ValidProvider>)).toThrow(
      /"f_row_name" is declared inside array "f_rows"; a row value needs a row binding/,
    );
    expect(() => render(<ValidProvider>{<StrayRow />}</ValidProvider>)).toThrow(
      /"f_total" holds no rows, so a row key cannot name one/,
    );
  });

  it('refuses a field id the document does not declare', () => {
    function WrongId(): null {
      // @ts-expect-error `f_typo` is not a declared field id
      useWatch(def, 'f_typo');
      return null;
    }

    expect(() => render(<ValidProvider>{<WrongId />}</ValidProvider>)).toThrow(
      /"f_typo" is not a field of schema s_typed_doors/,
    );
  });

  it('refuses a definition the provider did not compile', () => {
    const other = defineDocument({ ...DOCUMENT, schemaId: 's_other_doors' } as const);

    function Mismatch(): null {
      useWatch(def, 'f_note');
      return null;
    }

    expect(() =>
      render(
        <FormProvider
          compiled={other}
          initialValues={VALID_VALUES}
          idFactory={seededIdFactory('other-doors')}
        >
          <Mismatch />
        </FormProvider>,
      ),
    ).toThrow(
      /is bound to schema s_typed_doors version 1, but the provider renders s_other_doors version 1/,
    );
  });
});

describe('the binding key parser', () => {
  it('parses a field key and a row key without a cast', () => {
    const field = parseBindingKey(def, 'f_note');
    expectTypeOf(field).toEqualTypeOf<BindingRefOf<Shape>>();
    expect(field).toEqual({ kind: 'field', fieldId: 'f_note' });

    const natural = parseBindingKey(def, 'f_row_name@string:row_1');
    expect(natural).toEqual({ kind: 'row', fieldId: 'f_row_name', rowKey: 'row_1' });

    const assigned = parseBindingKey(def, 'f_tags@number:0');
    expect(assigned).toEqual({ kind: 'row', fieldId: 'f_tags', rowKey: 0 });

    // The split is at the first `@` and the first `:`, so a text key carrying both still parses.
    const tricky = parseBindingKey(def, 'f_row_name@string:a@b:c');
    expect(tricky).toEqual({ kind: 'row', fieldId: 'f_row_name', rowKey: 'a@b:c' });

    const read = (ref: BindingRefOf<Shape>): string => {
      switch (ref.kind) {
        case 'field':
          return ref.fieldId;
        case 'row':
          return `${ref.fieldId}@${String(ref.rowKey)}`;
        default:
          return assertNever(ref);
      }
    };
    expect(read(natural)).toBe('f_row_name@row_1');
  });

  it('refuses an undeclared field and a malformed row half', () => {
    expect(() => parseBindingKey(def, 'f_typo')).toThrow(
      /binding key "f_typo" names no field of schema s_typed_doors/,
    );
    expect(() => parseBindingKey(def, 'f_note@bogus')).toThrow(/states no wire-typed row key/);
    expect(() => parseBindingKey(def, 'f_note@number:007')).toThrow(/states no wire-typed row key/);
    expect(() => parseBindingKey(def, 'f_note@number:abc')).toThrow(/states no wire-typed row key/);
    expect(() => parseBindingKey(def, 'f_note@string:')).toThrow(/states no wire-typed row key/);
  });

  it('focuses the binding a failed submit reports, with no cast', () => {
    function FieldFocus({ fieldId }: { readonly fieldId: FieldIdsOf<Shape> }): ReactElement {
      const field = useField(def, fieldId);
      return <span data-testid="focus">{`${field.fieldId}:${JSON.stringify(field.value)}`}</span>;
    }

    function FocusReader(): ReactElement {
      const summary = useFormState(def);
      const key = summary.firstErrorBindingKey;
      if (key === undefined) {
        return <span data-testid="focus">clean</span>;
      }
      const ref = parseBindingKey(def, key);
      switch (ref.kind) {
        case 'field':
          return <FieldFocus fieldId={ref.fieldId} />;
        case 'row':
          return <span data-testid="focus">row</span>;
        default:
          return assertNever(ref);
      }
    }

    expect(
      render(<InvalidProvider>{<FocusReader />}</InvalidProvider>).getByTestId('focus').textContent,
    ).toBe('f_note:""');
  });

  it('round-trips a container row key the engine produced', () => {
    function MemberReader({
      fieldId,
      rowKey,
    }: {
      readonly fieldId: FieldIdsOf<Shape>;
      readonly rowKey: string | number;
    }): ReactElement {
      const bound = useField(def, fieldId, rowKey);
      return <span data-testid="rowbind">{bound.bindingKey}</span>;
    }

    function RowReader(): ReactElement {
      const array = useFieldArray(def, 'f_rows');
      const first = array.rows[0];
      if (first === undefined) {
        return <span data-testid="rowbind">empty</span>;
      }
      const ref = parseBindingKey(def, first.bindingKey);
      switch (ref.kind) {
        case 'row':
          return <MemberReader fieldId={ref.fieldId} rowKey={ref.rowKey} />;
        case 'field':
          return <span data-testid="rowbind">field</span>;
        default:
          return assertNever(ref);
      }
    }

    expect(
      render(<ValidProvider>{<RowReader />}</ValidProvider>).getByTestId('rowbind').textContent,
    ).toBe('f_rows@string:row_1');
  });
});
