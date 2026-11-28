// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { memo, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  seededIdFactory,
  useField,
  useFieldArray,
  useForm,
} from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { AccessOverlay, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * Large-form re-render isolation and scale proof.
 *
 * Mounts a compiled 155-binding form (5 sections x 25 scalar fields + 1 repeating record array
 * with 10 rows x 3 members + 1 cross-field rule linking f_0 and f_1) and proves that:
 *   1. Editing one independent scalar field (f_42) re-renders only f_42 and 0 unrelated fields or
 *      the repeating-rows list observer.
 *   2. Editing f_0 updates f_1's rule state (both on failure and recovery) while leaving every
 *      unrelated scalar, repeating-row cell, and repeating-rows observer at 0 re-renders.
 *   3. Editing one repeating-row member (f_unit_reading on row 0) re-renders only that cell and
 *      causes 0 collateral re-renders on sibling rows, sibling members, scalars, and the
 *      repeating-rows list observer.
 *   4. 50 sequential edits on f_42 produce exact render counts with zero collateral re-renders.
 */

const SECTION_COUNT = 5;
const FIELDS_PER_SECTION = 25;
const SCALAR_COUNT = SECTION_COUNT * FIELDS_PER_SECTION; // 125 scalar fields: f_0 .. f_124
const REPEATING_ROW_COUNT = 10; // 10 rows x 3 members = 30 row-member bindings (155 total)
const SEQUENTIAL_EDITS = 50;
const REPEATING_ROWS_LIST_KEY = 'f_units:list';

const OPEN_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

afterEach(cleanup);

function scalarFieldId(index: number): string {
  return `f_${String(index)}`;
}

function buildLargeScaleSchema(): CompiledSchema {
  const scalarFields = Array.from({ length: SCALAR_COUNT }, (_unused, index) => ({
    fieldId: scalarFieldId(index),
    primitive: 'decimal',
    control: 'decimal',
    labelKey: `field.${scalarFieldId(index)}`,
  }));

  const sections = Array.from({ length: SECTION_COUNT }, (_unused, sectionIndex) => {
    const start = sectionIndex * FIELDS_PER_SECTION;
    const children = Array.from({ length: FIELDS_PER_SECTION }, (_inner, offset) => ({
      kind: 'field',
      fieldId: scalarFieldId(start + offset),
      colSpan: 1,
    }));
    return {
      kind: 'section',
      titleKey: `section.s${String(sectionIndex)}`,
      columns: 1,
      children,
    };
  });

  const messages: Record<string, Readonly<Record<string, string>>> = {
    'rule.cross_f0_f1': { en: 'Upper limit must be at least the baseline reading.' },
    'section.rows': { en: 'Unit readings' },
    'field.f_units': { en: 'Units' },
    'field.f_unit_code': { en: 'Unit code' },
    'field.f_unit_reading': { en: 'Unit reading' },
    'field.f_unit_note': { en: 'Unit note' },
  };
  for (let index = 0; index < SECTION_COUNT; index += 1) {
    messages[`section.s${String(index)}`] = { en: `Section ${String(index + 1)}` };
  }
  for (let index = 0; index < SCALAR_COUNT; index += 1) {
    messages[`field.${scalarFieldId(index)}`] = { en: `Reading ${String(index)}` };
  }

  const document = {
    schemaId: 'large_form_rerender_isolation',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      ...scalarFields,
      {
        fieldId: 'f_units',
        primitive: 'array',
        labelKey: 'field.f_units',
        rowKey: { mode: 'assigned' },
        fields: [
          {
            fieldId: 'f_unit_code',
            primitive: 'string',
            control: 'text',
            labelKey: 'field.f_unit_code',
          },
          {
            fieldId: 'f_unit_reading',
            primitive: 'decimal',
            control: 'decimal',
            labelKey: 'field.f_unit_reading',
          },
          {
            fieldId: 'f_unit_note',
            primitive: 'string',
            control: 'text',
            labelKey: 'field.f_unit_note',
          },
        ],
      },
    ],
    layout: [
      ...sections,
      {
        kind: 'section',
        titleKey: 'section.rows',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_units', colSpan: 1 }],
      },
    ],
    rules: [
      {
        ruleId: 'r_cross_f0_f1',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_1',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'rule.cross_f0_f1',
        expr: 'f_1 >= f_0',
      },
    ],
    messages,
  };

  const result = compile(JSON.stringify(document), { target: 'client' });
  if (!result.ok) {
    throw new Error(
      `large-form schema failed to compile: ${result.diagnostics
        .map((diag) => `${diag.code} ${diag.path} ${diag.detail}`)
        .join('\n')}`,
    );
  }
  return result.schema;
}

function buildInitialValues(): Readonly<Record<string, WireValue>> {
  const values: Record<string, WireValue> = {};
  for (let index = 0; index < SCALAR_COUNT; index += 1) {
    values[scalarFieldId(index)] = index === 1 ? '20' : '10';
  }
  values['f_units'] = Array.from({ length: REPEATING_ROW_COUNT }, (_unused, rowIndex) => ({
    f_unit_code: `UNIT-${String(rowIndex + 1).padStart(2, '0')}`,
    f_unit_reading: String((rowIndex + 1) * 5),
    f_unit_note: `Row ${String(rowIndex + 1)}`,
  }));
  return values;
}

