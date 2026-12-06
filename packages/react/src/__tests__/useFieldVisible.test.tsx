// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useField,
  useFieldArray,
  useFieldVisible,
  useForm,
} from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';

afterEach(cleanup);

const SCHEMA: CompiledSchema = {
  schemaId: 'use_field_visible',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
    {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [
        {
          fieldId: 'f_nested',
          primitive: 'record',
          fields: [
            { fieldId: 'f_leaf_a', primitive: 'string', control: 'text' },
            { fieldId: 'f_leaf_b', primitive: 'string', control: 'text' },
          ],
        },
      ],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_cell', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_nested_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_nested',
      evaluateOn: 'client',
      expr: { kind: 'path', path: 'f_show' },
    },
  ],
};

const BASE_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_show', access: 'read_write' },
  { fieldId: 'f_record', access: 'read_write' },
  { fieldId: 'f_nested', access: 'read_write' },
  { fieldId: 'f_leaf_a', access: 'read_write' },
  { fieldId: 'f_leaf_b', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_key', access: 'read_write' },
  { fieldId: 'f_cell', access: 'read_write' },
];

interface ProbeLog {
  readonly renders: Map<string, number>;
  readonly visible: Map<string, boolean>;
  readonly writes: Map<string, (value: WireValue) => void>;
}

function createLog(): ProbeLog {
  return { renders: new Map(), visible: new Map(), writes: new Map() };
}

function VisibilityProbe({
  fieldId,
  rowKey,
  log,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly log: ProbeLog;
}): ReactElement {
  const isVisible = useFieldVisible(fieldId, rowKey);
  const key = rowKey === undefined ? fieldId : `${fieldId}@${String(rowKey)}`;
  log.renders.set(key, (log.renders.get(key) ?? 0) + 1);
  log.visible.set(key, isVisible);
  return <span data-testid={`vis-${key}`}>{String(isVisible)}</span>;
}

function Writer({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: ProbeLog;
}): ReactElement {
  const field = useField(fieldId);
  log.writes.set(fieldId, field.setValue);
  return <span data-testid={`writer-${fieldId}`} />;
}

function RowActions({
  onReady,
}: {
  readonly onReady: (controls: {
    readonly append: (row: Readonly<Record<string, WireValue>>) => void;
    readonly remove: (rowKey: string | number) => void;
  }) => void;
}): ReactElement {
  const array = useFieldArray('f_rows');
  onReady({ append: array.append, remove: array.remove });
  return <span data-testid="row-actions" />;
}

function FormCapture({
  onHandle,
}: {
  readonly onHandle: (handle: FormHandle) => void;
}): ReactElement {
  const form = useForm();
  onHandle(form);
  return <span data-testid="form-capture" />;
}

