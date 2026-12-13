import { describe, expect, it } from 'vitest';
import { CONTROLS_BY_PRIMITIVE, compile, optionCodeKindFor } from '@azx-pbc/axiom-compiler';
import { ITEM_PRIMITIVES } from '@azx-pbc/axiom-runtime';
import {
  FIELD_PALETTE,
  HISTORY_LIMIT,
  createAuthoringStore,
  createEmptySchema,
  diffAgainstPublished,
  exportMissingTranslations,
  fieldCards,
  serializeDocument,
  suggestFieldId,
} from '@azx-pbc/axiom-builder';
import type {
  AddFieldSpec,
  AddOptionSpec,
  AddRuleSpec,
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringLayoutNode,
  AuthoringRefusalCode,
  AuthoringRule,
  AuthoringRuleKind,
  AuthoringState,
  AuthoringStore,
  DispatchContext,
  DispatchOutcome,
  FieldPaletteEntry,
  GateEditSpec,
  HistoryOutcome,
  HistoryStep,
  MemberSpec,
} from '@azx-pbc/axiom-builder';
import {
  FOUR_LOCALES,
  cleanMeasureStore,
  commitTranslations,
  emptyFourLocale,
} from './fixtures.js';
import { REFUSAL_COVERAGE } from '../store/commands/coverage.js';

/**
 * The authoring store's contract: what a document starts as, which commands commit and which are
 * refused, how the snapshot chain behaves, and that a refusal is inert while a soft acceptance is
 * a real, undoable, diagnosed change.
 *
 * Every refusal case asserts the same three facts — the code, the state's identity and the undo
 * depth — because "commits nothing" is exactly that triple: same object, same chain, same ability
 * to undo what was there before.
 */

function storeWithMeasure(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  const outcome = store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_measure',
      label: 'Measure',
      primitive: 'decimal',
      control: 'decimal',
    },
  });
  if (!outcome.ok) throw new Error(`the measure field was refused: ${outcome.refusal.detail}`);
  return store;
}

/**
 * The `index`th commit of a long run: one real message slot, in the next declared locale.
 *
 * The key is the measure field's label, which the draft names, and no two consecutive commands
 * state the same `(messageKey, locale)`, so nothing coalesces and every dispatch is one undo step.
 */
function cyclingText(index: number): AuthoringCommand {
  return {
    kind: 'setMessageText',
    messageKey: 'field.f_measure',
    locale: FOUR_LOCALES[index % FOUR_LOCALES.length] ?? 'en',
    text: `Measure ${String(index)}`,
  };
}

function diagnosticCodes(store: AuthoringStore): readonly string[] {
  return store.getState().diagnostics.map((diagnostic) => diagnostic.code);
}

/**
 * A store a host spreads to wrap it: the surface is copied and the binding pair is restated as
 * function properties, so the snapshot and the subscription arrive without the store's receiver.
 */
function wrappedInObjectLiteral(inner: AuthoringStore): AuthoringStore {
  return {
    ...inner,
    getState: () => inner.getState(),
    subscribe: (listener) => inner.subscribe(listener),
  };
}

/**
 * A store a host implements as a class: every member delegates to the store inside it, which is
 * what proves the interface is implementable by a class as well as by an object literal.
 */
class WrappedStore implements AuthoringStore {
  readonly getState: () => AuthoringState;
  readonly subscribe: (listener: () => void) => () => void;
  private readonly inner: AuthoringStore;

  constructor(inner: AuthoringStore) {
    this.inner = inner;
    this.getState = () => inner.getState();
    this.subscribe = (listener) => inner.subscribe(listener);
  }

  dispatch(command: AuthoringCommand, context?: DispatchContext): DispatchOutcome {
    return this.inner.dispatch(command, context);
  }

  dispatchAll(commands: readonly AuthoringCommand[], context?: DispatchContext): DispatchOutcome {
    return this.inner.dispatchAll(commands, context);
  }

  history(): readonly HistoryStep[] {
    return this.inner.history();
  }

  undo(): HistoryOutcome {
    return this.inner.undo();
  }

  redo(): HistoryOutcome {
    return this.inner.redo();
  }

  canUndo(): boolean {
    return this.inner.canUndo();
  }

  canRedo(): boolean {
    return this.inner.canRedo();
  }

  seal(): void {
    this.inner.seal();
  }
}

/**
 * The shapes a host hands a binding the pair from: the store itself, and the two ways a host wraps
 * it. Each must serve a snapshot and a notification detached from the store object.
 */
const STORE_WRAPPERS: readonly (readonly [string, (inner: AuthoringStore) => AuthoringStore])[] = [
  ['the store itself', (inner) => inner],
  ['an object-literal wrapper', wrappedInObjectLiteral],
  ['a class wrapper', (inner) => new WrappedStore(inner)],
];

/**
 * A command as a host's form state hands it over: a value the store must narrow, not one the
 * type states. The store's own `parseCommand` is the door, so a test reaches it the way a JSON
 * round trip does.
 */
function untyped(value: Readonly<Record<string, unknown>>): AuthoringCommand {
  return value as unknown as AuthoringCommand;
}

describe('starting a document', () => {
  it('states the locale explicitly and starts from no fields at all', () => {
    const document = emptyFourLocale();

    expect(document.defaultLocale).toBe('en');
    expect(document.locales).toEqual(FOUR_LOCALES);
    expect(document.fields).toEqual([]);
    expect(document.messages).toEqual({});
    expect(document.layout).toEqual([]);
  });

  it('defaults the locale set to the one locale', () => {
    const document = createEmptySchema({ schemaId: 'note_form', defaultLocale: 'pt-BR' });

    expect(document.locales).toEqual(['pt-BR']);
    expect(document.defaultLocale).toBe('pt-BR');
  });

  it.each([
    ['a schemaId that is not an identifier', { schemaId: 'Note Form', defaultLocale: 'en' }],
    ['a default locale that is not a tag', { schemaId: 'note_form', defaultLocale: 'english' }],
    [
      'a locale set that does not hold the default',
      { schemaId: 'note_form', defaultLocale: 'en', locales: ['pt'] },
    ],
    ['a literal locale that is not canonical', { schemaId: 'note_form', defaultLocale: 'pt-br' }],
  ])('refuses %s', (_label, options) => {
    expect(() => createEmptySchema(options)).toThrow(
      /The store cannot start a document|schemaVersion/,
    );
  });

  it('reports the empty field list as the one reason it does not compile yet', () => {
    const store = createAuthoringStore(emptyFourLocale());

    expect(diagnosticCodes(store)).toEqual(['SCHEMA_INVALID']);
    expect(store.canUndo()).toBe(false);
  });
});

