import { createCancellationPort } from '@azx-pbc/axiom-runtime';
import type { CancellationSignal } from '@azx-pbc/axiom-runtime';
import type { OptionRequest } from '@azx-pbc/axiom-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import { servedOptionLoader } from '../served';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function request(
  signal: OptionRequest['signal'],
  overrides: Partial<OptionRequest> = {},
): OptionRequest {
  return {
    sourceId: 's_availability',
    fieldId: 'f_slot',
    dependsOn: {},
    context: {},
    query: '',
    cursor: null,
    pageSize: 50,
    signal,
    ...overrides,
  };
}

/** The fixture whose host domain this boundary serves. */
function schedulingSource(): (typeof FIXTURES)[number] {
  const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
  if (source === undefined) throw new Error('the scheduling fixture is missing');
  return source;
}

function loader(): ReturnType<typeof servedOptionLoader> {
  return servedOptionLoader(
    's_availability',
    readArtifact(schedulingSource().artifact, 'scheduling'),
  );
}

/** The window the scheduling record starts with, as the source carries it on the wire. */
function heldSlot(): unknown {
  return readVector(schedulingSource().vector, 'scheduling').input.values['f_slot'];
}

/** A request signal that counts the release the loader performs when the request settles. */
function trackedSignal(): {
  readonly signal: CancellationSignal;
  readonly releaseCount: () => number;
} {
  const base = createCancellationPort().begin();
  let releases = 0;
  return {
    signal: {
      get aborted(): boolean {
        return base.aborted;
      },
      onAbort(listener: () => void): () => void {
        const release = base.onAbort(listener);
        return () => {
          releases += 1;
          release();
        };
      },
      abort: () => {
        base.abort();
      },
    },
    releaseCount: () => releases,
  };
}

/** The URL the loader asked for, from a stubbed fetch that answered `body`. */
function fetching(body: unknown): { readonly urls: readonly string[] } {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation((input) => {
      urls.push(typeof input === 'string' ? input : String(input));
      return Promise.resolve(new Response(JSON.stringify(body)));
    }),
  );
  return { urls };
}

describe('the served option boundary', () => {
  it('reads an option value against the requesting field declaration', async () => {
    const slot = heldSlot();
    fetching({ items: [{ labelKey: '', value: slot }], nextCursor: null });

    const page = await loader()(request(createCancellationPort().begin()));
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.value).toEqual(slot);
  });

  it('asks for the page the request names and answers with the page it was sent', async () => {
    const slot = heldSlot();
    const { urls } = fetching({
      items: [{ labelKey: '', value: slot }],
      nextCursor: 'page-3',
    });

    const page = await loader()(request(createCancellationPort().begin(), { cursor: 'page-2' }));

    expect(urls[0]).toContain('cursor=page-2');
    // A transport that answered `null` here would end a paginated domain at its first page.
    expect(page.nextCursor).toBe('page-3');
  });

  it('asks for no cursor on the first page and ends the domain when the source states none', async () => {
    const slot = heldSlot();
    const { urls } = fetching({ items: [{ labelKey: '', value: slot }], nextCursor: null });

    const page = await loader()(request(createCancellationPort().begin()));

    expect(urls[0]).not.toContain('cursor=');
    expect(page.nextCursor).toBeNull();
  });

  it('keeps the availability answer the source stated for a window it will not book', async () => {
    const slot = heldSlot();
    fetching({
      items: [
        {
          labelKey: '',
          value: slot,
          available: false,
          unavailableMessageKey: 'slot.taken',
          unavailableParams: { who: 'another visit' },
        },
      ],
      nextCursor: null,
    });

    const page = await loader()(request(createCancellationPort().begin()));

    expect(page.items[0]).toMatchObject({
      available: false,
      unavailableMessageKey: 'slot.taken',
      unavailableParams: { who: 'another visit' },
    });
  });

  it('releases its abort listener once the option page has settled', async () => {
    const slot = heldSlot();
    fetching({ items: [{ labelKey: '', value: slot }], nextCursor: null });
    const { signal, releaseCount } = trackedSignal();

    await loader()(request(signal));

    expect(releaseCount()).toBe(1);
  });

  it('releases an unread response body when the option source answers an HTTP error', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{}'));
      },
      cancel() {
        cancelled = true;
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status: 503 }))),
    );

    await expect(loader()(request(createCancellationPort().begin()))).rejects.toThrow('503');
    expect(cancelled).toBe(true);
  });

  it('aborts a stalled option source at the request deadline and releases its listener', async () => {
    const { signal, releaseCount } = trackedSignal();
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((_input, init) => {
        requestSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          if (requestSignal === undefined) return;
          if (requestSignal.aborted) {
            reject(new DOMException('the request was aborted', 'AbortError'));
            return;
          }
          requestSignal.addEventListener(
            'abort',
            () => reject(new DOMException('the request was aborted', 'AbortError')),
            { once: true },
          );
        });
      }),
    );
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

    await expect(loader()(request(signal))).rejects.toThrow(/aborted/u);
    expect(requestSignal).toBeInstanceOf(AbortSignal);
    expect(requestSignal?.aborted).toBe(true);
    expect(releaseCount()).toBe(1);
  });

  it('keeps response-body consumption cancellable after the headers arrive', async () => {
    const cancellation = createCancellationPort();
    const signal = cancellation.begin();
    const reading = Promise.withResolvers<void>();
    let responseController: ReadableStreamDefaultController<Uint8Array> | undefined;
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((_input, init) => {
        requestSignal = init?.signal ?? undefined;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            responseController = controller;
            requestSignal?.addEventListener('abort', () => {
              controller.error(new DOMException('the response was aborted', 'AbortError'));
            });
          },
          pull() {
            reading.resolve();
          },
        });
        return Promise.resolve(new Response(body));
      }),
    );

    const pending = loader()(request(signal));
    await reading.promise;
    signal.abort();
    const aborted = requestSignal?.aborted === true;
    if (!aborted) {
      // Let the broken path settle without turning the assertion into a timeout.
      responseController?.error(new DOMException('the test ended the response', 'AbortError'));
    }
    await expect(pending).rejects.toThrow(/aborted/u);
    expect(aborted).toBe(true);
  });

  it('refuses a malformed option instead of casting it to the wire contract', async () => {
    fetching({ items: [{ labelKey: '', value: { localDate: 20260901 } }], nextCursor: null });

    await expect(loader()(request(createCancellationPort().begin()))).rejects.toThrow(
      /\$\.items\[0\]\.value/,
    );
  });

  it('refuses a page that omits its next cursor instead of truncating the domain', async () => {
    const slot = heldSlot();
    fetching({ items: [{ labelKey: '', value: slot }] });

    await expect(loader()(request(createCancellationPort().begin()))).rejects.toThrow(
      /invalid cursor/,
    );
  });

  it('refuses an availability answer that is not the flag the contract states', async () => {
    const slot = heldSlot();
    fetching({
      items: [{ labelKey: '', value: slot, available: 'no' }],
      nextCursor: null,
    });

    await expect(loader()(request(createCancellationPort().begin()))).rejects.toThrow(
      /availability answer/,
    );
  });

  it('refuses message arguments that are not wire values', async () => {
    const slot = heldSlot();
    fetching({
      items: [
        {
          labelKey: '',
          value: slot,
          available: false,
          unavailableMessageKey: 'slot.taken',
          unavailableParams: { who: 1.5 },
        },
      ],
      nextCursor: null,
    });

    await expect(loader()(request(createCancellationPort().begin()))).rejects.toThrow(
      /something that is not a wire value/,
    );
  });
});
