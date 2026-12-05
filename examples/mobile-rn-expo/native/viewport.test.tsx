import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider, renderLayout, seededIdFactory } from '@azx-pbc/axiom-react';
import type { RenderTranslate } from '@azx-pbc/axiom-react';
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { Dimensions } from 'react-native';
import {
  NATIVE_BREAKPOINTS,
  LayoutTree,
  NativeThemeProvider,
  NativeViewportProvider,
  RenderedForm,
  createNativeTheme,
  sizeClassForWidth,
  theme,
  useNativeSizeClass,
} from '@azx-pbc/axiom-native';
import type { NativeSizeClass } from '@azx-pbc/axiom-native';
import type { ReactElement } from 'react';

/**
 * The device layout at each window width band.
 *
 * `react-native` resolves to `react-native-web` for this lane (see `vitest.config.ts`), so the
 * sections, cells, controls and provider are the package's own components mounted in jsdom. The
 * breakpoints are exercised through `viewportWidth` and a stated `sizeClass`, which are exactly the
 * seams a tablet split-view detail pane uses: the pane is narrower than the window containing it.
 */

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

function compileOrThrow(source: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(JSON.stringify(source));
  if (!result.ok) {
    throw new Error(`compile failed: ${JSON.stringify(result.diagnostics, null, 2)}`);
  }
  return result.schema;
}

const MESSAGES = {
  'l.two': 'Two columns',
  'l.three': 'Three columns',
  'l.a': 'First',
  'l.b': 'Second',
  'l.c': 'Third',
  'l.note': 'Note',
  'l.single': 'Single column',
  'l.flag': 'Active',
  'l.choice': 'Pick one',
  'l.x': 'Ex',
  'l.y': 'Why',
} as const;

const TRANSLATE: RenderTranslate = (key) => MESSAGES[key as keyof typeof MESSAGES] ?? key;

const messageSource = Object.fromEntries(
  Object.entries(MESSAGES).map(([key, value]) => [key, { en: value }]),
);

const SCHEMA_ID = 's_native_viewport';

/** A form whose two- and three-column sections also carry each interactive primitive. */
function layoutDoc(): CompiledSchema {
  return compileOrThrow({
    schemaId: SCHEMA_ID,
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'l.a' },
      { fieldId: 'f_b', primitive: 'string', control: 'text', labelKey: 'l.b' },
      { fieldId: 'f_c', primitive: 'string', control: 'text', labelKey: 'l.c' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'switch', labelKey: 'l.flag' },
      {
        fieldId: 'f_choice',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.choice',
        options: [
          { code: 'x', labelKey: 'l.x' },
          { code: 'y', labelKey: 'l.y' },
        ],
      },
      { fieldId: 'f_note', primitive: 'string', control: 'textarea', labelKey: 'l.note' },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.two',
        columns: 2,
        children: [
          { kind: 'field', fieldId: 'f_a', colSpan: 1 },
          { kind: 'field', fieldId: 'f_b', colSpan: 1 },
        ],
      },
      {
        kind: 'section',
        titleKey: 'l.three',
        columns: 3,
        children: [
          { kind: 'field', fieldId: 'f_c', colSpan: 1 },
          { kind: 'field', fieldId: 'f_flag', colSpan: 1 },
          { kind: 'field', fieldId: 'f_choice', colSpan: 1 },
        ],
      },
      {
        kind: 'section',
        titleKey: 'l.single',
        columns: 1,
        collapsible: true,
        children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
      },
    ],
    messages: messageSource,
  });
}

function renderForm(
  props: {
    readonly viewportWidth?: number;
    readonly sizeClass?: NativeSizeClass;
    readonly target?: number;
  } = {},
): void {
  const doc = layoutDoc();
  const form = (
    <RenderedForm
      fields={doc.fields}
      translate={TRANSLATE}
      {...(props.viewportWidth === undefined ? {} : { viewportWidth: props.viewportWidth })}
      {...(props.sizeClass === undefined ? {} : { sizeClass: props.sizeClass })}
    />
  );
  render(
    <FormProvider
      compiled={doc}
      initialValues={{}}
      access={doc.fields.map((field) => ({ fieldId: field.fieldId, access: 'read_write' }))}
      idPrefix="viewport"
      idFactory={seededIdFactory('viewport')}
    >
      {props.target === undefined ? (
        form
      ) : (
        <NativeThemeProvider theme={createNativeTheme({ size: { target: props.target } })}>
          {form}
        </NativeThemeProvider>
      )}
    </FormProvider>,
  );
}