describe('the field palette', () => {
  /** One member a container row needs before it is a whole declaration. */
  function paletteMemberOf(index: number): MemberSpec {
    return {
      kind: 'field',
      field: {
        fieldId: `f_${String(index)}_a`,
        label: 'Member A',
        primitive: 'string',
        control: 'text',
      },
    };
  }

  /** The option domain a row that draws its scale or its list from one needs. */
  function paletteOptionsFor(primitive: string): readonly AddOptionSpec[] {
    if (primitive === 'integer') {
      return [1, 2, 3, 4, 5].map((code) => ({ code, label: String(code) }));
    }
    // A duration's codes are the positive amounts it offers: the unit is the declaration's and
    // only the amount varies.
    if (primitive === 'duration') {
      return [15, 30, 45, 60].map((code) => ({ code, label: `${String(code)} minutes` }));
    }
    // A boolean control writes the two codes the contract names, not an arbitrary label.
    if (primitive === 'boolean') {
      return [
        { code: 'true', label: 'Yes' },
        { code: 'false', label: 'No' },
      ];
    }
    return [{ code: 'a', label: 'A' }];
  }

  /** The declared value a signature palette row binds: its coverage names a field, not a shape. */
  const PALETTE_SIGNED_FIELD = 'f_signed';

  /** The command that authors one row, carrying exactly the members the row says it needs. */
  function commandForRow(entry: FieldPaletteEntry, index: number): AuthoringCommand {
    const fieldId = `f_${String(index)}`;
    const label = `Label ${String(index)}`;
    if (entry.kind === 'container') {
      const members: readonly [MemberSpec, ...MemberSpec[]] = [paletteMemberOf(index)];
      return entry.container === 'record'
        ? { kind: 'addField', field: { fieldId, label, primitive: 'record', members } }
        : { kind: 'addRecordArray', array: { fieldId, rowKey: { mode: 'assigned' }, members } };
    }
    const primitive = entry.kind === 'control' ? entry.primitive : entry.item;
    const field: AddFieldSpec = {
      fieldId,
      label,
      primitive: entry.kind === 'control' ? entry.primitive : 'array',
      control: entry.control,
      ...(entry.kind === 'scalar_array' ? { items: entry.item } : {}),
      // The row states the members its shape carries wherever it is authored: a slider's range
      // and sentences, a duration's unit, a quantity's unit domain.
      ...(entry.declaration ?? {}),
      ...(entry.needs.moneyDomain ? { currency: 'USD', scale: 2 } : {}),
      ...(entry.needs.rowKey ? { rowKey: { mode: 'assigned' as const } } : {}),
      ...(entry.needs.options ? { options: paletteOptionsFor(primitive) } : {}),
      // A signature names values that already exist, so the case declares the signed field
      // first and the row supplies its coverage.
      ...(entry.needs.covers ? { covers: [PALETTE_SIGNED_FIELD] } : {}),
    };
    return { kind: 'addField', field };
  }

  /** The rows, each labelled by the pair it states, as one table case per row. */
  function paletteRows(): [string, FieldPaletteEntry, number][] {
    return FIELD_PALETTE.map((entry, index) => [
      entry.kind === 'control'
        ? `${entry.primitive}:${entry.control}`
        : entry.kind === 'scalar_array'
          ? `array<${entry.item}>:${entry.control}`
          : `container:${entry.container}`,
      entry,
      index,
    ]);
  }

  it('states every control the matrix pairs, and invents none', () => {
    const pairs = FIELD_PALETTE.filter((entry) => entry.kind === 'control').map(
      (entry) => `${entry.primitive}:${entry.control}`,
    );
    const matrix = Object.entries(CONTROLS_BY_PRIMITIVE).flatMap(([primitive, controls]) =>
      primitive === 'record' || primitive === 'array'
        ? []
        : controls.map((control) => `${primitive}:${control}`),
    );

    expect([...pairs].sort()).toEqual([...matrix].sort());
  });

  it('offers containers without a control and scalar arrays with their item', () => {
    const containers = FIELD_PALETTE.filter((entry) => entry.kind === 'container');

    expect(containers.map((entry) => `${entry.kind}:${entry.container}`)).toEqual([
      'container:record',
      'container:record_array',
    ]);
    expect(containers.some((entry) => 'control' in entry)).toBe(false);
    expect(
      FIELD_PALETTE.filter((entry) => entry.kind === 'scalar_array').map(
        (entry) => `${entry.item}:${entry.control}`,
      ),
    ).toEqual(
      // The runtime registry is the only list of item primitives; the palette is a view of it.
      ITEM_PRIMITIVES.flatMap((item) =>
        CONTROLS_BY_PRIMITIVE.array.map((control) => `${item}:${control}`),
      ),
    );
  });

  it('states every member a row cannot supply itself, from the compiler’s authorities', () => {
    const rowFor = (pair: string): FieldPaletteEntry | undefined =>
      FIELD_PALETTE.find(
        (entry) =>
          entry.kind !== 'container' &&
          `${entry.kind === 'control' ? entry.primitive : entry.item}:${entry.control}` === pair,
      );

    // A rating and a Likert scale read their point count from the declared domain.
    expect(rowFor('integer:rating')?.needs.options).toBe(true);
    expect(rowFor('integer:likert')?.needs.options).toBe(true);
    // Every other scalar control states everything it needs.
    expect(rowFor('string:text')?.needs).toEqual({
      options: false,
      moneyDomain: false,
      rowKey: false,
      members: false,
      covers: false,
    });
    // A money declaration states its currency and scale wherever it is declared.
    expect(rowFor('money:money')?.needs.moneyDomain).toBe(true);
    // A signature capture names the fields it binds, which no row can supply on its own.
    expect(rowFor('signature_ref:signature_capture')?.needs.covers).toBe(true);
    // An option-bearing array is identified by its values; a freeform one needs a row key.
    expect(rowFor('string:multiselect')?.needs).toEqual({
      options: true,
      moneyDomain: false,
      rowKey: false,
      members: false,
      covers: false,
    });
    expect(rowFor('media_ref:rank')?.needs.rowKey).toBe(true);
    // A boolean, instant or time array has no option domain, so every one of its rows states a
    // row key exactly as a freeform media array's does.
    for (const item of ['boolean', 'instant', 'time'] as const) {
      const rows = FIELD_PALETTE.filter(
        (entry) => entry.kind === 'scalar_array' && entry.item === item,
      );
      expect(rows).toHaveLength(CONTROLS_BY_PRIMITIVE.array.length);
      for (const row of rows) {
        expect(row.needs).toEqual({
          options: false,
          moneyDomain: false,
          rowKey: true,
          members: false,
          covers: false,
        });
      }
    }
    // A slider paints a value between two bounds, so the row states the ordinary 0–100 track:
    // the compiler refuses a slider without both, and each bound carries its sentence.
    const integerSlider = rowFor('integer:slider');
    expect(integerSlider?.kind === 'control' ? integerSlider.declaration : undefined).toMatchObject(
      {
        minimum: 0,
        maximum: 100,
        step: 1,
      },
    );
    const decimalSlider = rowFor('decimal:slider');
    expect(decimalSlider?.kind === 'control' ? decimalSlider.declaration : undefined).toMatchObject(
      { minimum: 0, maximum: 100, step: '0.1' },
    );
    // A duration states its unit wherever it is declared; absent, the compiler reads `minutes`.
    const duration = rowFor('duration:duration');
    expect(duration?.kind === 'control' ? duration.declaration : undefined).toMatchObject({
      unit: 'minutes',
    });
    // A quantity states the unit domain its values are measured in, field or item.
    const quantity = rowFor('quantity:quantity');
    expect(quantity?.kind === 'control' ? quantity.declaration : undefined).toMatchObject({
      units: ['each'],
    });
    const quantityArrays = FIELD_PALETTE.filter(
      (entry) => entry.kind === 'scalar_array' && entry.item === 'quantity',
    );
    expect(quantityArrays).toHaveLength(CONTROLS_BY_PRIMITIVE.array.length);
    expect(
      quantityArrays.every(
        (entry) => entry.kind !== 'container' && (entry.declaration?.units?.length ?? 0) > 0,
      ),
    ).toBe(true);
    // A container needs at least one member.
    expect(
      FIELD_PALETTE.filter((entry) => entry.kind === 'container').every(
        (entry) => entry.needs.members,
      ),
    ).toBe(true);
  });

  it('derives optionCodeKind from the compiler iff needs.options is true', () => {
    for (const entry of FIELD_PALETTE) {
      if (entry.needs.options) {
        const expected =
          entry.kind === 'control'
            ? optionCodeKindFor(entry.primitive)
            : entry.kind === 'scalar_array'
              ? optionCodeKindFor('array', entry.item)
              : undefined;
        expect(expected).toBeDefined();
        expect(entry.optionCodeKind).toBe(expected);
        expect(Object.hasOwn(entry, 'optionCodeKind')).toBe(true);
      } else {
        expect(entry.optionCodeKind).toBeUndefined();
        expect(Object.hasOwn(entry, 'optionCodeKind')).toBe(false);
      }
    }

    const byKey = (key: string): FieldPaletteEntry | undefined =>
      FIELD_PALETTE.find(
        (entry) =>
          entry.kind !== 'container' &&
          `${entry.kind === 'control' ? entry.primitive : `array<${entry.item}>`}:${entry.control}` ===
            key,
      );

    expect(byKey('string:select')?.optionCodeKind).toBe('text');
    expect(byKey('integer:rating')?.optionCodeKind).toBe('ordinal');
    expect(byKey('boolean:radio')?.optionCodeKind).toBe('boolean');
    expect(byKey('duration:select')?.optionCodeKind).toBe('amount');
    expect(byKey('array<string>:multiselect')?.optionCodeKind).toBe('text');
    expect(byKey('array<integer>:rank')?.optionCodeKind).toBe('ordinal');
    expect(byKey('array<duration>:tags')?.optionCodeKind).toBe('amount');
    expect(byKey('string:text')?.optionCodeKind).toBeUndefined();
    expect(byKey('array<decimal>:tags')?.optionCodeKind).toBeUndefined();
  });

  it.each(paletteRows())(
    'authors the %s row from the row alone, and the document compiles',
    (_label, entry, index) => {
      const store = createAuthoringStore(
        createEmptySchema({ schemaId: 'palette_form', defaultLocale: 'en', locales: ['en'] }),
      );

      // A signature is the one row whose declaration names another: its coverage binds a
      // field that must already be declared, so the case declares the signed value first.
      if (entry.needs.covers) {
        store.dispatch({
          kind: 'addField',
          field: {
            fieldId: PALETTE_SIGNED_FIELD,
            label: 'Signed',
            primitive: 'string',
            control: 'text',
          },
        });
      }

      const outcome = store.dispatch(commandForRow(entry, index));

      expect(outcome.ok ? undefined : outcome.refusal.detail).toBeUndefined();
      expect(store.getState().document.fields).toHaveLength(entry.needs.covers ? 2 : 1);
      expect(compile(JSON.stringify(store.getState().document)).ok).toBe(true);
    },
  );
});

describe('suggesting a field id', () => {
  it.each([
    ['Measure', 'f_measure'],
    ['  Measure  (% complete) ', 'f_measure_complete'],
    ['Måling', 'f_m_ling'],
    ['2nd reading', 'f_2nd_reading'],
  ])('turns %s into %s', (label, expected) => {
    expect(suggestFieldId(label)).toBe(expected);
  });

  it('suffixes until the id is not taken, and stays a legal identifier', () => {
    const taken = ['f_measure', 'f_measure_2'];

    const suggested = suggestFieldId('Measure', taken);

    expect(suggested).toBe('f_measure_3');
    expect(suggested).toMatch(/^[a-z][a-z0-9_]{0,63}$/u);
  });

  it('fits the metaschema bound for a long label', () => {
    const suggested = suggestFieldId('m'.repeat(200));

    expect(suggested).toHaveLength(64);
    expect(suggested).toMatch(/^[a-z][a-z0-9_]{0,63}$/u);
  });
});

describe('committing a field', () => {
  it('writes the label in the default locale only, and places the field once', () => {
    const store = storeWithMeasure();
    const document = store.getState().document;

    expect(document.fields).toHaveLength(1);
    expect(document.messages).toEqual({ 'field.f_measure': { en: 'Measure' } });
    expect(document.layout).toEqual([{ kind: 'field', fieldId: 'f_measure' }]);
    expect(store.getState().diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'MESSAGE_LOCALE',
    ]);
    expect(store.canUndo()).toBe(true);
  });

  it('commits an option with the default locale text and one undo entry', () => {
    const store = createAuthoringStore(emptyFourLocale());
    // A chooser cannot exist without a domain, so the field is added with its first option and
    // `addOption` adds the next one.
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_grade',
        label: 'Grade',
        primitive: 'string',
        control: 'select',
        options: [{ code: 'z', label: 'Fail' }],
      },
    });
    const before = store.getState().document;

    const outcome = store.dispatch({
      kind: 'addOption',
      fieldId: 'f_grade',
      code: 'a',
      label: 'Pass',
    });

    expect(outcome.ok).toBe(true);
    expect(store.getState().document.fields[0]?.options).toEqual([
      { code: 'z', labelKey: 'option.f_grade.z' },
      { code: 'a', labelKey: 'option.f_grade.a' },
    ]);
    expect(store.getState().document.messages['option.f_grade.a']).toEqual({ en: 'Pass' });
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getState().document).toBe(before);
  });
});

