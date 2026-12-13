import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { OptionItem } from '@azx-pbc/axiom-runtime';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type {
  ClosableOfflineStore,
  EnqueueOutcome,
  StoredDraft,
  StoredReport,
  StoredSubmission,
} from '@azx-pbc/axiom-runtime/cache';
import { createSqliteOfflineStore, fromExpoSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import type { ExpoSqliteDatabaseLike } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { hostCopy } from '@azx-pbc/axiom-native';
import { withExpoSemantics } from '../../../../test/offline/expo-sqlite-semantics.js';
import CacheScreen from '../offline/CacheScreen';
import { draftIdOf } from '../offline/drafts';
import { openDeviceStore } from '../offline/store';
import { availabilityItems } from '../options';
import { closableStore } from './closable-store';
import { pressEnabled } from '../../native/press-responder';

/**
 * The cached form's submit path, in the store the app ships with and one press at a time.
 *
 * An in-flight submit disables the control and ignores further taps until `commitSubmission`
 * settles, so rapid taps never mint duplicate reports or queue rows; a blocked form and a
 * refused write each paint their own sentence instead of a shared "something went wrong".
 *
 * The last case is the assembled journey: the production screen over the SQLite adapter on a real
 * SQLite file, with only the native `expo-sqlite` binding replaced by Node's built-in one. The
 * store, its migrations, the artifact publication, the host option source, the sealed report
 * and the principal-scoped draft are the shipping ones, so a screen that stopped reaching any of
 * them would fail here rather than in the field.
 */

afterEach(() => {
  cleanup();
});

describe('CacheScreen in-flight submit guard', () => {
  it('disables the submit control while commitSubmission is running and ignores double taps', async () => {
    const backing = new MemoryOfflineStore();
    let enqueueCalls = 0;
    let saveReportCalls = 0;
    let releaseEnqueue: ((outcome: EnqueueOutcome) => void) | undefined;

    const store = closableStore(backing, {
      saveReport: async (report) => {
        saveReportCalls += 1;
        return backing.saveReport(report);
      },
      enqueue: async (submission) => {
        enqueueCalls += 1;
        const outcome = await backing.enqueue(submission);
        return new Promise<EnqueueOutcome>((resolve) => {
          releaseEnqueue = () => resolve(outcome);
        });
      },
    });

    const { unmount } = render(<CacheScreen openStore={async () => store} />);
    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });

    // Double-tap rapidly before the first commit settles.
    fireEvent.click(submitButton);
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(enqueueCalls).toBe(1);
      expect(submitButton.getAttribute('aria-disabled')).toBe('true');
    });

    // A third tap while disabled must still not re-enter commitSubmission.
    fireEvent.click(submitButton);
    expect(enqueueCalls).toBe(1);

    releaseEnqueue?.('queued');

    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(enqueueCalls).toBe(1);
    expect(saveReportCalls).toBe(1);
    expect(await backing.readSubmissions()).toHaveLength(1);

    unmount();
  });

  it('surfaces the invalid-form alert via onInvalid when required fields are empty', async () => {
    const backing = new MemoryOfflineStore();
    let enqueueCalls = 0;

    const store = closableStore(backing, {
      enqueue: async (submission) => {
        enqueueCalls += 1;
        return backing.enqueue(submission);
      },
    });

    const { unmount } = render(<CacheScreen openStore={async () => store} />);
    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });

    // Clear the required customer name so the form verdict is not SUBMIT.
    const customerInput = screen.getByDisplayValue('Ada');
    fireEvent.change(customerInput, { target: { value: '' } });
    fireEvent.blur(customerInput);

    fireEvent.click(submitButton);

    await waitFor(() => {
      const alert = document.querySelector('[data-testid="cache-submit-invalid"]');
      expect(alert).not.toBeNull();
      expect(alert?.textContent).toBe(hostCopy('en').cacheSubmitInvalid());
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(enqueueCalls).toBe(0);
    expect(document.querySelector('[data-testid^="cache-status:"]')).toBeNull();
    expect(await backing.readSubmissions()).toHaveLength(0);

    unmount();
  });

  it('shows the write-failure alert on commitSubmission rejection and allows a clean retry', async () => {
    const backing = new MemoryOfflineStore();
    let enqueueCalls = 0;
    const causes: unknown[] = [];

    const store = closableStore(backing, {
      enqueue: async (submission) => {
        enqueueCalls += 1;
        if (enqueueCalls === 1) {
          throw new Error('SQLITE_BUSY');
        }
        return backing.enqueue(submission);
      },
    });

    const { unmount } = render(
      <CacheScreen
        openStore={async () => store}
        onDiagnostic={(diagnostic) => {
          causes.push(diagnostic.cause);
        }}
      />,
    );
    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });

    // First attempt rejects inside commitSubmission.
    fireEvent.click(submitButton);

    await waitFor(() => {
      const alert = document.querySelector('[data-testid="cache-submit-failure"]');
      expect(alert).not.toBeNull();
      expect(alert?.textContent).toBe(hostCopy('en').cacheSubmitWriteFailed());
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(document.querySelector('[data-testid^="cache-status:"]')).toBeNull();
    expect(await backing.readSubmissions()).toHaveLength(0);
    // The reader is told the localized sentence, and the cause reaches the host's diagnostics.
    expect(causes).toHaveLength(1);
    expect(causes[0]).toBeInstanceOf(Error);

    // Second attempt retries cleanly and succeeds once PressResponder's effect flushes.
    await pressEnabled(submitButton);

    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="cache-submit-failure"]')).toBeNull();
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(enqueueCalls).toBe(2);
    expect(await backing.readSubmissions()).toHaveLength(1);

    unmount();
  });
});

