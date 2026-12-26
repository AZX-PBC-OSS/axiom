import { createEngine } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledSchema,
  FormFieldState,
  FormState,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { restrictedCanonicalizations } from '@azx-pbc/axiom-runtime/testing';
import { describe, expect, it } from 'vitest';
import { FormStore } from '../form-store.js';
import type { PreviewEngine, PreviewFormSource, PreviewFormState } from '../preview.js';
import { compiledPresentation } from '../session-source.js';
import { fieldFacts } from '../store/fields.js';
import { createFormStateIndex, fieldsByIdOf } from '../store/form-state-index.js';
import { formBasisMatcher } from '../store/option-lifecycle.js';
import type { OptionBasis, OptionEntryBasis } from '../store/option-pages.js';
import { heldValuesOf } from '../store/view.js';
import { deriveFormWarnings } from '../store/warnings.js';
import { previewSource } from '../../../../test/support/preview-source.js';
import {
  ADVANCED_ACCESS,
  ADVANCED_SCHEMA,
  ADVANCED_VALUES,
  advancedRows,
} from './advanced-fixture.js';

/**
 * The store paths that answer a question about one row are linear in the rows they read.
 *
 * Baseline capture runs at construction and `reset()`, while the other three run per publish or
 * per keystroke: the visibility filter behind `useWarnings()`, the option-basis match a committed
 * write reconciles page lists against, and the declaration read that publishes an array view. Each
 * is measured by the entries it reads through a `Proxy`, so the numbers are operation counts rather
 * than a wall clock: a path that reads each entry a bounded number of times passes on a slow
 * machine, and a scan per lookup fails on a fast one.
 *
 * The baseline was once measured at 742 ms over an eight-thousand row array, and the warning
 * filter at fifteen thousand row reads to answer a question about one.
 */

/** The declaration, row and addressed-key entries read from one form snapshot. */
interface EntryReadCounts {
  /** Declarations read from the snapshot's own `fields`. */
  readonly fields: () => number;
  /** Row entries read from any field's `rows`. */
  readonly rows: () => number;
  /** Addressed keys read from any field's `addressableRows`. */
  readonly keys: () => number;
}

/** Every field the artifact declares, nested members included, as a derived form state states them. */
function declaredCount(fields: readonly CompiledField[]): number {
  return fields.reduce((total, field) => total + 1 + declaredCount(field.fields ?? []), 0);
}

/** One list of entries that counts the numeric reads it serves. */
function countingEntries<T>(entries: readonly T[], onRead: () => void): readonly T[] {
  return new Proxy(entries, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^(0|[1-9]\d*)$/u.test(key)) onRead();
      return Reflect.get(target, key, receiver);
    },
  });
}

/** The form with every row list and key list wrapped so each numeric read is counted. */
function countingRows(form: FormState): {
  readonly form: FormState;
  readonly counts: EntryReadCounts;
} {
  let declarations = 0;
  let rows = 0;
  let keys = 0;
  const fields = form.fields.map(
    (field): FormFieldState => ({
      ...field,
      ...(field.rows === undefined ? {} : { rows: countingEntries(field.rows, () => (rows += 1)) }),
      ...(field.addressableRows === undefined
        ? {}
        : { addressableRows: countingEntries(field.addressableRows, () => (keys += 1)) }),
    }),
  );
  return {
    form: { ...form, fields: countingEntries(fields, () => (declarations += 1)) },
    counts: { fields: () => declarations, rows: () => rows, keys: () => keys },
  };
}

const ROW_SCHEMA: CompiledSchema = {
  schemaId: 'react_row_index_scale_fixture',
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
      // An item-scoped advisory that fails on every row, so each row is one lookup: the field it
      // targets, and the row whose visibility decides whether it may be surfaced.
      ruleId: 'r_row_advisory',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_row_value',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.row',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
};

const ROW_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

/** A basis no derived state states, for a case that measures reads rather than matches. */
const UNMATCHED: OptionBasis = Object.freeze({
  fieldId: 'f_row_choice',
  rowKey: 'r0',
  sourceId: 's_row_choice',
  dependsOn: {},
  context: {},
  readable: true,
  signature: 'nothing derives this',
});

/** The keys of `count` rows, in the order a natural-keyed array addresses them. */
function rowKeys(count: number): readonly string[] {
  return Array.from({ length: count }, (_, index) => `r${String(index)}`);
}

/** `count` addressable rows, each holding a value of its own. */
function rowValues(count: number): Readonly<Record<string, WireValue>> {
  return {
    f_rows: rowKeys(count).map((rowKey) => ({ f_row_key: rowKey, f_row_value: `v:${rowKey}` })),
  };
}