describe('hard refusals', () => {
  interface Case {
    readonly label: string;
    readonly code: AuthoringRefusalCode;
    readonly arrange: () => AuthoringStore;
    readonly command: AuthoringCommand;
  }

  const cases: readonly Case[] = [
    {
      label: 'a command that omits the control its primitive needs',
      code: 'MALFORMED_COMMAND',
      arrange: () => createAuthoringStore(emptyFourLocale()),
      command: {
        kind: 'addField',
        field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal' },
      },
    },
    {
      label: 'a chooser field with no option domain',
      code: 'MISSING_OPTION_DOMAIN',
      arrange: () => createAuthoringStore(emptyFourLocale()),
      command: {
        kind: 'addField',
        field: { fieldId: 'f_grade', label: 'Grade', primitive: 'string', control: 'select' },
      },
    },
    {
      label: 'an option on a field the document does not declare',
      code: 'UNKNOWN_FIELD',
      arrange: () => storeWithMeasure(),
      command: { kind: 'addOption', fieldId: 'f_absent', code: 'a', label: 'A' },
    },
    {
      label: 'deprecating an option code the domain does not declare',
      code: 'UNKNOWN_OPTION',
      arrange: () => {
        const store = createAuthoringStore(emptyFourLocale());
        store.dispatch({
          kind: 'addField',
          field: {
            fieldId: 'f_grade',
            label: 'Grade',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'a', label: 'A' }],
          },
        });
        return store;
      },
      command: { kind: 'deprecateOption', fieldId: 'f_grade', code: 'b' },
    },
    {
      label: 'a field edit on a field the document does not declare',
      code: 'UNKNOWN_FIELD',
      arrange: () => storeWithMeasure(),
      command: { kind: 'editField', fieldId: 'f_absent', field: { descriptionKey: 'x.help' } },
    },
    {
      label: 'a field edit of a published declaration',
      code: 'PUBLISHED_FIELD',
      arrange: () => {
        const store = storeWithMeasure();
        return createAuthoringStore(store.getState().document, {
          published: { schemaVersion: 1, fields: ['f_measure'] },
        });
      },
      command: { kind: 'editField', fieldId: 'f_measure', field: { control: 'percentage' } },
    },
    {
      label: 'a field edit that states no member to change',
      code: 'MALFORMED_COMMAND',
      arrange: () => storeWithMeasure(),
      command: { kind: 'editField', fieldId: 'f_measure', field: {} },
    },
    {
      label: 'deprecating the same option twice',
      code: 'ALREADY_DEPRECATED',
      arrange: () => {
        const store = createAuthoringStore(emptyFourLocale());
        store.dispatch({
          kind: 'addField',
          field: {
            fieldId: 'f_grade',
            label: 'Grade',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'a', label: 'A' }],
          },
        });
        store.dispatch({ kind: 'deprecateOption', fieldId: 'f_grade', code: 'a' });
        return store;
      },
      command: { kind: 'deprecateOption', fieldId: 'f_grade', code: 'a' },
    },
    {
      label: 'deprecating an option of a published field',
      code: 'PUBLISHED_FIELD',
      arrange: () => {
        const store = createAuthoringStore(emptyFourLocale());
        store.dispatch({
          kind: 'addField',
          field: {
            fieldId: 'f_grade',
            label: 'Grade',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'a', label: 'A' }],
          },
        });
        return createAuthoringStore(store.getState().document, {
          published: { schemaVersion: 1, fields: ['f_grade'] },
        });
      },
      command: { kind: 'deprecateOption', fieldId: 'f_grade', code: 'a' },
    },
    {
      label: 'a layout edit of a node the layout does not hold',
      code: 'UNKNOWN_LAYOUT',
      arrange: () => storeWithMeasure(),
      command: { kind: 'editLayoutNode', target: [4], node: { kind: 'group', collapsible: true } },
    },
    {
      label: 'a layout edit that states no member to change',
      code: 'MALFORMED_COMMAND',
      arrange: () => storeWithMeasure(),
      command: { kind: 'editLayoutNode', target: [0], node: { kind: 'field' } },
    },
    {
      label: 'a layout edit that states the tree below the node',
      code: 'MALFORMED_COMMAND',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'editLayoutNode',
        target: [0],
        node: { kind: 'field', fieldId: 'f_measure', children: [] },
      },
    },
    {
      label: 'removing a layout node the layout does not hold',
      code: 'UNKNOWN_LAYOUT',
      arrange: () => storeWithMeasure(),
      command: { kind: 'removeLayoutNode', target: [2] },
    },
    {
      label: 'removing the layout list itself',
      code: 'MALFORMED_COMMAND',
      arrange: () => storeWithMeasure(),
      command: { kind: 'removeLayoutNode', target: [] },
    },
    {
      label: 'a locale policy whose default is not one of its locales',
      code: 'MALFORMED_COMMAND',
      arrange: () => storeWithMeasure(),
      command: { kind: 'setLocales', locales: ['en', 'es'], defaultLocale: 'fr' },
    },
    {
      label: 'a locale policy that names one locale twice',
      code: 'MALFORMED_COMMAND',
      arrange: () => storeWithMeasure(),
      command: { kind: 'setLocales', locales: ['en', 'en'], defaultLocale: 'en' },
    },
    {
      label: 'a member the command states the union does not hold',
      code: 'MALFORMED_COMMAND',
      arrange: () => storeWithMeasure(),
      command: untyped({
        kind: 'editField',
        fieldId: 'f_measure',
        field: { control: 'percentage' },
        locale: 'en',
      }),
    },
    {
      label: 'a second field with a taken id',
      code: 'DUPLICATE_ID',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'addField',
        field: { fieldId: 'f_measure', label: 'Again', primitive: 'decimal', control: 'decimal' },
      },
    },
    {
      label: 'a second placement of one field',
      code: 'DUPLICATE_ID',
      arrange: () => storeWithMeasure(),
      command: { kind: 'addLayoutNode', node: { kind: 'field', fieldId: 'f_measure' } },
    },
    {
      label: 'a second step with a taken node id',
      code: 'DUPLICATE_ID',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'addLayoutNode',
        node: {
          kind: 'wizard',
          children: [
            { kind: 'step', stepId: 's_same', titleKey: 'field.f_measure', children: [] },
            { kind: 'step', stepId: 's_same', titleKey: 'field.f_measure', children: [] },
          ],
        },
      },
    },
    {
      label: 'an option on a published field',
      code: 'PUBLISHED_FIELD',
      arrange: () => {
        const store = createAuthoringStore(emptyFourLocale());
        store.dispatch({
          kind: 'addField',
          field: {
            fieldId: 'f_grade',
            label: 'Grade',
            primitive: 'string',
            control: 'select',
            options: [{ code: 'z', label: 'Z' }],
          },
        });
        return createAuthoringStore(store.getState().document, {
          published: { schemaVersion: 1, fields: ['f_grade'] },
        });
      },
      command: { kind: 'addOption', fieldId: 'f_grade', code: 'a', label: 'A' },
    },
    {
      label: 'deprecating a field twice',
      code: 'ALREADY_DEPRECATED',
      arrange: () => {
        const store = storeWithMeasure();
        store.dispatch({ kind: 'deprecateField', fieldId: 'f_measure' });
        return store;
      },
      command: { kind: 'deprecateField', fieldId: 'f_measure' },
    },
    {
      label: 'a layout parent that does not exist',
      code: 'UNKNOWN_LAYOUT',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'addField',
        field: {
          fieldId: 'f_note',
          label: 'Note',
          primitive: 'string',
          control: 'text',
          parent: [7],
        },
      },
    },
    {
      label: 'a row key that names no member',
      code: 'INVALID_STRUCTURE',
      arrange: () => {
        const store = createAuthoringStore(emptyFourLocale());
        store.dispatch({
          kind: 'addRecordArray',
          array: {
            fieldId: 'f_rows',
            rowKey: { mode: 'natural', fieldId: 'f_code' },
            members: [
              {
                kind: 'field',
                field: {
                  fieldId: 'f_code',
                  label: 'Code',
                  primitive: 'string',
                  control: 'text',
                },
              },
            ],
          },
        });
        return store;
      },
      command: {
        kind: 'setRowKey',
        fieldId: 'f_rows',
        rowKey: { mode: 'natural', fieldId: 'f_absent' },
      },
    },
    {
      label: 'an annotation the metaschema does not declare',
      code: 'UNKNOWN_PROPERTY',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'addField',
        field: {
          fieldId: 'f_note',
          label: 'Note',
          primitive: 'string',
          control: 'text',
          annotations: { section: 'sec_intake' },
        },
      },
    },
    {
      label: 'visibleWhen on a group, which is data-bearing chrome',
      code: 'C11_VIOLATION',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'addLayoutNode',
        node: { kind: 'group', columns: 2, children: [], visibleWhen: 'f_measure > 1' },
      },
    },
    {
      label: 'a step outside a wizard',
      code: 'INVALID_LAYOUT',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'addLayoutNode',
        node: { kind: 'step', stepId: 's_one', titleKey: 'field.f_measure', children: [] },
      },
    },
    {
      label: 'a text for a message key the draft never names',
      code: 'UNKNOWN_MESSAGE',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'setMessageText',
        messageKey: 'field.f_ghost',
        locale: 'en',
        text: 'Ghost',
      },
    },
    {
      label: 'a text in a locale the document does not declare',
      code: 'UNDECLARED_LOCALE',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'setMessageText',
        messageKey: 'field.f_measure',
        locale: 'de',
        text: 'Maß',
      },
    },
    {
      label: 'a text in a locale tag the author mistyped',
      code: 'INVALID_LOCALE',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'setMessageText',
        messageKey: 'field.f_measure',
        locale: 'Spanish',
        text: 'Medida',
      },
    },
    {
      label: 'an expression set on a rule the draft does not declare',
      code: 'UNKNOWN_RULE',
      arrange: () => storeWithMeasure(),
      command: {
        kind: 'setRuleExpr',
        ruleId: 'r_absent',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
      },
    },
    {
      label: 'a visual form that reads a field the draft does not declare',
      code: 'UNREPRESENTABLE_EXPRESSION',
      arrange: () => {
        const store = storeWithMeasure();
        store.dispatch({
          kind: 'addRule',
          rule: {
            ruleId: 'r_positive',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_measure',
            message: 'Measure must be positive',
            expression: { mode: 'advanced', source: 'f_measure > 0' },
          },
        });
        return store;
      },
      command: {
        kind: 'setRuleExpr',
        ruleId: 'r_positive',
        expression: {
          mode: 'visual',
          visual: {
            kind: 'comparison',
            op: '>',
            left: { kind: 'path', path: 'f_absent' },
            right: { kind: 'literal', domain: 'integer', value: 1 },
          },
        },
      },
    },
    {
      label: 'a primary gate that names no gate rule',
      code: 'UNKNOWN_GATE',
      arrange: () => {
        const store = storeWithMeasure();
        store.dispatch({
          kind: 'addRule',
          rule: {
            ruleId: 'r_measure',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_measure',
            message: 'Measure',
            expression: { mode: 'advanced', source: 'f_measure > 0' },
          },
        });
        return store;
      },
      command: { kind: 'setPrimary', ruleKind: 'gate', ruleId: 'r_measure' },
    },
    {
      label: 'a primary screen that names a rule the document does not declare',
      code: 'UNKNOWN_SCREEN',
      arrange: () => storeWithMeasure(),
      command: { kind: 'setPrimary', ruleKind: 'screen', ruleId: 'r_absent' },
    },
    {
      label: 'unpinning a table the document does not pin',
      code: 'UNKNOWN_DATASET',
      arrange: () => storeWithMeasure(),
      command: { kind: 'unpinDataset', tableId: 'risk_band' },
    },
    {
      label: 'removing a context root the document does not declare',
      code: 'UNKNOWN_CONTEXT_ROOT',
      arrange: () => storeWithMeasure(),
      command: { kind: 'removeContextRoot', path: 'tenant.region' },
    },
    {
      label: 'a field placed a second time',
      code: 'DUPLICATE_ID',
      arrange: () => storeWithMeasure(),
      command: { kind: 'placeField', fieldId: 'f_measure' },
    },
    {
      label: 'a container member placed on its own',
      code: 'MALFORMED_COMMAND',
      arrange: () => {
        const store = createAuthoringStore(emptyFourLocale());
        store.dispatch({
          kind: 'addRecordArray',
          array: {
            fieldId: 'f_rows',
            rowKey: { mode: 'assigned' },
            members: [
              {
                kind: 'field',
                field: {
                  fieldId: 'f_code',
                  label: 'Code',
                  primitive: 'string',
                  control: 'text',
                },
              },
            ],
          },
        });
        return store;
      },
      command: { kind: 'placeField', fieldId: 'f_code' },
    },
    {
      label: 'a layout node moved inside itself',
      code: 'INVALID_LAYOUT',
      arrange: () => storeWithMeasure(),
      command: { kind: 'moveLayoutNode', target: [0], parent: [0, 0] },
    },
    {
      label: 'signature coverage on a published declaration',
      code: 'PUBLISHED_FIELD',
      arrange: () => {
        const store = createAuthoringStore(emptyFourLocale());
        store.dispatch({
          kind: 'addField',
          field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
        });
        store.dispatch({
          kind: 'addField',
          field: {
            fieldId: 'f_sig',
            label: 'Signature',
            primitive: 'signature_ref',
            control: 'signature_capture',
            covers: ['f_note'],
          },
        });
        return createAuthoringStore(store.getState().document, {
          published: { schemaVersion: 1, fields: ['f_sig', 'f_note'] },
        });
      },
      command: { kind: 'setSignatureCovers', fieldId: 'f_sig', covers: ['f_note'] },
    },
    {
      label: 'a second embedded case with a taken caseId',
      code: 'DUPLICATE_ID',
      arrange: () => {
        const store = storeWithMeasure();
        store.dispatch({
          kind: 'addRule',
          rule: {
            ruleId: 'r_positive',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_measure',
            message: 'Measure must be positive',
            expression: { mode: 'advanced', source: 'f_measure > 0' },
            testCases: [{ caseId: 'c_one', values: { f_measure: '1' }, expected: 'PASS' }],
          },
        });
        return store;
      },
      command: {
        kind: 'addRuleTestCase',
        ruleId: 'r_positive',
        testCase: { caseId: 'c_one', values: { f_measure: '2' }, expected: 'PASS' },
      },
    },
    {
      label: 'a field wider than the columns its parent lays out',
      code: 'COLUMN_OVERFLOW',
      arrange: () => {
        const store = storeWithMeasure();
        store.dispatch({
          kind: 'addLayoutNode',
          node: { kind: 'group', columns: 2, children: [] },
        });
        return store;
      },
      command: {
        kind: 'addField',
        field: {
          fieldId: 'f_note',
          label: 'Note',
          primitive: 'string',
          control: 'text',
          parent: [1],
          colSpan: 3,
        },
      },
    },
  ];

  it.each(cases)('refuses $label and commits nothing', ({ code, arrange, command }) => {
    const store = arrange();
    const before = store.getState();
    const undoDepth = store.canUndo();
    const bytes = serializeDocument(before.document);

    const outcome = store.dispatch(command);

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe(code);
    expect(store.getState()).toBe(before);
    // Identity alone cannot tell "untouched" from "mutated in place and handed back"; the bytes
    // can. A refusal is documented to leave the document exactly as it was, so a rewrite that
    // assigned into the current tree would fail here even though `toBe` still held.
    expect(serializeDocument(store.getState().document)).toBe(bytes);
    expect(store.canUndo()).toBe(undoDepth);
  });

  it('refuses a rule whose scope the document cannot state, and commits nothing', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_tags',
              label: 'Tags',
              primitive: 'array',
              items: 'string',
              control: 'tags',
              rowKey: { mode: 'assigned' },
            },
          },
        ],
      },
    });
    const before = store.getState();

    // An item-scoped rule addresses a top-level array; this array is a row member, which the
    // compiler refuses with `INVALID_RULE_SCOPE`. The store must not commit a document the
    // compiler rejects, because no command removes a rule afterwards.
    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_tags',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_tags',
        expression: { mode: 'advanced', source: 'true' },
        severity: 'warn',
        message: 'This row is not complete',
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_STRUCTURE');
    expect(store.getState()).toBe(before);
  });

  it('commits an item-scoped rule the document can state', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    });

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_code_required',
        kind: 'required',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_code',
        expression: { mode: 'advanced', source: 'true' },
      },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(diagnosticCodes(store)).not.toContain('INVALID_RULE_SCOPE');

    // The refusal is not over-broad: the document the rule completes still compiles.
    commitTranslations(store);
    expect(store.getState().diagnostics).toEqual([]);
    expect(compile(serializeDocument(store.getState().document)).ok).toBe(true);
  });

  /**
   * Every code the schema door states, as the coverage table's own partition.
   *
   * `REFUSAL_COVERAGE` is a `Record<AuthoringRefusalCode, RefusalDoor>`, so a new code is a
   * typecheck failure there rather than a paragraph in a README. This suite proves the schema
   * door's half of it; `dataset-authoring.test.ts` proves the dataset and publish halves, and the
   * two together are every code the store can answer.
   */
  it('every schema refusal code is covered by a case', () => {
    const codes = new Set(cases.map((entry) => entry.code));
    const schemaCodes = Object.entries(REFUSAL_COVERAGE)
      .filter(([, door]) => door === 'schema')
      .map(([code]) => code)
      .sort();

    expect([...codes].sort()).toEqual(schemaCodes);
  });

  it('states a repair for every refusal, so a host never writes one', () => {
    const store = storeWithMeasure();
    const outcome = store.dispatch({
      kind: 'addOption',
      fieldId: 'f_absent',
      code: 'a',
      label: 'A',
    });

    expect(outcome.ok ? {} : outcome.refusal.repair).toMatch(/Add the question first/u);
  });

  it('leaves 200 further dispatches fully undoable after a refusal', () => {
    const store = storeWithMeasure();
    const before = store.getState();
    expect(
      store.dispatch({ kind: 'addOption', fieldId: 'f_absent', code: 'a', label: 'A' }),
    ).toMatchObject({ ok: false });

    // One field commits before the refusal, so the retained depth covers 200 texts *and* leaves
    // the state the refusal left alone as the oldest retained node.
    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      store.dispatch(cyclingText(index));
    }
    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      expect(store.undo()).toMatchObject({ ok: true });
    }

    // The document and its verdict are the objects the refusal left alone; the cursor is back at
    // that state, which the snapshot states rather than hides.
    expect(store.getState().document).toBe(before.document);
    expect(store.getState().diagnostics).toBe(before.diagnostics);
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(true);
  });
});

