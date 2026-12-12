import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type { PublishRefusal } from '@azx-pbc/axiom-runtime/cache';
import type { CompiledSchema, EvaluationInput, WireValue } from '@azx-pbc/axiom-runtime';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import { hostCopy } from '@azx-pbc/axiom-native';
import { FIXTURES } from '../artifacts';
import { sharedFormProps } from '../form-config';
import CacheScreen from '../offline/CacheScreen';
import type { CacheDiagnostic } from '../offline/CacheScreen';
import { draftIdOf } from '../offline/drafts';
import { DEVICE_OPTION_SOURCES, availabilityItems } from '../options';
import { readArtifact } from '../schema';
import type { VectorDocument } from '../schema';
import { closableStore } from './closable-store';
import { pressEnabled } from '../../native/press-responder';

/**
 * The provider the cached screen mounts, and the failures that keep it from mounting one.
 *
 * A cached form is the bundled form read from the device's store, so it opens with the same host
 * option registry, value formatter and access answer. The one fact this lane can observe directly
 * is the option registry: the scheduling artifact's timeslot is a host source, and a cached mount
 * that forgot to register it leaves the required slot permanently unanswerable.
 */

afterEach(() => {
  cleanup();
});

describe('the cached screen opens the bundled form', () => {
  it('loads the artifact host option source, so the timeslot offers its windows', async () => {
    const backing = new MemoryOfflineStore();

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal="user:ana"
        locale="en"
      />,
    );

    const offered = bookedWindow();
    expect(offered.labelKey).toBe('');
    const formatted =
      offered.value === null ? '' : (hostCopy('en').display(offered.value, 'timeslot') ?? '');
    expect(formatted).toBe('2 September 2026, 9:00 AM–11:00 AM UTC');
    expect(await screen.findByText(formatted)).toBeDefined();
    expect(screen.queryByText(/no option loader is registered for source/u)).toBeNull();
  });

  it('keeps the open session and its answers when the host locale changes', async () => {
    const backing = new MemoryOfflineStore();
    let opens = 0;
    let draftReads = 0;
    const openStore = async (): Promise<ReturnType<typeof closableStore>> => {
      opens += 1;
      return closableStore(backing, {
        readDraft: async (draftId) => {
          draftReads += 1;
          if (draftReads > 1) throw new Error('a later read would fail');
          return backing.readDraft(draftId);
        },
      });
    };

    const view = render(<CacheScreen openStore={openStore} principal="user:ana" locale="en" />);
    const customer = await screen.findByDisplayValue('Ada');
    fireEvent.change(customer, { target: { value: 'Grace Hopper' } });

    view.rerender(<CacheScreen openStore={openStore} principal="user:ana" locale="es" />);

    expect(await screen.findByDisplayValue('Grace Hopper')).toBeDefined();
    expect(screen.queryByTestId('cache-failure:draft-read')).toBeNull();
    expect(opens).toBe(1);
    expect(draftReads).toBe(1);
  });

  it('loads the host option sources the host supplies rather than the device defaults', async () => {
    const backing = new MemoryOfflineStore();
    const requested: string[] = [];
    const hostSource: OptionLoader = async (request) => {
      requested.push(String(request.dependsOn['f_start_date']));
      return {
        items: [{ value: bookedWindow().value, labelKey: 'Morning callout' }],
        nextCursor: null,
      };
    };

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal="user:ana"
        locale="en"
        optionSources={{ s_availability: hostSource }}
      />,
    );

    expect(await screen.findByText('Morning callout')).toBeDefined();
    expect(requested).toEqual(['2026-09-01']);
  });
});

