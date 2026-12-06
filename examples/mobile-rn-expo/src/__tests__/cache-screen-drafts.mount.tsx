import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import { hostCopy } from '@azx-pbc/axiom-native';
import { FIXTURES } from '../artifacts';
import { DEMO_HOST_ACTIONS } from '../demo-host';
import CacheScreen from '../offline/CacheScreen';
import type { CacheDiagnostic } from '../offline/CacheScreen';
import { draftIdOf } from '../offline/drafts';
import { UnreadableDraftError } from '../offline/store';
import { readArtifact, readVector } from '../schema';
import { closableStore } from './closable-store';

/**
 * The saved answers the cached screen offers, from the device's store through to the form.
 *
 * The screen asks before it mounts the provider, so resuming never discards what the person
 * already typed; it opens a fresh record only once the store has answered that the saved one is
 * gone; it stops with a retry when the store cannot say whether a draft exists; and it reports a
 * draft it had to pass over. Every one of those is the difference between a device that keeps a
 * person's work and one that quietly replaces it.
 */

afterEach(() => {
  cleanup();
});

const PRINCIPAL = 'user:ana';

/** The committed scheduling fixture, as the screen itself reads it. */
function scheduling(): {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly values: Readonly<Record<string, unknown>>;
} {
  const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
  if (source === undefined) throw new Error('no scheduling fixture is bundled');
  const artifact = readArtifact(source.artifact, 'scheduling/artifact.json');
  const vector = readVector(source.vector, 'scheduling/vector.json');
  return {
    schemaId: artifact.schemaId,
    schemaVersion: artifact.schemaVersion,
    values: vector.input.values,
  };
}

/** The record the scheduling vector opens with, with one answer changed. */
function valuesWithCustomer(customerName: string): Readonly<Record<string, unknown>> {
  return { ...scheduling().values, f_customer_name: customerName };
}

/** One saved draft, filed where the screen will look for it. */
async function saveDraft(
  store: MemoryOfflineStore,
  options: {
    readonly principal?: string;
    readonly values?: Readonly<Record<string, unknown>>;
    readonly rowKeys?: Readonly<Record<string, readonly (string | number)[]>>;
    readonly schemaVersion?: number;
  } = {},
): Promise<string> {
  const fixture = scheduling();
  const draftId = draftIdOf(fixture.schemaId, options.principal ?? PRINCIPAL);
  await store.saveDraft({
    draftId,
    schemaId: fixture.schemaId,
    schemaVersion: options.schemaVersion ?? fixture.schemaVersion,
    values: options.values ?? valuesWithCustomer('Grace Hopper'),
    rowKeys: options.rowKeys ?? {},
    updatedAt: '2026-09-02T09:30:00.000Z',
  });
  return draftId;
}

describe('the cached screen offers saved answers', () => {
  it('resumes the saved answers when the reader chooses them', async () => {
    const backing = new MemoryOfflineStore();
    await saveDraft(backing);

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal={PRINCIPAL}
        locale="en"
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: hostCopy('en').cacheDraftResume() }));

    expect(await screen.findByDisplayValue('Grace Hopper')).toBeDefined();
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheDraftResume() })).toBeNull();
  });

  it('opens the record the artifact starts from when nothing was saved', async () => {
    const backing = new MemoryOfflineStore();

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal={PRINCIPAL}
        locale="en"
      />,
    );

    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheDraftResume() })).toBeNull();
  });
});