/** A scratch directory the journey's SQLite file lives in, removed with the run. */
const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-cache-journey-'));

afterAll(() => {
  rmSync(scratchRoot, { recursive: true, force: true });
});

/** The device database file: one file, reopened by every mount of the screen. */
const DATABASE_FILE = path.join(scratchRoot, 'device.db');

/** The two principals this device sees: the one who books, and the one who opens it after. */
const CACHED_PRINCIPAL = 'user:ana';
const OTHER_PRINCIPAL = 'user:ben';

/** The day the committed record books a window on; the journey books another window of it. */
const BOOKED_DAY = '2026-09-02';
/** The window the record states, which is what the host option source answers for. */
const REQUESTED_WINDOW = { start: '2026-09-01', end: '2026-09-05' } as const;
/** The cached fixture's schema, which is what the screen files its draft ids under. */
const SCHEDULING_SCHEMA = 's_scheduling';

/**
 * The app's store over Node's own SQLite module.
 *
 * `withExpoSemantics` is the bridge the shared conformance suite uses: it models `expo-sqlite`'s
 * fresh transaction connection and close surface over `DatabaseSync`, so the adapter the app
 * ships is the code that runs. Each open takes a handle of its own on the same file, and the
 * count of releases is kept because a mount that forgets to close would otherwise still pass.
 */
function deviceStoreOn(file: string): {
  readonly openStore: () => Promise<ClosableOfflineStore>;
  readonly handles: { opened: number; closed: number };
} {
  const handles = { opened: 0, closed: 0 };
  const openStore = async (): Promise<ClosableOfflineStore> => {
    handles.opened += 1;
    const bridge = withExpoSemantics(new DatabaseSync(file));
    return createSqliteOfflineStore(
      fromExpoSqlite({
        ...bridge,
        closeAsync: async () => {
          await bridge.closeAsync();
          handles.closed += 1;
        },
      }),
    );
  };
  return { openStore, handles };
}

/** One offered window of the requested fortnight, addressed by the day and the hour it opens. */
function offeredWindow(slots: readonly OptionItem[], opensAt: string): OptionItem {
  const offered = slots.find(
    (item) =>
      isRecord(item.value) &&
      item.value['localDate'] === BOOKED_DAY &&
      item.value['start'] === `${BOOKED_DAY}T${opensAt}:00.000Z`,
  );
  if (offered === undefined) {
    throw new Error(`the device offers no ${BOOKED_DAY} window opening at ${opensAt}`);
  }
  return offered;
}

/** The option the reader holds in the timeslot group, as the platform names it to a reader. */
function chosenWindowLabel(): string {
  const chosen = screen.getByRole('radio', { name: /^Visit window:/u, checked: true });
  return chosen.getAttribute('aria-label') ?? '';
}