describe('useFieldVisible', () => {
  it('does not re-render a container subscriber when a child value changes', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          f_show: true,
          f_record: { f_nested: { f_leaf_a: 'one', f_leaf_b: 'two' } },
          f_rows: [
            { f_key: 'r1', f_cell: 'c1' },
            { f_key: 'r2', f_cell: 'c2' },
          ],
        }}
        access={BASE_ACCESS}
      >
        <VisibilityProbe fieldId="f_nested" log={log} />
        <Writer fieldId="f_leaf_a" log={log} />
        <Writer fieldId="f_show" log={log} />
      </FormProvider>,
    );

    expect(log.visible.get('f_nested')).toBe(true);
    const rendersBeforeEdit = log.renders.get('f_nested') ?? 0;

    act(() => {
      log.writes.get('f_leaf_a')?.('edited-child');
    });

    expect(log.visible.get('f_nested')).toBe(true);
    expect(log.renders.get('f_nested')).toBe(rendersBeforeEdit);

    act(() => {
      log.writes.get('f_show')?.(false);
    });

    expect(log.visible.get('f_nested')).toBe(false);
    expect(log.renders.get('f_nested')).toBe(rendersBeforeEdit + 1);
  });

  it('reflects per-row hidden access on row bindings without affecting visible sibling rows', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          f_show: true,
          f_rows: [
            { f_key: 'r1', f_cell: 'visible' },
            { f_key: 'r2', f_cell: 'hidden' },
          ],
        }}
        access={[...BASE_ACCESS, { fieldId: 'f_cell', rowKey: 'r2', access: 'hidden' }]}
      >
        <VisibilityProbe fieldId="f_cell" rowKey="r1" log={log} />
        <VisibilityProbe fieldId="f_cell" rowKey="r2" log={log} />
      </FormProvider>,
    );

    expect(log.visible.get('f_cell@r1')).toBe(true);
    expect(log.visible.get('f_cell@r2')).toBe(false);
  });

  it('notifies false when a subscribed row is removed and true when that row key reappears', () => {
    const log = createLog();
    let controls:
      | {
          readonly append: (row: Readonly<Record<string, WireValue>>) => void;
          readonly remove: (rowKey: string | number) => void;
        }
      | undefined;

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          f_show: true,
          f_rows: [
            { f_key: 'r1', f_cell: 'c1' },
            { f_key: 'r2', f_cell: 'c2' },
          ],
        }}
        access={BASE_ACCESS}
      >
        <VisibilityProbe fieldId="f_cell" rowKey="r2" log={log} />
        <RowActions
          onReady={(next) => {
            controls = next;
          }}
        />
      </FormProvider>,
    );

    expect(log.visible.get('f_cell@r2')).toBe(true);
    const rendersBeforeRemove = log.renders.get('f_cell@r2') ?? 0;

    act(() => {
      controls?.remove('r2');
    });

    expect(log.visible.get('f_cell@r2')).toBe(false);
    expect(log.renders.get('f_cell@r2')).toBe(rendersBeforeRemove + 1);

    act(() => {
      controls?.append({ f_key: 'r2', f_cell: 'c2-returned' });
    });

    expect(log.visible.get('f_cell@r2')).toBe(true);
    expect(log.renders.get('f_cell@r2')).toBe(rendersBeforeRemove + 2);
  });

  it('re-seeds visibility subscribers across reset() when container visibility changes', () => {
    const log = createLog();
    let handle: FormHandle | undefined;

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          f_show: true,
          f_record: { f_nested: { f_leaf_a: 'one', f_leaf_b: 'two' } },
        }}
        access={BASE_ACCESS}
      >
        <VisibilityProbe fieldId="f_nested" log={log} />
        <FormCapture
          onHandle={(next) => {
            handle = next;
          }}
        />
      </FormProvider>,
    );

    expect(log.visible.get('f_nested')).toBe(true);
    const rendersBeforeReset = log.renders.get('f_nested') ?? 0;

    act(() => {
      handle?.reset({
        f_show: false,
        f_record: { f_nested: { f_leaf_a: 'reset', f_leaf_b: 'two' } },
      });
    });

    expect(log.visible.get('f_nested')).toBe(false);
    expect(log.renders.get('f_nested')).toBe(rendersBeforeReset + 1);

    act(() => {
      handle?.reset({
        f_show: true,
        f_record: { f_nested: { f_leaf_a: 'restored', f_leaf_b: 'two' } },
      });
    });

    expect(log.visible.get('f_nested')).toBe(true);
    expect(log.renders.get('f_nested')).toBe(rendersBeforeReset + 2);
  });

  it('updates row visibility when a live access prop change flips a row binding to hidden', () => {
    const log = createLog();
    const initialValues = {
      f_show: true,
      f_rows: [
        { f_key: 'r1', f_cell: 'c1' },
        { f_key: 'r2', f_cell: 'c2' },
      ],
    };

    const { rerender } = render(
      <FormProvider compiled={SCHEMA} initialValues={initialValues} access={BASE_ACCESS}>
        <VisibilityProbe fieldId="f_cell" rowKey="r1" log={log} />
        <VisibilityProbe fieldId="f_cell" rowKey="r2" log={log} />
      </FormProvider>,
    );

    expect(log.visible.get('f_cell@r1')).toBe(true);
    expect(log.visible.get('f_cell@r2')).toBe(true);

    rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={initialValues}
        access={[...BASE_ACCESS, { fieldId: 'f_cell', rowKey: 'r1', access: 'hidden' }]}
      >
        <VisibilityProbe fieldId="f_cell" rowKey="r1" log={log} />
        <VisibilityProbe fieldId="f_cell" rowKey="r2" log={log} />
      </FormProvider>,
    );

    expect(log.visible.get('f_cell@r1')).toBe(false);
    expect(log.visible.get('f_cell@r2')).toBe(true);

    rerender(
      <FormProvider compiled={SCHEMA} initialValues={initialValues} access={BASE_ACCESS}>
        <VisibilityProbe fieldId="f_cell" rowKey="r1" log={log} />
        <VisibilityProbe fieldId="f_cell" rowKey="r2" log={log} />
      </FormProvider>,
    );

    expect(log.visible.get('f_cell@r1')).toBe(true);
    expect(log.visible.get('f_cell@r2')).toBe(true);
  });

  it.each([
    {
      name: 'undeclared field id',
      fieldId: 'f_missing',
      rowKey: undefined,
      pattern: /not a field/u,
    },
    {
      name: 'array member without rowKey',
      fieldId: 'f_cell',
      rowKey: undefined,
      pattern: /needs a row binding/u,
    },
    {
      name: 'rowKey on a rowless field',
      fieldId: 'f_nested',
      rowKey: 'r1',
      pattern: /holds no rows/u,
    },
  ])('refuses invalid binding reference: $name', ({ fieldId, rowKey, pattern }) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = createLog();
    try {
      expect(() =>
        render(
          <FormProvider
            compiled={SCHEMA}
            initialValues={{
              f_show: true,
              f_rows: [{ f_key: 'r1', f_cell: 'c1' }],
            }}
            access={BASE_ACCESS}
          >
            <VisibilityProbe
              fieldId={fieldId}
              {...(rowKey === undefined ? {} : { rowKey })}
              log={log}
            />
          </FormProvider>,
        ),
      ).toThrow(pattern);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
