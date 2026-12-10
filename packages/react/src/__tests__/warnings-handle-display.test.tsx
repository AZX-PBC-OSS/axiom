// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, Primitive, WireValue } from '@azx-pbc/axiom-runtime';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import {
  FormProvider,
  PreviewFormProvider,
  formatValueFromDisplay,
  useField,
  useForm,
  useFormatMessage,
  useMessage,
  useWarnings,
} from '@azx-pbc/axiom-react';
import type {
  FieldProps,
  FormHandle,
  FormWarning,
  MaskedDisplay,
  PublishTrace,
  ValidateFormWarning,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import { sameFormWarnings } from '../store/warnings.js';
import { previewSource } from '../../../../test/support/preview-source.js';

afterEach(cleanup);

const WARNINGS_SCHEMA: CompiledSchema = {
  schemaId: 'react_warnings_and_display',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_warn_target', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_second_secret', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_field_warn',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_warn_target',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.field',
      expr: {
        kind: 'compare',
        op: '<=',
        args: [
          { kind: 'path', path: 'f_warn_target' },
          { kind: 'literal', domain: 'integer', value: 10 },
        ],
      },
    },
    {
      ruleId: 'r_record_warn',
      kind: 'validate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.record',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_note' },
          { kind: 'literal', domain: 'string', value: 'trigger-record-warn' },
        ],
      },
    },
    {
      // Reads two operands so `fields` carries both bindings. It fails when `f_note` matches
      // or `f_warn_target` exceeds 100; every other case in this file keeps both false.
      ruleId: 'r_multi_warn',
      kind: 'validate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.multi',
      expr: {
        kind: 'and',
        args: [
          {
            kind: 'compare',
            op: '<=',
            args: [
              { kind: 'path', path: 'f_warn_target' },
              { kind: 'literal', domain: 'integer', value: 100 },
            ],
          },
          {
            kind: 'compare',
            op: '!=',
            args: [
              { kind: 'path', path: 'f_note' },
              { kind: 'literal', domain: 'string', value: 'trigger-multi-warn' },
            ],
          },
        ],
      },
    },
    {
      ruleId: 'r_item_warn',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.item',
      expr: {
        kind: 'compare',
        op: '<=',
        args: [
          { kind: 'path', path: '$it.f_qty' },
          { kind: 'literal', domain: 'integer', value: 5 },
        ],
      },
    },
    {
      ruleId: 'r_screen_warn',
      kind: 'screen',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.screen',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_note' },
          { kind: 'literal', domain: 'string', value: 'trigger-screen-fail' },
        ],
      },
      referWhen: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_note' },
          { kind: 'literal', domain: 'string', value: 'trigger-screen' },
        ],
      },
    },
    {
      ruleId: 'r_gate_warn',
      kind: 'gate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_note' },
          { kind: 'literal', domain: 'string', value: 'trigger-gate' },
        ],
      },
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_warn',
            messageKey: 'warn.gate.item',
            expr: {
              kind: 'compare',
              op: '!=',
              args: [
                { kind: 'path', path: 'f_note' },
                { kind: 'literal', domain: 'string', value: 'trigger-gate' },
              ],
            },
          },
        ],
      },
    },
    {
      ruleId: 'r_block_not_warning',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'block.note',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_note' },
          { kind: 'literal', domain: 'string', value: 'bad-block' },
        ],
      },
    },
  ],
  messages: {
    'msg.money': {
      en: {
        source: 'Cost: {amount}',
        locale: 'en',
        nodes: [
          { kind: 'content', value: 'Cost: ' },
          { kind: 'argument', name: 'amount' },
        ],
      },
    },
    'msg.plural': {
      en: {
        source: '{count, plural, one {# item} other {# items}}',
        locale: 'en',
        nodes: [
          {
            kind: 'plural',
            name: 'count',
            offset: 0,
            cases: {
              one: [{ kind: 'pound' }, { kind: 'content', value: ' item' }],
              other: [{ kind: 'pound' }, { kind: 'content', value: ' items' }],
            },
          },
        ],
      },
    },
  },
};

