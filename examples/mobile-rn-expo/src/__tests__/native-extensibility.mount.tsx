import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { RenderTranslate } from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  ControlComponentsContext,
  LayoutComponentsContext,
  NativeThemeProvider,
  RenderedForm,
  createNativeTheme,
  theme,
  useNativeTheme,
} from '@azx-pbc/axiom-native';
import type {
  ControlComponentProps,
  ControlComponents,
  LayoutComponents,
  LayoutSlotProps,
  NativeTheme,
  NativeThemeOverrides,
} from '@azx-pbc/axiom-native';

afterEach(() => {
  cleanup();
});

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const LABELS: Readonly<Record<string, string>> = {
  'l.section': 'Site details',
  'l.title': 'Site name',
  'l.title_hint': 'Enter the registered facility name',
  'l.priority': 'Priority',
  'l.low': 'Low',
  'l.high': 'High',
  'l.note': 'Notes',
  'l.items': 'Checklist items',
  'l.item_code': 'Code',
  'l.item_label': 'Item label',
  'l.step_one': 'Step 1: Basics',
  'l.step_two': 'Step 2: Review',
  'l.callout_title': 'Notice',
  'l.callout_body': 'Verify readings before closing.',
  'l.sig': 'Inspector signature',
};

const translate: RenderTranslate = (key) => LABELS[key] ?? key;

const DARK_PALETTE: NativeThemeOverrides = {
  color: {
    background: '#101216',
    surface: '#1c2026',
    ink: '#f5f7fa',
    muted: '#9aa4b2',
    border: '#323842',
    danger: '#ff6b6b',
  },
};

function FieldValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <span data-testid={`value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</span>;
}

function ThemeSwatchReader(): ReactElement {
  const active = useNativeTheme();
  return <Text testID="theme-swatch">{JSON.stringify(active.color)}</Text>;
}

function makeBaseSchema(rules: readonly CompiledRule[] = []): CompiledSchema {
  const fields: readonly CompiledField[] = [
    {
      fieldId: 'f_title',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.title',
      descriptionKey: 'l.title_hint',
    },
    {
      fieldId: 'f_priority',
      primitive: 'string',
      control: 'radio',
      labelKey: 'l.priority',
      options: [
        { code: 'low', labelKey: 'l.low' },
        { code: 'high', labelKey: 'l.high' },
      ],
    },
  ];
  return {
    schemaId: 's_native_extensibility',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    ...(rules.length === 0 ? {} : { rules }),
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_title', colSpan: 1 },
          { kind: 'field', fieldId: 'f_priority', colSpan: 1 },
        ],
      },
    ],
  };
}

describe('runtime theming (createNativeTheme and NativeThemeProvider)', () => {
  it('merges partial overrides without mutating the default theme or a custom base', () => {
    const originalAccent = theme.color.accent;
    const originalTarget = theme.size.target;

    const dark = createNativeTheme(DARK_PALETTE);
    const darkBranded = createNativeTheme(
      { color: { accent: '#00a86b' }, space: { large: 20 } },
      dark,
    );
    const cloned = createNativeTheme();

    expect(theme.color.accent).toBe(originalAccent);
    expect(theme.color.background).toBe('#ffffff');
    expect(theme.size.target).toBe(originalTarget);
    expect(dark.color.accent).toBe(originalAccent);
    expect(dark.color.background).toBe('#101216');
    expect(dark.color.ink).toBe('#f5f7fa');
    expect(darkBranded.color.background).toBe('#101216');
    expect(darkBranded.color.accent).toBe('#00a86b');
    expect(darkBranded.space.large).toBe(20);
    expect(darkBranded.space.medium).toBe(theme.space.medium);
    expect(cloned).toEqual(theme);
    expect(cloned).not.toBe(theme);
  });

  it('composes nested NativeThemeProvider overrides and flows tokens into controls and containers', () => {
    const compiled = makeBaseSchema();
    const access: AccessEntry[] = compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));

    render(
      <NativeThemeProvider theme={DARK_PALETTE}>
        <NativeThemeProvider theme={{ color: { accent: '#ff5500' } }}>
          <ThemeSwatchReader />
          <FormProvider
            compiled={compiled}
            initialValues={{ f_title: 'Depot A', f_priority: 'high' }}
            access={access}
            idFactory={seededIdFactory('nested-theme')}
          >
            <RenderedForm fields={compiled.fields} translate={translate} />
          </FormProvider>
        </NativeThemeProvider>
      </NativeThemeProvider>,
    );

    const parsedColors: NativeTheme['color'] = JSON.parse(
      screen.getByTestId('theme-swatch').textContent ?? '{}',
    );
    expect(parsedColors.background).toBe('#101216');
    expect(parsedColors.ink).toBe('#f5f7fa');
    expect(parsedColors.accent).toBe('#ff5500');

    const titleControl = screen.getByTestId('control:f_title:');
    const input = titleControl.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('expected themed text input');
    expect(getComputedStyle(input).color).toBe('rgb(245, 247, 250)');
    expect(getComputedStyle(input).backgroundColor).toBe('rgb(28, 32, 38)');

    const selectedChip = screen.getByText('High').closest('[role="radio"]');
    if (!(selectedChip instanceof HTMLElement)) throw new Error('expected selected radio chip');
    expect(getComputedStyle(selectedChip).borderTopColor).toBe('rgb(255, 85, 0)');
  });
});

describe('ControlComponents override seam', () => {
  it('overrides one control while preserving label, hint, error display, a11y, and defaults for other controls', () => {
    const requiredRule: CompiledRule = {
      ruleId: 'r_title_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_title',
      evaluateOn: 'client',
      expr: TRUE,
    };
    const compiled = makeBaseSchema([requiredRule]);
    const access: AccessEntry[] = compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));

    function CustomTextInput({
      value,
      trySetValue,
      a11y,
      theme: activeTheme,
      mayWrite,
    }: ControlComponentProps): ReactElement {
      return (
        <TextInput
          {...a11y}
          testID="custom-text-slot"
          editable={mayWrite}
          style={{ borderColor: activeTheme.color.accent }}
          value={typeof value === 'string' ? value : ''}
          onChangeText={(next) => {
            trySetValue(next === '' ? null : next);
          }}
        />
      );
    }

    const components: ControlComponents = { text: CustomTextInput };

    render(
      <NativeThemeProvider theme={{ color: { accent: '#0077cc' } }}>
        <ControlComponentsContext.Provider value={components}>
          <FormProvider
            compiled={compiled}
            initialValues={{ f_title: null, f_priority: 'low' }}
            access={access}
            showErrors="always"
            idFactory={seededIdFactory('ctrl-slot')}
          >
            <RenderedForm fields={compiled.fields} translate={translate} />
            <FieldValueReader fieldId="f_title" />
            <FieldValueReader fieldId="f_priority" />
          </FormProvider>
        </ControlComponentsContext.Provider>
      </NativeThemeProvider>,
    );

    const titleControl = screen.getByTestId('control:f_title:');
    // Standard label (with required asterisk), hint, and error banner remain intact.
    expect(titleControl.textContent).toContain('Site name *');
    expect(titleControl.textContent).toContain('Enter the registered facility name');
    expect(titleControl.textContent).toContain('Site name is required');

    const customInput = screen.getByTestId('custom-text-slot');
    expect(customInput.getAttribute('aria-label')).toBe('Site name (required)');
    expect(customInput.getAttribute('aria-invalid')).toBe('true');
    expect(getComputedStyle(customInput).borderTopColor).toBe('rgb(0, 119, 204)');

    fireEvent.change(customInput, { target: { value: 'North Yard' } });
    expect(screen.getByTestId('value:f_title').textContent).toBe('"North Yard"');
    expect(titleControl.textContent).not.toContain('Site name is required');

    // Non-overridden controls keep their default native affordance.
    fireEvent.click(screen.getByText('High'));
    expect(screen.getByTestId('value:f_priority').textContent).toBe('"high"');
  });

  it('exposes trySetValue on non-writable slots so custom controls observe refusals without throwing', () => {
    let observedRefusal: string | undefined;

    function CustomSignatureSlot({
      a11y,
      mayWrite,
      trySetValue,
    }: ControlComponentProps): ReactElement {
      return (
        <View>
          <Text testID="custom-signature-may-write">{String(mayWrite)}</Text>
          <Pressable
            {...a11y}
            accessibilityRole="button"
            testID="custom-signature-slot"
            onPress={() => {
              const outcome = trySetValue({ id: 'sig_1', status: 'CAPTURED' });
              observedRefusal = outcome.outcome === 'refused' ? outcome.code : undefined;
            }}
          >
            <Text>Sign now</Text>
          </Pressable>
        </View>
      );
    }

    const sigSchema: CompiledSchema = {
      schemaId: 's_sig_slot',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          labelKey: 'l.sig',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_sig', colSpan: 1 }],
        },
      ],
    };

    render(
      <FormProvider
        compiled={sigSchema}
        initialValues={{ f_sig: null }}
        access={[{ fieldId: 'f_sig', access: 'read_write' }]}
        idFactory={seededIdFactory('sig-slot')}
      >
        <RenderedForm
          fields={sigSchema.fields}
          translate={translate}
          components={{ signature: CustomSignatureSlot }}
        />
      </FormProvider>,
    );

    expect(screen.getByTestId('custom-signature-may-write').textContent).toBe('false');
    expect(() => fireEvent.click(screen.getByTestId('custom-signature-slot'))).not.toThrow();
    expect(observedRefusal).toBe('ACCESS_DENIED');
  });

  it('keeps a masked field static even when a custom control slot is registered', () => {
    const compiled = makeBaseSchema();
    function ShouldNotMount(): ReactElement {
      return <Text testID="forbidden-custom-slot">Should not mount</Text>;
    }

    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_priority: 'low' }}
        access={[
          { fieldId: 'f_title', access: 'masked' },
          { fieldId: 'f_priority', access: 'read_write' },
        ]}
        maskedDisplay={{ f_title: '****' }}
        idFactory={seededIdFactory('masked-slot')}
      >
        <RenderedForm
          fields={compiled.fields}
          translate={translate}
          components={{ text: ShouldNotMount }}
        />
      </FormProvider>,
    );

    expect(screen.queryByTestId('forbidden-custom-slot')).toBeNull();
    expect(screen.getByTestId('control:f_title:').textContent).toContain('****');
  });

  it('offers a writable stored write_only binding to its custom slot without revealing the value', () => {
    function BlindWriteSlot({
      value,
      mayWrite,
      a11y,
      trySetValue,
    }: ControlComponentProps): ReactElement {
      return (
        <>
          <TextInput
            {...a11y}
            testID="blind-write-slot"
            editable={mayWrite}
            value={typeof value === 'string' ? value : ''}
            onChangeText={(next) => {
              trySetValue(next === '' ? null : next);
            }}
          />
          <Text
            testID="blind-write-native-hint"
            accessibilityLabel={a11y.accessibilityHint ?? ''}
          />
        </>
      );
    }

    const compiled = makeBaseSchema();
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_title: 'Stored secret', f_priority: 'low' }}
        access={[
          { fieldId: 'f_title', access: 'write_only' },
          { fieldId: 'f_priority', access: 'read_write' },
        ]}
        redacted={[{ fieldId: 'f_title' }]}
        idFactory={seededIdFactory('blind-write-slot')}
      >
        <RenderedForm
          fields={compiled.fields}
          translate={translate}
          components={{ text: BlindWriteSlot }}
        />
        <FieldValueReader fieldId="f_title" />
      </FormProvider>,
    );

    const control = screen.getByTestId('control:f_title:');
    const slot = screen.getByTestId('blind-write-slot');
    if (!(slot instanceof HTMLInputElement)) throw new Error('expected the text slot input');
    expect(slot.value).toBe('');
    expect(slot.disabled).toBe(false);
    const note = within(control).getByText(/The server did not send this value/u);
    expect((slot.getAttribute('aria-describedby') ?? '').split(/\s+/u)).toContain(note.id);
    // A native screen reader reads the hint; aria-describedby is the react-native-web relation.
    expect(screen.getByTestId('blind-write-native-hint').getAttribute('aria-label')).toContain(
      'The server did not send this value.',
    );
    expect(control.textContent).toContain('The server did not send this value.');
    expect(control.textContent).not.toContain('Stored secret');
    expect(control.textContent).not.toContain('*');

    fireEvent.change(slot, { target: { value: 'Blind value' } });
    expect(screen.getByTestId('value:f_title').textContent).toBe('"Blind value"');
    expect(slot.value).toBe('Blind value');
    expect(screen.getByTestId('blind-write-native-hint').getAttribute('aria-label')).toBe('');
    expect((slot.getAttribute('aria-describedby') ?? '').split(/\s+/u)).not.toContain(note.id);
    expect(control.textContent).not.toContain('The server did not send this value.');
    expect(control.textContent).not.toContain('*');
  });

  it('keeps a stored write_only binding the access answer refuses static, bypassing its slot', () => {
    const lockedRule: CompiledRule = {
      ruleId: 'r_title_locked',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_title',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    };
    const compiled = makeBaseSchema([lockedRule]);
    function ShouldNotMount(): ReactElement {
      return <Text testID="forbidden-custom-slot">Should not mount</Text>;
    }

    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_title: 'Stored secret', f_priority: 'low' }}
        access={[
          { fieldId: 'f_title', access: 'write_only' },
          { fieldId: 'f_priority', access: 'read_write' },
        ]}
        idFactory={seededIdFactory('locked-slot')}
      >
        <RenderedForm
          fields={compiled.fields}
          translate={translate}
          components={{ text: ShouldNotMount }}
        />
      </FormProvider>,
    );

    const control = screen.getByTestId('control:f_title:');
    expect(screen.queryByTestId('forbidden-custom-slot')).toBeNull();
    expect(control.querySelector('input, textarea')).toBeNull();
    expect(control.textContent).toContain('The server did not send this value.');
    expect(control.textContent).not.toContain('Stored secret');
  });
});

describe('LayoutComponents override seam', () => {
  it('wraps section, records, wizard, and replaces callout while preserving child interactivity and state', () => {
    const wizardSchema: CompiledSchema = {
      schemaId: 's_layout_seams',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_title',
          primitive: 'string',
          control: 'text',
          labelKey: 'l.title',
        },
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_code' },
          labelKey: 'l.items',
          fields: [
            {
              fieldId: 'f_item_code',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.item_code',
            },
            {
              fieldId: 'f_item_label',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.item_label',
            },
          ],
        },
      ],
      layout: [
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 'step_basics',
              titleKey: 'l.step_one',
              columns: 1,
              children: [
                {
                  kind: 'section',
                  titleKey: 'l.section',
                  columns: 1,
                  children: [
                    { kind: 'field', fieldId: 'f_title', colSpan: 1 },
                    {
                      kind: 'callout',
                      tone: 'info',
                      titleKey: 'l.callout_title',
                      textKey: 'l.callout_body',
                    },
                  ],
                },
              ],
            },
            {
              kind: 'step',
              stepId: 'step_items',
              titleKey: 'l.step_two',
              columns: 1,
              children: [{ kind: 'field', fieldId: 'f_items', colSpan: 1 }],
            },
          ],
        },
      ],
    };

    const access: AccessEntry[] = [
      { fieldId: 'f_title', access: 'read_write' },
      { fieldId: 'f_items', access: 'read_write' },
      { fieldId: 'f_item_code', access: 'read_write' },
      { fieldId: 'f_item_label', access: 'read_write' },
    ];

    const layoutComponents: LayoutComponents = {
      wizard: ({ children, theme: activeTheme }: LayoutSlotProps): ReactElement => (
        <View testID="custom-wizard-wrapper" style={{ borderColor: activeTheme.color.accent }}>
          {children}
        </View>
      ),
      step: ({ children, node }: LayoutSlotProps): ReactElement => (
        <View testID={`custom-step-wrapper:${node.kind === 'step' ? node.stepId : ''}`}>
          {children}
        </View>
      ),
      section: ({ children, level }: LayoutSlotProps): ReactElement => (
        <View testID={`custom-section-wrapper:${String(level)}`}>{children}</View>
      ),
      records: ({ children }: LayoutSlotProps): ReactElement => (
        <View testID="custom-records-wrapper">{children}</View>
      ),
      callout: ({ node }: LayoutSlotProps): ReactElement => (
        <View testID="custom-callout-replacement">
          <Text>{node.kind === 'callout' ? `Custom callout: ${node.body}` : ''}</Text>
        </View>
      ),
    };

    render(
      <LayoutComponentsContext.Provider value={layoutComponents}>
        <FormProvider
          compiled={wizardSchema}
          initialValues={{ f_title: '', f_items: [] }}
          access={access}
          idFactory={seededIdFactory('layout-seams')}
        >
          <RenderedForm fields={wizardSchema.fields} translate={translate} />
          <FieldValueReader fieldId="f_title" />
          <FieldValueReader fieldId="f_items" />
        </FormProvider>
      </LayoutComponentsContext.Provider>,
    );

    expect(screen.getByTestId('custom-wizard-wrapper')).toBeDefined();
    expect(screen.getByTestId('custom-step-wrapper:step_basics')).toBeDefined();
    expect(screen.getByTestId('custom-section-wrapper:3')).toBeDefined();
    expect(screen.getByTestId('custom-callout-replacement').textContent).toBe(
      'Custom callout: Verify readings before closing.',
    );

    const titleInput = screen.getByTestId('control:f_title:').querySelector('input');
    if (!(titleInput instanceof HTMLInputElement)) throw new Error('missing title input');
    fireEvent.change(titleInput, { target: { value: 'Plant 4' } });
    expect(screen.getByTestId('value:f_title').textContent).toBe('"Plant 4"');

    // Switch wizard step and interact with repeating records inside the custom records wrapper.
    fireEvent.click(screen.getByRole('button', { name: /Step 2: Review/u }));
    expect(screen.getByTestId('custom-step-wrapper:step_items')).toBeDefined();
    expect(screen.getByTestId('custom-records-wrapper')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));

    const rows: WireValue = JSON.parse(screen.getByTestId('value:f_items').textContent ?? '[]');
    expect(Array.isArray(rows) ? rows.length : 0).toBe(1);
    // Returning to Step 1 preserves the edited field state.
    fireEvent.click(screen.getByRole('button', { name: /Step 1: Basics/u }));
    expect(screen.getByTestId('value:f_title').textContent).toBe('"Plant 4"');
  });
});

describe('RenderedForm direct props parity and outer context inheritance', () => {
  it('supports passing theme, components, and layout directly to RenderedForm', () => {
    const compiled = makeBaseSchema();
    const access: AccessEntry[] = compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));

    function DirectTextSlot({
      value,
      setValue,
      a11y,
      theme: activeTheme,
    }: ControlComponentProps): ReactElement {
      return (
        <TextInput
          {...a11y}
          testID="direct-text-slot"
          style={{ borderColor: activeTheme.color.accent, color: activeTheme.color.ink }}
          value={typeof value === 'string' ? value : ''}
          onChangeText={(next) => setValue(next === '' ? null : next)}
        />
      );
    }

    render(
      <NativeThemeProvider theme={DARK_PALETTE}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_title: 'Initial', f_priority: 'low' }}
          access={access}
          idFactory={seededIdFactory('direct-props')}
        >
          <RenderedForm
            fields={compiled.fields}
            translate={translate}
            theme={{ color: { accent: '#12b886' } }}
            components={{ text: DirectTextSlot }}
            layout={{
              section: ({ children }) => <View testID="direct-section-wrapper">{children}</View>,
            }}
          />
          <FieldValueReader fieldId="f_title" />
        </FormProvider>
      </NativeThemeProvider>,
    );

    expect(screen.getByTestId('direct-section-wrapper')).toBeDefined();
    const directInput = screen.getByTestId('direct-text-slot');
    // Partial theme prop composes over outer DARK_PALETTE instead of resetting ink to light mode.
    expect(getComputedStyle(directInput).borderTopColor).toBe('rgb(18, 184, 134)');
    expect(getComputedStyle(directInput).color).toBe('rgb(245, 247, 250)');

    fireEvent.change(directInput, { target: { value: 'Updated' } });
    expect(screen.getByTestId('value:f_title').textContent).toBe('"Updated"');
  });

  it('inherits outer ControlComponentsContext and LayoutComponentsContext when props are omitted', () => {
    const compiled = makeBaseSchema();
    const access: AccessEntry[] = compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));

    function OuterTextSlot({ value, setValue, a11y }: ControlComponentProps): ReactElement {
      return (
        <TextInput
          {...a11y}
          testID="outer-text-slot"
          value={typeof value === 'string' ? value : ''}
          onChangeText={(next) => setValue(next === '' ? null : next)}
        />
      );
    }

    render(
      <ControlComponentsContext.Provider value={{ text: OuterTextSlot }}>
        <LayoutComponentsContext.Provider
          value={{
            section: ({ children }) => <View testID="outer-section-wrapper">{children}</View>,
          }}
        >
          <FormProvider
            compiled={compiled}
            initialValues={{ f_title: 'Inherited', f_priority: 'low' }}
            access={access}
            idFactory={seededIdFactory('inherit-ctx')}
          >
            <RenderedForm
              fields={compiled.fields}
              translate={translate}
              theme={{ color: { accent: '#9933ff' } }}
            />
          </FormProvider>
        </LayoutComponentsContext.Provider>
      </ControlComponentsContext.Provider>,
    );

    expect(screen.getByTestId('outer-section-wrapper')).toBeDefined();
    expect(screen.getByTestId('outer-text-slot')).toBeDefined();
  });

  it('composes prop components and layout over outer contexts and routes media_ref[] tags to components.media', () => {
    const compiled: CompiledSchema = {
      schemaId: 's_compose_and_media_dispatch',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_title', primitive: 'string', control: 'text', labelKey: 'l.title' },
        {
          fieldId: 'f_priority',
          primitive: 'string',
          control: 'radio',
          labelKey: 'l.priority',
          options: [{ code: 'low', labelKey: 'l.low' }],
        },
        {
          fieldId: 'f_docs',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
          labelKey: 'l.items',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_title', colSpan: 1 },
            { kind: 'field', fieldId: 'f_priority', colSpan: 1 },
            { kind: 'field', fieldId: 'f_docs', colSpan: 1 },
            {
              kind: 'callout',
              tone: 'info',
              titleKey: 'l.callout_title',
              textKey: 'l.callout_body',
            },
          ],
        },
      ],
    };
    const access: AccessEntry[] = compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));

    function OuterRadioSlot(): ReactElement {
      return <Text testID="outer-radio-slot">Outer radio</Text>;
    }
    function InnerTextSlot(): ReactElement {
      return <Text testID="inner-text-slot">Inner text</Text>;
    }
    function GenericTagsSlot(): ReactElement {
      return <Text testID="generic-tags-slot">Generic tags</Text>;
    }
    function CustomMediaSlot(): ReactElement {
      return <Text testID="custom-media-slot">Custom media</Text>;
    }

    render(
      <ControlComponentsContext.Provider
        value={{ radio: OuterRadioSlot, tags: GenericTagsSlot, media: CustomMediaSlot }}
      >
        <LayoutComponentsContext.Provider
          value={{
            callout: ({ children }) => <View testID="outer-callout-wrapper">{children}</View>,
          }}
        >
          <FormProvider
            compiled={compiled}
            initialValues={{ f_title: 'A', f_priority: 'low', f_docs: [] }}
            access={access}
            idFactory={seededIdFactory('compose-ctx')}
          >
            <RenderedForm
              fields={compiled.fields}
              translate={translate}
              components={{ text: InnerTextSlot }}
              layout={{
                section: ({ children }) => <View testID="inner-section-wrapper">{children}</View>,
              }}
            />
          </FormProvider>
        </LayoutComponentsContext.Provider>
      </ControlComponentsContext.Provider>,
    );

    // Prop overrides merge over outer context instead of replacing it.
    expect(screen.getByTestId('inner-text-slot')).toBeDefined();
    expect(screen.getByTestId('outer-radio-slot')).toBeDefined();
    expect(screen.getByTestId('inner-section-wrapper')).toBeDefined();
    expect(screen.getByTestId('outer-callout-wrapper')).toBeDefined();
    // `media_ref[]` with `control: 'tags'` routes to `components.media` before generic `components.tags`.
    expect(screen.getByTestId('custom-media-slot')).toBeDefined();
    expect(screen.queryByTestId('generic-tags-slot')).toBeNull();
  });

  it('calls StyleSheet.create once per stylesheet family on mount and zero extra times on parent re-render with an inline theme object', () => {
    const compiled = makeBaseSchema();
    const access: AccessEntry[] = compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));
    const createSpy = vi.spyOn(StyleSheet, 'create');

    function Host({ tick }: { readonly tick: number }): ReactElement {
      return (
        <FormProvider
          compiled={compiled}
          initialValues={{ f_title: 'Stable', f_priority: 'low' }}
          access={access}
          idFactory={seededIdFactory('style-cache')}
        >
          <RenderedForm
            fields={compiled.fields}
            translate={translate}
            theme={{ color: { accent: '#12b886' } }}
          />
          <Text testID="host-tick">{String(tick)}</Text>
        </FormProvider>
      );
    }

    const { rerender } = render(<Host tick={0} />);
    // Exactly two stylesheet families mount: tree styles (once) + field styles (once for N controls).
    const mountCalls = createSpy.mock.calls.length;
    expect(mountCalls).toBe(2);

    // Re-rendering the parent with a fresh inline `theme={{ color: { accent: '#12b886' } }}`
    // literal must invoke `StyleSheet.create` zero additional times.
    rerender(<Host tick={1} />);
    rerender(<Host tick={2} />);
    expect(screen.getByTestId('host-tick').textContent).toBe('2');
    expect(createSpy.mock.calls.length).toBe(mountCalls);
  });
});