/** What one journey left in the file, read back through a handle of its own. */
async function committedJourney(file: string): Promise<{
  readonly submissions: readonly StoredSubmission[];
  readonly report: StoredReport | undefined;
  readonly ownDraft: StoredDraft | undefined;
  readonly otherDraft: StoredDraft | undefined;
}> {
  const store = await createSqliteOfflineStore(
    fromExpoSqlite(withExpoSemantics(new DatabaseSync(file))),
  );
  try {
    const submissions = await store.readSubmissions();
    const first = submissions[0];
    const report =
      first === undefined ? undefined : await store.readReport(first.submission.reportId);
    return {
      submissions,
      report,
      ownDraft: await store.readDraft(draftIdOf(SCHEDULING_SCHEMA, CACHED_PRINCIPAL)),
      otherDraft: await store.readDraft(draftIdOf(SCHEDULING_SCHEMA, OTHER_PRINCIPAL)),
    };
  } finally {
    await store.close();
  }
}

describe('the device store opener', () => {
  let nativeOpener: ((fileName: string) => Promise<ExpoSqliteDatabaseLike>) | undefined;

  beforeEach(() => {
    nativeOpener = undefined;
    vi.doMock('expo-sqlite', () => ({
      openDatabaseAsync: async (fileName: string) => {
        const open = nativeOpener;
        if (open === undefined) throw new Error('the test supplied no native database');
        return open(fileName);
      },
    }));
  });

  afterEach(() => {
    nativeOpener = undefined;
    vi.doUnmock('expo-sqlite');
  });

  it('opens, migrates and closes through the lazy native boundary', async () => {
    const file = path.join(scratchRoot, 'device-opener.db');
    const raw = new DatabaseSync(file);
    const bridge = withExpoSemantics(raw);
    const requested: string[] = [];
    nativeOpener = async (fileName) => {
      requested.push(fileName);
      return bridge;
    };

    try {
      const store = await openDeviceStore(file);
      const draft = {
        draftId: 'draft_opener',
        schemaId: 's_opener',
        schemaVersion: 1,
        values: { f_name: 'kept' },
        rowKeys: {},
        updatedAt: '2026-09-01T09:00:00.000Z',
      } as const;
      await store.saveDraft(draft);
      await expect(store.readDraft(draft.draftId)).resolves.toEqual(draft);
      await store.close();

      expect(requested).toEqual([file]);
      expect(raw.isOpen).toBe(false);
    } finally {
      if (raw.isOpen) raw.close();
    }
  });

  it('closes the native handle when the adapter refuses an in-memory database', async () => {
    let closes = 0;
    const unexpected = async (): Promise<never> => {
      throw new Error('the file-backed refusal must happen before a statement runs');
    };
    const database: ExpoSqliteDatabaseLike = {
      databasePath: ':memory:',
      execAsync: unexpected,
      runAsync: unexpected,
      getFirstAsync: unexpected,
      getAllAsync: unexpected,
      withExclusiveTransactionAsync: unexpected,
      closeAsync: async () => {
        closes += 1;
      },
    };
    nativeOpener = async () => database;

    // `:memory:` is a valid Expo filename. The adapter refuses it because its transaction would
    // open a different empty database, but the opener has already acquired this native handle.
    await expect(openDeviceStore(':memory:')).rejects.toThrow(/file-backed/u);
    expect(closes).toBe(1);
  });
});