const BASE_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_warn_target', access: 'read_write' },
  { fieldId: 'f_secret', access: 'masked' },
  { fieldId: 'f_second_secret', access: 'masked' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_key', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
];

const BASE_VALUES: Readonly<Record<string, WireValue>> = {
  f_note: 'ok',
  f_warn_target: 1,
  f_secret: 'hidden-secret',
  f_second_secret: 'hidden-secret-2',
  f_rows: [
    { f_key: 'r1', f_qty: 1 },
    { f_key: 'r2', f_qty: 10 },
  ],
};

describe('onPublish handle argument and handleRef', () => {
  it('passes FormHandle as 2nd argument to onPublish and exposes it via handleRef', () => {
    const handleRef = createRef<FormHandle>();
    const publishes: { readonly trace: PublishTrace; readonly handle: FormHandle }[] = [];
    let hookHandle: FormHandle | undefined;

    function Capture(): ReactElement {
      hookHandle = useForm();
      return <span />;
    }

    const view = render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={BASE_VALUES}
        access={BASE_ACCESS}
        handleRef={handleRef}
        onPublish={(trace, handle) => {
          publishes.push({ trace, handle });
        }}
      >
        <Capture />
      </FormProvider>,
    );

    expect(handleRef.current).toBe(hookHandle);
    expect(handleRef.current?.getValues()['f_note']).toBe('ok');

    act(() => {
      handleRef.current?.setValue('f_note', 'updated');
    });

    expect(publishes.length).toBeGreaterThan(0);
    expect(publishes.at(-1)?.handle).toBe(hookHandle);
    expect(publishes.at(-1)?.handle.getValues()['f_note']).toBe('updated');

    view.unmount();
    expect(handleRef.current).toBeNull();
  });
});