describe('the cached screen reports store and handle failures', () => {
  it('keeps submit unavailable while a replacement store is opening', async () => {
    const first = new MemoryOfflineStore();
    const replacement = new MemoryOfflineStore();
    let firstCloses = 0;
    let openReplacement: ((store: ReturnType<typeof closableStore>) => void) | undefined;
    const replacementOpened = new Promise<ReturnType<typeof closableStore>>((resolve) => {
      openReplacement = resolve;
    });
    const view = render(
      <CacheScreen
        openStore={async () =>
          closableStore(first, {
            close: async () => {
              firstCloses += 1;
            },
          })
        }
        principal="user:ana"
        locale="en"
      />,
    );
    const submit = await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() });
    fireEvent.change(await screen.findByDisplayValue('Ada'), {
      target: { value: 'Grace Hopper' },
    });

    view.rerender(
      <CacheScreen openStore={() => replacementOpened} principal="user:ana" locale="en" />,
    );

    // The working handle stays open while its replacement opens: a replacement that never
    // arrives must leave the answers with a store behind them. Submit stays unavailable, because
    // a write would land in the store being replaced.
    expect(firstCloses).toBe(0);
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(submit);

    openReplacement?.(closableStore(replacement));
    await waitFor(() => {
      expect(submit.getAttribute('aria-disabled')).not.toBe('true');
    });
    // The replacement has everything it needs, so the handle it superseded is released once.
    expect(firstCloses).toBe(1);
    expect(screen.getByDisplayValue('Grace Hopper')).toBeDefined();
    await pressEnabled(submit);
    await screen.findByTestId(/^cache-status:/u);
    expect(await first.readSubmissions()).toHaveLength(0);
    expect(await replacement.readSubmissions()).toHaveLength(1);
  });

  it('keeps live answers when the replacement store cannot read a saved draft', async () => {
    const first = new MemoryOfflineStore();
    const replacement = new MemoryOfflineStore();
    const openFirst = async (): Promise<ReturnType<typeof closableStore>> => closableStore(first);
    const openReplacement = async (): Promise<ReturnType<typeof closableStore>> =>
      closableStore(replacement, {
        readDraft: async () => {
          throw new Error('SQLITE_IOERR: the replacement cannot answer');
        },
      });
    const view = render(<CacheScreen openStore={openFirst} principal="user:ana" locale="en" />);
    fireEvent.change(await screen.findByDisplayValue('Ada'), {
      target: { value: 'Grace Hopper' },
    });

    view.rerender(<CacheScreen openStore={openReplacement} principal="user:ana" locale="en" />);

    // The live provider already holds the record being edited. A replacement handle does not need
    // to answer the startup draft question, and failing that read must not throw those edits away.
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: hostCopy('en').cacheSubmit() })
          .getAttribute('aria-disabled'),
      ).not.toBe('true');
    });
    expect(screen.getByDisplayValue('Grace Hopper')).toBeDefined();
    await pressEnabled(screen.getByRole('button', { name: hostCopy('en').cacheSubmit() }));
    await screen.findByTestId(/^cache-status:/u);
    const submissions = await replacement.readSubmissions();
    expect(submissions[0]?.submission.payload['f_customer_name']).toBe('Grace Hopper');
  });

  it('keeps live answers visible when the replacement store cannot open, and reopens in place', async () => {
    const first = new MemoryOfflineStore();
    const replacement = new MemoryOfflineStore();
    const copy = hostCopy('en');
    const diagnostics: CacheDiagnostic[] = [];
    let replacementOpens = 0;
    const openFirst = async (): Promise<ReturnType<typeof closableStore>> => closableStore(first);
    const openReplacement = async (): Promise<ReturnType<typeof closableStore>> => {
      replacementOpens += 1;
      // The first attempt is a store that cannot be opened at all; the retry finds one.
      if (replacementOpens === 1) throw new Error('SQLITE_BUSY: the replacement cannot open');
      return closableStore(replacement);
    };
    const view = render(
      <CacheScreen
        openStore={openFirst}
        principal="user:ana"
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );
    fireEvent.change(await screen.findByDisplayValue('Ada'), {
      target: { value: 'Grace Hopper' },
    });

    view.rerender(
      <CacheScreen
        openStore={openReplacement}
        principal="user:ana"
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    // The replacement failed, so the reader is told in place: the mounted provider still holds
    // every edit, and the failure is a sentence over the form rather than a reason to unmount it.
    const notice = await screen.findByTestId('cache-replacement-failure');
    expect(notice.textContent).toContain(copy.cacheReopenFailed());
    expect(notice.textContent).not.toContain('SQLITE_BUSY');
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('open-failed');
    expect(screen.getByDisplayValue('Grace Hopper')).toBeDefined();

    // The retry runs against the same mounted form, so the answers survive it and the store that
    // does open is the one the next submit writes to.
    fireEvent.click(screen.getByRole('button', { name: copy.cacheRetry() }));
    const submit = screen.getByRole('button', { name: copy.cacheSubmit() });
    await waitFor(() => {
      expect(screen.queryByTestId('cache-replacement-failure')).toBeNull();
      expect(submit.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(screen.getByDisplayValue('Grace Hopper')).toBeDefined();
    await pressEnabled(submit);
    await screen.findByTestId(/^cache-status:/u);
    const submissions = await replacement.readSubmissions();
    expect(submissions[0]?.submission.payload['f_customer_name']).toBe('Grace Hopper');
  });

  it('keeps live answers when a replacement store refuses the copy, and states its reason', async () => {
    const first = new MemoryOfflineStore();
    const replacement = new MemoryOfflineStore();
    const copy = hostCopy('en');
    const refusal = {
      kind: 'refused',
      reason: 'dataset_conflict',
      tables: [
        {
          tableId: 't_schedule',
          tableVersion: 1,
          expected: 'a'.repeat(64),
          actual: 'b'.repeat(64),
        },
      ],
    } as const satisfies PublishRefusal;
    const openFirst = async (): Promise<ReturnType<typeof closableStore>> => closableStore(first);
    const openReplacement = async (): Promise<ReturnType<typeof closableStore>> =>
      closableStore(replacement, { publish: async () => refusal });
    const view = render(<CacheScreen openStore={openFirst} principal="user:ana" locale="en" />);
    fireEvent.change(await screen.findByDisplayValue('Ada'), {
      target: { value: 'Grace Hopper' },
    });

    view.rerender(<CacheScreen openStore={openReplacement} principal="user:ana" locale="en" />);

    // A store that answers instead of failing is the same loss if the screen unmounts the form,
    // and the reason it gives is the detail the reader gets: the headline says the store could not
    // be reopened, and the refusal sentence says what to do about it.
    const notice = await screen.findByTestId('cache-replacement-failure');
    expect(notice.textContent).toContain(copy.cacheReopenFailed());
    expect(notice.textContent).toContain(copy.cachePublishRefusal(refusal));
    expect(notice.textContent).not.toContain('dataset_conflict');
    expect(screen.getByDisplayValue('Grace Hopper')).toBeDefined();
  });

  it('does not close the live handle when returning it for a replacement fails', async () => {
    const backing = new MemoryOfflineStore();
    const copy = hostCopy('en');
    let closed = false;
    let failPublish = false;
    const shared = closableStore(backing, {
      publish: async (request) => {
        if (closed) throw new Error('the live handle was closed');
        if (failPublish) throw new Error('SQLITE_BUSY: the replacement cannot publish');
        return backing.publish(request);
      },
      close: async () => {
        closed = true;
      },
    });
    const openFirst = async (): Promise<ReturnType<typeof closableStore>> => shared;
    const openReplacement = async (): Promise<ReturnType<typeof closableStore>> => shared;
    const view = render(<CacheScreen openStore={openFirst} principal="user:ana" locale="en" />);
    fireEvent.change(await screen.findByDisplayValue('Ada'), {
      target: { value: 'Grace Hopper' },
    });

    failPublish = true;
    view.rerender(<CacheScreen openStore={openReplacement} principal="user:ana" locale="en" />);

    expect(await screen.findByTestId('cache-replacement-failure')).toBeDefined();
    expect(screen.getByDisplayValue('Grace Hopper')).toBeDefined();
    expect(closed).toBe(false);

    failPublish = false;
    fireEvent.click(screen.getByRole('button', { name: copy.cacheRetry() }));
    await waitFor(() => {
      expect(screen.queryByTestId('cache-replacement-failure')).toBeNull();
    });
    expect(screen.getByDisplayValue('Grace Hopper')).toBeDefined();
  });

  it('releases a shared live handle once when unmount cancels its replacement', async () => {
    const backing = new MemoryOfflineStore();
    const publishStarted = Promise.withResolvers<void>();
    const finishPublish = Promise.withResolvers<void>();
    let replacement = false;
    let closes = 0;
    const shared = closableStore(backing, {
      publish: async (request) => {
        if (replacement) {
          publishStarted.resolve();
          await finishPublish.promise;
        }
        return backing.publish(request);
      },
      close: async () => {
        closes += 1;
      },
    });
    const openFirst = async (): Promise<ReturnType<typeof closableStore>> => shared;
    const openReplacement = async (): Promise<ReturnType<typeof closableStore>> => shared;
    const view = render(<CacheScreen openStore={openFirst} principal="user:ana" locale="en" />);
    await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() });

    replacement = true;
    view.rerender(<CacheScreen openStore={openReplacement} principal="user:ana" locale="en" />);
    await publishStarted.promise;
    view.unmount();
    expect(closes).toBe(1);

    await act(async () => {
      finishPublish.resolve();
      await finishPublish.promise;
    });
    expect(closes).toBe(1);
  });

  it('detaches an in-flight submit when its store is replaced', async () => {
    const first = new MemoryOfflineStore();
    const replacement = new MemoryOfflineStore();
    const answer = Promise.withResolvers<'queued'>();
    const openFirst = async (): Promise<ReturnType<typeof closableStore>> =>
      closableStore(first, {
        enqueue: async (submission) => {
          await first.enqueue(submission);
          return answer.promise;
        },
      });
    const openReplacement = async (): Promise<ReturnType<typeof closableStore>> =>
      closableStore(replacement);
    const view = render(<CacheScreen openStore={openFirst} principal="user:ana" locale="en" />);
    const submit = await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() });
    fireEvent.click(submit);
    await waitFor(async () => {
      expect(await first.readSubmissions()).toHaveLength(1);
    });

    view.rerender(<CacheScreen openStore={openReplacement} principal="user:ana" locale="en" />);

    // The old operation still owns its own store, but it must not lock or paint the replacement.
    await waitFor(() => {
      expect(submit.getAttribute('aria-disabled')).not.toBe('true');
    });
    await act(async () => {
      answer.resolve('queued');
      await answer.promise;
    });
    expect(screen.queryByTestId(/^cache-status:/u)).toBeNull();

    fireEvent.click(submit);
    await screen.findByTestId(/^cache-status:/u);
    expect(await first.readSubmissions()).toHaveLength(1);
    expect(await replacement.readSubmissions()).toHaveLength(1);
  });

  it('reports a handle whose close rejects', async () => {
    const backing = new MemoryOfflineStore();
    const diagnostics: CacheDiagnostic[] = [];
    const view = render(
      <CacheScreen
        openStore={async () =>
          closableStore(backing, {
            close: async () => {
              throw new Error('close failed');
            },
          })
        }
        principal="user:ana"
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );
    await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() });

    view.unmount();

    await waitFor(() => {
      expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('close-failed');
    });
  });

  it('offers a retry and closes the handle it opened when the artifact cannot be read', async () => {
    const backing = new MemoryOfflineStore();
    let opens = 0;
    let closes = 0;

    render(
      <CacheScreen
        openStore={async () => {
          opens += 1;
          return closableStore(backing, {
            readArtifact: async () => {
              throw new Error('SQLITE_CORRUPT: the artifact row is unreadable');
            },
            close: async () => {
              closes += 1;
            },
          });
        }}
        principal="user:ana"
        locale="en"
      />,
    );

    const alert = await screen.findByTestId('cache-failure');
    expect(alert.textContent).toContain(hostCopy('en').cacheOpenFailedDetail());
    expect(alert.textContent).not.toContain('SQLITE_CORRUPT');
    expect(opens).toBe(1);
    expect(closes).toBe(1);
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheSubmit() })).toBeNull();
    expect(screen.getByRole('button', { name: hostCopy('en').cacheRetry() })).toBeDefined();
  });

  it('reports the open failure to its host without putting the cause on screen', async () => {
    const backing = new MemoryOfflineStore();
    const causes: unknown[] = [];

    render(
      <CacheScreen
        openStore={async () =>
          closableStore(backing, {
            publish: async () => {
              throw new Error('SQLITE_FULL: database or disk is full');
            },
          })
        }
        principal="user:ana"
        locale="en"
        onDiagnostic={(diagnostic) => {
          causes.push(diagnostic.cause);
        }}
      />,
    );

    const alert = await screen.findByTestId('cache-failure');
    expect(alert.textContent).not.toContain('SQLITE_FULL');
    expect(causes).toHaveLength(1);
    expect(causes[0]).toBeInstanceOf(Error);
  });
});