describe('soft acceptance', () => {
  it('commits an unfinished expression with its diagnostic and undoes both in one step', () => {
    const store = cleanMeasureStore();
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure >' },
        severity: 'block',
        message: 'Measure must be positive',
      },
    });

    expect(outcome.ok).toBe(true);
    expect(store.getState().document.rules).toHaveLength(1);
    // The new rule's message is untranslated, and the compiler stops at the document stage
    // before it reads a single expression — so the gap is what it reports first. That staging is
    // the compile's, and the store reports its verdict rather than inventing an order.
    expect(diagnosticCodes(store)).toContain('MESSAGE_LOCALE');

    commitTranslations(store);
    expect(diagnosticCodes(store)).toContain('EXPR_PARSE_ERROR');

    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getState().document).toBe(before.document);
    expect(store.getState().diagnostics).toBe(before.diagnostics);
  });

  it('commits two writers of one value and reports the duplicate', () => {
    const store = cleanMeasureStore();
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_total', label: 'Total', primitive: 'decimal', control: 'decimal' },
    });
    commitTranslations(store);

    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_first',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        expression: { mode: 'advanced', source: 'f_measure' },
      },
    });
    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_second',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        expression: { mode: 'advanced', source: 'f_measure * 2' },
      },
    });

    expect(outcome.ok).toBe(true);
    expect(diagnosticCodes(store)).toContain('DUPLICATE_WRITER');
  });

  it('commits a cycle and reports it rather than refusing the edit', () => {
    const store = cleanMeasureStore();
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_total', label: 'Total', primitive: 'decimal', control: 'decimal' },
    });
    commitTranslations(store);
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_a',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_total' },
      },
    });
    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_b',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        expression: { mode: 'advanced', source: 'f_measure' },
      },
    });

    expect(outcome.ok).toBe(true);
    expect(diagnosticCodes(store)).toContain('CYCLE_DETECTED');
  });

  it('commits a field whose label has no translations and reports every gap', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });

    expect(diagnosticCodes(store)).toEqual(['MESSAGE_LOCALE']);
    expect(exportMissingTranslations(store.getState().document).map((gap) => gap.locale)).toEqual([
      'es',
      'pt',
      'fr',
    ]);
  });
});

describe('the snapshot chain', () => {
  it('carries the history position, so one subscription renders the document and the cursor', () => {
    const store = createAuthoringStore(emptyFourLocale());
    const opened = store.getState();

    // Nothing behind and nothing ahead: the document the store opened.
    expect(opened.canUndo).toBe(false);
    expect(opened.canRedo).toBe(false);
    // The methods are the snapshot's own answer, never a second read of a cursor the render did
    // not subscribe to.
    expect(store.canUndo()).toBe(opened.canUndo);
    expect(store.canRedo()).toBe(opened.canRedo);

    const edited = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
    });
    if (!edited.ok) throw new Error(edited.refusal.detail);
    expect(edited.state).toBe(store.getState());
    expect(store.getState()).not.toBe(opened);
    expect(store.getState().canUndo).toBe(true);
    expect(store.getState().canRedo).toBe(false);

    const undone = store.undo();
    if (!undone.ok) throw new Error(undone.reason);
    expect(undone.state).toBe(store.getState());
    // The same document is back, but the position is not the one it had been read at: a full
    // undo re-enables redo, which is a different snapshot even though the content matches.
    expect(store.getState().document).toBe(opened.document);
    expect(store.getState()).not.toBe(opened);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().canRedo).toBe(true);
  });

  it('leaves the snapshot identical by identity when a command is refused', () => {
    const store = storeWithMeasure();
    const before = store.getState();

    const refused = store.dispatch({
      kind: 'addOption',
      fieldId: 'f_measure',
      code: 'a',
      label: 'A',
    });

    expect(refused.ok).toBe(false);
    expect(store.getState()).toBe(before);
    expect(store.canUndo()).toBe(before.canUndo);
  });

  it('answers two reads with no change as the same object, including after a cursor move', () => {
    const store = storeWithMeasure();
    expect(store.getState()).toBe(store.getState());

    store.undo();
    const held = store.getState();
    expect(store.getState()).toBe(held);
    expect(store.getState().canRedo).toBe(true);
  });

  it('round-trips 200 dispatches byte-identically', () => {
    const store = storeWithMeasure();
    const before = serializeDocument(store.getState().document);
    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      const outcome = store.dispatch(cyclingText(index));
      expect(outcome).toMatchObject({ ok: true });
    }
    const after = serializeDocument(store.getState().document);

    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      expect(store.undo()).toMatchObject({ ok: true });
    }
    expect(serializeDocument(store.getState().document)).toBe(before);
    expect(store.canUndo()).toBe(false);
    expect(store.undo()).toEqual({ ok: false, reason: 'nothing_to_undo' });

    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      expect(store.redo()).toMatchObject({ ok: true });
    }
    expect(serializeDocument(store.getState().document)).toBe(after);
    expect(store.canRedo()).toBe(false);
    expect(store.redo()).toEqual({ ok: false, reason: 'nothing_to_redo' });
  });

  it('drops the oldest state once the retained depth is exceeded', () => {
    const store = storeWithMeasure();
    const origin = store.getState();
    const originBytes = serializeDocument(origin.document);

    // Two commits past the retained depth, so the trim has to drop a node; the round-trip case
    // above stops exactly at the bound and can never reach this arm.
    for (let index = 0; index < HISTORY_LIMIT + 2; index += 1) {
      const outcome = store.dispatch(cyclingText(index));
      expect(outcome).toMatchObject({ ok: true });
    }

    // Exactly the retained depth is undoable and no more: without the trim the two extra states
    // would still sit behind the cursor, `undo` would keep answering, and the opening document
    // would come back into reach.
    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      expect(store.undo()).toMatchObject({ ok: true });
    }
    expect(store.canUndo()).toBe(false);
    expect(store.undo()).toEqual({ ok: false, reason: 'nothing_to_undo' });

    // The chain bottomed out on the second edit, not on the document the store opened with: the
    // two oldest states were released and the document they held is gone. Two locales are
    // stated because the first commit wrote `en` and the second `es`.
    expect(store.getState()).not.toBe(origin);
    expect(serializeDocument(store.getState().document)).not.toBe(originBytes);
    expect(store.getState().document.messages['field.f_measure']).toEqual({
      en: 'Measure 0',
      es: 'Measure 1',
    });
  });

  it('returns the head of the chain by identity and notifies once per change', () => {
    const store = storeWithMeasure();
    const notifications: number[] = [];
    const release = store.subscribe(() => notifications.push(notifications.length));
    const state = store.getState();

    expect(store.getState()).toBe(state);

    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    expect(notifications).toHaveLength(1);
    expect(store.getState()).not.toBe(state);

    release();
    release();
    store.dispatch({ kind: 'deprecateField', fieldId: 'f_note' });
    expect(notifications).toHaveLength(1);
  });

  it('notifies only the changes that commit, and notifies undo and redo too', () => {
    const store = storeWithMeasure();
    const notifications: string[] = [];
    store.subscribe(() => notifications.push('change'));
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });

    // A refusal commits nothing, so a subscriber that compares snapshots is not given a notification
    // for a state that did not change.
    store.dispatch({ kind: 'addOption', fieldId: 'f_absent', code: 'a', label: 'A' });
    expect(notifications).toHaveLength(1);

    // Undo and redo move the head, so a `useSyncExternalStore` binding has to hear about them.
    store.undo();
    store.redo();
    expect(notifications).toHaveLength(3);
  });

  it.each(STORE_WRAPPERS)(
    'serves %s a stable snapshot and one notification per commit, detached from the store',
    (_shape, wrap) => {
      // A host binding reads the pair off the store and hands React the references themselves, so
      // each shape has to answer with no receiver: `useSyncExternalStore(store.subscribe,
      // store.getState)` is the documented subscription.
      const store = wrap(storeWithMeasure());
      const { getState, subscribe } = store;
      const snapshots: AuthoringState[] = [];
      const release = subscribe(() => snapshots.push(getState()));
      const opened = getState();

      expect(getState()).toBe(opened);
      expect(store.dispatch(cyclingText(1))).toMatchObject({ ok: true });

      expect(snapshots).toEqual([getState()]);
      expect(getState()).not.toBe(opened);
      release();
      expect(getState().canUndo).toBe(true);
    },
  );

  it('keeps published-ness derived: the baseline set survives 200 undo/redo steps', () => {
    const document = storeWithMeasure().getState().document;
    const baseline = { schemaVersion: 1, fields: ['f_measure'] };
    const store = createAuthoringStore(document, { published: baseline });
    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      store.dispatch(cyclingText(index));
    }
    for (let index = 0; index < HISTORY_LIMIT; index += 1) store.undo();
    for (let index = 0; index < HISTORY_LIMIT; index += 1) store.redo();

    expect(
      fieldCards(store.getState().document, { published: baseline }).map((card) => [
        card.fieldId,
        card.published,
      ]),
    ).toEqual([['f_measure', true]]);
  });

  it('coalesces consecutive edits of one message and splits on a different locale', () => {
    const store = storeWithMeasure();
    const text = (value: string) =>
      ({
        kind: 'setMessageText',
        messageKey: 'field.f_measure',
        locale: 'en',
        text: value,
      }) as const;

    store.dispatch(text('M'));
    store.dispatch(text('Me'));
    const merged = store.dispatch(text('Measure'));

    expect(merged).toMatchObject({ ok: true, effects: { coalesced: true } });
    expect(store.getState().document.messages['field.f_measure']).toEqual({ en: 'Measure' });

    const split = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_measure',
      locale: 'es',
      text: 'Medida',
    });
    expect(split).toMatchObject({ ok: true, effects: { coalesced: false } });

    // Undo steps back over the Spanish text, then over the whole coalesced English edit: the
    // three keystrokes are one step, not three.
    store.undo();
    expect(store.getState().document.messages['field.f_measure']).toEqual({ en: 'Measure' });
    store.undo();
    expect(store.getState().document.messages['field.f_measure']).toEqual({ en: 'Measure' });
    store.undo();
    expect(store.getState().document.messages).toEqual({});
  });

  it('seals a coalescing run so the next edit of the same message is its own step', () => {
    const store = storeWithMeasure();
    const text = (value: string) =>
      ({
        kind: 'setMessageText',
        messageKey: 'field.f_measure',
        locale: 'en',
        text: value,
      }) as const;

    store.dispatch(text('Measure A'));
    const run = store.dispatch(text('Measure B'));
    expect(run).toMatchObject({ ok: true, effects: { coalesced: true } });

    store.seal();
    const next = store.dispatch(text('Final'));
    expect(next).toMatchObject({ ok: true, effects: { coalesced: false } });

    // The sealed run and the edit after it are two steps: one undo returns to the text the run
    // ended with, not to the document before it.
    store.undo();
    expect(store.getState().document.messages['field.f_measure']).toEqual({ en: 'Measure B' });
    store.undo();
    expect(store.getState().document.messages['field.f_measure']).toEqual({ en: 'Measure' });
  });

  it('drops the redo tail when a new command commits after an undo', () => {
    const store = storeWithMeasure();
    store.dispatch({ kind: 'deprecateField', fieldId: 'f_measure' });
    store.undo();
    expect(store.canRedo()).toBe(true);

    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });

    expect(store.canRedo()).toBe(false);
  });
});

