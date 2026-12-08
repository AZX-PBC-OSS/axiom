// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBindingAttempt } from '@azx-pbc/axiom-react';
import type { BindingAttempt } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * The ownership one binding's asynchronous work reads.
 *
 * A control can stay mounted while a `reset()` replaces the record it writes to, and it can go
 * away while a capture, a scan or a signature is still in flight. The hook is what tells a
 * completion whether the interaction it started still belongs to the session on screen; these
 * cases drive the three ways that answer becomes "no": a writer change, an unmount, and the
 * StrictMode replay that must re-arm rather than leave the guard off.
 */

interface AttemptRecorderProps {
  readonly writer: string;
  readonly retire: () => void;
  readonly onAttempt: (attempt: BindingAttempt) => void;
}

function AttemptRecorder({ writer, retire, onAttempt }: AttemptRecorderProps): ReactElement {
  onAttempt(useBindingAttempt(writer, retire));
  return <span />;
}

/** The most recent attempt the recorder held, which a case calls `begin`/`owns` on. */
function current(attempts: readonly BindingAttempt[]): BindingAttempt {
  const attempt = attempts.at(-1);
  if (attempt === undefined) throw new Error('the recorder never rendered');
  return attempt;
}

/** Starts one interaction inside a React act scope, and answers the epoch it owns. */
function begin(attempt: BindingAttempt, onAbort?: () => void): number {
  let epoch = 0;
  act(() => {
    epoch = attempt.begin(onAbort);
  });
  return epoch;
}