interface RenderTracker {
  readonly counts: Map<string, number>;
  readonly values: Map<string, WireValue | undefined>;
  readonly errorCounts: Map<string, number>;
}

function createTracker(): RenderTracker {
  return {
    counts: new Map(),
    values: new Map(),
    errorCounts: new Map(),
  };
}

function recordRender(
  tracker: RenderTracker,
  key: string,
  value: WireValue | undefined,
  errorCount: number,
): void {
  tracker.counts.set(key, (tracker.counts.get(key) ?? 0) + 1);
  tracker.values.set(key, value);
  tracker.errorCounts.set(key, errorCount);
}

function snapshotCounts(tracker: RenderTracker): Map<string, number> {
  return new Map(tracker.counts);
}

function deltaSince(
  tracker: RenderTracker,
  before: ReadonlyMap<string, number>,
  key: string,
): number {
  return (tracker.counts.get(key) ?? 0) - (before.get(key) ?? 0);
}

const ScalarObserver = memo(function ScalarObserver({
  fieldId,
  tracker,
}: {
  readonly fieldId: string;
  readonly tracker: RenderTracker;
}): ReactElement {
  const field = useField(fieldId);
  recordRender(tracker, fieldId, field.value, field.errors.length);
  return (
    <span data-testid={`field-${fieldId}`} data-errors={String(field.errors.length)}>
      {field.text}
    </span>
  );
});