describe('useWarnings() channel', () => {
  it('surfaces validate, screen, and gate warnings with 0 SHA-256 seals and change-only updates', () => {
    const sealsBefore = sealsPerformed();
    const handleRef = createRef<FormHandle>();
    let renders = 0;
    let latest: readonly FormWarning[] = [];

    function WarningReader(): ReactElement {
      renders += 1;
      latest = useWarnings();
      return <span data-testid="count">{latest.length}</span>;
    }

    render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={BASE_VALUES}
        access={BASE_ACCESS}
        handleRef={handleRef}
      >
        <WarningReader />
      </FormProvider>,
    );

    // Row r2 has f_qty = 10 > 5, producing one item validate warning whose operand bindings
    // (`RuleResult.fields`) travel with the warning, deeply frozen and in runtime order.
    expect(latest).toEqual([
      {
        kind: 'validate',
        ruleId: 'r_item_warn',
        scope: 'item',
        severity: 'warn',
        messageKey: 'warn.item',
        fieldId: 'f_qty',
        rowKey: 'r2',
        fields: [{ fieldId: 'f_qty', rowKey: 'r2' }, { fieldId: 'f_rows' }],
      },
    ]);
    const itemWarning = latest[0];
    if (itemWarning?.kind !== 'validate' || itemWarning.fields === undefined) {
      expect.unreachable('item warning must carry operand fields');
    }
    expect(Object.isFrozen(itemWarning.fields)).toBe(true);
    for (const ref of itemWarning.fields) {
      expect(Object.isFrozen(ref)).toBe(true);
      // Exact-optional hygiene: a stated key is an own property, an unstated one is absent.
      expect(Object.hasOwn(ref, 'rowKey')).toBe(ref.rowKey !== undefined);
    }
    const rendersAfterMount = renders;

    // Unrelated edit that leaves warnings identical must not re-render WarningReader.
    act(() => {
      handleRef.current?.setValue('f_note', 'still-clean');
    });
    expect(renders).toBe(rendersAfterMount);

    // Block-severity failure does not enter warnings or re-render WarningReader.
    act(() => {
      handleRef.current?.setValue('f_note', 'bad-block');
    });
    expect(renders).toBe(rendersAfterMount);

    // Trigger field-level validate warning.
    act(() => {
      handleRef.current?.setValue('f_warn_target', 20);
    });
    expect(renders).toBe(rendersAfterMount + 1);
    expect(latest.some((w) => w.kind === 'validate' && w.ruleId === 'r_field_warn')).toBe(true);

    // Trigger record-level validate warning.
    act(() => {
      handleRef.current?.setValue('f_note', 'trigger-record-warn');
    });
    expect(latest.some((w) => w.kind === 'validate' && w.ruleId === 'r_record_warn')).toBe(true);

    // Trigger warn-severity screen referral.
    act(() => {
      handleRef.current?.setValue('f_note', 'trigger-screen');
    });
    expect(
      latest.some(
        (w) =>
          w.kind === 'screen' && w.screenId === 'r_screen_warn' && w.outcome === 'SCREEN_REFER',
      ),
    ).toBe(true);

    // Trigger warn-severity gate item failure.
    act(() => {
      handleRef.current?.setValue('f_note', 'trigger-gate');
    });
    expect(
      latest.some((w) => w.kind === 'gate' && w.gateId === 'r_gate_warn' && w.itemId === 'i_warn'),
    ).toBe(true);

    // Reading warnings through the entire lifecycle performs ZERO SHA-256 seals!
    expect(sealsPerformed()).toBe(sealsBefore);
  });

  it('filters hidden field and hidden row validate warnings and works under PreviewFormProvider', () => {
    let latest: readonly FormWarning[] = [];
    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    const accessWithHidden: readonly AccessEntry[] = [
      { fieldId: 'f_note', access: 'read_write' },
      { fieldId: 'f_warn_target', access: 'hidden' },
      { fieldId: 'f_secret', access: 'masked' },
      { fieldId: 'f_second_secret', access: 'masked' },
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_key', access: 'read_write' },
      { fieldId: 'f_qty', access: 'read_write' },
      { fieldId: 'f_qty', rowKey: 'r2', access: 'hidden' },
    ];

    const valuesWithWarnings: Readonly<Record<string, WireValue>> = {
      ...BASE_VALUES,
      f_warn_target: 99,
      f_note: 'trigger-record-warn',
    };

    const view = render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={valuesWithWarnings}
        access={accessWithHidden}
      >
        <WarningReader />
      </FormProvider>,
    );

    // Hidden field `f_warn_target` and hidden row `r2` are filtered; record warning stays.
    expect(latest.map((w) => (w.kind === 'validate' ? w.ruleId : w.kind))).toEqual([
      'r_record_warn',
    ]);

    view.unmount();

    // PreviewFormProvider produces identical warnings with 0 seals.
    const sealsBeforePreview = sealsPerformed();
    render(
      <PreviewFormProvider
        preview={previewSource(WARNINGS_SCHEMA)}
        initialValues={valuesWithWarnings}
        access={accessWithHidden}
      >
        <WarningReader />
      </PreviewFormProvider>,
    );
    expect(latest.map((w) => (w.kind === 'validate' ? w.ruleId : w.kind))).toEqual([
      'r_record_warn',
    ]);
    expect(sealsPerformed()).toBe(sealsBeforePreview);
  });

  it('surfaces frozen multi-field operand fields in runtime order, identically under preview', () => {
    const sealsBefore = sealsPerformed();
    let latest: readonly FormWarning[] = [];
    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    const valuesWithMultiWarn = { ...BASE_VALUES, f_note: 'trigger-multi-warn' };
    const view = render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={valuesWithMultiWarn}
        access={BASE_ACCESS}
      >
        <WarningReader />
      </FormProvider>,
    );

    const multi = latest.find((w) => w.kind === 'validate' && w.ruleId === 'r_multi_warn');
    expect(multi).toEqual({
      kind: 'validate',
      ruleId: 'r_multi_warn',
      scope: 'record',
      severity: 'warn',
      messageKey: 'warn.multi',
      fields: [{ fieldId: 'f_note' }, { fieldId: 'f_warn_target' }],
    });
    if (multi?.kind !== 'validate' || multi.fields === undefined) {
      expect.unreachable('multi-field warning must carry operand fields');
    }
    expect(Object.isFrozen(multi.fields)).toBe(true);
    for (const ref of multi.fields) {
      expect(Object.isFrozen(ref)).toBe(true);
      expect(Object.hasOwn(ref, 'rowKey')).toBe(ref.rowKey !== undefined);
    }

    view.unmount();

    render(
      <PreviewFormProvider
        preview={previewSource(WARNINGS_SCHEMA)}
        initialValues={valuesWithMultiWarn}
        access={BASE_ACCESS}
      >
        <WarningReader />
      </PreviewFormProvider>,
    );
    expect(latest.find((w) => w.kind === 'validate' && w.ruleId === 'r_multi_warn')).toEqual(multi);
    expect(sealsPerformed()).toBe(sealsBefore);
  });

  it('omits the fields key when a failing validate rule states no operand bindings', () => {
    const noRefsSchema: CompiledSchema = {
      schemaId: 'react_warnings_no_refs',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'r_always_warn',
          kind: 'validate',
          scope: 'record',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'warn.no_refs',
          expr: {
            kind: 'compare',
            op: '>',
            args: [
              { kind: 'literal', domain: 'integer', value: 1 },
              { kind: 'literal', domain: 'integer', value: 2 },
            ],
          },
        },
      ],
    };

    let latest: readonly FormWarning[] = [];
    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    render(
      <FormProvider compiled={noRefsSchema} initialValues={{}} access={[]}>
        <WarningReader />
      </FormProvider>,
    );

    expect(latest).toEqual([
      {
        kind: 'validate',
        ruleId: 'r_always_warn',
        scope: 'record',
        severity: 'warn',
        messageKey: 'warn.no_refs',
      },
    ]);
    expect(latest.map((warning) => Object.hasOwn(warning, 'fields'))).toEqual([false]);
  });

  it('surfaces an item warning without naming a masked natural key', () => {
    // A masked natural key is a value the warning may not spell (`ACCESS-1.3.4`); the row rule
    // still answers the row, so the warning it raises travels with no `rowKey`.
    let latest: readonly FormWarning[] = [];
    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={BASE_VALUES}
        access={[
          ...BASE_ACCESS.filter((entry) => entry.fieldId !== 'f_key'),
          { fieldId: 'f_key', access: 'masked' },
        ]}
      >
        <WarningReader />
      </FormProvider>,
    );

    expect(latest).toEqual([
      {
        kind: 'validate',
        ruleId: 'r_item_warn',
        scope: 'item',
        severity: 'warn',
        messageKey: 'warn.item',
        fieldId: 'f_qty',
        fields: [{ fieldId: 'f_qty' }, { fieldId: 'f_rows' }],
      },
    ]);
    expect(JSON.stringify(latest)).not.toContain('r2');
  });

  it('preserves collapsed operand refs for a session-written write-only natural key', () => {
    let latest: readonly FormWarning[] = [];
    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={BASE_VALUES}
        access={[
          ...BASE_ACCESS.filter((entry) => entry.fieldId !== 'f_key'),
          { fieldId: 'f_key', access: 'write_only' },
        ]}
        sessionWrites={[{ fieldId: 'f_key' }]}
      >
        <WarningReader />
      </FormProvider>,
    );

    expect(latest).toEqual([
      {
        kind: 'validate',
        ruleId: 'r_item_warn',
        scope: 'item',
        severity: 'warn',
        messageKey: 'warn.item',
        fieldId: 'f_qty',
        fields: [{ fieldId: 'f_qty' }, { fieldId: 'f_rows' }],
      },
    ]);
    const warning = latest[0];
    if (warning?.kind !== 'validate' || warning.fields === undefined) {
      expect.unreachable('collapsed item warning must carry operand fields');
    }
    for (const ref of warning.fields) {
      expect(Object.hasOwn(ref, 'rowKey')).toBe(false);
    }
  });

  it('surfaces a renamed natural key in both the warning and its operand refs', () => {
    const handleRef = createRef<FormHandle>();
    let latest: readonly FormWarning[] = [];
    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={BASE_VALUES}
        access={BASE_ACCESS}
        handleRef={handleRef}
      >
        <WarningReader />
      </FormProvider>,
    );
    const before = latest;

    act(() => {
      expect(handleRef.current?.setValue('f_key', 'r3', 'r2').outcome).toBe('committed');
    });

    expect(latest).not.toBe(before);
    expect(latest).toEqual([
      {
        kind: 'validate',
        ruleId: 'r_item_warn',
        scope: 'item',
        severity: 'warn',
        messageKey: 'warn.item',
        fieldId: 'f_qty',
        rowKey: 'r3',
        fields: [{ fieldId: 'f_qty', rowKey: 'r3' }, { fieldId: 'f_rows' }],
      },
    ]);
  });

  it('compares operand bindings structurally, distinguishing absence and key spelling', () => {
    const base: ValidateFormWarning = {
      kind: 'validate',
      ruleId: 'r',
      scope: 'record',
      severity: 'warn',
      messageKey: 'm',
    };
    const withFields: ValidateFormWarning = { ...base, fields: [{ fieldId: 'f_a' }] };

    // Absent vs present fields are different states, not both "no key".
    expect(sameFormWarnings([base], [withFields])).toBe(false);
    expect(sameFormWarnings([withFields], [{ ...base, fields: [{ fieldId: 'f_a' }] }])).toBe(true);
    expect(sameFormWarnings([withFields], [{ ...base, fields: [{ fieldId: 'f_b' }] }])).toBe(false);

    // `sameFieldRefs` compares with strict `===`, so `'1'` and `1` never name one row.
    expect(
      sameFormWarnings(
        [{ ...base, fields: [{ fieldId: 'f_a', rowKey: '1' }] }],
        [{ ...base, fields: [{ fieldId: 'f_a', rowKey: 1 }] }],
      ),
    ).toBe(false);

    // Order is part of the binding list, mirroring `RuleResult.fields` order.
    expect(
      sameFormWarnings(
        [{ ...base, fields: [{ fieldId: 'f_a' }, { fieldId: 'f_b' }] }],
        [{ ...base, fields: [{ fieldId: 'f_b' }, { fieldId: 'f_a' }] }],
      ),
    ).toBe(false);
  });
});