describe('the cached screen discards saved answers', () => {
  it('opens a fresh record once the store confirms the draft is gone', async () => {
    const backing = new MemoryOfflineStore();
    const draftId = await saveDraft(backing);

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal={PRINCIPAL}
        locale="en"
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: hostCopy('en').cacheDraftDiscard() }),
    );

    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(await backing.readDraft(draftId)).toBeUndefined();
    expect(document.querySelector('[data-testid="cache-draft-discard-failure"]')).toBeNull();
  });

  it('keeps the choice and says so when the store removed nothing', async () => {
    const backing = new MemoryOfflineStore();
    const draftId = await saveDraft(backing);
    const diagnostics: CacheDiagnostic[] = [];

    render(
      <CacheScreen
        openStore={async () => closableStore(backing, { deleteDraft: async () => false })}
        principal={PRINCIPAL}
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    const discard = await screen.findByRole('button', {
      name: hostCopy('en').cacheDraftDiscard(),
    });
    fireEvent.click(discard);

    const alert = await screen.findByTestId('cache-draft-discard-failure');
    expect(alert.textContent).toBe(hostCopy('en').cacheDraftDiscardFailed());
    // The saved answers are still there and still offered, so the next submit cannot replace them.
    expect(
      screen.queryByRole('button', { name: hostCopy('en').cacheDraftResume() }),
    ).not.toBeNull();
    expect(await backing.readDraft(draftId)).toBeDefined();
    expect(discard.getAttribute('aria-disabled')).not.toBe('true');
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('draft-discard-failed');
  });

  it('does not resume a record while its discard is still pending', async () => {
    const backing = new MemoryOfflineStore();
    await saveDraft(backing);
    let releaseDelete: (() => void) | undefined;
    const deleteReleased = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });

    render(
      <CacheScreen
        openStore={async () =>
          closableStore(backing, {
            deleteDraft: async (draftId) => {
              await deleteReleased;
              return backing.deleteDraft(draftId);
            },
          })
        }
        principal={PRINCIPAL}
        locale="en"
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: hostCopy('en').cacheDraftDiscard() }),
    );
    const resume = screen.getByRole('button', { name: hostCopy('en').cacheDraftResume() });
    expect(resume.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(resume);
    expect(screen.queryByDisplayValue('Grace Hopper')).toBeNull();

    releaseDelete?.();
    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByDisplayValue('Grace Hopper')).toBeNull();
  });

  it("keeps a replacement store's draft choice independent of an old discard", async () => {
    const first = new MemoryOfflineStore();
    const replacement = new MemoryOfflineStore();
    await saveDraft(first);
    await saveDraft(replacement, { values: valuesWithCustomer('Replacement reader') });
    const deletion = Promise.withResolvers<boolean>();
    const openFirst = async (): Promise<ReturnType<typeof closableStore>> =>
      closableStore(first, { deleteDraft: async () => deletion.promise });
    const openReplacement = async (): Promise<ReturnType<typeof closableStore>> =>
      closableStore(replacement);
    const view = render(<CacheScreen openStore={openFirst} principal={PRINCIPAL} locale="en" />);
    fireEvent.click(
      await screen.findByRole('button', { name: hostCopy('en').cacheDraftDiscard() }),
    );

    view.rerender(<CacheScreen openStore={openReplacement} principal={PRINCIPAL} locale="en" />);

    const resume = await screen.findByRole('button', {
      name: hostCopy('en').cacheDraftResume(),
    });
    await waitFor(() => {
      expect(resume.getAttribute('aria-disabled')).not.toBe('true');
    });
    await act(async () => {
      deletion.resolve(true);
      await deletion.promise;
    });
    // The old store answered its own deletion. That answer cannot discard the choice now painted
    // over the replacement handle.
    expect(screen.getByRole('button', { name: hostCopy('en').cacheDraftResume() })).toBeDefined();
    expect(screen.queryByDisplayValue('Ada')).toBeNull();
  });

  it('keeps the choice and hides the store error when the delete rejects', async () => {
    const backing = new MemoryOfflineStore();
    const draftId = await saveDraft(backing);
    const diagnostics: CacheDiagnostic[] = [];

    render(
      <CacheScreen
        openStore={async () =>
          closableStore(backing, {
            deleteDraft: async () => {
              throw new Error('SQLITE_IOERR: disk I/O error');
            },
          })
        }
        principal={PRINCIPAL}
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: hostCopy('en').cacheDraftDiscard() }),
    );

    const alert = await screen.findByTestId('cache-draft-discard-failure');
    expect(alert.textContent).toBe(hostCopy('en').cacheDraftDiscardFailed());
    expect(alert.textContent).not.toContain('SQLITE_IOERR');
    expect(await backing.readDraft(draftId)).toBeDefined();
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('draft-discard-failed');
  });
});