describe('a group column change', () => {
  it('clamps every field child that no longer fits and reports what it narrowed', () => {
    const store = storeWithMeasure();
    store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'group', columns: 4, children: [] },
    });
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_wide',
        label: 'Wide',
        primitive: 'string',
        control: 'text',
        parent: [1],
        colSpan: 4,
      },
    });

    const outcome = store.dispatch({ kind: 'setGroupColumns', group: [1], columns: 2 });

    expect(outcome).toMatchObject({
      ok: true,
      effects: { clamped: [{ fieldId: 'f_wide', from: 4, to: 2 }] },
    });
    const group = store.getState().document.layout[1];
    expect(group).toMatchObject({ kind: 'group', columns: 2 });
  });

  it('refuses a node that is not a group', () => {
    const store = storeWithMeasure();

    const outcome = store.dispatch({ kind: 'setGroupColumns', group: [0], columns: 2 });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_LAYOUT');
  });
});

describe('the rule a command states', () => {
  /** The measure field's positive check, spelling only the message members a case is about. */
  function positiveRule(messages: Pick<AddRuleSpec, 'message' | 'messageKey'>): AddRuleSpec {
    return {
      ruleId: 'r_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_measure',
      expression: { mode: 'advanced', source: 'f_measure > 0' },
      ...messages,
    };
  }

  /** A gate whose rule and single item name one author-supplied message slot. */
  function keyOnlyGate(): AddRuleSpec {
    return {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      expression: { mode: 'advanced', source: 'true' },
      messageKey: 'check.submit',
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_one',
            messageKey: 'check.submit',
            expression: { mode: 'advanced', source: 'f_measure > 0' },
          },
        ],
      },
    };
  }

  it('commits the minimal validate rule, with severity defaulted to block', () => {
    const store = cleanMeasureStore();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
        message: 'Must be positive',
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.detail).toBeUndefined();
    expect(store.getState().document.rules?.[0]).toMatchObject({
      ruleId: 'r_positive',
      kind: 'validate',
      severity: 'block',
      messageKey: 'rule.r_positive',
    });
    commitTranslations(store);
    expect(store.getState().diagnostics).toEqual([]);
    expect(compile(serializeDocument(store.getState().document)).ok).toBe(true);
  });

  it('states the severity an author means rather than the default', () => {
    const store = cleanMeasureStore();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure > 10' },
        severity: 'warn',
        message: 'Consider a smaller value',
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.detail).toBeUndefined();
    expect(store.getState().document.rules?.[0]).toMatchObject({ severity: 'warn' });
  });

  it('refuses a validate rule with no message at the command boundary, naming the member', () => {
    const store = createAuthoringStore(emptyFourLocale());
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
      },
    });

    // The closed metaschema requires a `messageKey` on a validate rule; the store mints it from
    // the text, so the parse refuses here rather than the candidate gate refusing the result
    // with a repair no command could satisfy.
    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'MALFORMED_COMMAND',
      path: '#.rule.message',
    });
    expect(store.getState()).toBe(before);
  });

  it('files an author-named message key with its text where the author said', () => {
    const store = cleanMeasureStore();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: positiveRule({ message: 'Must be positive', messageKey: 'check.amount.positive' }),
    });

    expect(outcome.ok ? undefined : outcome.refusal.detail).toBeUndefined();
    expect(store.getState().document.rules?.[0]?.messageKey).toBe('check.amount.positive');
    expect(store.getState().document.messages['check.amount.positive']).toEqual({
      en: 'Must be positive',
    });
    // Nothing is filed under the key the store would have minted from the rule id.
    expect(store.getState().document.messages).not.toHaveProperty('rule.r_positive');
  });

  it('declares an author-named slot with no text, and a later write lands there', () => {
    const store = cleanMeasureStore();

    const added = store.dispatch({
      kind: 'addRule',
      rule: positiveRule({ messageKey: 'check.amount.positive' }),
    });

    expect(added.ok ? undefined : added.refusal.detail).toBeUndefined();
    expect(store.getState().document.rules?.[0]?.messageKey).toBe('check.amount.positive');
    // The rule declares the slot; no sentence is written into it, so the host's own editor does.
    expect(store.getState().document.messages).not.toHaveProperty('check.amount.positive');

    const written = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'check.amount.positive',
      locale: 'en',
      text: 'Must be positive',
    });

    expect(written.ok ? undefined : written.refusal.detail).toBeUndefined();
    expect(store.getState().document.messages['check.amount.positive']).toEqual({
      en: 'Must be positive',
    });
  });

  it('edits and removes an author-named slot rather than the key the id would mint', () => {
    const store = cleanMeasureStore();
    store.dispatch({
      kind: 'addRule',
      rule: positiveRule({ message: 'Must be positive', messageKey: 'check.amount.positive' }),
    });

    const edited = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_positive',
      rule: { message: 'Must be greater than zero' },
    });

    expect(edited.ok ? undefined : edited.refusal.detail).toBeUndefined();
    expect(store.getState().document.messages['check.amount.positive']).toEqual({
      en: 'Must be greater than zero',
    });
    expect(store.getState().document.messages).not.toHaveProperty('rule.r_positive');

    expect(store.dispatch({ kind: 'removeRule', ruleId: 'r_positive' }).ok).toBe(true);
    // The rule's own key leaves the catalogue with it; no orphan text is left behind.
    expect(store.getState().document.messages).not.toHaveProperty('check.amount.positive');
  });

  it('declares a gate item under the key it names, and a later write lands there', () => {
    const store = cleanMeasureStore();

    const added = store.dispatch({ kind: 'addRule', rule: keyOnlyGate() });

    expect(added.ok ? undefined : added.refusal.detail).toBeUndefined();
    expect(store.getState().document.rules?.[0]?.gate?.items[0]?.messageKey).toBe('check.submit');
    expect(store.getState().document.messages).not.toHaveProperty('gate.r_gate.i_one');

    store.dispatch({
      kind: 'setMessageText',
      messageKey: 'check.submit',
      locale: 'en',
      text: 'Finish the check first.',
    });

    expect(store.getState().document.messages['check.submit']).toEqual({
      en: 'Finish the check first.',
    });
  });

  it('keeps a key-only gate editable when its rule and item name one slot', () => {
    const store = cleanMeasureStore();
    store.dispatch({ kind: 'addRule', rule: keyOnlyGate() });
    const gate: GateEditSpec = {
      hard: true,
      items: [
        {
          itemId: 'i_one',
          message: 'Finish the check first.',
          expression: { mode: 'advanced', source: 'f_measure > 0' },
        },
      ],
    };

    const first = store.dispatch({ kind: 'editRule', ruleId: 'r_gate', rule: { gate } });
    // The edit now rewrites the one sentence the author named for the rule and its item, so
    // restating the same item is the same edit rather than a claim on another member's slot.
    const second = store.dispatch({ kind: 'editRule', ruleId: 'r_gate', rule: { gate } });

    expect(first.ok ? undefined : first.refusal.detail).toBeUndefined();
    expect(second.ok ? undefined : second.refusal.detail).toBeUndefined();
    expect(store.getState().document.messages['check.submit']).toEqual({
      en: 'Finish the check first.',
    });
  });

  it('keeps a rule with no message and no key keyless', () => {
    const store = cleanMeasureStore();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'true' },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.detail).toBeUndefined();
    expect(store.getState().document.rules?.[0]).not.toHaveProperty('messageKey');
  });

  it('refuses an author-named key another member already owns', () => {
    const store = cleanMeasureStore();
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: positiveRule({ messageKey: 'field.f_measure' }),
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'DUPLICATE_ID',
      path: '$.rules',
    });
    // The refusal names which kind of ownership it found, so an author can tell a slot the
    // catalogue already files from one another member merely names.
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('already in the catalogue');
    expect(store.getState()).toBe(before);

    // A member that names the slot before any text is written owns it just the same.
    const unwritten = createAuthoringStore({
      ...emptyFourLocale(),
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.f_name' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_name' }],
    });
    const adopted = unwritten.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_name',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_name',
        expression: { mode: 'advanced', source: 'f_name != ""' },
        messageKey: 'field.f_name',
      },
    });
    expect(adopted.ok ? undefined : adopted.refusal).toMatchObject({ code: 'DUPLICATE_ID' });
    expect(adopted.ok ? '' : adopted.refusal.detail).toContain('already named by another member');
  });

  it('refuses literal text under an author-named key another member names without text', () => {
    const store = createAuthoringStore({
      ...emptyFourLocale(),
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.f_name' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_name' }],
    });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_name',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_name',
        expression: { mode: 'advanced', source: 'f_name != ""' },
        messageKey: 'field.f_name',
        message: 'Write your name.',
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'DUPLICATE_ID',
      path: '$.rules',
    });
    expect(store.getState()).toBe(before);
  });

  it('refuses a key-only gate item added under another member’s catalogue slot', () => {
    const store = cleanMeasureStore();
    store.dispatch({ kind: 'addRule', rule: keyOnlyGate() });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_one',
              messageKey: 'check.submit',
              expression: { mode: 'advanced', source: 'f_measure > 0' },
            },
            {
              itemId: 'i_two',
              messageKey: 'field.f_measure',
              expression: { mode: 'advanced', source: 'f_measure < 0' },
            },
          ],
        },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'DUPLICATE_ID',
      path: '$.rules',
    });
    expect(store.getState()).toBe(before);
  });

  it('refuses a minted rule key that an existing key-only rule already names', () => {
    const store = cleanMeasureStore();
    store.dispatch({
      kind: 'addRule',
      rule: { ...positiveRule({ messageKey: 'rule.r_default' }), ruleId: 'r_holder' },
    });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: { ...positiveRule({ message: 'Must be positive' }), ruleId: 'r_default' },
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'DUPLICATE_ID',
      path: '$.rules',
    });
    expect(store.getState()).toBe(before);
  });

  it('refuses a key-only alternative that claims text minted by the same add command', () => {
    const store = cleanMeasureStore();
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ...positiveRule({ message: 'Must be positive', messageKey: 'check.positive' }),
        suggests: [
          {
            label: { key: 'check.positive' },
            operations: [{ kind: 'value', ref: { fieldId: 'f_measure' }, value: '1' }],
          },
        ],
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('check.positive');
    expect(store.getState()).toBe(before);
  });

  it('refuses a minted gate item key that an existing key-only rule already names', () => {
    const store = cleanMeasureStore();
    store.dispatch({
      kind: 'addRule',
      rule: { ...positiveRule({ messageKey: 'gate.r_gate.i_two' }), ruleId: 'r_holder' },
    });
    store.dispatch({ kind: 'addRule', rule: keyOnlyGate() });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_one',
              messageKey: 'check.submit',
              expression: { mode: 'advanced', source: 'f_measure > 0' },
            },
            {
              itemId: 'i_two',
              message: 'Finish the second check first.',
              expression: { mode: 'advanced', source: 'f_measure < 0' },
            },
          ],
        },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'DUPLICATE_ID',
      path: '$.rules',
    });
    expect(store.getState()).toBe(before);
  });
});