describe('formatValueFromDisplay and useFormatMessage inheritance', () => {
  it('delegates only structured kinds and record (primitive: undefined), skipping scalars and percentage', () => {
    const calls: { readonly value: WireValue; readonly primitive: Primitive | undefined }[] = [];
    const display: ValueDisplay = (value, primitive) => {
      calls.push({ value, primitive });
      return `shown:${primitive ?? 'none'}`;
    };
    const format = formatValueFromDisplay(display);

    expect(format('a', { minor: '100', currency: 'USD', scale: 2 }, 'money')).toBe('shown:money');
    expect(format('b', '2026-01-31', 'date')).toBe('shown:date');
    expect(format('c', '2026-01-31T12:00:00Z', 'instant')).toBe('shown:instant');
    expect(
      format(
        'd',
        { slotId: 's1', localDate: '2026-01-31', start: '09:00', end: '10:00' },
        'timeslot',
      ),
    ).toBe('shown:timeslot');
    expect(format('e', ['a', 'b'], 'array')).toBe('shown:array');
    expect(format('f', { value: '24', unit: 'sqm' }, 'record')).toBe('shown:none');

    // Scalars and percentage are skipped so ICU plural/select and canonical rendering are preserved.
    expect(format('s1', 'hello', 'text')).toBeUndefined();
    expect(format('s2', 42, 'integer')).toBeUndefined();
    expect(format('s3', '12.50', 'decimal')).toBeUndefined();
    expect(format('s4', true, 'boolean')).toBeUndefined();
    expect(format('s5', null, 'null')).toBeUndefined();
    expect(format('s6', '0.15', 'percentage')).toBeUndefined();
    expect(calls).toHaveLength(6);
  });

  it('inherits provider valueDisplay in useFormatMessage unless explicit formatValue is passed; useMessage unchanged', () => {
    const valueDisplay: ValueDisplay = (value, primitive) =>
      primitive === 'money' && typeof value === 'object' && value !== null && 'minor' in value
        ? `$${String(value['minor'])}`
        : undefined;

    let inheritedMoney = '';
    let inheritedPlural = '';
    let explicitMoney = '';
    let useMessageMoney = '';

    function Reader(): ReactElement {
      const formatInherited = useFormatMessage('en');
      const formatExplicit = useFormatMessage('en', (_name, _value, kind) =>
        kind === 'money' ? 'EXPLICIT' : undefined,
      );
      const money = { minor: '500', currency: 'USD', scale: 2 };
      inheritedMoney = formatInherited('msg.money', { amount: money });
      inheritedPlural = formatInherited('msg.plural', { count: 1 });
      explicitMoney = formatExplicit('msg.money', { amount: money });
      useMessageMoney = useMessage('msg.money', { amount: money });
      return <span />;
    }

    render(
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={BASE_VALUES}
        access={BASE_ACCESS}
        valueDisplay={valueDisplay}
      >
        <Reader />
      </FormProvider>,
    );

    expect(inheritedMoney).toBe('Cost: $500');
    expect(inheritedPlural).toBe('1 item');
    expect(explicitMoney).toBe('Cost: EXPLICIT');
    // `useMessage` does NOT inherit `valueDisplay` and falls back to the raw key for structured values.
    expect(useMessageMoney).toBe('msg.money');
  });
});