describe('the cached screen answers a copy the offline gate refuses', () => {
  it('names the retry action for a missing table, and the retry opens the form', async () => {
    const backing = new MemoryOfflineStore();
    let attempts = 0;

    render(
      <CacheScreen
        openStore={async () => {
          attempts += 1;
          return attempts === 1
            ? closableStore(backing, { readDatasets: async () => [] })
            : closableStore(backing);
        }}
        principal="user:ana"
        locale="en"
      />,
    );

    const alert = await screen.findByTestId('cache-refusal:table_missing');
    expect(alert.textContent).toContain(hostCopy('en').cacheOffline());
    expect(alert.textContent).not.toContain('table_missing');

    // The refused copy is still on the device, so the way forward is another open, not a new
    // record: the second attempt finds the table it was missing.
    fireEvent.click(screen.getByRole('button', { name: hostCopy('en').cacheRetry() }));
    expect(await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() })).toBeDefined();
    expect(attempts).toBe(2);
  });
});

describe('the cached screen locale attribution and host-first chrome across all branches', () => {
  it('attributes the loading branch in Arabic RTL while the store is opening', () => {
    const neverResolves = new Promise<ReturnType<typeof closableStore>>(() => undefined);
    const { container, unmount } = render(
      <CacheScreen openStore={() => neverResolves} principal="user:ana" locale="ar" />,
    );

    const rtl = container.querySelector('[lang="ar"][dir="rtl"]');
    if (!(rtl instanceof HTMLElement)) throw new Error('expected RTL wrapper on loading branch');
    expect(rtl.style.direction).toBe('rtl');
    expect(rtl.textContent).toContain(hostCopy('ar').cacheLoading());
    unmount();
  });

  it('keeps Arabic host-first failure copy and RTL attribution when an English-only artifact fails admission', async () => {
    const backing = new MemoryOfflineStore();
    const { container } = render(
      <CacheScreen
        openStore={async () => closableStore(backing, { readDatasets: async () => [] })}
        principal="user:ana"
        locale="ar_EG"
      />,
    );

    const alert = await screen.findByTestId('cache-refusal:table_missing');
    const rtl = container.querySelector('[lang="ar-EG"][dir="rtl"]');
    if (!(rtl instanceof HTMLElement)) throw new Error('expected RTL wrapper on failure branch');
    expect(rtl.style.direction).toBe('rtl');
    expect(alert.textContent).toContain(hostCopy('ar').cacheOffline());
    expect(screen.getByRole('button', { name: hostCopy('ar').cacheRetry() })).toBeDefined();
  });

  it('attributes the draft-choice branch in Arabic RTL before the form mounts', async () => {
    const backing = new MemoryOfflineStore();
    const artifact = schedulingArtifact();
    await backing.saveDraft({
      draftId: draftIdOf(artifact.schemaId, 'user:ana'),
      schemaId: artifact.schemaId,
      schemaVersion: artifact.schemaVersion,
      values: { f_customer_name: 'Nadia' },
      rowKeys: {},
      updatedAt: '2026-09-02T09:30:00.000Z',
    });

    const { container } = render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal="user:ana"
        locale="ar"
      />,
    );

    expect(
      await screen.findByRole('button', { name: hostCopy('ar').cacheDraftResume() }),
    ).toBeDefined();
    const rtl = container.querySelector('[lang="ar"][dir="rtl"]');
    if (!(rtl instanceof HTMLElement)) throw new Error('expected RTL wrapper on draft branch');
    expect(rtl.style.direction).toBe('rtl');
    expect(rtl.textContent).toContain(hostCopy('ar').cacheDraftTitle());
  });

  it('separates Arabic host chrome from English-only artifact content when ready', async () => {
    const backing = new MemoryOfflineStore();
    const { container } = render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal="user:ana"
        locale="ar"
      />,
    );

    expect(await screen.findByRole('button', { name: hostCopy('ar').cacheSubmit() })).toBeDefined();
    const hostChromeRoot = container.querySelector('[lang="ar"][dir="rtl"]');
    if (!(hostChromeRoot instanceof HTMLElement)) {
      throw new Error('expected RTL wrapper for Arabic host chrome');
    }
    expect(hostChromeRoot.style.direction).toBe('rtl');

    // The scheduling artifact only declares English messages, so RenderedForm resolves to `en` LTR
    // instead of voicing English field labels with an Arabic speech engine.
    const formControl = screen.getByTestId('control:f_customer_name:');
    const artifactFrame = formControl.closest('[lang][dir]');
    if (!(artifactFrame instanceof HTMLElement)) {
      throw new Error('expected resolved locale frame around RenderedForm');
    }
    expect(artifactFrame.getAttribute('lang')).toBe('en');
    expect(artifactFrame.getAttribute('dir')).toBe('ltr');
    expect(artifactFrame.style.direction).toBe('ltr');
  });
});