/**
 * The grid cell a control is painted in.
 *
 * The control is the cell's only child, so this reads the layout the adapter actually produced
 * rather than walking back from a heading through whatever chrome a section may add.
 */
function cellOf(fieldId: string): HTMLElement {
  const cell = screen.getByTestId(`control:${fieldId}:`).parentElement;
  if (!(cell instanceof HTMLElement)) throw new Error(`control ${fieldId} has no cell`);
  return cell;
}

/**
 * The percentage width of every cell in author order, rounded to the hundredth the assertions
 * speak in. A rendered percentage keeps four decimals of the share it was given.
 */
function cellWidths(fieldIds: readonly string[]): readonly number[] {
  return fieldIds.map((fieldId) => {
    const width = Number.parseFloat(cellOf(fieldId).style.width);
    return Math.round(width * 100) / 100;
  });
}

const TWO_COLUMNS = ['f_a', 'f_b'] as const;
const THREE_COLUMNS = ['f_c', 'f_flag', 'f_choice'] as const;

describe('adaptive multi-column sections', () => {
  it('stacks 2- and 3-column sections at full width without a compact inset', () => {
    renderForm({ viewportWidth: NATIVE_BREAKPOINTS.medium - 1 });
    expect(cellWidths(TWO_COLUMNS)).toEqual([100, 100]);
    expect(cellWidths(THREE_COLUMNS)).toEqual([100, 100, 100]);
    const cell = cellOf('f_a');
    const grid = cell.parentElement;
    if (!(grid instanceof HTMLElement)) throw new Error('the compact cell has no grid');
    expect(getComputedStyle(grid).marginLeft).toBe(`${-theme.space.small / 2}px`);
    expect(getComputedStyle(cell).paddingLeft).toBe(`${theme.space.small / 2}px`);
    expect(getComputedStyle(cell).paddingRight).toBe(`${theme.space.small / 2}px`);
  });

  it('caps a 3-column section at two columns on a medium width', () => {
    renderForm({ viewportWidth: NATIVE_BREAKPOINTS.medium });
    expect(cellWidths(TWO_COLUMNS)).toEqual([50, 50]);
    // Three cells at half width wrap into a row of two and a row of one.
    expect(cellWidths(THREE_COLUMNS)).toEqual([50, 50, 50]);
  });

  it('keeps the same cap at the top of the medium band', () => {
    renderForm({ viewportWidth: NATIVE_BREAKPOINTS.expanded - 1 });
    expect(cellWidths(TWO_COLUMNS)).toEqual([50, 50]);
    expect(cellWidths(THREE_COLUMNS)).toEqual([50, 50, 50]);
  });

  it('paints the authored columns on an expanded width', () => {
    renderForm({ viewportWidth: NATIVE_BREAKPOINTS.expanded });
    expect(cellWidths(TWO_COLUMNS)).toEqual([50, 50]);
    expect(cellWidths(THREE_COLUMNS)).toEqual([33.33, 33.33, 33.33]);
  });

  it('paints at a size class the host states instead of the device window', () => {
    // The lane's window measures zero, so an authored row surviving here can only come from the
    // explicitly stated band.
    renderForm({ sizeClass: 'expanded' });
    expect(cellWidths(THREE_COLUMNS)).toEqual([33.33, 33.33, 33.33]);
  });

  it('follows device window changes when no pane width is stated', () => {
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(320);
    try {
      renderForm();
      expect(cellWidths(THREE_COLUMNS)).toEqual([100, 100, 100]);

      width.mockReturnValue(NATIVE_BREAKPOINTS.medium);
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(cellWidths(THREE_COLUMNS)).toEqual([50, 50, 50]);

      width.mockReturnValue(NATIVE_BREAKPOINTS.expanded);
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(cellWidths(THREE_COLUMNS)).toEqual([33.33, 33.33, 33.33]);
    } finally {
      // The platform keeps the size it last measured, so restore and re-measure even when an
      // assertion fails: a shared lane must not carry this width into the next file's screen.
      width.mockRestore();
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
    }
  });

  it('preserves section UI state when a pane width arrives after the first paint', () => {
    const doc = layoutDoc();
    const form = (viewportWidth?: number): ReactElement => (
      <FormProvider
        compiled={doc}
        initialValues={{}}
        idPrefix="late-viewport"
        idFactory={seededIdFactory('late-viewport')}
      >
        <RenderedForm
          fields={doc.fields}
          translate={TRANSLATE}
          {...(viewportWidth === undefined ? {} : { viewportWidth })}
        />
      </FormProvider>
    );
    const view = render(form());
    fireEvent.click(screen.getByRole('button', { name: 'Hide Single column' }));
    expect(screen.queryByTestId('control:f_note:')).toBeNull();

    view.rerender(form(NATIVE_BREAKPOINTS.expanded));

    expect(screen.queryByTestId('control:f_note:')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show Single column' })).toBeDefined();
  });

  it('applies viewport props through the public LayoutTree entry', () => {
    const doc = layoutDoc();
    const nodes = renderLayout({
      layout: evaluatePresentation(doc, { values: {} }),
      fields: doc.fields,
      translate: TRANSLATE,
    });
    const tree = (props: {
      readonly viewportWidth?: number;
      readonly sizeClass?: NativeSizeClass;
    }): ReactElement => (
      <FormProvider
        compiled={doc}
        initialValues={{}}
        access={doc.fields.map((field) => ({ fieldId: field.fieldId, access: 'read_write' }))}
        idPrefix="layout-tree-viewport"
        idFactory={seededIdFactory('layout-tree-viewport')}
      >
        <LayoutTree
          nodes={nodes}
          translate={TRANSLATE}
          {...(props.viewportWidth === undefined ? {} : { viewportWidth: props.viewportWidth })}
          {...(props.sizeClass === undefined ? {} : { sizeClass: props.sizeClass })}
        />
      </FormProvider>
    );
    const view = render(tree({ viewportWidth: NATIVE_BREAKPOINTS.medium - 1 }));
    expect(cellWidths(THREE_COLUMNS)).toEqual([100, 100, 100]);

    view.rerender(tree({ sizeClass: 'expanded' }));
    expect(cellWidths(THREE_COLUMNS)).toEqual([33.33, 33.33, 33.33]);
  });

  it('follows a viewport provider above the form', () => {
    const doc = layoutDoc();
    render(
      <FormProvider
        compiled={doc}
        initialValues={{}}
        idPrefix="provider"
        idFactory={seededIdFactory('provider')}
      >
        <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium - 1}>
          <RenderedForm fields={doc.fields} translate={TRANSLATE} />
        </NativeViewportProvider>
      </FormProvider>,
    );
    expect(cellWidths(TWO_COLUMNS)).toEqual([100, 100]);
  });

  it('derives the band from a closer viewportWidth even inside an enclosing explicit sizeClass', () => {
    const doc = layoutDoc();
    render(
      <NativeViewportProvider sizeClass="expanded">
        <FormProvider
          compiled={doc}
          initialValues={{}}
          idPrefix="narrow-pane"
          idFactory={seededIdFactory('narrow-pane')}
        >
          <RenderedForm
            fields={doc.fields}
            translate={TRANSLATE}
            viewportWidth={NATIVE_BREAKPOINTS.medium - 1}
          />
        </FormProvider>
      </NativeViewportProvider>,
    );
    expect(cellWidths(THREE_COLUMNS)).toEqual([100, 100, 100]);
  });

  it('leaves a gutter between neighbouring cells and no inset on a single column', () => {
    renderForm({ viewportWidth: NATIVE_BREAKPOINTS.expanded });
    const twoColumnCell = cellOf('f_a');
    const grid = twoColumnCell.parentElement;
    if (!(grid instanceof HTMLElement)) throw new Error('the cell has no grid');
    expect(getComputedStyle(grid).marginLeft).toBe(`${-theme.space.small / 2}px`);
    for (const fieldId of TWO_COLUMNS) {
      // Half the gutter on each side of a border-box cell: neighbours end up one gutter apart.
      expect(getComputedStyle(cellOf(fieldId)).paddingLeft).toBe(`${theme.space.small / 2}px`);
      expect(getComputedStyle(cellOf(fieldId)).paddingRight).toBe(`${theme.space.small / 2}px`);
    }

    // The negative grid margin cancels the cell padding, so a stacked section is not inset.
    expect(cellWidths(['f_note'])).toEqual([100]);
  });
});

