import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  seededIdFactory,
  useField,
  useForm,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { OptionLoader, OptionRequest, QueryDefer } from '@azx-pbc/axiom-react';
import { evaluate, isRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import {
  ErrorSummary,
  FormFocusProvider,
  HostActionsContext,
  HostCopyContext,
  RenderedForm,
  hostCopy,
  nativeDefer,
} from '@azx-pbc/axiom-native';
import type { HostPositionResult } from '@azx-pbc/axiom-native';
import { wrapNodeSqliteForDeviceStore } from '../../../test/offline/device-sqlite-adapter.js';
import App from '../App';
import CacheScreen from '../src/offline/CacheScreen';
import { openMigratedStore, SqliteDeviceStore } from '../src/offline/store';
import type { ClosableOfflineStore, DeviceSqliteDatabase } from '../src/offline/store';
import { DEVICE_OPTION_SOURCES, statesSource } from '../src/options';

/**
 * Mounted end-to-end user journeys on the React Native renderer:
 * 1. Multi-step wizard completion (`home-inspection`) with gating, Next/Previous, and row reorder.
 * 2. Full offline lifecycle (`CacheScreen` + `SqliteDeviceStore`) with ErrorSummary, queue, retry,
 *    requeue, markSent, and deduplicated resume.
 * 3. RTL (`ar`) end-to-end completion with built-in direction, non-text focus jumps, and
 *    locale-independent canonical report hashes.
 * 4. Incremental scalar & async controls (`time`, `datetime`, `decimal` slider steppers, manual
 *    `coordinate` + clear, unavailable async `multiselect`/`rank`, and `combobox` search).
 */

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-native-journeys-'));

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(() => {
  rmSync(scratchRoot, { recursive: true, force: true });
});

function compileOrThrow(document: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((entry) => `${entry.path}: ${entry.code} ${entry.detail}`).join('\n'),
    );
  }
  return result.schema;
}