describe('an asynchronous interaction owns its answer', () => {
  it('retires the in-flight attempt when the binding writer changes', () => {
    const attempts: BindingAttempt[] = [];
    const retire = vi.fn<() => void>();
    const { rerender } = render(
      <AttemptRecorder
        writer="record-a"
        retire={retire}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    const first = begin(current(attempts));
    expect(current(attempts).owns(first)).toBe(true);

    // A reset replaced the record the control writes to: the answer the old record is still
    // waiting for must not land in the new one.
    rerender(
      <AttemptRecorder
        writer="record-b"
        retire={retire}
        onAttempt={(next) => attempts.push(next)}
      />,
    );
    expect(retire).toHaveBeenCalledTimes(1);
    expect(current(attempts).owns(first)).toBe(false);

    const second = begin(current(attempts));
    expect(current(attempts).owns(second)).toBe(true);
    expect(current(attempts).owns(first)).toBe(false);
  });

  it('retires the in-flight attempt when the control unmounts', () => {
    const attempts: BindingAttempt[] = [];
    const retire = vi.fn<() => void>();
    const mounted = render(
      <AttemptRecorder
        writer="record-a"
        retire={retire}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    const inFlight = begin(current(attempts));
    expect(current(attempts).owns(inFlight)).toBe(true);

    mounted.unmount();
    expect(current(attempts).owns(inFlight)).toBe(false);
  });

  it('re-arms the mount guard after StrictMode replays the effects', () => {
    const attempts: BindingAttempt[] = [];
    render(
      <StrictMode>
        <AttemptRecorder
          writer="record-a"
          retire={() => {}}
          onAttempt={(next) => attempts.push(next)}
        />
      </StrictMode>,
    );

    // A hook that only cleared the mount guard in cleanup, without setting it again in the
    // effect body, would leave every later answer unowned and silently drop every capture.
    const attempt = begin(current(attempts));
    expect(current(attempts).owns(attempt)).toBe(true);
  });

  it('gives each interaction its own epoch, so a superseded answer is never owned', () => {
    const attempts: BindingAttempt[] = [];
    render(
      <AttemptRecorder
        writer="record-a"
        retire={() => {}}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    const earlier = begin(current(attempts));
    const later = begin(current(attempts));

    expect(later).not.toBe(earlier);
    expect(current(attempts).owns(earlier)).toBe(false);
    expect(current(attempts).owns(later)).toBe(true);
  });
});

describe('an interaction cancels the host work it no longer needs', () => {
  it('aborts the previous interaction when a newer one begins', () => {
    const attempts: BindingAttempt[] = [];
    render(
      <AttemptRecorder
        writer="record-a"
        retire={() => {}}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    const firstAbort = vi.fn<() => void>();
    begin(current(attempts), firstAbort);
    const secondAbort = vi.fn<() => void>();
    begin(current(attempts), secondAbort);

    expect(firstAbort).toHaveBeenCalledTimes(1);
    expect(secondAbort).not.toHaveBeenCalled();
  });

  it('keeps a re-entrant interaction current when an abort listener begins one', () => {
    const attempts: BindingAttempt[] = [];
    const mounted = render(
      <AttemptRecorder
        writer="record-a"
        retire={() => {}}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    let reentrant: number | undefined;
    const reentrantAbort = vi.fn<() => void>();
    const superseded = begin(current(attempts), () => {
      reentrant = begin(current(attempts), reentrantAbort);
    });
    const superseding = begin(current(attempts), () => {});

    if (reentrant === undefined) throw new Error('the abort listener never began an interaction');
    // The outer `begin` owns the epoch it took, not the one its listener installed afterwards.
    expect(reentrant).toBeGreaterThan(superseding);
    expect(current(attempts).owns(superseding)).toBe(false);
    expect(current(attempts).owns(reentrant)).toBe(true);
    expect(current(attempts).owns(superseded)).toBe(false);

    mounted.unmount();
    expect(reentrantAbort).toHaveBeenCalledTimes(1);
  });

  it('restores the resting state before it tells the host the writer changed', () => {
    const attempts: BindingAttempt[] = [];
    const order: string[] = [];
    const retire = vi.fn<() => void>(() => {
      order.push('retire');
    });
    const { rerender } = render(
      <AttemptRecorder
        writer="record-a"
        retire={retire}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    let ownedInsideAbort: boolean | undefined;
    const first = begin(current(attempts), () => {
      order.push('abort');
      ownedInsideAbort = current(attempts).owns(first);
    });
    rerender(
      <AttemptRecorder
        writer="record-b"
        retire={retire}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    expect(retire).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['retire', 'abort']);
    expect(ownedInsideAbort).toBe(false);
  });

  it('aborts an in-flight interaction on unmount without retiring the binding', () => {
    const attempts: BindingAttempt[] = [];
    const retire = vi.fn<() => void>();
    const mounted = render(
      <AttemptRecorder
        writer="record-a"
        retire={retire}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    const abort = vi.fn<() => void>();
    begin(current(attempts), abort);
    mounted.unmount();

    expect(abort).toHaveBeenCalledTimes(1);
    expect(retire).not.toHaveBeenCalled();
  });

  it('releases a settled interaction without aborting it', () => {
    const attempts: BindingAttempt[] = [];
    const mounted = render(
      <AttemptRecorder
        writer="record-a"
        retire={() => {}}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    const abort = vi.fn<() => void>();
    const settled = begin(current(attempts), abort);
    act(() => {
      current(attempts).finish(settled);
    });
    mounted.unmount();

    expect(abort).not.toHaveBeenCalled();
  });

  it('never releases a newer interaction from a stale finish', () => {
    const attempts: BindingAttempt[] = [];
    const mounted = render(
      <AttemptRecorder
        writer="record-a"
        retire={() => {}}
        onAttempt={(next) => attempts.push(next)}
      />,
    );

    const settled = begin(current(attempts), () => {});
    const abort = vi.fn<() => void>();
    begin(current(attempts), abort);
    act(() => {
      current(attempts).finish(settled);
    });
    mounted.unmount();

    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('aborts an interaction exactly once when StrictMode replays the effects', () => {
    const attempts: BindingAttempt[] = [];
    const abort = vi.fn<() => void>();
    const mounted = render(
      <StrictMode>
        <AttemptRecorder
          writer="record-a"
          retire={() => {}}
          onAttempt={(next) => attempts.push(next)}
        />
      </StrictMode>,
    );

    begin(current(attempts), abort);
    mounted.unmount();

    expect(abort).toHaveBeenCalledTimes(1);
  });
});