describe('the dirty baseline over an array', () => {
  it.each([8, 16, 32])('reads %i rows without walking the key list once per row', (count) => {
    const engine = createEngine(ROW_SCHEMA, {
      input: { values: rowValues(count), access: ROW_ACCESS },
    });
    const counted = countingRows(engine.getFormState());

    heldValuesOf(engine.values(), counted.form, fieldFacts(ROW_SCHEMA.fields));

    // The container and its two members each locate their rows by `indexOf` over the same key
    // list, so a quadratic capture reads 3 * (n + (n - 1) + … + 1) keys.
    expect(counted.counts.keys()).toBeLessThanOrEqual(count * 3);
  });
});

describe('warning visibility over an array', () => {
  it.each([8, 9, 16, 32, 64])(
    'reads %i rows a bounded number of times and keeps every visible advisory',
    (count) => {
      const engine = createEngine(ROW_SCHEMA, {
        input: {
          values: rowValues(count),
          // One row is hidden, so the advisory about it is filtered and every other row keeps
          // the warning the report stated for it.
          access: [...ROW_ACCESS, { fieldId: 'f_row_value', rowKey: 'r3', access: 'hidden' }],
        },
      });
      const counted = countingRows(engine.getFormState());

      const warnings = deriveFormWarnings(counted.form, compiledPresentation(ROW_SCHEMA));

      expect(
        warnings.map((warning) => (warning.kind === 'validate' ? warning.rowKey : warning.kind)),
      ).toEqual(rowKeys(count).filter((rowKey) => rowKey !== 'r3'));
      if (count >= 32) {
        expect(counted.counts.rows()).toBeLessThanOrEqual(count);
      }
      expect(counted.counts.fields()).toBe(declaredCount(ROW_SCHEMA.fields));
    },
  );

  it('reuses the caller’s declaration table without reading the snapshot fields again', () => {
    const engine = createEngine(ROW_SCHEMA, {
      input: { values: rowValues(9), access: ROW_ACCESS },
    });
    const counted = countingRows(engine.getFormState());
    const byId = fieldsByIdOf(counted.form);
    const afterIndex = counted.counts.fields();

    const warnings = deriveFormWarnings(counted.form, compiledPresentation(ROW_SCHEMA), byId);

    expect(warnings.map((warning) => warning.kind === 'validate' && warning.rowKey)).toEqual(
      rowKeys(9),
    );
    expect(afterIndex).toBe(declaredCount(ROW_SCHEMA.fields));
    expect(counted.counts.fields()).toBe(afterIndex);
  });

  it('filters every row’s advisory when the field it targets is hidden', () => {
    const engine = createEngine(ROW_SCHEMA, {
      input: {
        values: rowValues(9),
        access: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_row_key', access: 'read_write' },
          { fieldId: 'f_row_value', access: 'hidden' },
        ],
      },
    });

    // No row is visible above the list, so nothing about any row may be surfaced.
    expect(deriveFormWarnings(engine.getFormState(), compiledPresentation(ROW_SCHEMA))).toEqual([]);
  });
});