const RowMemberObserver = memo(function RowMemberObserver({
  fieldId,
  rowKey,
  tracker,
}: {
  readonly fieldId: string;
  readonly rowKey: string | number;
  readonly tracker: RenderTracker;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  const trackingKey = `${fieldId}:${String(rowKey)}`;
  recordRender(tracker, trackingKey, field.value, field.errors.length);
  return <span data-testid={`row-${trackingKey}`}>{field.text}</span>;
});

const RepeatingRowsObserver = memo(function RepeatingRowsObserver({
  tracker,
}: {
  readonly tracker: RenderTracker;
}): ReactElement {
  const array = useFieldArray('f_units');
  recordRender(tracker, REPEATING_ROWS_LIST_KEY, array.rows.length, 0);
  return (
    <div data-testid="units-list">
      {array.rows.map((row) => (
        <div key={row.bindingKey} data-row-key={String(row.rowKey)}>
          <RowMemberObserver fieldId="f_unit_code" rowKey={row.rowKey} tracker={tracker} />
          <RowMemberObserver fieldId="f_unit_reading" rowKey={row.rowKey} tracker={tracker} />
          <RowMemberObserver fieldId="f_unit_note" rowKey={row.rowKey} tracker={tracker} />
        </div>
      ))}
    </div>
  );
});

function HandleCapture({ onHandle }: { readonly onHandle: (handle: FormHandle) => void }): null {
  const handle = useForm();
  useEffect(() => {
    onHandle(handle);
  }, [handle, onHandle]);
  return null;
}

const SCALAR_IDS = Array.from({ length: SCALAR_COUNT }, (_unused, index) => scalarFieldId(index));
const LARGE_SCHEMA = buildLargeScaleSchema();

function LargeFormHarness({
  tracker,
  onHandle,
}: {
  readonly tracker: RenderTracker;
  readonly onHandle: (handle: FormHandle) => void;
}): ReactElement {
  const [initialValues] = useState(buildInitialValues);
  const [idFactory] = useState(() => seededIdFactory('rerender-isolation'));
  return (
    <FormProvider
      compiled={LARGE_SCHEMA}
      initialValues={initialValues}
      overlay={OPEN_OVERLAY}
      showErrors="always"
      idFactory={idFactory}
      idPrefix="scale"
    >
      <HandleCapture onHandle={onHandle} />
      {SCALAR_IDS.map((fieldId) => (
        <ScalarObserver key={fieldId} fieldId={fieldId} tracker={tracker} />
      ))}
      <RepeatingRowsObserver tracker={tracker} />
    </FormProvider>
  );
}

describe('large-form re-render isolation and scale', () => {
  it('isolates scalar, cross-field, repeating-row, and burst edits with zero collateral re-renders', () => {
    const tracker = createTracker();
    let handle: FormHandle | undefined;
    const onHandle = (captured: FormHandle): void => {
      handle = captured;
    };
    const view = render(<LargeFormHarness tracker={tracker} onHandle={onHandle} />);

    // Confirm all 125 scalar observers + 30 repeating-row member observers + RepeatingRowsObserver mounted.
    expect(tracker.counts.size).toBe(SCALAR_COUNT + REPEATING_ROW_COUNT * 3 + 1);
    expect(tracker.counts.get(REPEATING_ROWS_LIST_KEY)).toBe(1);
    if (handle === undefined) throw new Error('form handle was not captured');
    const formHandle = handle;

    // 1) Update one independent field (f_42) and assert every unrelated binding has 0 re-renders.
    const beforeIndependent = snapshotCounts(tracker);
    act(() => {
      const outcome = formHandle.setValue('f_42', '420.5');
      expect(outcome.outcome).toBe('committed');
    });

    expect(deltaSince(tracker, beforeIndependent, 'f_42')).toBe(1);
    expect(view.getByTestId('field-f_42').textContent).toBe('420.5');

    for (const [key] of tracker.counts) {
      if (key === 'f_42') continue;
      expect(deltaSince(tracker, beforeIndependent, key), `${key} unexpectedly re-rendered`).toBe(
        0,
      );
    }

    // 2) Update f_0 above f_1 (cross-field rule: f_1 >= f_0) and assert f_1 updates its rule state
    // while every unrelated scalar, repeating-row cell, and RepeatingRowsObserver stays at 0 re-renders.
    expect(tracker.errorCounts.get('f_1')).toBe(0);
    const beforeCrossField = snapshotCounts(tracker);
    act(() => {
      const outcome = formHandle.setValue('f_0', '50');
      expect(outcome.outcome).toBe('committed');
    });

    expect(deltaSince(tracker, beforeCrossField, 'f_0')).toBe(1);
    expect(deltaSince(tracker, beforeCrossField, 'f_1')).toBe(1);
    expect(tracker.errorCounts.get('f_1')).toBe(1);
    expect(view.getByTestId('field-f_1').getAttribute('data-errors')).toBe('1');

    for (const [key] of tracker.counts) {
      if (key === 'f_0' || key === 'f_1') continue;
      expect(
        deltaSince(tracker, beforeCrossField, key),
        `${key} unexpectedly re-rendered on f_0 cross-field edit`,
      ).toBe(0);
    }

    // Restore f_0 below f_1 and verify f_1 clears its error while ALL unrelated bindings stay at 0.
    const beforeRecovery = snapshotCounts(tracker);
    act(() => {
      const outcome = formHandle.setValue('f_0', '12');
      expect(outcome.outcome).toBe('committed');
    });
    expect(deltaSince(tracker, beforeRecovery, 'f_0')).toBe(1);
    expect(deltaSince(tracker, beforeRecovery, 'f_1')).toBe(1);
    expect(tracker.errorCounts.get('f_1')).toBe(0);
    expect(view.getByTestId('field-f_1').getAttribute('data-errors')).toBe('0');

    for (const [key] of tracker.counts) {
      if (key === 'f_0' || key === 'f_1') continue;
      expect(
        deltaSince(tracker, beforeRecovery, key),
        `${key} unexpectedly re-rendered on f_0 recovery`,
      ).toBe(0);
    }

    // 3) Edit one repeating-row member (f_unit_reading on row 0) and prove only that cell re-renders
    // (0 collateral renders on sibling rows, sibling members, scalar fields, and RepeatingRowsObserver).
    const firstRowKey = view.container
      .querySelector('[data-row-key]')
      ?.getAttribute('data-row-key');
    if (firstRowKey === null || firstRowKey === undefined) {
      throw new Error('missing repeating row 0 key');
    }
    const targetRowMemberKey = `f_unit_reading:${firstRowKey}`;
    const beforeRowMember = snapshotCounts(tracker);
    act(() => {
      const outcome = formHandle.setValue('f_unit_reading', '99.5', firstRowKey);
      expect(outcome.outcome).toBe('committed');
    });

    expect(deltaSince(tracker, beforeRowMember, targetRowMemberKey)).toBe(1);
    expect(view.getByTestId(`row-${targetRowMemberKey}`).textContent).toBe('99.5');
    expect(deltaSince(tracker, beforeRowMember, REPEATING_ROWS_LIST_KEY)).toBe(0);

    for (const [key] of tracker.counts) {
      if (key === targetRowMemberKey) continue;
      expect(
        deltaSince(tracker, beforeRowMember, key),
        `${key} unexpectedly re-rendered on repeating-row member edit`,
      ).toBe(0);
    }

    // 4) Run 50 sequential edits on f_42 and assert exact render count + zero collateral re-renders.
    const beforeBurst = snapshotCounts(tracker);
    for (let step = 1; step <= SEQUENTIAL_EDITS; step += 1) {
      act(() => {
        const outcome = formHandle.setValue('f_42', String(1000 + step));
        expect(outcome.outcome).toBe('committed');
      });
    }

    expect(deltaSince(tracker, beforeBurst, 'f_42')).toBe(SEQUENTIAL_EDITS);
    expect(view.getByTestId('field-f_42').textContent).toBe(String(1000 + SEQUENTIAL_EDITS));

    for (const [key] of tracker.counts) {
      if (key === 'f_42') continue;
      expect(
        deltaSince(tracker, beforeBurst, key),
        `${key} re-rendered during 50 sequential edits to f_42`,
      ).toBe(0);
    }
  });
});
