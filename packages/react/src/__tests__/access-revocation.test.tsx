// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { memo, StrictMode, useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessEntry } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

afterEach(cleanup);

/**
 * after a revocation, a write to a downgraded field must fail "in the same
 * turn"; requires a field that became `masked`/`hidden` to be withheld
 * "before the next emission". Both are asserted against the commit the host's re-render
 * produces, because the alternative — a commit that renders the pre-revocation projection
 * and a second one that fixes it — is a form that only looks locked for a frame, and a write
 * the revoked projection accepted would come back with the value the moment access widened.
 */
const REVOKED: readonly AccessEntry[] = ACCESS.map((entry) =>
  entry.fieldId === 'f_a' ? { fieldId: 'f_a', access: 'hidden' } : entry,
);

/** What each commit actually rendered, recorded inside the commit itself. */
interface CommitLog {
  readonly committed: (string | null)[];
}

function Control({ log }: { readonly log: CommitLog }): ReactElement {
  const field = useField('f_a');
  // A layout effect runs during the commit, after React has updated the DOM and before the
  // browser paints it: the value it records is the value the user would have seen.
  const shown = typeof field.value === 'string' ? field.value : null;
  useLayoutEffect(() => {
    log.committed.push(shown);
  });
  return <span data-testid="f_a">{shown ?? 'WITHHELD'}</span>;
}

function Harness({
  access,
  log,
}: {
  readonly access: readonly AccessEntry[];
  readonly log: CommitLog;
}): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={access}>
      <Control log={log} />
    </FormProvider>
  );
}

/**
 * The same control behind `memo`: its props do not change when the provider's access prop
 * does, so it bails out of that render and only the store can tell it that its own state
 * changed.
 */
const MemoControl = memo(Control);

/** What one write attempt inside a commit was answered with. */
interface WriteLog {
  readonly outcomes: string[];
}

/**
 * An autofill-shaped control: it writes the value a host handed it, once per token, from an
 * effect — the ordinary way a form seeds a field from something that arrived with the props.
 */
function Autofill({
  token,
  log,
}: {
  readonly token: string | null;
  readonly log: WriteLog;
}): ReactElement {
  const field = useField('f_a');
  const attempted = useRef<string | null>(null);
  useEffect(() => {
    if (token === null || attempted.current === token) return;
    attempted.current = token;
    try {
      field.setValue(token);
      log.outcomes.push('accepted');
    } catch {
      log.outcomes.push('refused');
    }
  });
  return (
    <span data-testid="f_a">{typeof field.value === 'string' ? field.value : 'WITHHELD'}</span>
  );
}

function WriteHarness({
  access,
  token,
  log,
}: {
  readonly access: readonly AccessEntry[];
  readonly token: string | null;
  readonly log: WriteLog;
}): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={access}>
      <Autofill token={token} log={log} />
    </FormProvider>
  );
}

/** The same autofill, delivered in the layout phase before the provider's own layout effect. */
function LayoutAutofill({
  token,
  log,
}: {
  readonly token: string | null;
  readonly log: WriteLog;
}): ReactElement {
  const field = useField('f_a');
  const attempted = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (token === null || attempted.current === token) return;
    attempted.current = token;
    try {
      field.setValue(token);
      log.outcomes.push('accepted');
    } catch {
      log.outcomes.push('refused');
    }
  });
  return (
    <span data-testid="f_a">{typeof field.value === 'string' ? field.value : 'WITHHELD'}</span>
  );
}

function LayoutWriteHarness({
  access,
  token,
  log,
}: {
  readonly access: readonly AccessEntry[];
  readonly token: string | null;
  readonly log: WriteLog;
}): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={access}>
      <LayoutAutofill token={token} log={log} />
    </FormProvider>
  );
}

describe('a narrowed access projection', () => {
  it('withholds the value in the commit that carries the narrowed projection', () => {
    const log: CommitLog = { committed: [] };
    const view = render(<Harness access={ACCESS} log={log} />);
    expect(log.committed).toEqual(['2']);

    view.rerender(<Harness access={REVOKED} log={log} />);

    // The first commit produced by the re-render the host asked for must already withhold
    // the value: a commit that paints it is a form that only looks locked.
    expect(log.committed).toEqual(['2', null]);
    expect(screen.getByTestId('f_a').textContent).toBe('WITHHELD');
  });

  it('withholds the value from a control that bailed out of the commit', () => {
    const log: CommitLog = { committed: [] };
    const view = render(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <MemoControl log={log} />
      </FormProvider>,
    );
    expect(log.committed).toEqual(['2']);

    view.rerender(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={REVOKED}>
        <MemoControl log={log} />
      </FormProvider>,
    );

    // The memoised control did not render for the new props, so a store that waited for its
    // next natural render would leave the revoked value on screen. The commit boundary
    // delivery is what replaced it, and it did so in a layout effect: the second entry is the
    // value this commit actually exposes.
    expect(log.committed).toEqual(['2', null]);
    expect(screen.getByTestId('f_a').textContent).toBe('WITHHELD');
  });

  it('withholds the value under React 19 StrictMode without a warning', () => {
    const errorSpy = vi.spyOn(console, 'error');
    const warnSpy = vi.spyOn(console, 'warn');
    const log: CommitLog = { committed: [] };
    const view = render(
      <StrictMode>
        <Harness access={ACCESS} log={log} />
      </StrictMode>,
    );

    view.rerender(
      <StrictMode>
        <Harness access={REVOKED} log={log} />
      </StrictMode>,
    );

    // Applying the props during render and delivering at the commit boundary is work React
    // StrictMode runs twice; both halves have to stay silent and idempotent.
    expect(screen.getByTestId('f_a').textContent).toBe('WITHHELD');
    expect(log.committed.at(-1)).toBeNull();
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it('refuses a write issued in the commit that carries the revocation', () => {
    const log: WriteLog = { outcomes: [] };
    const view = render(<WriteHarness access={ACCESS} token={null} log={log} />);

    // The same re-render that narrows the projection also hands the control a token to seed
    // from. That render already applied the narrowed projection, so the effect doing the
    // seeding is answered by it rather than by the access of the previous commit.
    view.rerender(<WriteHarness access={REVOKED} token="9" log={log} />);

    // the write must fail with ACCESS_DENIED in that turn, and "It MUST
    // NOT be applied and then filtered later" — widening the projection again may not
    // resurrect a value the revoked turn accepted.
    view.rerender(<WriteHarness access={ACCESS} token={null} log={log} />);
    expect({ outcomes: log.outcomes, widened: screen.getByTestId('f_a').textContent }).toEqual({
      outcomes: ['refused'],
      widened: '2',
    });
  });

  it('refuses a child layout-effect write in the commit that carries the revocation', () => {
    const log: WriteLog = { outcomes: [] };
    const view = render(<LayoutWriteHarness access={ACCESS} token={null} log={log} />);

    view.rerender(<LayoutWriteHarness access={REVOKED} token="9" log={log} />);
    view.rerender(<LayoutWriteHarness access={ACCESS} token={null} log={log} />);

    expect({ outcomes: log.outcomes, widened: screen.getByTestId('f_a').textContent }).toEqual({
      outcomes: ['refused'],
      widened: '2',
    });
  });
});