describe('option-basis matching over an array', () => {
  it('builds its declaration table on the first entry, never when it is constructed', () => {
    const engine = createEngine(ADVANCED_SCHEMA, {
      input: { values: { f_rows: advancedRows(9) }, access: ADVANCED_ACCESS },
    });
    const counted = countingRows(engine.getFormState());
    const facts = fieldFacts(ADVANCED_SCHEMA.fields);

    const matcher = formBasisMatcher(
      facts,
      ADVANCED_SCHEMA.schemaId,
      counted.form,
      undefined,
      undefined,
    );
    // A matcher a commit retained and never asked about pays no pass over the declarations.
    expect(counted.counts.fields()).toBe(0);

    matcher({ key: 'f_row_choice@r0', fieldId: 'f_row_choice', rowKey: 'r0', basis: UNMATCHED });
    // The first entry builds the table, in one pass over the declarations.
    expect(counted.counts.fields()).toBe(declaredCount(ADVANCED_SCHEMA.fields));
  });

  it.each([8, 9, 16, 32, 64])(
    'matches %i row entries on a bounded read and refuses a row the list no longer addresses',
    (count) => {
      const values: Readonly<Record<string, WireValue>> = { f_rows: advancedRows(count) };
      const engine = createEngine(ADVANCED_SCHEMA, { input: { values, access: ADVANCED_ACCESS } });
      const counted = countingRows(engine.getFormState());
      const facts = fieldFacts(ADVANCED_SCHEMA.fields);
      const matcher = formBasisMatcher(
        facts,
        ADVANCED_SCHEMA.schemaId,
        counted.form,
        undefined,
        undefined,
      );

      // The expected basis is the one a live session states for the same row, so a matching
      // answer here is the real outcome rather than a stand-in signature.
      const store = new FormStore(
        { compiled: ADVANCED_SCHEMA, initialValues: values, access: ADVANCED_ACCESS },
        'test',
      );
      const entries = rowKeys(count).map(
        (rowKey): OptionEntryBasis => ({
          key: `f_row_choice@${rowKey}`,
          fieldId: 'f_row_choice',
          rowKey,
          basis: store.optionBasis('f_row_choice', rowKey),
        }),
      );

      expect(entries.map((entry) => matcher(entry))).toEqual(entries.map(() => true));
      // A row nothing addresses has no current basis: that is what a reconciliation drops, rather
      // than a value it re-keys onto whatever row took the address it was written under.
      expect(
        matcher({
          key: 'f_row_choice@r_gone',
          fieldId: 'f_row_choice',
          rowKey: 'r_gone',
          basis: store.optionBasis('f_row_choice', 'r0'),
        }),
      ).toBe(false);
      if (count >= 32) {
        expect(counted.counts.rows()).toBeLessThanOrEqual(count);
        expect(counted.counts.keys()).toBeLessThanOrEqual(count);
      }
      expect(counted.counts.fields()).toBe(declaredCount(ADVANCED_SCHEMA.fields));
    },
  );

  it('canonicalises the session context once across a matcher testing many entries', () => {
    const schema: CompiledSchema = {
      ...ADVANCED_SCHEMA,
      schemaId: 'react_option_context_matcher',
      context: {
        roots: [
          { path: 'region', primitive: 'string' },
          { path: 'grants', primitive: 'array', items: { primitive: 'string' } },
        ],
      },
    };
    const engine = createEngine(schema, {
      input: { values: ADVANCED_VALUES, access: ADVANCED_ACCESS },
    });
    const facts = fieldFacts(schema.fields);
    const store = new FormStore(
      {
        compiled: schema,
        initialValues: ADVANCED_VALUES,
        access: ADVANCED_ACCESS,
        context: { region: 'north', grants: ['billing'] },
      },
      'test',
    );
    const basis = store.optionBasis('f_slot');
    const form = engine.getFormState();
    const entries = Array.from(
      { length: 16 },
      (_, index): OptionEntryBasis => ({
        key: `f_slot@${String(index)}`,
        fieldId: 'f_slot',
        basis,
      }),
    );

    const before = restrictedCanonicalizations();
    const matcher = formBasisMatcher(facts, schema.schemaId, form, undefined, {
      region: 'north',
      grants: ['billing'],
    });
    const afterConstruction = restrictedCanonicalizations();
    expect(afterConstruction - before).toBe(1);
    expect(entries.map((entry) => matcher(entry))).toEqual(entries.map(() => true));
    expect(restrictedCanonicalizations() - before).toBe(1);
  });
});

describe('snapshot row lookup semantics', () => {
  it.each([8, 64])(
    'resolves present and missing rows and addressable keys accurately at %i rows',
    (count) => {
      const engine = createEngine(ROW_SCHEMA, {
        input: { values: rowValues(count), access: ROW_ACCESS },
      });
      const counted = countingRows(engine.getFormState());
      const index = createFormStateIndex(counted.form);
      const container = index.field('f_rows');
      const member = index.field('f_row_value');
      if (container === undefined || member === undefined) {
        throw new Error('the array snapshot is not derived');
      }

      for (const rowKey of rowKeys(count)) {
        expect(index.row(member, rowKey)?.value).toEqual({ kind: 'value', value: `v:${rowKey}` });
        expect(index.hasAddressableRow(container, rowKey)).toBe(true);
      }
      expect(index.row(member, 'r_missing')).toBeUndefined();
      expect(index.hasAddressableRow(container, 'r_missing')).toBe(false);

      if (count >= 64) {
        expect(counted.counts.rows()).toBeLessThanOrEqual(count);
        expect(counted.counts.keys()).toBeLessThanOrEqual(count);
      }
    },
  );

  it('answers interleaved row and addressable-key reads from their own snapshots', () => {
    const first = createFormStateIndex(
      createEngine(ROW_SCHEMA, {
        input: { values: rowValues(9), access: ROW_ACCESS },
      }).getFormState(),
    );
    const second = createFormStateIndex(
      createEngine(ROW_SCHEMA, {
        input: {
          values: {
            f_rows: Array.from({ length: 9 }, (_, index) => ({
              f_row_key: `s${String(index)}`,
              f_row_value: `second-${String(index)}`,
            })),
          },
          access: ROW_ACCESS,
        },
      }).getFormState(),
    );
    const firstRows = first.field('f_rows');
    const secondRows = second.field('f_rows');
    const firstValues = first.field('f_row_value');
    const secondValues = second.field('f_row_value');
    if (
      firstRows === undefined ||
      secondRows === undefined ||
      firstValues === undefined ||
      secondValues === undefined
    ) {
      throw new Error('the array snapshots are not derived');
    }

    expect(second.row(secondValues, 's0')?.value).toEqual({
      kind: 'value',
      value: 'second-0',
    });
    expect(first.row(firstValues, 'r0')?.value).toEqual({ kind: 'value', value: 'v:r0' });
    expect(second.hasAddressableRow(secondRows, 's0')).toBe(true);
    expect(first.hasAddressableRow(firstRows, 's0')).toBe(false);
    expect(first.hasAddressableRow(firstRows, 'r0')).toBe(true);
  });
});