function SizeClassProbe(): ReactElement {
  return <div data-testid="size-class">{useNativeSizeClass()}</div>;
}

function renderProbe(
  props: { readonly width?: number; readonly sizeClass?: NativeSizeClass } = {},
): void {
  render(
    <NativeViewportProvider {...props}>
      <SizeClassProbe />
    </NativeViewportProvider>,
  );
}

function paintedSizeClass(): string | null {
  return screen.getByTestId('size-class').textContent;
}

describe('useNativeSizeClass', () => {
  it('measures the device window when no provider states a viewport', () => {
    render(<SizeClassProbe />);
    expect(paintedSizeClass()).toBe(sizeClassForWidth(Dimensions.get('window').width));
  });

  it.each([
    [NATIVE_BREAKPOINTS.medium - 1, 'compact'],
    [NATIVE_BREAKPOINTS.medium, 'medium'],
    [NATIVE_BREAKPOINTS.expanded - 1, 'medium'],
    [NATIVE_BREAKPOINTS.expanded, 'expanded'],
    [Number.NaN, 'compact'],
  ] as const)('measures a stated width of %s as %s', (width, sizeClass) => {
    renderProbe({ width });
    expect(paintedSizeClass()).toBe(sizeClass);
  });

  it('prefers a stated size class over the stated width', () => {
    renderProbe({ width: NATIVE_BREAKPOINTS.medium - 1, sizeClass: 'expanded' });
    expect(paintedSizeClass()).toBe('expanded');
  });

  it('composes with an enclosing provider', () => {
    const { unmount } = render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium - 1}>
        <SizeClassProbe />
        <NativeViewportProvider sizeClass="expanded">
          <SizeClassProbe />
        </NativeViewportProvider>
        <NativeViewportProvider width={NATIVE_BREAKPOINTS.expanded}>
          <SizeClassProbe />
        </NativeViewportProvider>
        <NativeViewportProvider>
          <SizeClassProbe />
        </NativeViewportProvider>
      </NativeViewportProvider>,
    );
    const painted = screen.getAllByTestId('size-class').map((node) => node.textContent);
    expect(painted).toEqual(['compact', 'expanded', 'expanded', 'compact']);
    unmount();
  });

  it('derives the band from a closer stated width rather than inheriting an enclosing band', () => {
    render(
      <NativeViewportProvider sizeClass="expanded">
        <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium - 1}>
          <SizeClassProbe />
        </NativeViewportProvider>
      </NativeViewportProvider>,
    );
    expect(paintedSizeClass()).toBe('compact');
  });

  it('narrows a pane an enclosing provider measured wider', () => {
    render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.expanded}>
        <FormProvider
          compiled={layoutDoc()}
          initialValues={{}}
          idPrefix="wider-pane"
          idFactory={seededIdFactory('wider-pane')}
        >
          <RenderedForm
            fields={layoutDoc().fields}
            translate={TRANSLATE}
            viewportWidth={NATIVE_BREAKPOINTS.medium - 1}
          />
        </FormProvider>
      </NativeViewportProvider>,
    );
    expect(cellWidths(THREE_COLUMNS)).toEqual([100, 100, 100]);
  });

  it('paints the band the form states over the band an enclosing provider stated', () => {
    render(
      <NativeViewportProvider sizeClass="expanded">
        <FormProvider
          compiled={layoutDoc()}
          initialValues={{}}
          idPrefix="stated-band"
          idFactory={seededIdFactory('stated-band')}
        >
          <RenderedForm fields={layoutDoc().fields} translate={TRANSLATE} sizeClass="compact" />
        </FormProvider>
      </NativeViewportProvider>,
    );
    expect(cellWidths(THREE_COLUMNS)).toEqual([100, 100, 100]);
  });
});