describe('the edition a draft states', () => {
  it('states a new edition, and refuses one that does not move forward', () => {
    const store = storeWithMeasure();

    const backwards = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 1 });
    expect(backwards.ok ? undefined : backwards.refusal.code).toBe('MALFORMED_COMMAND');
    expect(store.getState().document.schemaVersion).toBe(1);

    const forward = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });

    expect(forward.ok ? undefined : forward.refusal.detail).toBeUndefined();
    expect(store.getState().document.schemaVersion).toBe(2);
    // The bump is an ordinary undo step like every other commit.
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getState().document.schemaVersion).toBe(1);
  });

  it('carries a published draft into its next edition with the retirement and the new id', () => {
    const published = { schemaVersion: 1, fields: ['f_measure'] };
    const store = createAuthoringStore(storeWithMeasure().getState().document, { published });

    const retired = store.dispatch({ kind: 'deprecateField', fieldId: 'f_measure' });
    expect(retired.ok ? undefined : retired.refusal.detail).toBeUndefined();

    const bumped = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    expect(bumped.ok ? undefined : bumped.refusal.detail).toBeUndefined();

    const replacement = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_measure_v2',
        label: 'Measure',
        primitive: 'decimal',
        control: 'decimal',
      },
    });
    expect(replacement.ok ? undefined : replacement.refusal.detail).toBeUndefined();

    commitTranslations(store);
    const document = store.getState().document;
    expect(document.schemaVersion).toBe(2);
    expect(document.fields.map((field) => field.fieldId)).toEqual(['f_measure', 'f_measure_v2']);
    expect(compile(serializeDocument(document)).ok).toBe(true);
  });

  it('refuses a draft that states an older edition than the published one', () => {
    const document = storeWithMeasure().getState().document;

    expect(() =>
      createAuthoringStore(document, { published: { schemaVersion: 2, fields: ['f_measure'] } }),
    ).toThrow(/schemaVersion/u);
  });
});

describe('a document the author can build on', () => {
  it('compiles once the translations are committed, with no flag', () => {
    const store = storeWithMeasure();
    commitTranslations(store);

    expect(store.getState().diagnostics).toEqual([]);
    const compiled = compile(serializeDocument(store.getState().document));
    expect(compiled.ok ? [] : compiled.diagnostics).toEqual([]);
  });

  it('deprecates rather than deletes, and the field keeps its declaration', () => {
    const store = storeWithMeasure();

    expect(store.dispatch({ kind: 'deprecateField', fieldId: 'f_measure' })).toMatchObject({
      ok: true,
    });
    expect(store.getState().document.fields[0]?.annotations).toEqual({ deprecated: true });
  });

  it('refuses a new rule on a retired field', () => {
    const store = storeWithMeasure();
    store.dispatch({ kind: 'deprecateField', fieldId: 'f_measure' });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_retired',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'true' },
        severity: 'warn',
        message: 'Retired field',
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_STRUCTURE');
    expect(store.getState()).toBe(before);
  });

  it('refuses a new item rule whose target is retired', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    });
    store.dispatch({ kind: 'deprecateField', fieldId: 'f_code' });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_retired_member',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_code',
        expression: { mode: 'advanced', source: 'true' },
        severity: 'warn',
        message: 'Retired member',
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_STRUCTURE');
    expect(store.getState()).toBe(before);
  });

  it('retires a published field, which is the one change a published declaration admits', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_grade',
        label: 'Grade',
        primitive: 'string',
        control: 'select',
        options: [{ code: 'a', label: 'A' }],
      },
    });
    const baseline = { schemaVersion: 1, fields: ['f_grade'] };
    const published = createAuthoringStore(store.getState().document, { published: baseline });

    // A published declaration is immutable except for its retirement; without that one door a
    // published field could never be retired at all.
    expect(
      published.dispatch({ kind: 'addOption', fieldId: 'f_grade', code: 'b', label: 'B' }),
    ).toMatchObject({ ok: false, refusal: { code: 'PUBLISHED_FIELD' } });
    expect(published.dispatch({ kind: 'deprecateField', fieldId: 'f_grade' })).toMatchObject({
      ok: true,
    });
    expect(fieldCards(published.getState().document, { published: baseline })).toMatchObject([
      { fieldId: 'f_grade', published: true, deprecated: true },
    ]);
    // And retirement is not repeatable: the declaration is already as retired as it gets.
    expect(published.dispatch({ kind: 'deprecateField', fieldId: 'f_grade' })).toMatchObject({
      ok: false,
      refusal: { code: 'ALREADY_DEPRECATED' },
    });
  });

  it('moves a published field’s help text and placeholder, which the publish diff calls presentation-only', () => {
    // A published declaration keeps what a device reads. Message text is not part of the behaviour
    // identity, so the edit the store allows and the verdict `diffAgainstPublished` returns have
    // to agree: this is that agreement, on one document.
    const base: AuthoringDocument = {
      schemaId: 'published_copy',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_note' }],
      messages: { 'field.f_note': { en: 'Note' } },
      locales: ['en'],
      defaultLocale: 'en',
    };
    const published = compile(serializeDocument(base));
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    const store = createAuthoringStore(base, {
      published: { schemaVersion: 1, fields: ['f_note'] },
    });

    const edited = store.dispatch({
      kind: 'editField',
      fieldId: 'f_note',
      field: { descriptionKey: 'field.f_note.help', placeholderKey: 'field.f_note.hint' },
    });
    expect(edited.ok ? undefined : edited.refusal.detail).toBeUndefined();

    const draft = store.getState().document;
    const diff = diffAgainstPublished(published.schema, {
      ...draft,
      messages: {
        ...draft.messages,
        'field.f_note.help': { en: 'Help' },
        'field.f_note.hint': { en: 'Hint' },
      },
    });
    expect(diff.kind === 'diff' ? diff.diff.verdict : diff.refusal).toBe('none');

    // A member a device reads a value through is still refused, and so is a spec that mixes one
    // with copy: an edit is accepted whole or not at all.
    const before = store.getState();
    expect(
      store.dispatch({ kind: 'editField', fieldId: 'f_note', field: { control: 'textarea' } }),
    ).toMatchObject({ ok: false, refusal: { code: 'PUBLISHED_FIELD' } });
    expect(
      store.dispatch({
        kind: 'editField',
        fieldId: 'f_note',
        field: { descriptionKey: 'other.help', annotations: { pii: true } },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'PUBLISHED_FIELD' } });
    expect(store.getState()).toBe(before);
  });

  /**
   * The rule kinds the command union authors, as a map rather than a second list.
   *
   * `satisfies Record<AuthoringRuleKind, true>` makes a ninth kind a typecheck failure here, so
   * the store cannot state a kind this case does not dispatch. A gate, a screen and a
   * `defaultCompute` writer each carry their own payload, which the cases below state.
   */
  const AUTHORABLE_RULE_KINDS = {
    validate: true,
    visible: true,
    required: true,
    enabled: true,
    compute: true,
    defaultCompute: true,
    gate: true,
    screen: true,
  } as const satisfies Record<AuthoringRuleKind, true>;

  it('authors every rule kind the union states, and refuses a kind it does not', () => {
    const store = storeWithMeasure();
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_override', label: 'Override', primitive: 'decimal', control: 'decimal' },
    });

    for (const kind of Object.keys(AUTHORABLE_RULE_KINDS) as AuthoringRuleKind[]) {
      const container = kind === 'gate' || kind === 'screen';
      const outcome = store.dispatch({
        kind: 'addRule',
        rule: {
          ruleId: `r_${kind.toLowerCase()}`,
          kind,
          scope: container ? 'record' : 'field',
          ...(container ? {} : { fieldId: 'f_measure' }),
          expression: {
            mode: 'advanced',
            source: kind === 'compute' || kind === 'defaultCompute' ? 'f_measure' : 'f_measure > 0',
          },
          // A validate rule is the one kind the contract makes state its severity; a validate,
          // gate and screen each require a message, and the store mints its key.
          ...(kind === 'validate' ? { severity: 'warn' as const } : {}),
          ...(kind === 'validate' || kind === 'gate' || kind === 'screen'
            ? { message: `The ${kind} verdict` }
            : {}),
          ...(kind === 'defaultCompute' ? { overrideFieldId: 'f_override' } : {}),
          ...(kind === 'gate'
            ? {
                gate: {
                  hard: true,
                  items: [
                    {
                      itemId: 'i_measure',
                      message: 'The measure must be positive',
                      expression: { mode: 'advanced' as const, source: 'f_measure > 0' },
                    },
                  ],
                },
              }
            : {}),
        },
      });
      expect(
        outcome.ok
          ? undefined
          : `${outcome.refusal.code} ${outcome.refusal.path} ${outcome.refusal.detail}`,
        `the store refused the \`${kind}\` kind`,
      ).toBeUndefined();
    }
    expect(store.getState().document.rules?.map((rule) => rule.kind)).toEqual([
      'validate',
      'visible',
      'required',
      'enabled',
      'compute',
      'defaultCompute',
      'gate',
      'screen',
    ]);

    // The vocabulary is closed at the command door: a kind the metaschema does not enumerate is
    // refused at its member rather than dropped.
    const refused = store.dispatch(
      untyped({
        kind: 'addRule',
        rule: {
          ruleId: 'r_escalate',
          kind: 'escalate',
          scope: 'record',
          expression: { mode: 'advanced', source: 'true' },
        },
      }),
    );
    expect(refused.ok ? undefined : refused.refusal).toMatchObject({
      code: 'MALFORMED_COMMAND',
      path: expect.stringMatching(/rule\.kind$/u),
    });
    expect(refused.ok ? '' : refused.refusal.detail).toContain(
      'the vocabulary is validate, visible, required, enabled, compute, defaultCompute, gate, screen',
    );
  });
});