describe('the cached screen answers a draft it cannot use', () => {
  it('opens the artifact record when no saved value belongs to this form', async () => {
    const backing = new MemoryOfflineStore();
    await saveDraft(backing, { values: { f_unknown: 'not an answer this artifact declares' } });
    const diagnostics: CacheDiagnostic[] = [];

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal={PRINCIPAL}
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheDraftResume() })).toBeNull();
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('draft-discarded');
  });

  it('passes over the whole draft when any saved value is not declared', async () => {
    const backing = new MemoryOfflineStore();
    await saveDraft(backing, {
      values: { ...valuesWithCustomer('Grace Hopper'), f_unknown: 'not declared by this version' },
    });
    const diagnostics: CacheDiagnostic[] = [];

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal={PRINCIPAL}
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    // A same-version draft carrying an undeclared member is not a record this artifact can read.
    // Resuming only its recognised members would silently discard the rest of the saved record.
    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheDraftResume() })).toBeNull();
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('draft-discarded');
  });

  it('opens the artifact record and reports a draft recorded for another version', async () => {
    const backing = new MemoryOfflineStore();
    await saveDraft(backing, { schemaVersion: 99 });
    const diagnostics: CacheDiagnostic[] = [];

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal={PRINCIPAL}
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheDraftResume() })).toBeNull();
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('draft-discarded');
  });

  it('opens the artifact record when the stored draft is not one this build can read', async () => {
    const backing = new MemoryOfflineStore();
    const diagnostics: CacheDiagnostic[] = [];

    render(
      <CacheScreen
        openStore={async () =>
          closableStore(backing, {
            readDraft: async (draftId) => {
              throw new UnreadableDraftError(draftId);
            },
          })
        }
        principal={PRINCIPAL}
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    // A row that was read and cannot be resumed is work to pass over; only a store that could
    // not answer at all stops the screen.
    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByTestId('cache-failure:draft-read')).toBeNull();
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('draft-discarded');
  });

  it('offers a retry instead of an empty form when the store cannot read the draft', async () => {
    const backing = new MemoryOfflineStore();
    await saveDraft(backing);
    const diagnostics: CacheDiagnostic[] = [];
    let attempts = 0;

    render(
      <CacheScreen
        openStore={async () => {
          attempts += 1;
          if (attempts === 1) {
            return closableStore(backing, {
              readDraft: async () => {
                throw new Error('SQLITE_IOERR: disk I/O error');
              },
            });
          }
          return closableStore(backing);
        }}
        principal={PRINCIPAL}
        locale="en"
        onDiagnostic={(diagnostic) => {
          diagnostics.push(diagnostic);
        }}
      />,
    );

    const alert = await screen.findByTestId('cache-failure:draft-read');
    expect(alert.textContent).toContain(hostCopy('en').cacheDraftReadFailed());
    expect(alert.textContent).not.toContain('SQLITE_IOERR');
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheSubmit() })).toBeNull();
    expect(diagnostics.map((diagnostic) => diagnostic.event)).toContain('draft-read-failed');

    fireEvent.click(screen.getByRole('button', { name: hostCopy('en').cacheRetry() }));

    expect(
      await screen.findByRole('button', { name: hostCopy('en').cacheDraftResume() }),
    ).toBeDefined();
    expect(attempts).toBe(2);
  });
});