/** The window the committed record books, as the device offers it, with its own label. */
function bookedWindow(): { readonly value: WireValue; readonly labelKey: string } {
  const item = availabilityItems('2026-09-01', '2026-09-05')[3];
  if (item === undefined) throw new Error('the device offers no window for 2026-09-02');
  return { value: item.value, labelKey: item.labelKey };
}

/** Every fact the provider mounts with, from a record input the test states directly. */
function vectorWithInput(input: Partial<EvaluationInput>): VectorDocument {
  return { input: { values: {}, ...input }, env: {}, expectedReport: {} };
}

/** The committed scheduling artifact, read the way both mounts read it. */
function schedulingArtifact(): CompiledSchema {
  const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
  if (source === undefined) throw new Error('no scheduling fixture is bundled');
  return readArtifact(source.artifact, 'scheduling/artifact.json');
}

describe('the provider configuration both mounts share', () => {
  const copy = hostCopy('en');

  it('states the device option loaders when the host supplies none', () => {
    const props = sharedFormProps({
      artifact: schedulingArtifact(),
      vector: vectorWithInput({}),
      copy,
    });
    expect(props.optionSources).toBe(DEVICE_OPTION_SOURCES);
  });

  it("carries the record's redaction list and context through to the provider", () => {
    const props = sharedFormProps({
      artifact: schedulingArtifact(),
      vector: vectorWithInput({
        redacted: [{ fieldId: 'f_customer_name' }],
        context: { role: 'CREW' },
      }),
      copy,
    });
    expect(props.redacted).toEqual([{ fieldId: 'f_customer_name' }]);
    expect(props.context).toEqual({ role: 'CREW' });
  });

  it("states the record's overlay instead of a flattened access list when it carries one", () => {
    const overlay = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };
    const props = sharedFormProps({
      artifact: schedulingArtifact(),
      vector: vectorWithInput({ overlay }),
      copy,
    });
    expect(props).toMatchObject({ overlay });
    expect(props).not.toHaveProperty('access');
  });

  it('grants every declared field where the record states no access answer', () => {
    const artifact = schedulingArtifact();
    const props = sharedFormProps({ artifact, vector: vectorWithInput({}), copy });
    expect(props).toMatchObject({
      access: artifact.fields.map((field) => ({ fieldId: field.fieldId, access: 'read_write' })),
    });
    expect(props).not.toHaveProperty('overlay');
  });
});