/**
 * The embedded vector's own shape.
 *
 * The metaschema's `testCase` composes `recordInput`, whose `required` list names `values`: a
 * case states the record it submits. The authoring type mirrors that requirement, so a case
 * without a value map is refused where a caller builds one, not first at `axiom-cli check`.
 */
describe('an embedded test case states the values it submits', () => {
  it('does not admit a case without the value map the metaschema requires', () => {
    const rule: AuthoringRule = {
      ruleId: 'r_case',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_measure',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_case',
      expr: 'f_measure > 0',
      testCases: [
        // @ts-expect-error `recordInput` requires `values`, so a case without one states half a vector.
        { caseId: 'c_one', expected: 'PASS' },
      ],
    };

    expect(rule.testCases?.[0]?.caseId).toBe('c_one');
  });
});

/** One declared field of the store's document. */
function fieldOf(store: AuthoringStore, fieldId: string): AuthoringField {
  const declared = store.getState().document.fields.find((field) => field.fieldId === fieldId);
  if (declared === undefined) throw new Error(`field \`${fieldId}\` is not declared`);
  return declared;
}

/** The layout node at a child-index path, so a case reads the tree the commands edited. */
function layoutNodeAt(store: AuthoringStore, path: readonly number[]): AuthoringLayoutNode {
  let nodes = store.getState().document.layout;
  let node: AuthoringLayoutNode | undefined;
  for (const step of path) {
    node = nodes[step];
    if (node === undefined) throw new Error(`the layout holds no node at ${JSON.stringify(path)}`);
    nodes = childrenOfNode(node);
  }
  if (node === undefined) throw new Error('a layout path names at least one node');
  return node;
}

/** A node's children, as the authored layout holds them. */
function childrenOfNode(node: AuthoringLayoutNode): readonly AuthoringLayoutNode[] {
  const children = node['children'];
  if (!Array.isArray(children)) return [];
  return children.filter(
    (child): child is AuthoringLayoutNode => typeof child === 'object' && child !== null,
  );
}

describe('editing a declaration', () => {
  it('changes the members the edit states and leaves the rest of the field as it was', () => {
    const store = storeWithMeasure();
    const before = fieldOf(store, 'f_measure');

    const outcome = store.dispatch({
      kind: 'editField',
      fieldId: 'f_measure',
      field: {
        control: 'percentage',
        descriptionKey: 'field.f_measure.help',
        placeholderKey: 'field.f_measure.hint',
      },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(fieldOf(store, 'f_measure')).toEqual({
      ...before,
      control: 'percentage',
      descriptionKey: 'field.f_measure.help',
      placeholderKey: 'field.f_measure.hint',
    });
    // The new keys are unresolved until a text is written, which is a diagnostic rather than a
    // refusal: the author is mid-edit, and the store says what the compile would say.
    expect(diagnosticCodes(store)).toContain('UNRESOLVED_MESSAGE_KEY');
  });

  it('removes a member the edit states as null, in the same one-undo step', () => {
    const store = storeWithMeasure();
    store.dispatch({
      kind: 'editField',
      fieldId: 'f_measure',
      field: { descriptionKey: 'field.f_measure.help' },
    });
    const before = serializeDocument(store.getState().document);

    const outcome = store.dispatch({
      kind: 'editField',
      fieldId: 'f_measure',
      field: { descriptionKey: null },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(fieldOf(store, 'f_measure')).not.toHaveProperty('descriptionKey');
    store.undo();
    expect(serializeDocument(store.getState().document)).toBe(before);
  });

  it('refuses a control the field’s primitive does not accept, and commits nothing', () => {
    const store = storeWithMeasure();
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editField',
      fieldId: 'f_measure',
      field: { control: 'text' },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_STRUCTURE');
    expect(outcome.ok ? undefined : outcome.refusal.path).toBe('$.fields[0].control');
    expect(store.getState()).toBe(before);
  });

  it('edits a member declared inside a container, not only a top-level field', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_code',
              label: 'Code',
              primitive: 'string',
              control: 'text',
            },
          },
        ],
      },
    });

    const outcome = store.dispatch({
      kind: 'editField',
      fieldId: 'f_code',
      field: { control: 'email' },
    });

    expect(outcome).toMatchObject({ ok: true });
    const [container] = store.getState().document.fields;
    expect(container?.fields?.[0]).toMatchObject({ fieldId: 'f_code', control: 'email' });
  });

  it('deprecates one option of a domain and keeps the others as they were', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_grade',
        label: 'Grade',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'a', label: 'A' },
          { code: 'b', label: 'B' },
        ],
      },
    });

    const outcome = store.dispatch({ kind: 'deprecateOption', fieldId: 'f_grade', code: 'b' });

    expect(outcome).toMatchObject({ ok: true });
    // The code stays in the domain: existing records and signatures name it, so retiring an
    // option is a label a renderer reads, not a removal from what a value may be.
    expect(fieldOf(store, 'f_grade').options).toEqual([
      { code: 'a', labelKey: 'option.f_grade.a' },
      { code: 'b', labelKey: 'option.f_grade.b', deprecated: true },
    ]);
  });
});

describe('editing the layout', () => {
  /** A store whose layout is one two-column group holding the note field. */
  function groupedStore(): AuthoringStore {
    const store = storeWithMeasure();
    const group = store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'group', columns: 2, children: [] },
    });
    if (!group.ok) throw new Error(`the group was refused: ${group.refusal.detail}`);
    const placed = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_note',
        label: 'Note',
        primitive: 'string',
        control: 'text',
        parent: [1],
      },
    });
    if (!placed.ok) throw new Error(`the field was refused: ${placed.refusal.detail}`);
    return store;
  }

  it('merges the members the edit states over the node and keeps the tree below it', () => {
    const store = groupedStore();

    const outcome = store.dispatch({
      kind: 'editLayoutNode',
      target: [1],
      node: { kind: 'group', collapsible: true, defaultExpanded: false },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(layoutNodeAt(store, [1])).toEqual({
      kind: 'group',
      columns: 2,
      collapsible: true,
      defaultExpanded: false,
      children: [{ kind: 'field', fieldId: 'f_note' }],
    });
    // The field the group already held is still placed, and the one at the top level is untouched.
    expect(layoutNodeAt(store, [0])).toEqual({ kind: 'field', fieldId: 'f_measure' });
  });

  it('edits a leaf node, which holds no tree below it', () => {
    const store = storeWithMeasure();

    const outcome = store.dispatch({
      kind: 'editLayoutNode',
      target: [0],
      node: { kind: 'field', colSpan: 1 },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(layoutNodeAt(store, [0])).toEqual({ kind: 'field', fieldId: 'f_measure', colSpan: 1 });
  });

  it('clears a member the edit states as null, in the same one-undo step', () => {
    const store = groupedStore();
    const set = store.dispatch({
      kind: 'editLayoutNode',
      target: [1],
      node: { kind: 'group', collapsible: true },
    });
    expect(set).toMatchObject({ ok: true });
    const before = serializeDocument(store.getState().document);

    const outcome = store.dispatch({
      kind: 'editLayoutNode',
      target: [1],
      node: { kind: 'group', collapsible: null },
    });

    expect(outcome).toMatchObject({ ok: true });
    // An absent member is left alone and a `null` removes it, so a conditional or a label an
    // author set earlier can be cleared without removing the node and the tree below it.
    expect(layoutNodeAt(store, [1])).toEqual({
      kind: 'group',
      columns: 2,
      children: [{ kind: 'field', fieldId: 'f_note' }],
    });
    store.undo();
    expect(serializeDocument(store.getState().document)).toBe(before);
  });

  it('refuses clearing a member the node kind requires, rather than committing it', () => {
    const store = storeWithMeasure();
    const added = store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'callout', textKey: 'callout.one' },
    });
    expect(added).toMatchObject({ ok: true });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editLayoutNode',
      target: [1],
      node: { kind: 'callout', textKey: null },
    });

    // A `callout` states its `textKey`; removal is a member edit, not a way to write a node the
    // closed contract refuses.
    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_STRUCTURE');
    expect(outcome.ok ? undefined : outcome.refusal.path).toBe('$.layout[1]');
    expect(store.getState()).toBe(before);
  });
  it.each([
    ['addLayoutNode', { kind: 'addLayoutNode', node: { kind: 'divider' }, parent: [0] }],
    [
      'addField',
      {
        kind: 'addField',
        field: {
          fieldId: 'f_note',
          label: 'Note',
          primitive: 'string',
          control: 'text',
          parent: [0],
        },
      },
    ],
    [
      'addRecordArray',
      {
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: {
                fieldId: 'f_code',
                label: 'Code',
                primitive: 'string',
                control: 'text',
              },
            },
          ],
          parent: [0],
        },
      },
    ],
  ] as const)('refuses a %s placement under a node that holds no children', (_, command) => {
    const store = storeWithMeasure();
    const before = store.getState();

    const outcome = store.dispatch(command);

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_LAYOUT');
    expect(outcome.ok ? undefined : outcome.refusal.detail).toContain(
      'is a `field`, which holds no children',
    );
    expect(store.getState()).toBe(before);
  });

  it('refuses a node of another kind, because a node keeps its identity', () => {
    const store = groupedStore();
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editLayoutNode',
      target: [1],
      node: { kind: 'section', sectionId: 's_one', titleKey: 'field.f_measure' },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_LAYOUT');
    expect(store.getState()).toBe(before);
  });

  it('describes a non-text layout kind without default object stringification', () => {
    // Layout nodes deliberately remain wire records at this boundary. A host that opens an unchecked
    // draft can therefore supply a malformed kind; the refusal must not print `[object Object]`.
    const store = createAuthoringStore({
      ...emptyFourLocale(),
      layout: [{ kind: { custom: true } }],
    });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editLayoutNode',
      target: [0],
      node: { kind: 'field', fieldId: 'f_note' },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_LAYOUT');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('is a `value of type object`');
    expect(outcome.ok ? '' : outcome.refusal.detail).not.toContain('[object Object]');
    expect(store.getState()).toBe(before);
  });

  it('removes the node and everything below it, leaving the declaration it placed', () => {
    const store = groupedStore();

    const outcome = store.dispatch({ kind: 'removeLayoutNode', target: [1] });

    expect(outcome).toMatchObject({ ok: true });
    expect(store.getState().document.layout).toEqual([{ kind: 'field', fieldId: 'f_measure' }]);
    // A placement is not a declaration: removing the group stops the field being rendered and
    // leaves it declared, which is what the field palette can place again.
    expect(fieldOf(store, 'f_note').fieldId).toBe('f_note');
  });

  it('removes one nested node and keeps its siblings', () => {
    const store = storeWithMeasure();
    const added = store.dispatch({
      kind: 'addLayoutNode',
      node: {
        kind: 'group',
        columns: 2,
        children: [{ kind: 'heading', titleKey: 'field.f_measure' }, { kind: 'divider' }],
      },
    });
    expect(added).toMatchObject({ ok: true });

    const outcome = store.dispatch({ kind: 'removeLayoutNode', target: [1, 0] });

    expect(outcome).toMatchObject({ ok: true });
    expect(childrenOfNode(layoutNodeAt(store, [1]))).toEqual([{ kind: 'divider' }]);
  });
});