describe("the cached screen keeps one principal's answers to that principal", () => {
  it("neither offers nor overwrites another principal's saved answers", async () => {
    const backing = new MemoryOfflineStore();
    const anaDraft = await saveDraft(backing, { principal: 'user:ana' });

    const ana = render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal="user:ana"
        locale="en"
      />,
    );
    expect(
      await screen.findByRole('button', { name: hostCopy('en').cacheDraftResume() }),
    ).toBeDefined();
    ana.unmount();

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal="user:bo"
        locale="en"
      />,
    );
    // Nothing of Ana's is offered, and Bo's own submit files under his own key.
    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheDraftResume() })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() }));
    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
    });

    const saved = scheduling();
    expect((await backing.readDraft(anaDraft))?.values).toMatchObject({
      f_customer_name: 'Grace Hopper',
    });
    const boDraft = await backing.readDraft(draftIdOf(saved.schemaId, 'user:bo'));
    expect(boDraft?.values).toMatchObject({ f_customer_name: 'Ada' });
  });

  it("removes the previous principal's answers as soon as the principal changes", async () => {
    const backing = new MemoryOfflineStore();
    await saveDraft(backing, { principal: 'user:ana' });
    let opens = 0;
    let resolveSecondOpen: ((store: ReturnType<typeof closableStore>) => void) | undefined;
    const secondOpen = new Promise<ReturnType<typeof closableStore>>((resolve) => {
      resolveSecondOpen = resolve;
    });
    const openStore = (): Promise<ReturnType<typeof closableStore>> => {
      opens += 1;
      return opens === 1 ? Promise.resolve(closableStore(backing)) : secondOpen;
    };

    const view = render(<CacheScreen openStore={openStore} principal="user:ana" locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: hostCopy('en').cacheDraftResume() }));
    expect(await screen.findByDisplayValue('Grace Hopper')).toBeDefined();

    view.rerender(<CacheScreen openStore={openStore} principal="user:bo" locale="en" />);

    // The next principal's read is still pending. Ana's record must not remain visible or
    // submittable under Bo's authority during that transition.
    expect(screen.queryByDisplayValue('Grace Hopper')).toBeNull();
    expect(screen.queryByRole('button', { name: hostCopy('en').cacheSubmit() })).toBeNull();

    resolveSecondOpen?.(closableStore(backing));
    expect(await screen.findByDisplayValue('Ada')).toBeDefined();
    expect(screen.queryByDisplayValue('Grace Hopper')).toBeNull();
  });
});

describe('the cached screen files the rows the session holds', () => {
  it('preserves the surviving row and mints a fresh id after removal and attachment', async () => {
    const backing = new MemoryOfflineStore();
    const fixture = scheduling();
    const photo = fixture.values['f_photos'];
    if (!Array.isArray(photo) || photo.length !== 1) {
      throw new Error('the scheduling vector no longer holds one photo');
    }
    const draftId = await saveDraft(backing, {
      values: {
        ...fixture.values,
        f_photos: [...photo, { ...photo[0], id: 'm2', byteSize: 4096 }],
      },
      rowKeys: { f_photos: ['photo_a', 'photo_b'] },
    });

    render(
      <CacheScreen
        openStore={async () => closableStore(backing)}
        principal={PRINCIPAL}
        locale="en"
        actions={{
          ...DEMO_HOST_ACTIONS,
          captureMedia: async () => ({ ...photo[0], id: 'm3', byteSize: 6144 }),
        }}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: hostCopy('en').cacheDraftResume() }));
    // The first attachment is removed; the one behind it keeps the identity it resumed with, so
    // the next visit addresses the surviving row rather than a position in a shorter list.
    const firstPhotoLabel = hostCopy('en').display(photo[0], 'media_ref') ?? '';
    fireEvent.click(
      await screen.findByRole('button', { name: hostCopy('en').removeMedia(firstPhotoLabel) }),
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: `Site photos (${hostCopy('en').requiredMarker()}): ${hostCopy('en').attachMedia()}`,
      }),
    );
    expect(await screen.findByText('JPEG · 6.1 KB')).toBeDefined();
    fireEvent.click(await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() }));
    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
    });

    const keys = (await backing.readDraft(draftId))?.rowKeys['f_photos'];
    expect(keys).toHaveLength(2);
    expect(keys?.[0]).toBe('photo_b');
    expect(keys?.[1]).not.toBe('photo_a');
    expect(keys?.[1]).not.toBe('photo_b');
  });
});