function FieldValueProbe({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <span data-testid={`value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</span>;
}

function valueOf(fieldId: string): string {
  return screen.getByTestId(`value:${fieldId}`).textContent ?? '';
}

function inputIn(fieldId: string, rowKey?: string | number): HTMLInputElement {
  const container = screen.getByTestId(
    `control:${fieldId}:${rowKey === undefined ? '' : String(rowKey)}`,
  );
  const input = container.querySelector('input');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`no input mounted for ${fieldId}`);
  }
  return input;
}

function openSqliteFileStore(file: string): () => Promise<ClosableOfflineStore> {
  return () =>
    openMigratedStore(
      async (): Promise<DeviceSqliteDatabase> =>
        wrapNodeSqliteForDeviceStore(new DatabaseSync(file)),
    );
}

describe('multi-step wizard user journey (home-inspection)', () => {
  it('gates advancement when Step 1 is blocked, advances via Next, edits/reorders/removes rows, and submits', async () => {
    const copy = hostCopy('en');
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));

    const stepBar = screen.getByRole('group', { name: copy.stepsLabel() });
    const nextButton = screen.getByRole('button', { name: copy.stepNext() });
    const prevButton = screen.getByRole('button', { name: copy.stepPrevious() });
    expect(prevButton.getAttribute('aria-disabled')).toBe('true');

    // Clear required Property reference on Step 1: Step 1 blocks and gates Next and unvisited steps.
    const propertyRef = inputIn('f_property_ref');
    fireEvent.change(propertyRef, { target: { value: '' } });
    fireEvent.blur(propertyRef);

    expect(nextButton.getAttribute('aria-disabled')).toBe('true');
    const safetyCheckpoint = within(stepBar).getByRole('button', { name: /Safety checks/u });
    expect(safetyCheckpoint.getAttribute('aria-disabled')).toBe('true');
    expect(within(stepBar).getByRole('button', { name: /Intake/u }).textContent).toContain(
      copy.stepStateBlocked(1),
    );

    // Tapping a gated checkpoint or Next must keep the user on Step 1.
    fireEvent.click(safetyCheckpoint);
    fireEvent.click(nextButton);
    expect(screen.getByTestId('step:step_intake')).toBeDefined();

    // Fix Step 1 and flush Pressable's passive effect before clicking the re-enabled Next button.
    fireEvent.change(propertyRef, { target: { value: 'PROP-99' } });
    fireEvent.blur(propertyRef);
    await act(async () => {});
    expect(nextButton.getAttribute('aria-disabled')).not.toBe('true');

    // Advance to Step 2 (Safety checks) via Next and confirm heading focus + step status.
    fireEvent.click(nextButton);
    const step2 = screen.getByTestId('step:step_safety');
    expect(document.activeElement).toBe(step2);
    expect(screen.getByTestId('wizard-step-status').textContent).toBe(
      copy.stepAnnouncement(2, 4, 'Safety checks'),
    );

    // Advance to Step 3 (Measures) via Next.
    fireEvent.click(screen.getByRole('button', { name: copy.stepNext() }));
    expect(screen.getByTestId('step:step_measures')).toBeDefined();

    // Add a new circuit row, fill its members, reorder rows with Move Up/Down, and remove a row.
    fireEvent.click(screen.getByRole('button', { name: copy.addRow() }));
    expect(screen.getByText(copy.rowAdded(3, 3))).toBeDefined();

    const rowsAfterAdd = [...document.querySelectorAll('[data-testid^="row:f_measures:"]')];
    expect(rowsAfterAdd).toHaveLength(3);
    const addedTestId = rowsAfterAdd[2]?.getAttribute('data-testid') ?? '';
    const addedKey = addedTestId.replace('row:f_measures:', '');
    const addedLabelInput = inputIn('f_measure_label', addedKey);
    fireEvent.change(addedLabelInput, { target: { value: 'attic' } });
    fireEvent.blur(addedLabelInput);
    const addedValueInput = inputIn('f_measure_value', 'attic');
    fireEvent.change(addedValueInput, { target: { value: '14' } });
    fireEvent.blur(addedValueInput);

    // Reorder `attic` up from position 3 to position 2 and assert the committed DOM order updates.
    fireEvent.click(screen.getByRole('button', { name: copy.rankMoveUp('attic') }));
    expect(screen.getByText(copy.rankMoved('attic', 2, 3))).toBeDefined();
    expect(
      [...document.querySelectorAll('[data-testid^="row:f_measures:"]')].map((row) =>
        row.getAttribute('data-testid'),
      ),
    ).toEqual(['row:f_measures:kitchen', 'row:f_measures:attic', 'row:f_measures:garage']);

    // Move `kitchen` down from position 1 to position 2.
    fireEvent.click(screen.getByRole('button', { name: copy.rankMoveDown('kitchen') }));
    expect(
      [...document.querySelectorAll('[data-testid^="row:f_measures:"]')].map((row) =>
        row.getAttribute('data-testid'),
      ),
    ).toEqual(['row:f_measures:attic', 'row:f_measures:kitchen', 'row:f_measures:garage']);

    // Remove `garage` and confirm the remaining rows stay intact.
    fireEvent.click(screen.getByRole('button', { name: copy.removeRow('garage') }));
    expect(screen.getByText(copy.rowRemoved(2))).toBeDefined();
    expect(
      [...document.querySelectorAll('[data-testid^="row:f_measures:"]')].map((row) =>
        row.getAttribute('data-testid'),
      ),
    ).toEqual(['row:f_measures:attic', 'row:f_measures:kitchen']);

    // Verify computed deviation readout updated for the new `attic` reading (14 - 12.5 = 1.5).
    expect(screen.getByTestId('control:f_measure_deviation:attic').textContent).toContain('1.5');

    // Advance to the final step (Evidence and readings) and verify Next disables on the last step.
    fireEvent.click(screen.getByRole('button', { name: copy.stepNext() }));
    expect(screen.getByTestId('step:step_evidence')).toBeDefined();
    expect(
      screen.getByRole('button', { name: copy.stepNext() }).getAttribute('aria-disabled'),
    ).toBe('true');

    // Submit the completed inspection and assert canonical report output.
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const reportNode = await screen.findByTestId('report', undefined, { timeout: 3000 });
    const parsed: unknown = JSON.parse(reportNode.textContent ?? '{}');
    if (!isRecord(parsed)) throw new Error('expected canonical report object');
    expect(parsed['reportHash']).toMatch(/^[0-9a-f]{64}$/u);
    expect(parsed['status']).toBe('DEFERRED');
  });

  it('keeps Next and checkpoint locking aligned when an earlier step breaks while revisiting a clean visited step', async () => {
    const copy = hostCopy('en');
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));

    // Step 1 is clean, so the reader can reach step 2 and mark it visited.
    fireEvent.click(screen.getByRole('button', { name: copy.stepNext() }));
    expect(screen.getByTestId('step:step_safety')).toBeDefined();

    // Return to step 1 and clear the required property ref so step 1 blocks unvisited steps ahead.
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(copy.stepAnnouncement(1, 4, 'Intake'), 'u') }),
    );
    const propertyRef = inputIn('f_property_ref');
    fireEvent.change(propertyRef, { target: { value: '' } });
    fireEvent.blur(propertyRef);
    await act(async () => {});

    // Step 2 was already visited, so the checkpoint bar lets the reader revisit it.
    fireEvent.click(
      screen.getByRole('button', {
        name: new RegExp(copy.stepAnnouncement(2, 4, 'Safety checks'), 'u'),
      }),
    );
    expect(screen.getByTestId('step:step_safety')).toBeDefined();

    // Unvisited step 3 is locked by broken step 1: both its checkpoint and Next must refuse entry.
    const measures = screen.getByRole('button', {
      name: new RegExp(copy.stepAnnouncement(3, 4, 'Measures'), 'u'),
    });
    expect(measures.getAttribute('aria-disabled')).toBe('true');

    const next = screen.getByRole('button', { name: copy.stepNext() });
    expect(next.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(next);
    await act(async () => {});
    expect(screen.queryByTestId('step:step_measures')).toBeNull();
  });

  it('announces step transitions via AccessibilityInfo on iOS', async () => {
    const copy = hostCopy('en');
    const announceSpy = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    try {
      render(<App />);
      fireEvent.click(screen.getByLabelText('home-inspection'));
      announceSpy.mockClear();

      fireEvent.click(screen.getByRole('button', { name: copy.stepNext() }));
      await act(async () => {});

      expect(announceSpy).toHaveBeenCalledWith(copy.stepAnnouncement(2, 4, 'Safety checks'));
    } finally {
      Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
    }
  });

  it('does not replay stale row focus after an unrelated permission republish or natural-key edit, and announces assigned row moves by target position', async () => {
    const copy = hostCopy('en');
    const labels: Readonly<Record<string, string>> = {
      'l.section': 'Section',
      'l.gate': 'Enable item list',
      'l.items': 'Items',
      'l.name': 'Item name',
    };
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_gate', primitive: 'boolean', control: 'switch', labelKey: 'l.gate' },
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        labelKey: 'l.items',
        fields: [
          { fieldId: 'f_item_name', primitive: 'string', control: 'text', labelKey: 'l.name' },
        ],
      },
    ];
    const gateRule: CompiledRule = {
      ruleId: 'r_items_enabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_items',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_gate' },
          { kind: 'literal', domain: 'boolean', value: true },
        ],
      },
    };
    const schema: CompiledSchema = {
      schemaId: 's_row_focus_and_assigned_move',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [gateRule],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_gate', colSpan: 1 },
            { kind: 'field', fieldId: 'f_items', colSpan: 1 },
          ],
        },
      ],
    };

    const assignedView = render(
      <HostCopyContext.Provider value={copy}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_gate: true, f_items: [{ f_item_name: 'first' }] }}
          access={[
            { fieldId: 'f_gate', access: 'read_write' },
            { fieldId: 'f_items', access: 'read_write' },
            { fieldId: 'f_item_name', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('row-focus')}
        >
          <RenderedForm fields={schema.fields} translate={(key) => labels[key] ?? key} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    // Appending moves focus once to the new row's first member input.
    fireEvent.click(screen.getByRole('button', { name: copy.addRow() }));
    const itemInputs = [...document.querySelectorAll('[data-testid^="row:f_items:"] input')].filter(
      (element): element is HTMLInputElement => element instanceof HTMLInputElement,
    );
    expect(itemInputs[1]).toBeDefined();
    expect(document.activeElement).toBe(itemInputs[1]);

    // Moving an assigned row from position 1 to position 2 announces its post-move positional name.
    fireEvent.click(screen.getByRole('button', { name: copy.rankMoveDown('Items 1') }));
    expect(screen.getByText(copy.rankMoved('Items 2', 2, 2))).toBeDefined();

    // Toggling the gate switch republishes the array view without stealing focus back to the row.
    const gate = document.querySelector('input[role="switch"]');
    if (!(gate instanceof HTMLInputElement)) throw new Error('expected gate switch input');
    gate.focus();
    expect(document.activeElement).toBe(gate);
    fireEvent.click(gate);
    await act(async () => {});
    expect(document.activeElement).toBe(gate);
    assignedView.unmount();

    // Editing another row's natural key after a reorder must not steal focus back to the moved row.
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    fireEvent.click(screen.getByRole('button', { name: copy.stepNext() }));
    fireEvent.click(screen.getByRole('button', { name: copy.stepNext() }));
    await act(async () => {});
    expect(screen.getByTestId('step:step_measures')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: copy.rankMoveDown('kitchen') }));
    await act(async () => {});
    const kitchenUp = screen.getByRole('button', { name: copy.rankMoveUp('kitchen') });
    expect(document.activeElement).toBe(kitchenUp);

    const garageLabel = inputIn('f_measure_label', 'garage');
    garageLabel.focus();
    fireEvent.change(garageLabel, { target: { value: 'garage2' } });
    await act(async () => {});
    expect(document.activeElement).not.toBe(kitchenUp);
  });
});

describe('offline lifecycle user journey (CacheScreen + SqliteDeviceStore)', () => {
  it('shows ErrorSummary on blocked offline submit, queues sealed report, retries via requeue, drains, and deduplicates on reopen', async () => {
    const dbFile = path.join(scratchRoot, 'offline-lifecycle.db');
    const openStore = openSqliteFileStore(dbFile);
    const copy = hostCopy('en');
    const principal = 'user:inspector-1';

    const firstMount = render(<CacheScreen openStore={openStore} principal={principal} />);
    const submitButton = await screen.findByRole('button', { name: copy.cacheSubmit() });

    // Clear required Customer name and attempt offline submit: ErrorSummary surfaces actionable blocker.
    const customerInput = screen.getByDisplayValue('Ada');
    fireEvent.change(customerInput, { target: { value: '' } });
    fireEvent.blur(customerInput);
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByTestId('cache-submit-invalid')).toBeDefined();
    });
    const alerts = screen.getAllByRole('alert');
    expect(alerts.length).toBeGreaterThanOrEqual(2);
    const jumpButton = screen.getByRole('button', {
      name: /Customer name.*required/u,
    });
    fireEvent.click(jumpButton);
    expect(document.activeElement).toBe(customerInput);

    // Fix the required field, flush passive effects, and submit offline.
    fireEvent.change(customerInput, { target: { value: 'Ada Byron' } });
    fireEvent.blur(customerInput);
    await act(async () => {});
    fireEvent.click(submitButton);

    const queuedStatus = await screen.findByTestId(/^cache-status:/u);
    expect(queuedStatus.textContent).toBe(copy.cacheSavedQueued());

    firstMount.unmount();

    // Simulate the background reconnect worker draining the SQLite queue with a transient retry.
    const workerStore = new SqliteDeviceStore(
      wrapNodeSqliteForDeviceStore(new DatabaseSync(dbFile)),
    );
    try {
      const queued = await workerStore.readSubmissions();
      expect(queued).toHaveLength(1);
      const firstRow = queued[0];
      if (firstRow === undefined) throw new Error('expected queued submission');
      expect(firstRow.status).toBe('queued');
      const report = await workerStore.readReport(firstRow.submission.reportId);
      expect(report?.reportHash).toBe(firstRow.submission.reportHash);
      expect(report?.report.status).toBe('PASS');

      // First delivery attempt claims and then fails transiently -> requeue.
      const claim1 = await workerStore.claimNext({
        claimant: 'worker-1',
        claimToken: 'token-attempt-1',
        claimedAt: '2026-09-10T12:00:00.000Z',
      });
      expect(claim1?.submission.submissionId).toBe(firstRow.submission.submissionId);
      expect(await workerStore.requeue('token-attempt-1')).toBe(true);

      // Second delivery attempt claims the same submission and succeeds -> markSent.
      const claim2 = await workerStore.claimNext({
        claimant: 'worker-1',
        claimToken: 'token-attempt-2',
        claimedAt: '2026-09-10T12:01:00.000Z',
      });
      expect(claim2?.submission.submissionId).toBe(firstRow.submission.submissionId);
      expect(await workerStore.markSent('token-attempt-2', '2026-09-10T12:01:05.000Z')).toBe(true);

      // Queue is now cleanly drained.
      const drained = await workerStore.claimNext({
        claimant: 'worker-1',
        claimToken: 'token-attempt-3',
        claimedAt: '2026-09-10T12:02:00.000Z',
      });
      expect(drained).toBeUndefined();
    } finally {
      await workerStore.close();
    }

    // Reopen CacheScreen, resume saved draft, resubmit identical answers: no duplicate row minted.
    const secondMount = render(<CacheScreen openStore={openStore} principal={principal} />);
    fireEvent.click(await screen.findByRole('button', { name: copy.cacheDraftResume() }));
    expect(await screen.findByDisplayValue('Ada Byron')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: copy.cacheSubmit() }));
    const existingStatus = await screen.findByTestId(/^cache-status:/u);
    expect(existingStatus.textContent).toBe(copy.cacheSavedExisting());
    secondMount.unmount();

    const auditStore = new SqliteDeviceStore(
      wrapNodeSqliteForDeviceStore(new DatabaseSync(dbFile)),
    );
    try {
      const afterReopen = await auditStore.readSubmissions();
      expect(afterReopen).toHaveLength(1);
      expect(afterReopen[0]?.status).toBe('sent');
    } finally {
      await auditStore.close();
    }
  });
});

describe('RTL (ar) and locale-independent completion journey', () => {
  const bilingualDoc = compileOrThrow({
    schemaId: 's_rtl_journey',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en', 'ar'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_name',
        primitive: 'string',
        control: 'text',
        required: true,
        labelKey: 'l.name',
      },
      {
        fieldId: 'f_priority',
        primitive: 'string',
        control: 'radio',
        required: true,
        labelKey: 'l.priority',
        options: [
          { code: 'low', labelKey: 'l.low' },
          { code: 'high', labelKey: 'l.high' },
        ],
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_name', colSpan: 1 },
          { kind: 'field', fieldId: 'f_priority', colSpan: 1 },
        ],
      },
    ],
    messages: {
      'l.section': { en: 'Request', ar: 'الطلب' },
      'l.name': { en: 'Applicant', ar: 'مقدم الطلب' },
      'l.priority': { en: 'Priority', ar: 'الأولوية' },
      'l.low': { en: 'Standard', ar: 'عادي' },
      'l.high': { en: 'Urgent', ar: 'عاجل' },
    },
  });

  function LocalizedJourneyForm({
    locale,
    onSubmitted,
  }: {
    readonly locale: 'en' | 'ar';
    readonly onSubmitted: (values: Readonly<Record<string, unknown>>) => void;
  }): ReactElement {
    const form = useForm();
    const translate = useFormatMessage(locale);
    return (
      <FormFocusProvider>
        <ErrorSummary translate={translate} />
        <RenderedForm translate={translate} locale={locale} />
        <button
          type="button"
          onClick={() => {
            void form.handleSubmit((values) => onSubmitted(values));
          }}
        >
          Submit
        </button>
      </FormFocusProvider>
    );
  }

  it('applies RTL direction automatically on RenderedForm and CacheScreen, jumps to a non-text radio control, and matches canonical reportHash', async () => {
    const arCopy = hostCopy('ar');
    let submittedAr: Readonly<Record<string, unknown>> | undefined;

    const { container, unmount } = render(
      <HostCopyContext.Provider value={arCopy}>
        <FormProvider
          compiled={bilingualDoc}
          initialValues={{}}
          access={[
            { fieldId: 'f_name', access: 'read_write' },
            { fieldId: 'f_priority', access: 'read_write' },
          ]}
          idPrefix="rtl-journey"
          idFactory={seededIdFactory('rtl-journey')}
        >
          <LocalizedJourneyForm
            locale="ar"
            onSubmitted={(values) => {
              submittedAr = values;
            }}
          />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    // Built-in RTL direction directly on RenderedForm root without manual wrapper.
    const rtlRoot = container.querySelector('[dir="rtl"]');
    if (!(rtlRoot instanceof HTMLElement)) throw new Error('expected RTL root element');
    expect(rtlRoot.style.direction).toBe('rtl');
    expect(inputIn('f_name').getAttribute('aria-label')).toBe(
      `مقدم الطلب (${arCopy.requiredMarker()})`,
    );

    // Untouched required fields begin as polite status; submitting turns ErrorSummary into an assertive alert.
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('aria-live')).toBe('assertive');

    // Jump directly to the non-text radio control (`f_priority`) from the Arabic ErrorSummary.
    const priorityShortcut = within(alert).getByRole('button', {
      name: new RegExp(arCopy.required('الأولوية'), 'u'),
    });
    fireEvent.click(priorityShortcut);
    const firstRadio = screen.getByRole('radio', {
      name: `الأولوية (${arCopy.requiredMarker()}): عادي`,
    });
    expect(document.activeElement).toBe(firstRadio);

    // Complete both fields and submit.
    fireEvent.change(inputIn('f_name'), { target: { value: 'Nadia' } });
    fireEvent.click(
      screen.getByRole('radio', { name: `الأولوية (${arCopy.requiredMarker()}): عاجل` }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(submittedAr).toBeDefined());
    const arReport = evaluate(bilingualDoc, { values: submittedAr ?? {} }, { tier: 'client' });
    const enReport = evaluate(
      bilingualDoc,
      { values: { f_name: 'Nadia', f_priority: 'high' } },
      { tier: 'client' },
    );
    expect(arReport.reportHash).toBe(enReport.reportHash);
    expect(arReport.status).toBe('PASS');

    unmount();

    // Verify CacheScreen keeps Arabic RTL on its host chrome while resolving an English-only
    // artifact's RenderedForm content to English LTR.
    const dbFile = path.join(scratchRoot, 'rtl-cache.db');
    const cacheView = render(<CacheScreen openStore={openSqliteFileStore(dbFile)} locale="ar" />);
    await screen.findByRole('button', { name: arCopy.cacheSubmit() });
    const cacheRtl = cacheView.container.querySelector('[lang="ar"][dir="rtl"]');
    if (!(cacheRtl instanceof HTMLElement)) throw new Error('expected RTL root on CacheScreen');
    expect(cacheRtl.style.direction).toBe('rtl');
    const artifactRoot = screen.getByTestId('control:f_customer_name:').closest('[lang][dir]');
    if (!(artifactRoot instanceof HTMLElement)) {
      throw new Error('expected artifact locale root inside CacheScreen');
    }
    expect(artifactRoot.getAttribute('lang')).toBe('en');
    expect(artifactRoot.getAttribute('dir')).toBe('ltr');
    cacheView.unmount();
  });
});

describe('incremental scalar and async control journeys', () => {
  it('buffers incremental time and datetime keystrokes without erasing drafts and clears to null', () => {
    const copy = hostCopy('en');
    const doc = compileOrThrow({
      schemaId: 's_temporal_journey',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_time', primitive: 'time', control: 'time', labelKey: 'l.time' },
        { fieldId: 'f_at', primitive: 'instant', control: 'datetime', labelKey: 'l.at' },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_time', colSpan: 1 },
            { kind: 'field', fieldId: 'f_at', colSpan: 1 },
          ],
        },
      ],
      messages: {
        'l.section': { en: 'Schedule' },
        'l.time': { en: 'Start time' },
        'l.at': { en: 'Recorded at' },
      },
    });

    render(
      <HostCopyContext.Provider value={copy}>
        <FormProvider
          compiled={doc}
          initialValues={{}}
          access={[
            { fieldId: 'f_time', access: 'read_write' },
            { fieldId: 'f_at', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('temporal')}
        >
          <RenderedForm
            translate={(key) =>
              ({ 'l.section': 'Schedule', 'l.time': 'Start time', 'l.at': 'Recorded at' })[key] ??
              key
            }
          />
          <FieldValueProbe fieldId="f_time" />
          <FieldValueProbe fieldId="f_at" />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    // Character-by-character typing for `time`
    const timeInput = inputIn('f_time');
    for (const partial of ['0', '09', '09:', '09:3']) {
      fireEvent.change(timeInput, { target: { value: partial } });
      expect(timeInput.value).toBe(partial);
      expect(valueOf('f_time')).toBe('null');
    }
    fireEvent.change(timeInput, { target: { value: '09:30' } });
    expect(valueOf('f_time')).toBe('"09:30"');

    // Invalid time keeps draft intact and announces format hint politely without interrupting.
    fireEvent.change(timeInput, { target: { value: '25:99' } });
    expect(timeInput.value).toBe('25:99');
    const timeHint = screen.getByText(copy.timeFormat());
    expect(timeHint.getAttribute('aria-live')).toBe('polite');
    expect(timeHint.getAttribute('role')).not.toBe('alert');
    expect(timeInput.getAttribute('aria-describedby')).toContain(timeHint.id);

    // Emptying clears committed value back to null.
    fireEvent.change(timeInput, { target: { value: '' } });
    expect(valueOf('f_time')).toBe('null');

    // Character-by-character typing for `datetime` (`instant`)
    const instantInput = inputIn('f_at');
    for (const partial of ['2026', '2026-09-01', '2026-09-01T09:30']) {
      fireEvent.change(instantInput, { target: { value: partial } });
      expect(instantInput.value).toBe(partial);
      expect(valueOf('f_at')).toBe('null');
    }
    fireEvent.blur(instantInput);
    expect(instantInput.value).toBe('2026-09-01T09:30');
    const instantHint = screen.getByText(copy.instantFormat());
    expect(instantHint.getAttribute('aria-live')).toBe('polite');
    expect(instantHint.getAttribute('role')).not.toBe('alert');
    expect(instantInput.getAttribute('aria-describedby')).toContain(instantHint.id);

    // Invalid calendar instant is refused politely and never written.
    fireEvent.change(instantInput, { target: { value: '2026-02-30T09:30:00.000Z' } });
    expect(screen.getByText(copy.instantFormat())).toBeDefined();
    expect(valueOf('f_at')).toBe('null');

    // Whole-second UTC instant commits canonically as `.000Z`.
    fireEvent.change(instantInput, { target: { value: '2026-09-01T09:30:00Z' } });
    expect(valueOf('f_at')).toBe('"2026-09-01T09:30:00.000Z"');
    fireEvent.blur(instantInput);
    expect(instantInput.value).toBe('2026-09-01T09:30:00.000Z');

    fireEvent.change(instantInput, { target: { value: '2026-09-01T09:30:00.500Z' } });
    expect(valueOf('f_at')).toBe('"2026-09-01T09:30:00.500Z"');

    fireEvent.change(instantInput, { target: { value: '' } });
    expect(valueOf('f_at')).toBe('null');
  });

  it('edits decimal sliders with exact steppers and supports lenient manual coordinate entry, GPS race guards, external reset, and Clear', async () => {
    const copy = hostCopy('en');
    const doc = compileOrThrow({
      schemaId: 's_slider_coord_journey',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_gain',
          primitive: 'decimal',
          control: 'slider',
          minimum: '0',
          maximum: '1',
          minimumMessageKey: 'l.min',
          maximumMessageKey: 'l.max',
          step: '0.25',
          labelKey: 'l.gain',
        },
        {
          fieldId: 'f_site',
          primitive: 'coordinate',
          control: 'map',
          labelKey: 'l.site',
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_gain', colSpan: 1 },
            { kind: 'field', fieldId: 'f_site', colSpan: 1 },
          ],
        },
      ],
      messages: {
        'l.section': { en: 'Calibration' },
        'l.gain': { en: 'Gain' },
        'l.min': { en: 'Minimum is 0.' },
        'l.max': { en: 'Maximum is 1.' },
        'l.site': { en: 'Site pin' },
      },
    });

    const firstView = render(
      <HostCopyContext.Provider value={copy}>
        <HostActionsContext.Provider value={{}}>
          <FormProvider
            compiled={doc}
            initialValues={{ f_gain: '0.5' }}
            access={[
              { fieldId: 'f_gain', access: 'read_write' },
              { fieldId: 'f_site', access: 'read_write' },
            ]}
            idFactory={seededIdFactory('slider-coord')}
          >
            <RenderedForm
              translate={(key) =>
                ({ 'l.section': 'Calibration', 'l.gain': 'Gain', 'l.site': 'Site pin' })[key] ?? key
              }
            />
            <FieldValueProbe fieldId="f_gain" />
            <FieldValueProbe fieldId="f_site" />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>,
    );

    // Decimal slider supports exact fractional stepping and boundary disabling.
    const increase = screen.getByRole('button', { name: copy.integerStep('Gain', 'increase') });
    const decrease = screen.getByRole('button', { name: copy.integerStep('Gain', 'decrease') });
    fireEvent.click(increase);
    expect(valueOf('f_gain')).toBe('"0.75"');
    fireEvent.click(increase);
    expect(valueOf('f_gain')).toBe('"1"');
    expect(increase.getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(decrease);
    expect(valueOf('f_gain')).toBe('"0.75"');

    // Manual coordinate entry paints the manual-only hint when `capturePosition` is absent.
    expect(screen.getByText(copy.positionManualHint())).toBeDefined();
    const latInput = screen.getByTestId('coordinate:f_site:latitude');
    const lngInput = screen.getByTestId('coordinate:f_site:longitude');
    fireEvent.change(latInput, { target: { value: '95' } });
    const rangeHint = screen.getByText(copy.coordinateOutOfRange('Latitude', '-90', '90'));
    expect(rangeHint.getAttribute('aria-live')).toBe('polite');
    expect(rangeHint.getAttribute('role')).not.toBe('alert');
    expect(latInput.getAttribute('aria-describedby')).toContain(rangeHint.id);

    // Trailing fractional zero (`51.50`) and leading point (`.5`, `-.5`) canonicalise without refusal.
    fireEvent.change(lngInput, { target: { value: '-0.12' } });
    fireEvent.change(latInput, { target: { value: '51.50' } });
    expect(screen.queryByText(copy.coordinateNotDecimal('Latitude'))).toBeNull();
    expect(JSON.parse(valueOf('f_site'))).toEqual({ latitude: '51.5', longitude: '-0.12' });
    fireEvent.blur(latInput);
    if (!(latInput instanceof HTMLInputElement)) throw new Error('expected latitude input');
    expect(latInput.value).toBe('51.5');

    fireEvent.change(lngInput, { target: { value: '.5' } });
    expect(screen.queryByText(copy.coordinateNotDecimal('Longitude'))).toBeNull();
    expect(JSON.parse(valueOf('f_site'))).toEqual({ latitude: '51.5', longitude: '0.5' });

    // Negative fraction keystrokes (`-`, `-0`, `-0.`, `-0.5`) stay silent mid-entry; blurring an
    // incomplete `-0` refuses politely while keeping the field absent.
    fireEvent.change(lngInput, { target: { value: '-' } });
    expect(screen.queryByText(copy.coordinateNotDecimal('Longitude'))).toBeNull();
    fireEvent.change(lngInput, { target: { value: '-0' } });
    expect(screen.queryByText(copy.coordinateNotDecimal('Longitude'))).toBeNull();
    expect(valueOf('f_site')).toBe('null');
    fireEvent.blur(lngInput);
    expect(valueOf('f_site')).toBe('null');
    expect(screen.getByText(copy.coordinateNotDecimal('Longitude')).getAttribute('aria-live')).toBe(
      'polite',
    );
    fireEvent.change(lngInput, { target: { value: '-0.' } });
    expect(screen.queryByText(copy.coordinateNotDecimal('Longitude'))).toBeNull();
    fireEvent.change(lngInput, { target: { value: '-.5' } });
    expect(JSON.parse(valueOf('f_site'))).toEqual({ latitude: '51.5', longitude: '-0.5' });

    fireEvent.click(screen.getByRole('button', { name: copy.positionClear('Site pin') }));
    expect(valueOf('f_site')).toBe('null');
    firstView.unmount();

    // Deferred GPS capture settling (both granted and failure) after manual typing must not
    // overwrite the reader's typed coordinates or paint a stale error, and external form.reset()
    // retires an incomplete manual draft.
    let resolveCapture: ((result: HostPositionResult) => void) | undefined;
    let rejectCapture: ((reason: Error) => void) | undefined;
    function ResetButton(): ReactElement {
      const form = useForm();
      return (
        <button
          type="button"
          onClick={() => {
            form.reset();
          }}
        >
          Reset coordinates
        </button>
      );
    }
    const capturePosition = vi
      .fn<() => Promise<HostPositionResult>>()
      .mockImplementationOnce(
        () =>
          new Promise<HostPositionResult>((resolve) => {
            resolveCapture = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<HostPositionResult>((_resolve, reject) => {
            rejectCapture = reject;
          }),
      );

    render(
      <HostCopyContext.Provider value={copy}>
        <HostActionsContext.Provider value={{ capturePosition }}>
          <FormProvider
            compiled={doc}
            initialValues={{}}
            access={[
              { fieldId: 'f_gain', access: 'read_write' },
              { fieldId: 'f_site', access: 'read_write' },
            ]}
            idFactory={seededIdFactory('coord-gps-race')}
          >
            <RenderedForm
              translate={(key) =>
                ({ 'l.section': 'Calibration', 'l.gain': 'Gain', 'l.site': 'Site pin' })[key] ?? key
              }
            />
            <ResetButton />
            <FieldValueProbe fieldId="f_site" />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>,
    );

    expect(screen.getByText(copy.positionIdleHint())).toBeDefined();
    const gpsLat = screen.getByTestId('coordinate:f_site:latitude');
    const gpsLng = screen.getByTestId('coordinate:f_site:longitude');
    const captureBtn = screen.getByRole('button', { name: copy.positionCapture('Site pin') });

    // 1. Start GPS capture, type manual coordinates before it resolves, then settle as granted.
    fireEvent.click(captureBtn);
    fireEvent.change(gpsLat, { target: { value: '12.5' } });
    fireEvent.change(gpsLng, { target: { value: '-3.25' } });
    expect(JSON.parse(valueOf('f_site'))).toEqual({ latitude: '12.5', longitude: '-3.25' });
    await act(async () => {
      resolveCapture?.({ outcome: 'granted', latitude: 40, longitude: -70 });
    });
    expect(JSON.parse(valueOf('f_site'))).toEqual({ latitude: '12.5', longitude: '-3.25' });

    // 2. Start a second GPS capture, type a manual edit before it rejects, then settle as failure.
    fireEvent.click(captureBtn);
    fireEvent.change(gpsLat, { target: { value: '14' } });
    await act(async () => {
      rejectCapture?.(new Error('GPS lost'));
    });
    expect(JSON.parse(valueOf('f_site'))).toEqual({ latitude: '14', longitude: '-3.25' });
    expect(screen.queryByText(copy.positionFailed())).toBeNull();

    // 3. Leave an incomplete draft, then call form.reset(): the stale draft retires cleanly.
    if (!(gpsLat instanceof HTMLInputElement) || !(gpsLng instanceof HTMLInputElement)) {
      throw new Error('expected coordinate inputs');
    }
    fireEvent.change(gpsLat, { target: { value: '12.' } });
    expect(gpsLat.value).toBe('12.');
    fireEvent.click(screen.getByRole('button', { name: 'Reset coordinates' }));
    expect(gpsLat.value).toBe('');
    expect(gpsLng.value).toBe('');
    expect(valueOf('f_site')).toBe('null');
  });

  it('allows deselecting unavailable held items in async multiselect and rank, refuses search without defer, and debounces host combobox search with nativeDefer', async () => {
    const copy = hostCopy('en');
    const gatedLoader: OptionLoader = async () => ({
      items: [
        {
          value: 'blocked',
          labelKey: 'l.blocked',
          available: false,
          unavailableMessageKey: 'l.sold_out',
        },
        { value: 'open', labelKey: 'l.open' },
      ],
      nextCursor: null,
    });
    const doc = compileOrThrow({
      schemaId: 's_async_combobox_journey',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_multi',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_gated' },
          labelKey: 'l.multi',
        },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_gated' },
          labelKey: 'l.rank',
        },
        {
          fieldId: 'f_static_combo',
          primitive: 'string',
          control: 'combobox',
          labelKey: 'l.static_combo',
          options: [
            { code: 'red', labelKey: 'l.red' },
            { code: 'blue', labelKey: 'l.blue' },
          ],
        },
        {
          fieldId: 'f_async_combo',
          primitive: 'string',
          control: 'combobox',
          optionSource: { kind: 'host', sourceId: 'us_states' },
          labelKey: 'l.async_combo',
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_multi', colSpan: 1 },
            { kind: 'field', fieldId: 'f_rank', colSpan: 1 },
            { kind: 'field', fieldId: 'f_static_combo', colSpan: 1 },
            { kind: 'field', fieldId: 'f_async_combo', colSpan: 1 },
          ],
        },
      ],
      messages: {
        'l.section': { en: 'Choices' },
        'l.multi': { en: 'Features' },
        'l.rank': { en: 'Priority' },
        'l.blocked': { en: 'Legacy tier' },
        'l.open': { en: 'Current tier' },
        'l.sold_out': { en: 'Sold out for this region' },
        'l.static_combo': { en: 'Color' },
        'l.red': { en: 'Crimson' },
        'l.blue': { en: 'Cobalt' },
        'l.async_combo': { en: 'State' },
      },
    });
    const labels: Readonly<Record<string, string>> = {
      'l.section': 'Choices',
      'l.multi': 'Features',
      'l.rank': 'Priority',
      'l.blocked': 'Legacy tier',
      'l.open': 'Current tier',
      'l.sold_out': 'Sold out for this region',
      'l.static_combo': 'Color',
      'l.red': 'Crimson',
      'l.blue': 'Cobalt',
      'l.async_combo': 'State',
    };

    // Part 1: Unavailable held values stay deselectable in AsyncListEntry and AsyncRankEntry,
    // while available held values work identically and unselected unavailable items stay disabled.
    const heldView = render(
      <HostCopyContext.Provider value={copy}>
        <FormProvider
          compiled={doc}
          initialValues={{ f_multi: ['blocked', 'open'], f_rank: ['blocked'], f_async_combo: 'CA' }}
          access={[
            { fieldId: 'f_multi', access: 'read_write' },
            { fieldId: 'f_rank', access: 'read_write' },
            { fieldId: 'f_static_combo', access: 'read_write' },
            { fieldId: 'f_async_combo', access: 'read_write' },
          ]}
          optionSources={{ s_gated: gatedLoader, ...DEVICE_OPTION_SOURCES }}
          defer={nativeDefer}
          idFactory={seededIdFactory('async-held')}
        >
          <RenderedForm translate={(key) => labels[key] ?? key} />
          <FieldValueProbe fieldId="f_multi" />
          <FieldValueProbe fieldId="f_rank" />
          <FieldValueProbe fieldId="f_static_combo" />
          <FieldValueProbe fieldId="f_async_combo" />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const multiControl = screen.getByTestId('control:f_multi:');
    const heldBlockedMulti = await within(multiControl).findByRole('checkbox', {
      name: 'Features: Legacy tier',
    });
    expect(heldBlockedMulti.getAttribute('aria-checked')).toBe('true');
    expect(heldBlockedMulti.getAttribute('aria-disabled')).toBeNull();
    expect(heldBlockedMulti.textContent).toContain('Sold out for this region');
    // Removing the unavailable held option succeeds, and once removed the chip disables.
    fireEvent.click(heldBlockedMulti);
    expect(valueOf('f_multi')).toBe('["open"]');
    expect(heldBlockedMulti.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(heldBlockedMulti);
    expect(valueOf('f_multi')).toBe('["open"]');

    // Control case: an available held code is deselectable with the same gesture.
    const openMulti = within(multiControl).getByRole('checkbox', {
      name: 'Features: Current tier',
    });
    fireEvent.click(openMulti);
    expect(valueOf('f_multi')).toBe('[]');

    // AsyncRankEntry follows the same add-vs-remove rule on its chip.
    const rankControl = screen.getByTestId('control:f_rank:');
    const heldBlockedRank = await within(rankControl).findByRole('checkbox', {
      name: 'Priority: Legacy tier',
    });
    expect(heldBlockedRank.getAttribute('aria-checked')).toBe('true');
    expect(heldBlockedRank.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(heldBlockedRank);
    expect(valueOf('f_rank')).toBe('[]');
    expect(heldBlockedRank.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(heldBlockedRank);
    expect(valueOf('f_rank')).toBe('[]');

    // Static combobox mounts a persistent polite live region and reports no matches cleanly.
    const staticCombo = screen.getByTestId('control:f_static_combo:');
    const staticLiveRegion = staticCombo.querySelector('[aria-live="polite"]');
    expect(staticLiveRegion).not.toBeNull();
    expect(staticLiveRegion?.textContent).toBe('');
    const staticSearch = within(staticCombo).getByRole('textbox', {
      name: copy.searchOptions('Color'),
    });
    fireEvent.change(staticSearch, { target: { value: 'blu' } });
    expect(within(staticCombo).queryByRole('radio', { name: 'Color: Crimson' })).toBeNull();
    fireEvent.click(within(staticCombo).getByRole('radio', { name: 'Color: Cobalt' }));
    expect(valueOf('f_static_combo')).toBe('"blue"');
    fireEvent.change(staticSearch, { target: { value: 'zzzz' } });
    expect(staticLiveRegion?.textContent).toBe(copy.noMatches());

    heldView.unmount();

    // Part 2: Real `nativeDefer` 250 ms debounce, cancellation, `statesSource` query filtering,
    // and zero-match search with a held value (never paints held radio above "no matches").
    vi.useFakeTimers();
    const observedQueries: string[] = [];
    const trackedStates: OptionLoader = async (request: OptionRequest) => {
      observedQueries.push(request.query);
      return statesSource(request);
    };
    const debouncedView = render(
      <HostCopyContext.Provider value={copy}>
        <FormProvider
          compiled={doc}
          initialValues={{ f_async_combo: 'CA' }}
          access={[
            { fieldId: 'f_multi', access: 'read_write' },
            { fieldId: 'f_rank', access: 'read_write' },
            { fieldId: 'f_static_combo', access: 'read_write' },
            { fieldId: 'f_async_combo', access: 'read_write' },
          ]}
          optionSources={{ s_gated: gatedLoader, us_states: trackedStates }}
          defer={nativeDefer}
          idFactory={seededIdFactory('async-debounced')}
        >
          <RenderedForm translate={(key) => labels[key] ?? key} />
          <FieldValueProbe fieldId="f_async_combo" />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const asyncCombo = screen.getByTestId('control:f_async_combo:');
    expect(within(asyncCombo).getByRole('radio', { name: 'State: California' })).toBeDefined();
    const asyncSearch = within(asyncCombo).getByRole('textbox', {
      name: copy.searchOptions('State'),
    });
    const asyncLiveRegion = asyncCombo.querySelector('[aria-live="polite"]');
    expect(asyncLiveRegion).not.toBeNull();
    expect(asyncLiveRegion?.textContent).toBe('');

    // Rapid edits cancel the earlier 250 ms wait so only the settled query reaches `statesSource`.
    fireEvent.change(asyncSearch, { target: { value: 'al' } });
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.change(asyncSearch, { target: { value: 'ore' } });
    await act(async () => {
      vi.advanceTimersByTime(249);
    });
    expect(observedQueries).not.toContain('al');
    expect(observedQueries).not.toContain('ore');

    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(observedQueries).toEqual(['', 'ore']);
    expect(within(asyncCombo).queryByRole('radio', { name: 'State: California' })).toBeNull();
    expect(within(asyncCombo).getByRole('radio', { name: 'State: Oregon' })).toBeDefined();

    // Searching with zero matches while holding `'CA'` hides the held radio instead of painting it
    // right above "No options match that search.", while preserving the committed value `'CA'`.
    fireEvent.change(asyncSearch, { target: { value: 'zzzzz' } });
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(asyncLiveRegion?.textContent).toBe(copy.noMatches());
    expect(within(asyncCombo).queryByRole('radio', { name: 'State: California' })).toBeNull();
    expect(valueOf('f_async_combo')).toBe('"CA"');

    // Clearing the search restores California as the selected radio.
    fireEvent.change(asyncSearch, { target: { value: '' } });
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(within(asyncCombo).getByRole('radio', { name: 'State: California' })).toBeDefined();
    expect(asyncLiveRegion?.textContent).toBe('');
    debouncedView.unmount();
    vi.useRealTimers();

    // Part 3: Paginated source without `FormProvider.defer` refuses search loudly before moving
    // pages or invoking the loader, and never paints a false "No options match that search.".
    const pagedCalls: string[] = [];
    const pagedLoader: OptionLoader = async (request) => {
      pagedCalls.push(`${request.query}|${request.cursor ?? 'p1'}`);
      if (request.cursor === 'p2') {
        return { items: [{ value: 'OR', labelKey: 'Oregon' }], nextCursor: null };
      }
      return { items: [{ value: 'CA', labelKey: 'California' }], nextCursor: 'p2' };
    };
    const noDeferView = render(
      <HostCopyContext.Provider value={copy}>
        <FormProvider
          compiled={doc}
          initialValues={{ f_async_combo: 'CA' }}
          access={[
            { fieldId: 'f_multi', access: 'read_write' },
            { fieldId: 'f_rank', access: 'read_write' },
            { fieldId: 'f_static_combo', access: 'read_write' },
            { fieldId: 'f_async_combo', access: 'read_write' },
          ]}
          optionSources={{ s_gated: gatedLoader, us_states: pagedLoader }}
          idFactory={seededIdFactory('async-no-defer')}
        >
          <RenderedForm translate={(key) => labels[key] ?? key} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
    const noDeferControl = screen.getByTestId('control:f_async_combo:');
    expect(
      await within(noDeferControl).findByRole('radio', { name: 'State: California' }),
    ).toBeDefined();
    expect(
      within(noDeferControl).getByRole('button', { name: copy.loadMoreOptions() }),
    ).toBeDefined();

    const caughtErrors: unknown[] = [];
    const onError = (event: ErrorEvent): void => {
      event.preventDefault();
      caughtErrors.push(event.error);
    };
    window.addEventListener('error', onError);
    try {
      const noDeferSearch = within(noDeferControl).getByRole('textbox', {
        name: copy.searchOptions('State'),
      });
      fireEvent.change(noDeferSearch, { target: { value: 'ore' } });
    } finally {
      window.removeEventListener('error', onError);
    }

    expect(caughtErrors).toHaveLength(1);
    const firstError = caughtErrors[0];
    expect(firstError).toBeInstanceOf(Error);
    if (firstError instanceof Error) {
      expect(firstError.message).toMatch(/defer/u);
    }
    expect(pagedCalls).toEqual(['|p1']);
    expect(within(noDeferControl).queryByText(copy.noMatches())).toBeNull();
    expect(within(noDeferControl).getByRole('radio', { name: 'State: California' })).toBeDefined();
    noDeferView.unmount();

    // Part 4: Paginated host search with `defer` queries the loader across pages.
    const immediateDefer: QueryDefer = (callback) => {
      callback();
      return () => undefined;
    };
    const pagedSearchLoader: OptionLoader = async (request) => {
      if (request.query === 'ore') {
        if (request.cursor === 'p2') {
          return { items: [{ value: 'OR2', labelKey: 'Oregon South' }], nextCursor: null };
        }
        return { items: [{ value: 'OR', labelKey: 'Oregon' }], nextCursor: 'p2' };
      }
      return { items: [{ value: 'CA', labelKey: 'California' }], nextCursor: 'p2' };
    };
    render(
      <HostCopyContext.Provider value={copy}>
        <FormProvider
          compiled={doc}
          initialValues={{}}
          access={[
            { fieldId: 'f_multi', access: 'read_write' },
            { fieldId: 'f_rank', access: 'read_write' },
            { fieldId: 'f_static_combo', access: 'read_write' },
            { fieldId: 'f_async_combo', access: 'read_write' },
          ]}
          optionSources={{ s_gated: gatedLoader, us_states: pagedSearchLoader }}
          defer={immediateDefer}
          idFactory={seededIdFactory('async-paged-search')}
        >
          <RenderedForm translate={(key) => labels[key] ?? key} />
          <FieldValueProbe fieldId="f_async_combo" />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
    const pagedControl = screen.getByTestId('control:f_async_combo:');
    expect(
      await within(pagedControl).findByRole('radio', { name: 'State: California' }),
    ).toBeDefined();
    fireEvent.change(
      within(pagedControl).getByRole('textbox', { name: copy.searchOptions('State') }),
      {
        target: { value: 'ore' },
      },
    );
    expect(await within(pagedControl).findByRole('radio', { name: 'State: Oregon' })).toBeDefined();
    fireEvent.click(within(pagedControl).getByRole('button', { name: copy.loadMoreOptions() }));
    expect(
      await within(pagedControl).findByRole('radio', { name: 'State: Oregon South' }),
    ).toBeDefined();
    fireEvent.click(within(pagedControl).getByRole('radio', { name: 'State: Oregon South' }));
    expect(valueOf('f_async_combo')).toBe('"OR2"');
  });

  it('registers non-text controls for ErrorSummary focus jumps and gates wizard steps behind a closed gateId', async () => {
    const copy = hostCopy('en');
    const doc = compileOrThrow({
      schemaId: 's_focus_and_gate',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_ok',
          primitive: 'boolean',
          control: 'switch',
          required: true,
          labelKey: 'l.ok',
        },
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          required: true,
          labelKey: 'l.photo',
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_ok'],
          required: true,
          labelKey: 'l.sig',
        },
        {
          fieldId: 'f_loc',
          primitive: 'coordinate',
          control: 'map',
          required: true,
          labelKey: 'l.loc',
        },
        { fieldId: 'f_final', primitive: 'string', control: 'text', labelKey: 'l.final' },
      ],
      rules: [
        {
          ruleId: 'r_gate_ready',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'l.gate',
          expr: 'f_ok == true',
          gate: {
            hard: true,
            items: [{ itemId: 'i_ok', expr: 'f_ok == true', messageKey: 'l.gate' }],
          },
        },
      ],
      primaryGateId: 'r_gate_ready',
      layout: [
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 'step_capture',
              titleKey: 'l.step1',
              gateId: 'r_gate_ready',
              columns: 1,
              children: [
                { kind: 'field', fieldId: 'f_ok', colSpan: 1 },
                { kind: 'field', fieldId: 'f_photo', colSpan: 1 },
                { kind: 'field', fieldId: 'f_sig', colSpan: 1 },
                { kind: 'field', fieldId: 'f_loc', colSpan: 1 },
              ],
            },
            {
              kind: 'step',
              stepId: 'step_done',
              titleKey: 'l.step2',
              columns: 1,
              children: [{ kind: 'field', fieldId: 'f_final', colSpan: 1 }],
            },
          ],
        },
      ],
      messages: {
        'l.step1': { en: 'Capture' },
        'l.step2': { en: 'Finish' },
        'l.ok': { en: 'Confirmed' },
        'l.photo': { en: 'Site photo' },
        'l.sig': { en: 'Consent' },
        'l.loc': { en: 'Location' },
        'l.final': { en: 'Closing note' },
        'l.gate': { en: 'Confirm before continuing.' },
      },
    });
    const labels: Readonly<Record<string, string>> = {
      'l.step1': 'Capture',
      'l.step2': 'Finish',
      'l.ok': 'Confirmed',
      'l.photo': 'Site photo',
      'l.sig': 'Consent',
      'l.loc': 'Location',
      'l.final': 'Closing note',
      'l.gate': 'Confirm before continuing.',
    };

    render(
      <HostCopyContext.Provider value={copy}>
        <HostActionsContext.Provider
          value={{
            captureMedia: async () => undefined,
            captureSignature: async () => undefined,
            capturePosition: async () => ({ outcome: 'denied' }),
          }}
        >
          <FormProvider
            compiled={doc}
            initialValues={{}}
            access={[
              { fieldId: 'f_ok', access: 'read_write' },
              { fieldId: 'f_photo', access: 'read_write' },
              { fieldId: 'f_sig', access: 'read_write' },
              { fieldId: 'f_loc', access: 'read_write' },
              { fieldId: 'f_final', access: 'read_write' },
            ]}
            idPrefix="focus-gate"
            idFactory={seededIdFactory('focus-gate')}
          >
            <FormFocusProvider>
              <ErrorSummary translate={(key) => labels[key] ?? key} />
              <RenderedForm translate={(key) => labels[key] ?? key} />
            </FormFocusProvider>
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>,
    );

    // Closed gate blocks unvisited Step 2 checkpoint and Next button.
    expect(screen.getByRole('button', { name: /Finish/u }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(
      screen.getByRole('button', { name: copy.stepNext() }).getAttribute('aria-disabled'),
    ).toBe('true');

    // Capture buttons preserve field label and (required).
    const attachButton = screen.getByRole('button', { name: 'Site photo (required): Attach file' });
    const signButton = screen.getByRole('button', { name: 'Sign Consent (required)' });
    expect(
      screen.getByRole('button', { name: 'Use my location for Location (required)' }),
    ).toBeDefined();

    // ErrorSummary jumps focus to Switch, Media, Signature, and Position (Latitude) controls.
    // On untouched mount, unanswered required fields present as a polite status region.
    const summary = screen.getByRole('status');
    fireEvent.click(
      within(summary).getByRole('button', { name: /Site photo still needs an answer/u }),
    );
    expect(document.activeElement).toBe(attachButton);

    fireEvent.click(
      within(summary).getByRole('button', { name: /Consent still needs an answer/u }),
    );
    expect(document.activeElement).toBe(signButton);

    fireEvent.click(
      within(summary).getByRole('button', { name: /Location still needs an answer/u }),
    );
    expect(document.activeElement).toBe(screen.getByTestId('coordinate:f_loc:latitude'));

    fireEvent.click(
      within(summary).getByRole('button', { name: /Confirmed still needs an answer/u }),
    );
    expect(screen.getByTestId('control:f_ok:').contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('role')).toBe('switch');
  });
});