describe('uniform MaskedDisplay (string | record | function)', () => {
  it('supports string, own-property record, and callback maskedDisplay with kind-aware equality', () => {
    let secretA: FieldProps | undefined;
    let secretB: FieldProps | undefined;
    let secretRenders = 0;

    function Reader(): ReactElement {
      secretRenders += 1;
      secretA = useField('f_secret');
      secretB = useField('f_second_secret');
      return <span />;
    }

    const mountWith = (maskedDisplay: MaskedDisplay | undefined) => (
      <FormProvider
        compiled={WARNINGS_SCHEMA}
        initialValues={BASE_VALUES}
        access={BASE_ACCESS}
        maskedDisplay={maskedDisplay}
      >
        <Reader />
      </FormProvider>
    );

    const view = render(mountWith('••••'));
    expect(secretA?.maskedText).toBe('••••');
    expect(secretB?.maskedText).toBe('••••');

    // Switch to record mode: only own properties apply (`toString` must not leak).
    view.rerender(mountWith({ f_secret: 'REDACTED-A' }));
    expect(secretA?.maskedText).toBe('REDACTED-A');
    expect(secretB?.maskedText).toBe('');

    // Re-rendering with a fresh structurally equal record keeps published field snapshot identity.
    const prevSnapshot = secretA;
    const rendersBefore = secretRenders;
    view.rerender(mountWith({ f_secret: 'REDACTED-A' }));
    expect(secretA).toBe(prevSnapshot);
    expect(secretRenders).toBe(rendersBefore + 1);

    // Switch to function mode: returning undefined resolves to ''.
    view.rerender(mountWith((fieldId) => (fieldId === 'f_second_secret' ? 'FN-B' : undefined)));
    expect(secretA?.maskedText).toBe('');
    expect(secretB?.maskedText).toBe('FN-B');
  });
});