/**
 * One preview handle whose engine counts the declaration entries a read serves.
 *
 * A preview session runs the same store as a compiled one, so this counts the real path: the
 * form state is memoised per underlying snapshot, exactly as the preview contract requires, so
 * the store's own identity-keyed caches still hit.
 */
function countingPreview(compiled: CompiledSchema): {
  readonly source: PreviewFormSource;
  readonly reads: () => number;
} {
  const base = previewSource(compiled);
  let reads = 0;
  const countedForms = new WeakMap<PreviewFormState, PreviewFormState>();
  const count = (form: PreviewFormState): PreviewFormState => {
    const cached = countedForms.get(form);
    if (cached !== undefined) return cached;
    const fields = countingEntries(form.fields, () => (reads += 1));
    const counted: PreviewFormState = { ...form, fields };
    countedForms.set(form, counted);
    return counted;
  };
  const engine = (target: PreviewEngine): PreviewEngine =>
    new Proxy(target, {
      get(engineTarget, property) {
        if (property === 'getFormState') {
          return (): PreviewFormState => count(engineTarget.getFormState());
        }
        const value = Reflect.get(engineTarget, property);
        return typeof value === 'function' ? value.bind(engineTarget) : value;
      },
    });
  return {
    source: {
      ...base,
      createPreviewEngine: (config) => engine(base.createPreviewEngine(config)),
    },
    reads: () => reads,
  };
}

describe('a session that binds several arrays', () => {
  it('derives one declaration index for direct reads of one snapshot', () => {
    const counted = countingPreview(ADVANCED_SCHEMA);
    const store = new FormStore(
      { preview: counted.source, initialValues: ADVANCED_VALUES, access: ADVANCED_ACCESS },
      'test',
    );
    const afterMount = counted.reads();

    const rows = store.getArrayView('f_rows');
    const tags = store.getArrayView('f_tags');

    expect(rows.rows.map((row) => row.rowKey)).toEqual(rowKeys(advancedRows().length));
    expect(tags.rows.map((row) => row.rowKey)).toEqual(['one', 'two']);
    // Two array reads over one unchanged snapshot pay one pass over its declarations, members
    // included. A read that located the array itself would pay a scan of that list per array on
    // top, which is what the second read's zero extra entries rule out.
    expect(counted.reads() - afterMount).toBe(declaredCount(ADVANCED_SCHEMA.fields));
  });

  it('derives one declaration index across the arrays in one publish', () => {
    const counted = countingPreview(ADVANCED_SCHEMA);
    const store = new FormStore(
      { preview: counted.source, initialValues: ADVANCED_VALUES, access: ADVANCED_ACCESS },
      'test',
    );
    const notified: string[] = [];
    const releaseRows = store.subscribeArray('f_rows', () => notified.push('f_rows'));
    const releaseTags = store.subscribeArray('f_tags', () => notified.push('f_tags'));
    const afterMount = counted.reads();

    store.publish();

    expect(notified).toEqual(['f_rows', 'f_tags']);
    // Starting without an index makes this sensitive to a publish that skips array derivation
    // entirely as well as one that scans the declarations again for each array.
    expect(counted.reads() - afterMount).toBe(declaredCount(ADVANCED_SCHEMA.fields));
    releaseRows();
    releaseTags();
  });
});