describe('the locale policy', () => {
  it('replaces the set and the default in one step, taking texts in dropped locales with it', () => {
    const store = cleanMeasureStore();
    const before = serializeDocument(store.getState().document);

    const outcome = store.dispatch({
      kind: 'setLocales',
      locales: ['en', 'es'],
      defaultLocale: 'es',
    });

    expect(outcome).toMatchObject({ ok: true });
    const document = store.getState().document;
    expect(document.locales).toEqual(['en', 'es']);
    expect(document.defaultLocale).toBe('es');
    // A text filed under a locale the document no longer declares renders nowhere, so dropping a
    // language drops its texts — and one undo brings the whole policy back.
    expect(Object.keys(document.messages['field.f_measure'] ?? {})).toEqual(['en', 'es']);
    store.undo();
    expect(serializeDocument(store.getState().document)).toBe(before);
  });

  it('drops a message entry whose only texts were in the removed locales', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_measure',
        label: 'Measure',
        primitive: 'decimal',
        control: 'decimal',
      },
    });
    // The label is written in the default locale only, so both remaining locales arrive empty
    // and the entry itself is dropped: `messageEntry` states at least one text.
    const outcome = store.dispatch({
      kind: 'setLocales',
      locales: ['pt', 'fr'],
      defaultLocale: 'pt',
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(store.getState().document.messages).toEqual({});
    expect(diagnosticCodes(store)).toContain('UNRESOLVED_MESSAGE_KEY');
  });

  it('admits a new language as a draft with the gaps it leaves, not as a refusal', () => {
    const store = cleanMeasureStore();

    const outcome = store.dispatch({
      kind: 'setLocales',
      locales: [...FOUR_LOCALES, 'de'],
      defaultLocale: 'en',
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(store.getState().document.locales).toEqual([...FOUR_LOCALES, 'de']);
    expect(diagnosticCodes(store)).toContain('MESSAGE_LOCALE');
  });

  it('refuses a tag that is not canonical, naming the spelling that is', () => {
    const store = createAuthoringStore(emptyFourLocale());
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'setLocales',
      locales: ['en', 'pt-br'],
      defaultLocale: 'EN',
    });

    // A catalogue key is compared as an exact string against `locales`, so `pt-br` and `pt-BR`
    // are two keys and nothing selects one of them: the command refuses the spelling instead of
    // storing a policy with a locale that can never be shown.
    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_LOCALE');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('`pt-BR`');
    expect(store.getState()).toBe(before);
  });
});

describe('a 200-step run of the editing commands', () => {
  it('undoes and redoes byte-identically', () => {
    const store = storeWithMeasure();
    const before = serializeDocument(store.getState().document);

    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      const outcome = store.dispatch({
        kind: 'editField',
        fieldId: 'f_measure',
        field: { descriptionKey: `field.f_measure.help_${String(index)}` },
      });
      expect(outcome).toMatchObject({ ok: true });
    }
    const after = serializeDocument(store.getState().document);

    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      expect(store.undo()).toMatchObject({ ok: true });
    }
    expect(serializeDocument(store.getState().document)).toBe(before);
    expect(store.canUndo()).toBe(false);

    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      expect(store.redo()).toMatchObject({ ok: true });
    }
    expect(serializeDocument(store.getState().document)).toBe(after);
    expect(store.canRedo()).toBe(false);
  });
});

describe('withheld message alternates', () => {
  const RULE: AddRuleSpec = {
    ruleId: 'r_measure',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_measure',
    expression: { mode: 'advanced', source: 'f_measure > 0' },
    message: 'The measure must be positive.',
    params: { limit: 'f_measure' },
    withheldMessageKey: 'rule.r_measure.withheld',
  };

  function storeWithRule(): AuthoringStore {
    const store = storeWithMeasure();
    const outcome = store.dispatch({ kind: 'addRule', rule: RULE });
    if (!outcome.ok) throw new Error(`the rule was refused: ${outcome.refusal.detail}`);
    return store;
  }

  it('keeps a key-only alternate on the rule without minting text under it', () => {
    const store = storeWithRule();
    const document = store.getState().document;
    expect(document.rules?.[0]).toMatchObject({
      ruleId: 'r_measure',
      messageKey: 'rule.r_measure',
      params: { limit: 'f_measure' },
      withheldMessageKey: 'rule.r_measure.withheld',
    });
    expect(document.messages['rule.r_measure']).toEqual({
      en: 'The measure must be positive.',
    });
    expect(document.messages['rule.r_measure.withheld']).toBeUndefined();
  });

  it('keeps an alternate on a gate item and a screen reason', () => {
    const store = storeWithMeasure();
    const gate = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        expression: { mode: 'advanced', source: 'true' },
        message: 'The gate did not pass.',
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_measure',
              expression: { mode: 'advanced', source: 'f_measure > 0' },
              message: 'The measure needs a check.',
              params: { limit: 'f_measure' },
              withheldMessageKey: 'gate.r_gate.i_measure.withheld',
            },
          ],
        },
      },
    });
    expect(gate.ok, gate.ok ? '' : gate.refusal.detail).toBe(true);

    const screen = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        expression: { mode: 'advanced', source: 'true' },
        message: 'The record needs review.',
        reasons: [
          {
            code: 'MEASURE_LOW',
            when: { mode: 'advanced', source: 'f_measure > 0' },
            message: 'The measure is restricted.',
            params: { limit: 'f_measure' },
            withheldMessageKey: 'screen.r_screen.low.withheld',
          },
        ],
      },
    });
    expect(screen.ok, screen.ok ? '' : screen.refusal.detail).toBe(true);

    const document = store.getState().document;
    expect(document.rules?.find((rule) => rule.ruleId === 'r_gate')?.gate?.items[0]).toMatchObject({
      itemId: 'i_measure',
      params: { limit: 'f_measure' },
      withheldMessageKey: 'gate.r_gate.i_measure.withheld',
    });
    expect(document.rules?.find((rule) => rule.ruleId === 'r_screen')?.reasons?.[0]).toMatchObject({
      code: 'MEASURE_LOW',
      params: { limit: 'f_measure' },
      withheldMessageKey: 'screen.r_screen.low.withheld',
    });
  });

  it('sets and clears a rule alternate through the three-state edit', () => {
    const store = storeWithMeasure();
    const added = store.dispatch({
      kind: 'addRule',
      rule: { ...RULE, withheldMessageKey: undefined },
    });
    expect(added.ok, added.ok ? '' : added.refusal.detail).toBe(true);

    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: 'r_measure',
        rule: { withheldMessageKey: 'rule.r_measure.withheld' },
      }),
    ).toMatchObject({ ok: true });
    expect(store.getState().document.rules?.[0]?.withheldMessageKey).toBe(
      'rule.r_measure.withheld',
    );

    const before = store.getState();
    expect(
      store.dispatch({ kind: 'editRule', ruleId: 'r_measure', rule: { params: null } }).ok,
    ).toBe(false);
    // The alternate replaces an argument list, so removing that list while keeping the alternate
    // is refused rather than written into a document the compiler would reject.
    expect(store.getState()).toBe(before);

    expect(
      store.dispatch({
        kind: 'editRule',
        ruleId: 'r_measure',
        rule: { withheldMessageKey: null },
      }),
    ).toMatchObject({ ok: true });
    expect(store.getState().document.rules?.[0]?.withheldMessageKey).toBeUndefined();
  });

  it('refuses an alternate that adopts a message key another member already names', () => {
    const store = storeWithMeasure();
    const before = store.getState();
    const outcome = store.dispatch({
      kind: 'addRule',
      rule: { ...RULE, withheldMessageKey: 'field.f_measure' },
    });
    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('field.f_measure');
    expect(store.getState()).toBe(before);
  });

  it('prunes a filed alternate from the catalogue when its rule is removed', () => {
    const store = storeWithRule();
    expect(
      store.dispatch({
        kind: 'setMessageText',
        messageKey: 'rule.r_measure.withheld',
        locale: 'en',
        text: 'The measure is restricted.',
      }),
    ).toMatchObject({ ok: true });
    expect(store.getState().document.messages['rule.r_measure.withheld']).toEqual({
      en: 'The measure is restricted.',
    });

    expect(store.dispatch({ kind: 'removeRule', ruleId: 'r_measure' }).ok).toBe(true);
    expect(store.getState().document.messages['rule.r_measure.withheld']).toBeUndefined();
  });

  it('refuses an alternate that collides with text minted by the same add command', () => {
    const store = storeWithMeasure();
    const before = store.getState();
    const outcome = store.dispatch({
      kind: 'addRule',
      rule: { ...RULE, withheldMessageKey: 'rule.r_measure' },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('rule.r_measure');
    expect(store.getState()).toBe(before);
  });

  it('refuses an edit that makes an alternate share the retained primary message key', () => {
    const store = storeWithMeasure();
    const added = store.dispatch({
      kind: 'addRule',
      rule: { ...RULE, withheldMessageKey: undefined },
    });
    expect(added.ok, added.ok ? '' : added.refusal.detail).toBe(true);
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_measure',
      rule: { withheldMessageKey: 'rule.r_measure' },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('rule.r_measure');
    expect(store.getState()).toBe(before);
  });

  it('refuses a new gate alternate that shares another item’s retained alternate', () => {
    const store = storeWithMeasure();
    const items = [
      {
        itemId: 'i_first',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
        message: 'The first check needs attention.',
        params: { limit: 'f_measure' },
        withheldMessageKey: 'gate.r_gate.shared',
      },
      {
        itemId: 'i_second',
        expression: { mode: 'advanced', source: 'f_measure > 1' },
        message: 'The second check needs attention.',
        params: { limit: 'f_measure' },
      },
    ] as const;
    const added = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        expression: { mode: 'advanced', source: 'true' },
        message: 'The gate did not pass.',
        gate: { hard: true, items },
      },
    });
    expect(added.ok, added.ok ? '' : added.refusal.detail).toBe(true);
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        gate: {
          hard: true,
          items: [items[0], { ...items[1], withheldMessageKey: 'gate.r_gate.shared' }],
        },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('gate.r_gate.shared');
    expect(store.getState()).toBe(before);
  });

  it('refuses a new gate alternate that shares a restated rule alternate', () => {
    const store = storeWithMeasure();
    const item = {
      itemId: 'i_first',
      expression: { mode: 'advanced', source: 'f_measure > 0' },
      message: 'The first check needs attention.',
    } as const;
    const added = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        expression: { mode: 'advanced', source: 'true' },
        message: 'The gate did not pass.',
        params: { limit: 'f_measure' },
        withheldMessageKey: 'rule.r_gate.withheld',
        gate: { hard: true, items: [item] },
      },
    });
    expect(added.ok, added.ok ? '' : added.refusal.detail).toBe(true);
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editRule',
      ruleId: 'r_gate',
      rule: {
        // An editor may restate an unchanged member beside the gate payload it replaced.
        withheldMessageKey: 'rule.r_gate.withheld',
        gate: {
          hard: true,
          items: [
            item,
            {
              itemId: 'i_second',
              expression: { mode: 'advanced', source: 'f_measure > 1' },
              message: 'The second check needs attention.',
              params: { limit: 'f_measure' },
              withheldMessageKey: 'rule.r_gate.withheld',
            },
          ],
        },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('DUPLICATE_ID');
    expect(outcome.ok ? '' : outcome.refusal.detail).toContain('rule.r_gate.withheld');
    expect(store.getState()).toBe(before);
  });

  it('does not count expression parameters named like message slots as declarations', () => {
    const store = storeWithMeasure();
    const rule = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_named_param',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
        message: 'The measure must be positive.',
        // These parameters are arguments of the sentence, and their values are expression source.
        // A recursive property-name walk read them as declared message keys and refused the gate
        // item below as an adoption of that slot.
        params: { messageKey: 'f_measure', withheldMessageKey: 'f_measure' },
      },
    });
    expect(rule.ok, rule.ok ? '' : rule.refusal.detail).toBe(true);

    const item = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        expression: { mode: 'advanced', source: 'true' },
        message: 'The gate did not pass.',
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_measure',
              expression: { mode: 'advanced', source: 'f_measure > 0' },
              messageKey: 'f_measure',
              message: 'The measure needs a check.',
            },
          ],
        },
      },
    });
    expect(item.ok, item.ok ? '' : item.refusal.detail).toBe(true);
  });
});