describe('the touch-target floor', () => {
  /** The element that owns the target style for one painted control. */
  function owned(fieldId: string, selector: string): HTMLElement {
    const node = screen.getByTestId(`control:${fieldId}:`).querySelector(selector);
    if (!(node instanceof HTMLElement)) throw new Error(`no ${selector} painted for ${fieldId}`);
    return node;
  }

  it.each([
    { name: 'the default 44 point target', target: undefined, floor: theme.size.target },
    { name: 'a theme override of 48 points', target: 48, floor: 48 },
  ])('gives every Pressable, TextInput, and Switch at least $name', ({ target, floor }) => {
    renderForm(target === undefined ? {} : { target });
    expect(floor).toBeGreaterThanOrEqual(44);
    fireEvent.click(screen.getByRole('radio', { name: 'Pick one: Ex' }));
    const painted = [
      owned('f_flag', '[role="switch"]'),
      owned('f_note', 'textarea'),
      ...screen.getByTestId('control:f_choice:').querySelectorAll('[role="radio"]'),
      screen.getByRole('button', { name: 'Hide Single column' }),
    ];
    // Both selected and unselected field chips, a tree button, text entry and the switch carry
    // the floor, so deleting any one of those style families fails this case.
    expect(painted).toHaveLength(5);
    for (const node of painted) {
      const height = Number.parseFloat(getComputedStyle(node).minHeight);
      expect(height, node.outerHTML).toBeGreaterThanOrEqual(floor);
    }
  });
});