describe('the assembled cached journey over the device database', () => {
  it('books a cached slot into SQLite, resumes it for its principal, and starts the next one fresh', async () => {
    const copy = hostCopy('en');
    const slots = availabilityItems(REQUESTED_WINDOW.start, REQUESTED_WINDOW.end);
    const startingWindow = offeredWindow(slots, '09:00');
    const bookedWindow = offeredWindow(slots, '11:00');
    const startingLabel =
      startingWindow.value === null ? '' : (copy.display(startingWindow.value, 'timeslot') ?? '');
    const bookedLabel =
      bookedWindow.value === null ? '' : (copy.display(bookedWindow.value, 'timeslot') ?? '');
    expect(startingLabel).not.toBe('');
    expect(bookedLabel).not.toBe('');
    const { openStore, handles } = deviceStoreOn(DATABASE_FILE);

    const first = render(<CacheScreen openStore={openStore} principal={CACHED_PRINCIPAL} />);

    // The cached artifact's host source answered for the window the record holds: the slot the
    // record already books is on screen formatted by the active locale's display port, selected as
    // the value the record carries, and no option states the raw wire window instead.
    expect(await screen.findByText(startingLabel)).toBeDefined();
    expect(
      await screen.findByRole('radio', { name: `Visit window: ${bookedLabel}` }),
    ).toBeDefined();
    expect(chosenWindowLabel()).toContain(startingLabel);
    expect(document.body.textContent ?? '').not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u);

    fireEvent.click(screen.getByText(bookedLabel));
    expect(chosenWindowLabel()).toContain(bookedLabel);

    fireEvent.click(screen.getByRole('button', { name: copy.cacheSubmit() }));
    await screen.findByTestId(/^cache-status:/u);

    first.unmount();
    await waitFor(() => {
      expect(handles).toEqual({ opened: 1, closed: 1 });
    });

    const committed = await committedJourney(DATABASE_FILE);
    expect(committed.submissions).toHaveLength(1);
    const submission = committed.submissions[0];
    if (submission === undefined) throw new Error('the submit queued no row');
    expect(submission.status).toBe('queued');
    expect(submission.submission.principal).toBe(CACHED_PRINCIPAL);
    expect(submission.submission.payload['f_slot']).toEqual(bookedWindow.value);

    // The queue row names the sealed report the same submit wrote, and that report is the one the
    // cached artifact and its datasets reproduce.
    const report = committed.report;
    if (report === undefined) throw new Error('the queue row names no stored report');
    expect(report.reportId).toBe(submission.submission.reportId);
    expect(report.reportHash).toBe(submission.submission.reportHash);
    expect(report.report.status).toBe('PASS');
    expect(report.report.lookups.map((lookup) => lookup.tableId)).toEqual([
      't_service_catalogue',
      't_service_floor',
    ]);

    // The draft the screen saved agrees with what it queued, and it is filed under this principal
    // alone: the next one has nothing to be offered.
    const ownDraft = committed.ownDraft;
    if (ownDraft === undefined) throw new Error('the submit saved no draft for its principal');
    expect(ownDraft.values).toEqual(submission.submission.payload);
    expect(ownDraft.values['f_slot']).toEqual(bookedWindow.value);
    expect(committed.otherDraft).toBeUndefined();

    const second = render(<CacheScreen openStore={openStore} principal={CACHED_PRINCIPAL} />);
    fireEvent.click(await screen.findByRole('button', { name: copy.cacheDraftResume() }));
    expect(await screen.findByText(bookedLabel)).toBeDefined();
    expect(chosenWindowLabel()).toContain(bookedLabel);

    // Resubmitting identical resumed answers is content-addressed by `reportHash`, so it reconciles
    // against the existing queue row instead of enqueuing a duplicate entry.
    fireEvent.click(screen.getByRole('button', { name: copy.cacheSubmit() }));
    const existingStatus = await screen.findByTestId(/^cache-status:/u);
    expect(existingStatus.textContent).toBe(copy.cacheSavedExisting());

    second.unmount();
    await waitFor(() => {
      expect(handles).toEqual({ opened: 2, closed: 2 });
    });

    const afterResubmit = await committedJourney(DATABASE_FILE);
    expect(afterResubmit.submissions).toHaveLength(1);
    expect(afterResubmit.submissions[0]?.submission.submissionId).toBe(
      submission.submission.submissionId,
    );
    expect(afterResubmit.submissions[0]?.submission.reportId).toBe(report.reportId);

    // A second principal on the same device is offered the record the artifact starts from, never
    // the first principal's saved answers.
    const third = render(<CacheScreen openStore={openStore} principal={OTHER_PRINCIPAL} />);
    expect(await screen.findByText(startingLabel)).toBeDefined();
    expect(chosenWindowLabel()).toContain(startingLabel);
    expect(screen.queryByRole('button', { name: copy.cacheDraftResume() })).toBeNull();

    third.unmount();
    await waitFor(() => {
      expect(handles).toEqual({ opened: 3, closed: 3 });
    });
  });
});
