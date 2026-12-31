// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LayoutNode, LayoutNodeView } from '@azx-pbc/axiom-runtime';
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DRAFT_TTL_MS, readDraft, readReceipt, writeDraft, writeReceipt } from '../draft';
import { chromeFor } from '../host-copy';
import { connectReceipts } from '../offline/receipt';
import { mountStatusLine } from '../offline/status';
import { clearHostState, openFixture, openSettings } from './open-fixture';
import { recordingQueue } from './recording-queue';
import { markOfflineShell, markServed, servedSignup } from './served-api';
import {
  FIXTURES,
  admitFixture,
  evaluateAdmitted,
  readArtifact,
} from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.querySelector('meta[name="axiom-api"]')?.remove();
  document.querySelector('meta[name="axiom-offline-api"]')?.remove();
  // A case that mounted the offline status line owns the element and the sheet it injects; a
  // later case in this file must not inherit either.
  document.querySelector('[data-offline-status]')?.remove();
  document.getElementById('axiom-offline-status-style')?.remove();
  clearHostState();
});

const NAMES = FIXTURES.map((fixture) => fixture.name);

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function admittedFixture(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error(`${name} was not admitted`);
  return admitted;
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Every field the layout places, in the order it places them. */
function placedFields(nodes: readonly LayoutNode[], found: string[] = []): readonly string[] {
  for (const node of nodes) {
    if (node.kind === 'field') {
      found.push(node.fieldId);
      continue;
    }
    if (node.kind === 'section' || node.kind === 'group' || node.kind === 'step') {
      placedFields(node.children, found);
    }
    if (node.kind === 'wizard') {
      for (const step of node.children) placedFields(step.children, found);
    }
  }
  return found;
}

/**
 * The array each repeating record's member belongs to.
 *
 * A layout places the array, not its members, so a member's binding is not in the placed list
 * itself. The array it belongs to is what the order check compares it by: rows are painted at
 * the array's position, which is where the document put them.
 */
function ownerOf(artifact: ReturnType<typeof readArtifact>): ReadonlyMap<string, string> {
  const owners = new Map<string, string>();
  const visit = (fields: readonly ReturnType<typeof readArtifact>['fields'][number][]): void => {
    for (const field of fields) {
      if (field.fields === undefined) continue;
      for (const member of field.fields) owners.set(member.fieldId, field.fieldId);
      visit(field.fields);
    }
  };
  visit(artifact.fields);
  return owners;
}

/** Every control the page painted, in document order. */
function paintedBindings(): readonly string[] {
  return [...document.querySelectorAll('[data-binding]')].map(
    (element) => element.getAttribute('data-binding') ?? '',
  );
}

/** The checkpoint one title names, whatever its state. */
function checkpoint(title: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[data-stepper-step]')].find((element) =>
    (element.textContent ?? '').includes(title),
  );
}

/**
 * Reaches one checkpoint the way the bar permits: a completed page is a button, a page ahead is
 * reached with Next, and a blocked page names why instead of silently refusing.
 */
function goToStep(title: string): void {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const target = checkpoint(title);
    if (target === undefined) break;
    if (target.dataset['stepState'] === 'current') return;
    if (target.tagName === 'BUTTON') {
      fireEvent.click(target);
      return;
    }
    const next = document.querySelector<HTMLElement>('[data-wizard-next]');
    if (next === null) break;
    fireEvent.click(next);
  }
  throw new Error(`the wizard could not reach ${title}`);
}

/** Walks to the last page, where Submit replaces Next. */
function goToLastStep(): void {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const next = document.querySelector<HTMLElement>('[data-wizard-next]');
    if (next === null) return;
    fireEvent.click(next);
  }
  throw new Error('the wizard could not reach the last page');
}

/** The accessible name an element exposes, from its label or its aria-label. */
function accessibleName(element: Element): string {
  const explicit = element.getAttribute('aria-label');
  if (explicit !== null && explicit !== '') return explicit;
  // A checkbox group names each option by wrapping it in its `<label>`; a single control
  // names it by `for`. Both are a name.
  const wrapping = element.closest('label');
  if (wrapping !== null) return wrapping.textContent?.trim() ?? '';
  const id = element.getAttribute('id');
  if (id === null) return '';
  const label = document.querySelector(`label[for="${id}"]`);
  return label?.textContent?.trim() ?? '';
}

describe('the served application', () => {
  it.each(NAMES)('%s renders through the generic renderer', (name) => {
    render(<App />);
    openFixture(name);

    const source = FIXTURES.find((fixture) => fixture.name === name);
    if (source === undefined) throw new Error(`no ${name} fixture`);
    const artifact = readArtifact(source.artifact, `${name}/artifact.json`);
    const placed = placedFields(artifact.layout ?? []);

    // The painted bindings that the layout places appear in the layout's order. A repeating
    // record's member is placed by the array that holds it, so it is compared by that array's
    // position; a member a section places itself is compared by its own.
    const owners = ownerOf(artifact);
    const painted = paintedBindings();
    expect(painted.length).toBeGreaterThan(0);
    const positionOf = (fieldId: string): number => {
      let current: string | undefined = fieldId;
      while (current !== undefined) {
        const own = placed.indexOf(current);
        if (own >= 0) return own;
        current = owners.get(current);
      }
      return -1;
    };
    const order = painted.map(positionOf);
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((left, right) => left - right));

    // A section is a level-2 heading, and every control has an accessible name.
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(0);
    for (const control of document.querySelectorAll('[data-control]')) {
      const element = control.querySelector('input, select, textarea, output');
      if (element === null) {
        // A read-only list — a media array the reference adapter does not capture — has no
        // native control to name, and a group's caption is its `<legend>` rather than a `<label>`
        // (a caption must not activate the first option). Either names the control.
        const label = control.querySelector('label, legend');
        expect(
          label?.textContent?.trim() ?? '',
          control.getAttribute('data-binding') ?? '',
        ).not.toBe('');
        continue;
      }
      expect(
        accessibleName(element),
        `${control.getAttribute('data-binding') ?? ''} ${element.tagName}`,
      ).not.toBe('');
    }
  });

  it.each(NAMES)('%s submits a ready record and states a blocked initial one', async (name) => {
    render(<App />);
    openFixture(name);
    // A wizard offers the forward action on its last page; the checkpoint bar is the host's
    // pivot, and a page ahead is reached with Next rather than a forward jump.
    if (document.querySelector('[data-stepper-step]') !== null) goToLastStep();
    const submit = screen.getByRole('button', { name: 'Submit' });
    // A record whose committed answers already fail a check is refused rather than submitted:
    // the configurator fixtures start from exactly such a record, so their claim is the refusal.
    if (submit.hasAttribute('disabled')) {
      expect(document.querySelector('[data-readiness]')?.getAttribute('data-readiness')).not.toBe(
        'SUBMIT',
      );
      expect(document.querySelector('[data-error-summary]')?.textContent ?? '').not.toBe('');
      return;
    }
    fireEvent.click(submit);
    const report = await screen.findByTestId('report', undefined, { timeout: 2000 });
    expect(report.textContent).toContain('"reportHash"');
  });

  it.each(NAMES)('%s paints exactly the fields its presentation view shows', (name) => {
    // The layout is the document's statement of what the screen holds; the presentation view is
    // that statement after the chrome predicates and the visibility rules decided. A field the
    // view shows and the page never paints is a capability the artifact declares and the host
    // lost, and a field the view hides and the page paints is a disclosure. A wizard paints one
    // step at a time, so every step is visited before the tree is counted.
    render(<App />);
    openFixture(name);
    const source = FIXTURES.find((fixture) => fixture.name === name);
    if (source === undefined) throw new Error(`no ${name} fixture`);
    const admission = admitFixture(source);
    if (admission.kind !== 'ready') throw new Error(`${name} was refused`);
    const views = evaluatePresentation(admission.artifact, admission.vector.input, {
      ...admission.vector.env,
      lookup: admission.store,
    });
    const visible: string[] = [];
    const hidden: string[] = [];
    const collect = (nodes: readonly LayoutNodeView[]): void => {
      for (const node of nodes) {
        if (node.kind === 'field') (node.visible ? visible : hidden).push(node.fieldId);
        if (node.kind === 'section' || node.kind === 'group' || node.kind === 'step') {
          collect(node.children);
        }
        if (node.kind === 'wizard') collect(node.children);
      }
    };
    collect(views);

    const paintedNow = (): readonly string[] => [
      ...paintedBindings(),
      ...[...document.querySelectorAll('[data-records]')].map(
        (element) => element.getAttribute('data-records') ?? '',
      ),
    ];
    const painted = new Set(paintedNow());
    // A wizard paints one page at a time, so every page is reached in order before the tree is
    // counted. The checkpoint bar offers no forward jump; Next is the only way ahead.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const next = document.querySelector<HTMLElement>('[data-wizard-next]');
      if (next === null) break;
      fireEvent.click(next);
      for (const binding of paintedNow()) painted.add(binding);
    }

    expect(visible.length).toBeGreaterThan(0);
    expect(visible.filter((fieldId) => !painted.has(fieldId))).toEqual([]);
    expect(hidden.filter((fieldId) => painted.has(fieldId))).toEqual([]);
  });

  it('switches among every declared locale without recompiling the artifact', () => {
    render(<App />);
    openFixture('signup');
    openSettings();
    for (const [locale, heading, title] of [
      ['es', 'Tus datos', 'Registro'],
      ['pt', 'Os seus dados', 'Inscrição'],
      ['fr', 'Vos coordonnées', 'Inscription'],
      ['ar', 'بياناتك', 'التسجيل'],
      ['en', 'Your details', 'Sign-up'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: locale }));
      expect(screen.getByRole('region', { name: heading })).toBeDefined();
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeDefined();
    }
  });

  it('keeps the showcase heading for a single-locale artifact', () => {
    render(<App />);
    openFixture('scheduling');
    expect(screen.getByRole('heading', { level: 1, name: 'Service visit' })).toBeDefined();
  });

  it('keeps a required-field failure in the selected locale', async () => {
    render(<App />);
    openFixture('signup');
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'es' }));
    fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText(/Nombre completo/));
    const submit = document.querySelector('[data-wizard-submit]');
    if (!(submit instanceof HTMLElement)) throw new Error('no submit control');
    fireEvent.click(submit);

    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toContain('Nombre completo');
    expect(summary.textContent).not.toContain('is required');
  });

  it('announces the missing required value and focuses the first invalid control', async () => {
    render(<App />);
    openFixture('signup');
    const name = screen.getByLabelText(/Full name/);
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.blur(name);
    // The submit control is withheld while the verdict is `BLOCKED`, so the refusal path is
    // exercised the way a form control or an assistive technology can still reach it: the
    // form's own submit event, which the session refuses and the summary answers.
    const form = document.querySelector('form');
    if (form === null) throw new Error('the form was not painted');
    fireEvent.submit(form);
    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toContain('Full name');
    // The summary is announced, and focus lands on the control that needs the answer rather than
    // on the summary itself: a keyboard or screen-reader user should be able to type the fix.
    expect(document.activeElement).toBe(name);
  });

  it('keeps every fixture behind one renderer: the same component paints two schemas', () => {
    render(<App />);
    openFixture('signup');
    const signupKinds = controlKinds();
    openFixture('request-info');
    const requestKinds = controlKinds();
    expect(signupKinds.has('multiselect')).toBe(true);
    expect(requestKinds.has('rating')).toBe(true);
    expect(requestKinds.has('likert')).toBe(true);
    expect(document.querySelectorAll('[data-render-tree]')).toHaveLength(1);
  });

  it('blocks a submission the signature coverage cannot carry', async () => {
    render(<App />);
    openFixture('request-info');
    fireEvent.click(screen.getByLabelText(/There is a pet/));

    // The local verdict names the same coverage the server enforces, so Submit is never offered.
    expect(document.querySelector('[data-coverage-blocked]')?.textContent).toContain(
      'signature covers',
    );
    expect(screen.getByRole('button', { name: 'Submit' }).getAttribute('disabled')).not.toBeNull();
    expect(screen.queryByTestId('report')).toBeNull();
  });

  it('keeps the reader in a renamed row when a sibling is removed', () => {
    render(<App />);
    openFixture('home-inspection');
    for (const step of ['Safety checks', 'Measures']) goToStep(step);

    const measures = (): readonly HTMLElement[] => [
      ...document.querySelectorAll<HTMLElement>('[data-records="f_measures"] [data-row]'),
    ];
    const kitchen = measures()[0];
    if (kitchen === undefined) throw new Error('no first measure row');
    const key = kitchen.querySelector<HTMLInputElement>('[data-binding="f_measure_label"] input');
    if (key === null) throw new Error('no measure label input');
    key.focus();
    fireEvent.change(key, { target: { value: 'lounge' } });

    // The row is the row it was: renaming it moved its committed key, not its element or caret.
    expect(measures()[0]).toBe(kitchen);
    expect(document.activeElement).toBe(key);

    const garage = measures()[1];
    if (garage === undefined) throw new Error('no second measure row');
    fireEvent.click(within(garage).getByRole('button', { name: /Remove row/u }));

    // The reader is returned to the row they were working in — found by the row, not by the key
    // it held when they arrived, which the rename has since moved.
    expect(measures()).toHaveLength(1);
    expect(document.activeElement).toBe(key);
  });

  it('keeps focus inside the list when the reader removes the row they renamed', () => {
    render(<App />);
    openFixture('home-inspection');
    for (const step of ['Safety checks', 'Measures']) goToStep(step);

    const measures = (): readonly HTMLElement[] => [
      ...document.querySelectorAll<HTMLElement>('[data-records="f_measures"] [data-row]'),
    ];
    const kitchen = measures()[0];
    const garage = measures()[1];
    if (kitchen === undefined || garage === undefined)
      throw new Error('the measures are not painted');
    const key = kitchen.querySelector<HTMLInputElement>('[data-binding="f_measure_label"] input');
    if (key === null) throw new Error('no measure label input');
    key.focus();
    fireEvent.change(key, { target: { value: 'lounge' } });
    expect(document.activeElement).toBe(key);

    fireEvent.click(within(kitchen).getByRole('button', { name: /Remove row/u }));

    // That row's control is gone, so focus moves into the list that remains rather than to the
    // body, and the surviving row kept its own element.
    expect(measures()).toHaveLength(1);
    expect(measures()[0]).toBe(garage);
    expect(document.activeElement).not.toBe(document.body);
    expect(garage.contains(document.activeElement)).toBe(true);
  });

  it('keeps control ID references intact when a natural row key contains whitespace', () => {
    render(<App />);
    openFixture('home-inspection');
    for (const step of ['Safety checks', 'Measures']) goToStep(step);
    const first = document.querySelector('[data-binding="f_measure_label"] input');
    if (!(first instanceof HTMLInputElement)) throw new Error('no natural key input');
    fireEvent.change(first, { target: { value: 'kitchen island' } });

    const renamed = document.querySelector('[data-binding="f_measure_label"] input');
    if (!(renamed instanceof HTMLInputElement)) throw new Error('the renamed row painted no input');
    expect(renamed.id).not.toMatch(/\s/);
    expect(renamed.labels?.[0]?.textContent).toContain('Circuit');
  });

  it('paints writer-owned totals as values, not controls that refuse a keystroke', () => {
    render(<App />);
    openFixture('home-inspection');
    for (const step of ['Safety checks', 'Measures']) goToStep(step);

    for (const fieldId of ['f_reading_delta', 'f_server_score', 'f_measure_deviation']) {
      const control = document.querySelector(`[data-binding="${fieldId}"]`);
      expect(control?.querySelector('output'), fieldId).not.toBeNull();
      expect(control?.querySelector('input'), fieldId).toBeNull();
    }
  });

  it('serves a repeating record`s members as writable, the record itself included', () => {
    // A member is its own field reference: a host that grants write access only to the top-level
    // declarations leaves every row control read-only, and a keystroke in one is refused with
    // ACCESS_DENIED — a capability the layout places but the session will not accept.
    render(<App />);
    openFixture('home-inspection');
    for (const step of ['Safety checks', 'Measures']) goToStep(step);

    const members = [...document.querySelectorAll('[data-binding="f_measure_value"] input')];
    expect(members.length).toBeGreaterThan(0);
    for (const member of members) {
      expect(member.getAttribute('disabled')).toBeNull();
      expect(member.getAttribute('readonly')).toBeNull();
    }

    const [first] = members;
    if (!(first instanceof HTMLInputElement)) throw new Error('the member painted no input');
    fireEvent.change(first, { target: { value: '3.5' } });
    expect(first.value).toBe('3.5');
    // The record container itself stays writable, so a row may still be removed.
    expect(document.querySelectorAll('[data-records] [data-row] button').length).toBeGreaterThan(0);
  });
});

describe('a width change in an open page', () => {
  function query(): URLSearchParams {
    return new URLSearchParams(window.location.search);
  }

  function clickNarrow(): void {
    const narrow = document.querySelector('[data-width-option="narrow"]');
    if (!(narrow instanceof HTMLElement)) throw new Error('the page painted no width control');
    fireEvent.click(narrow);
  }

  it('keeps the open tab and the sealed receipt it is showing', async () => {
    render(<App />);
    openFixture('signup');

    // Sealing a record is what writes `?receipt=`, through the same report the page paints.
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByTestId('report', undefined, { timeout: 2000 });
    const receipt = query().get('receipt');
    expect(receipt).not.toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Rules' }));
    expect(query().get('tab')).toBe('rules');

    clickNarrow();

    expect(query().get('width')).toBe('narrow');
    expect(query().get('fixture')).toBe('signup');
    expect(query().get('tab')).toBe('rules');
    expect(query().get('receipt')).toBe(receipt);
  });

  it('keeps a principal the reader switched to', async () => {
    markServed();
    servedSignup(() => Promise.resolve(new Response(null, { status: 404 })));

    render(<App />);
    openFixture('signup');
    await waitFor(() => expect(document.querySelector('[data-render-tree]')).not.toBeNull());
    openSettings();
    const select = await waitFor(() => {
      const element = document.getElementById('principal-select');
      if (!(element instanceof HTMLSelectElement) || element.options.length < 2) {
        throw new Error('the principal picker has not loaded its choices');
      }
      return element;
    });
    fireEvent.change(select, { target: { value: 'auditor' } });
    await waitFor(() => expect(query().get('principal')).toBe('auditor'));

    clickNarrow();

    expect(query().get('width')).toBe('narrow');
    expect(query().get('principal')).toBe('auditor');
    expect(query().get('fixture')).toBe('signup');
    expect(query().get('tab')).toBe('form');

    // Reopening the fixture is a navigation from the live query, so the session the URL names
    // is the one the new workspace opens under rather than the principal this page mounted with.
    openFixture('signup');
    await waitFor(() => {
      expect(document.getElementById('principal-select')).toHaveProperty('value', 'auditor');
    });
  });

  it('sweeps receipts past the retention window when a workspace opens', () => {
    const key = 'axiom.example.web.receipt.signup.abandoned';
    window.localStorage.setItem(
      key,
      JSON.stringify({
        origin: 'offline',
        text: '{}',
        savedAt: new Date(Date.now() - DRAFT_TTL_MS - 1).toISOString(),
      }),
    );

    render(<App />);
    openFixture('signup');

    expect(window.localStorage.getItem(key)).toBeNull();
  });
});

/** The control kinds the page painted, which is what distinguishes two schemas. */
function controlKinds(): ReadonlySet<string> {
  return new Set(
    [...document.querySelectorAll('[data-control]')].map(
      (element) => element.getAttribute('data-control') ?? '',
    ),
  );
}

describe('a submission the server never received', () => {
  it('is not announced as sent', async () => {
    markServed();
    servedSignup(() => Promise.reject(new TypeError('Failed to fetch')));

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const receipt = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-receipt]');
      if (element === null) throw new Error('the page painted no receipt');
      return element;
    });
    // The device sealed this record, so the receipt says where it came from and refuses the
    // words a reader would read as "it arrived".
    expect(receipt.querySelector('[data-report-origin]')?.getAttribute('data-report-origin')).toBe(
      'offline',
    );
    expect(receipt.querySelector('h2')?.textContent).not.toBe('Your form was sent');
    const outcome = receipt.querySelector('[data-receipt-outcome]');
    expect(outcome?.getAttribute('data-receipt-outcome')).toBe('deferred');
    expect(outcome?.textContent).not.toBe('Your answers have been recorded.');
  });

  it.each([
    ['a 503 server error', () => Promise.resolve(new Response('unavailable', { status: 503 }))],
    [
      'a 200 without a report',
      () => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    ],
  ])('states the record is saved on the device on %s', async (_label, submitResponse) => {
    markServed();
    servedSignup(submitResponse);

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const receipt = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-receipt]');
      if (element === null) throw new Error('the page painted no receipt');
      return element;
    });
    expect(receipt.querySelector('[data-report-origin]')?.getAttribute('data-report-origin')).toBe(
      'offline',
    );
    expect(receipt.querySelector('h2')?.textContent).toBe('Saved on this device');
    expect(
      receipt.querySelector('[data-receipt-outcome]')?.getAttribute('data-receipt-outcome'),
    ).toBe('deferred');
  });

  it('announces a server refusal through an alert without stealing focus', async () => {
    markServed();
    servedSignup(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            refused: { reason: 'write_forbidden', fieldId: 'f_budget', by: 'server' },
          }),
          { status: 403 },
        ),
      ),
    );

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    const submitButton = screen.getByRole('button', { name: 'Submit' });
    submitButton.focus();
    fireEvent.click(submitButton);

    const alert = await waitFor(() => {
      const node = document.getElementById('submission-error');
      if (node === null) throw new Error('the page stated no submission failure');
      return node;
    });
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.getAttribute('tabindex')).toBeNull();
    expect(document.activeElement).not.toBe(alert);
  });
});

describe('the sentence a blocked submission states', () => {
  it('is painted once, in one place', () => {
    render(<App />);
    openFixture('request-info');
    fireEvent.click(screen.getByLabelText(/There is a pet/));

    // The reader is told the signature coverage once: the chip beside the form title counts it
    // once, and a second copy of the same fact under it would be the same sentence twice.
    const text = document.body.textContent ?? '';
    expect(text.split('signature covers').length - 1).toBe(1);
  });
});

describe('a sealed record queued under the principal that submitted it', () => {
  it('carries the switched principal to the queue and to the receipt', async () => {
    markServed();
    servedSignup(() => Promise.reject(new TypeError('Failed to fetch')));
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-principal-1',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');

      openSettings();
      const select = await waitFor(() => {
        const element = document.getElementById('principal-select');
        if (!(element instanceof HTMLSelectElement) || element.options.length < 2) {
          throw new Error('the principal picker has not loaded its choices');
        }
        return element;
      });
      fireEvent.change(select, { target: { value: 'auditor' } });
      await screen.findAllByText('Budget');

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
        expect(receipt?.getAttribute('data-receipt-principal')).toBe('auditor');
        expect(held).toHaveLength(1);
      });
      // The queued submission is the switched principal's, so it is reconciled with the record
      // that principal owns rather than the one the page mounted under.
      expect(held[0]?.principal).toBe('auditor');
    } finally {
      bridge.disconnect();
    }
  });
});

describe('a receipt whose queue is unavailable', () => {
  it('states it is local only rather than promising a send', async () => {
    markServed();
    servedSignup(() => Promise.reject(new TypeError('Failed to fetch')));
    const statusLine = mountStatusLine();
    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'unavailable',
      queue: 'unavailable',
    });

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const receipt = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('section[data-receipt]');
      if (element === null) throw new Error('the page painted no receipt');
      return element;
    });
    expect(receipt.getAttribute('data-offline-mode')).toBe('local-only');
    expect(receipt.getAttribute('data-receipt-client-id')).toBeNull();
    const outcome = receipt.querySelector('[data-receipt-outcome]');
    expect(outcome?.textContent).toBe(chromeFor('en').receiptLocalOnly);
    expect(outcome?.textContent).not.toBe(chromeFor('en').receiptDeferred);
    const receiptId = new URLSearchParams(window.location.search).get('receipt');
    if (receiptId === null) throw new Error('the receipt id was not written to the URL');
    expect(readReceipt('signup', receiptId)).not.toHaveProperty('clientId');
  });

  it('withdraws the queued mode from a receipt the queue can no longer hold', async () => {
    markServed();
    servedSignup(() => Promise.reject(new TypeError('Failed to fetch')));
    const statusLine = mountStatusLine();
    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'ready',
      queue: 'pending',
    });

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => {
      expect(
        document.querySelector('section[data-receipt]')?.getAttribute('data-offline-mode'),
      ).toBe('queued');
    });

    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'unavailable',
      queue: 'unavailable',
    });

    await waitFor(() => {
      const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
      expect(receipt?.getAttribute('data-offline-mode')).toBe('local-only');
      expect(document.querySelector('[data-receipt-outcome]')?.textContent).toBe(
        chromeFor('en').receiptLocalOnly,
      );
    });
  });
});

describe('an interactive submission intent', () => {
  it('posts the intent key and artifact version, and clears the draft without queueing on an accepted replay', async () => {
    markServed();
    const admitted = admittedFixture('signup');
    const report = evaluateAdmitted(admitted, {});
    let posted: unknown;
    servedSignup((init) => {
      posted = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            report,
            record: {
              id: 'rec_1',
              fixture: 'signup',
              principal: 'default',
              submittedAt: '2026-09-12T10:00:00.000Z',
              status: 'SUBMIT',
              reportHash: 'hash-1',
              behaviorHash: 'behavior-1',
            },
            duplicate: true,
          }),
        ),
      );
    });
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-minted',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');
      writeDraft('signup', {
        schemaId: admitted.artifact.schemaId,
        schemaVersion: admitted.artifact.schemaVersion,
        values: {},
        rowKeys: {},
      });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        expect(document.querySelector('section[data-receipt]')).not.toBeNull();
      });
      expect(posted).toEqual({
        clientId: expect.any(String),
        artifactVersion: admitted.artifact.schemaVersion,
        values: expect.any(Object),
      });
      const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
      expect(
        receipt?.querySelector('[data-report-origin]')?.getAttribute('data-report-origin'),
      ).toBe('server');
      expect(readDraft('signup')).toBeUndefined();
      bridge.sync();
      await settle();
      expect(held).toHaveLength(0);
    } finally {
      bridge.disconnect();
    }
  });

  it('keeps the inline refusal without clearing the draft or queueing a row', async () => {
    markServed();
    const admitted = admittedFixture('signup');
    servedSignup(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            refused: { reason: 'write_forbidden', fieldId: 'f_budget', by: 'server' },
          }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-minted',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');
      writeDraft('signup', {
        schemaId: admitted.artifact.schemaId,
        schemaVersion: admitted.artifact.schemaVersion,
        values: {},
        rowKeys: {},
      });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        expect(document.getElementById('submission-error')).not.toBeNull();
      });
      expect(document.getElementById('submission-error')?.textContent).toBe(
        chromeFor('en').submitRefused,
      );
      expect(document.querySelector('section[data-receipt]')).toBeNull();
      expect(readDraft('signup')).toBeDefined();
      bridge.sync();
      await settle();
      expect(held).toHaveLength(0);
    } finally {
      bridge.disconnect();
    }
  });

  it('seals an ambiguous failure offline under the submitted key and values and queues the same key', async () => {
    markServed();
    const admitted = admittedFixture('signup');
    let posted: unknown;
    servedSignup((init) => {
      posted = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-minted',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findAllByText('Budget');
      const name = screen.getByLabelText(/Full name/u);
      fireEvent.change(name, { target: { value: 'Ambiguous Applicant' } });
      fireEvent.blur(name);
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        expect(document.querySelector('section[data-receipt]')).not.toBeNull();
      });
      if (typeof posted !== 'object' || posted === null) {
        throw new Error('the submission body was not posted');
      }
      const body = posted as {
        readonly clientId?: unknown;
        readonly artifactVersion?: unknown;
        readonly values?: unknown;
      };
      expect(body.clientId).toEqual(expect.any(String));
      expect(body.artifactVersion).toBe(admitted.artifact.schemaVersion);
      expect(body.values).toEqual(expect.objectContaining({ f_full_name: 'Ambiguous Applicant' }));
      const receipt = document.querySelector<HTMLElement>('section[data-receipt]');
      expect(
        receipt?.querySelector('[data-report-origin]')?.getAttribute('data-report-origin'),
      ).toBe('offline');
      expect(receipt?.getAttribute('data-receipt-client-id')).toBe(body.clientId);
      expect(receipt?.getAttribute('data-receipt-client-id')).not.toBe('client-minted');
      await waitFor(() => {
        expect(held).toHaveLength(1);
      });
      expect(held[0]?.clientId).toBe(body.clientId);
      expect(held[0]?.values).toEqual(body.values);
      expect(readDraft('signup')?.values).toEqual(body.values);
      const receiptId = new URLSearchParams(window.location.search).get('receipt');
      if (receiptId === null) throw new Error('the receipt id was not written to the URL');
      expect(readReceipt('signup', receiptId)?.clientId).toBe(body.clientId);
    } finally {
      bridge.disconnect();
    }
  });
});

describe('an offline-first submission', () => {
  function serveFailedRecordLoad(): void {
    markServed();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url = requestUrl(input);
        if (url.endsWith('/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.endsWith('/principals')) {
          return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
        }
        if (url.endsWith('/fixtures/signup')) {
          return Promise.resolve(new Response(null, { status: 503 }));
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      }),
    );
  }

  it('mints and persists a client id before publishing a queued receipt', async () => {
    serveFailedRecordLoad();
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-minted',
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findByText('The form could not be opened');
      fireEvent.click(screen.getByRole('button', { name: 'Open the bundled record offline' }));
      await waitFor(() => {
        expect(document.querySelector('[data-render-tree]')).not.toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      const receipt = await waitFor(() => {
        const element = document.querySelector<HTMLElement>('section[data-receipt]');
        if (element === null) throw new Error('the page painted no receipt');
        return element;
      });
      expect(receipt.getAttribute('data-offline-mode')).toBe('queued');
      const clientId = receipt.getAttribute('data-receipt-client-id');
      expect(clientId).toEqual(expect.any(String));
      expect(clientId).not.toBe('client-minted');
      await waitFor(() => {
        expect(held).toHaveLength(1);
      });
      expect(held[0]?.clientId).toBe(clientId);
      const receiptId = new URLSearchParams(window.location.search).get('receipt');
      if (receiptId === null) throw new Error('the receipt id was not written to the URL');
      expect(readReceipt('signup', receiptId)?.clientId).toBe(clientId);
    } finally {
      bridge.disconnect();
    }
  });

  it('mints and persists a client id before publishing a receipt from the offline shell', async () => {
    markOfflineShell();
    const { queue, held } = recordingQueue();
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-minted',
    });
    try {
      render(<App />);
      openFixture('signup');
      await waitFor(() => {
        expect(document.querySelector('[data-render-tree]')).not.toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      const receipt = await waitFor(() => {
        const element = document.querySelector<HTMLElement>('section[data-receipt]');
        if (element === null) throw new Error('the page painted no receipt');
        return element;
      });
      expect(receipt.getAttribute('data-offline-mode')).toBe('queued');
      const clientId = receipt.getAttribute('data-receipt-client-id');
      expect(clientId).toEqual(expect.any(String));
      expect(clientId).not.toBe('client-minted');
      const receiptId = new URLSearchParams(window.location.search).get('receipt');
      if (receiptId === null) throw new Error('the receipt id was not written to the URL');
      expect(readReceipt('signup', receiptId)?.clientId).toBe(clientId);
      await waitFor(() => {
        expect(held).toHaveLength(1);
      });
      expect(held[0]?.clientId).toBe(clientId);
    } finally {
      bridge.disconnect();
    }
  });

  it('omits the client id from a deliberate simulated offline receipt', async () => {
    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');
    openSettings();
    fireEvent.click(screen.getByLabelText(chromeFor('en').simulateOffline));
    await waitFor(() => {
      expect(document.querySelector('main[data-offline="true"]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const receipt = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('section[data-receipt]');
      if (element === null) throw new Error('the page painted no receipt');
      return element;
    });
    expect(receipt.getAttribute('data-offline-mode')).toBe('simulated');
    expect(receipt.getAttribute('data-receipt-client-id')).toBeNull();
    const receiptId = new URLSearchParams(window.location.search).get('receipt');
    if (receiptId === null) throw new Error('the receipt id was not written to the URL');
    expect(readReceipt('signup', receiptId)).not.toHaveProperty('clientId');
  });

  it('omits the client id when an offline-first receipt cannot queue', async () => {
    serveFailedRecordLoad();
    const statusLine = mountStatusLine();
    statusLine.update({
      online: false,
      pending: 0,
      failed: 0,
      unreadable: 0,
      shell: 'ready',
      queue: 'unavailable',
    });
    render(<App />);
    openFixture('signup');
    await screen.findByText('The form could not be opened');
    fireEvent.click(screen.getByRole('button', { name: 'Open the bundled record offline' }));
    await waitFor(() => {
      expect(document.querySelector('[data-render-tree]')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const receipt = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('section[data-receipt]');
      if (element === null) throw new Error('the page painted no receipt');
      return element;
    });
    expect(receipt.getAttribute('data-offline-mode')).toBe('local-only');
    expect(receipt.getAttribute('data-receipt-client-id')).toBeNull();
  });
});

describe('a reloaded receipt with a persisted client id', () => {
  it('renders the key and attaches the receipt to its existing queue row without queueing again', async () => {
    const admitted = admittedFixture('signup');
    const hash = 'a'.repeat(64);
    const text = JSON.stringify({
      schemaId: admitted.artifact.schemaId,
      schemaVersion: admitted.artifact.schemaVersion,
      status: 'PASS',
      reportHash: hash,
      rules: [],
      diagnostics: [],
    });
    expect(
      writeReceipt('signup', hash, {
        origin: 'offline',
        offlineMode: 'queued',
        clientId: 'client-reloaded-1',
        text,
        recordedAt: '2026-09-12T10:00:00.000Z',
        recordId: hash.slice(0, 8),
      }),
    ).toBe(true);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${hash}`);
    const { queue, held } = recordingQueue();
    await queue.enqueue({
      payloadVersion: 1,
      clientId: 'client-reloaded-1',
      fixture: 'signup',
      schemaId: admitted.artifact.schemaId,
      artifactVersion: admitted.artifact.schemaVersion,
      principal: 'default',
      values: {},
      signatureFieldId: null,
      reportHash: hash,
      reportText: text,
      queuedAt: '2026-09-12T10:00:00.000Z',
      status: 'queued',
      attempts: 0,
      nextAttemptAt: null,
      claimToken: null,
      claimedAt: null,
      failure: null,
    });
    expect(held).toHaveLength(1);
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-minted',
    });
    try {
      render(<App />);
      const receipt = await waitFor(() => {
        const element = document.querySelector<HTMLElement>('section[data-receipt]');
        if (element === null) throw new Error('the page painted no receipt');
        return element;
      });
      expect(receipt.getAttribute('data-receipt-client-id')).toBe('client-reloaded-1');
      bridge.sync();
      await settle();
      expect(held).toHaveLength(1);
      expect(receipt.getAttribute('data-queue-client-id')).toBe('client-reloaded-1');
    } finally {
      bridge.disconnect();
    }
  });
});

describe('a URL naming a missing receipt', () => {
  const chrome = chromeFor('en');

  function retiredStatus(outcome: 'accepted' | 'unavailable'): HTMLElement {
    const heading =
      outcome === 'accepted'
        ? chrome.receiptRetiredAcceptedTitle
        : chrome.receiptRetiredUnavailableTitle;
    const body =
      outcome === 'accepted' ? chrome.receiptRetiredAccepted : chrome.receiptRetiredUnavailable;
    const status = screen.getByRole('status', { name: heading });
    expect(within(status).getByRole('heading', { level: 2, name: heading })).toBeDefined();
    expect(within(status).getByText(body)).toBeDefined();
    return status;
  }

  function retiredBack(): HTMLElement {
    return screen.getByRole('button', { name: `← ${chrome.allFixtures}` });
  }

  it('renders an accepted terminal screen instead of the seed form when the receipt hash is marked delivered', async () => {
    const hash = 'c'.repeat(64);
    window.localStorage.setItem(`axiom.example.web.delivered.signup.${hash}`, '1');
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${hash}`);

    render(<App />);

    expect(document.querySelector('[data-render-tree]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    expect(document.querySelector('[data-receipt-retired="accepted"]')).not.toBeNull();
    expect(retiredStatus('accepted').getAttribute('data-receipt-retired')).toBe('accepted');
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(hash);

    fireEvent.click(retiredBack());
    await waitFor(() => {
      expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull();
    });
  });

  it('renders an unavailable terminal screen instead of the seed form when no receipt or delivered marker exists', async () => {
    const hash = 'd'.repeat(64);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${hash}`);

    render(<App />);

    expect(document.querySelector('[data-render-tree]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    expect(document.querySelector('[data-receipt-retired="unavailable"]')).not.toBeNull();
    expect(retiredStatus('unavailable').getAttribute('data-receipt-retired')).toBe('unavailable');
    expect(new URLSearchParams(window.location.search).get('receipt')).toBe(hash);

    fireEvent.click(retiredBack());
    await waitFor(() => {
      expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull();
    });
  });

  async function queuedOfflineSubmission(clientId: string) {
    const admitted = admittedFixture('signup');
    const offlineHash = 'e'.repeat(64);
    const serverHash = 'f'.repeat(64);
    const offlineReport = JSON.stringify({
      schemaId: admitted.artifact.schemaId,
      schemaVersion: admitted.artifact.schemaVersion,
      reportHash: offlineHash,
      status: 'PASS',
    });
    const serverReport = JSON.stringify({
      schemaId: admitted.artifact.schemaId,
      schemaVersion: admitted.artifact.schemaVersion,
      reportHash: serverHash,
      status: 'PASS',
    });
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${offlineHash}`);
    const { queue, held } = recordingQueue();
    await queue.enqueue({
      payloadVersion: 1,
      clientId,
      fixture: 'signup',
      schemaId: admitted.artifact.schemaId,
      artifactVersion: admitted.artifact.schemaVersion,
      principal: 'default',
      values: {},
      signatureFieldId: null,
      reportHash: offlineHash,
      reportText: offlineReport,
      queuedAt: '2026-09-12T10:00:00.000Z',
      status: 'queued',
      attempts: 0,
      nextAttemptAt: null,
      claimToken: null,
      claimedAt: null,
      failure: null,
    });
    const entry = held[0];
    if (entry === undefined) throw new Error('the offline submission was not queued');
    const bridge = connectReceipts({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-unused',
    });
    return { bridge, entry, offlineHash, serverHash, serverReport };
  }

  it('states the accepted end when the server answer on a missing receipt is unreadable', async () => {
    const { bridge, entry, offlineHash } = await queuedOfflineSubmission(
      'client-unreadable-missing-receipt',
    );
    try {
      render(<App />);
      expect(document.querySelector('[data-receipt-retired="unavailable"]')).not.toBeNull();
      expect(retiredStatus('unavailable').getAttribute('data-receipt-retired')).toBe('unavailable');

      bridge.upgrade(entry, 'not a report');

      await waitFor(() => {
        expect(document.querySelector('[data-receipt-retired="accepted"]')).not.toBeNull();
        expect(retiredStatus('accepted').getAttribute('data-receipt-retired')).toBe('accepted');
      });
      expect(document.querySelector('[data-receipt-retired="unavailable"]')).toBeNull();
      expect(document.querySelector('[data-render-tree]')).toBeNull();
      expect(new URLSearchParams(window.location.search).get('receipt')).toBe(offlineHash);
    } finally {
      bridge.disconnect();
    }
  });

  it('states the accepted end when the server receipt cannot be stored', async () => {
    const { bridge, entry, offlineHash, serverHash, serverReport } = await queuedOfflineSubmission(
      'client-unstored-missing-receipt',
    );
    const originalSetItem = Storage.prototype.setItem;
    const refusal = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === window.localStorage) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    });
    try {
      render(<App />);
      expect(document.querySelector('[data-receipt-retired="unavailable"]')).not.toBeNull();
      expect(retiredStatus('unavailable').getAttribute('data-receipt-retired')).toBe('unavailable');

      bridge.upgrade(entry, serverReport);

      await waitFor(() => {
        expect(document.querySelector('[data-receipt-retired="accepted"]')).not.toBeNull();
        expect(retiredStatus('accepted').getAttribute('data-receipt-retired')).toBe('accepted');
      });
      expect(readReceipt('signup', serverHash)).toBeUndefined();
      expect(new URLSearchParams(window.location.search).get('receipt')).toBe(offlineHash);
    } finally {
      refusal.mockRestore();
      bridge.disconnect();
    }
  });

  it('states the accepted end when every browser storage area refuses the delivered marker', async () => {
    const { bridge, entry, offlineHash, serverReport } = await queuedOfflineSubmission(
      'client-storage-refused-missing-receipt',
    );
    const refusal = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is refused', 'SecurityError');
    });
    try {
      render(<App />);
      expect(document.querySelector('[data-receipt-retired="unavailable"]')).not.toBeNull();
      expect(retiredStatus('unavailable').getAttribute('data-receipt-retired')).toBe('unavailable');

      bridge.upgrade(entry, serverReport);

      await waitFor(() => {
        expect(document.querySelector('[data-receipt-retired="accepted"]')).not.toBeNull();
        expect(retiredStatus('accepted').getAttribute('data-receipt-retired')).toBe('accepted');
      });
      expect(new URLSearchParams(window.location.search).get('receipt')).toBe(offlineHash);
    } finally {
      refusal.mockRestore();
      bridge.disconnect();
    }
  });

  it('keeps the viewed server receipt when its storage write is refused', async () => {
    const { bridge, entry, offlineHash, serverReport } = await queuedOfflineSubmission(
      'client-live-unstored-receipt',
    );
    expect(
      writeReceipt('signup', offlineHash, {
        origin: 'offline',
        offlineMode: 'queued',
        clientId: entry.clientId,
        text: entry.reportText,
        recordedAt: '2026-09-12T10:00:00.000Z',
        recordId: offlineHash.slice(0, 8),
      }),
    ).toBe(true);
    const originalSetItem = Storage.prototype.setItem;
    const refusal = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === window.localStorage) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    });
    try {
      render(<App />);
      await waitFor(() => {
        expect(document.querySelector('section[data-receipt]')).not.toBeNull();
      });

      bridge.upgrade(entry, serverReport);

      await waitFor(() => {
        expect(
          document.querySelector('section[data-receipt]')?.getAttribute('data-receipt-upgraded'),
        ).toBe('server');
      });
      expect(document.querySelector('[data-receipt-retired]')).toBeNull();
    } finally {
      refusal.mockRestore();
      bridge.disconnect();
    }
  });

  it('opens the server receipt when a queued submission settles on the missing offline hash', async () => {
    const { bridge, entry, serverHash, serverReport } =
      await queuedOfflineSubmission('client-missing-receipt');
    try {
      render(<App />);
      expect(document.querySelector('[data-receipt-retired="unavailable"]')).not.toBeNull();
      expect(retiredStatus('unavailable').getAttribute('data-receipt-retired')).toBe('unavailable');

      bridge.upgrade(entry, serverReport);

      await waitFor(() => {
        expect(new URLSearchParams(window.location.search).get('receipt')).toBe(serverHash);
        expect(document.querySelector('section[data-receipt]')).not.toBeNull();
      });
      expect(document.querySelector('[data-receipt-retired]')).toBeNull();
      expect(screen.getByTestId('report').textContent).toBe(serverReport);
    } finally {
      bridge.disconnect();
    }
  });
});

describe('the gallery a form was opened from', () => {
  function waitForGallery(): Promise<void> {
    return waitFor(() => {
      expect(screen.queryByRole('heading', { level: 1, name: 'Sign-up' })).toBeNull();
      expect(document.querySelector('[data-fixture-open="signup"]')).not.toBeNull();
    });
  }

  /**
   * Animation frames this test drains by hand, so the two-step gallery restoration cannot fire
   * while the navigation under test is still being arranged. A frame App's cleanup cancels is
   * observably absent from the drain; a frame nothing cancels runs and may queue the next one.
   */
  function handDrivenFrames(): { flush: () => void; restore: () => void; step: () => void } {
    const queue: { readonly id: number; readonly run: () => void }[] = [];
    const cancelled = new Set<number>();
    let nextId = 1;
    const schedule = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback): number => {
        const id = nextId;
        nextId += 1;
        queue.push({ id, run: () => callback(id) });
        return id;
      });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      cancelled.add(id);
    });
    /** Runs exactly the next frame nothing cancelled, so a test can stop between the two. */
    const step = (): void => {
      while (queue.length > 0) {
        const frame = queue.shift();
        if (frame !== undefined && !cancelled.has(frame.id)) {
          frame.run();
          return;
        }
      }
    };
    return {
      flush: (): void => {
        while (queue.length > 0) {
          step();
        }
      },
      restore: (): void => {
        schedule.mockRestore();
        cancel.mockRestore();
      },
      step,
    };
  }

  it('cancels the pending restoration frames when another form opens before they drain', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const frames = handDrivenFrames();
    try {
      render(<App />);
      openFixture('signup');
      await screen.findByRole('heading', { level: 1, name: 'Sign-up' });
      // jsdom has no layout, so the reader's offset is seeded here in place of the value the
      // open above just saved (its `0` in this environment).
      window.sessionStorage.setItem('axiom.example.gallery-scroll', '120');

      window.history.back();
      await waitForGallery();

      // The outer frame has fired, so only the inner one is still pending when the reader
      // opens another form; the route change must cancel that one too rather than let the
      // gallery's offset land on the new form.
      frames.step();
      scrollTo.mockClear();
      openFixture('bug-report');
      await screen.findByRole('heading', { level: 1, name: 'Bug report' });
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenCalledWith(0, 0);

      frames.flush();
      expect(scrollTo).not.toHaveBeenCalledWith(0, 120);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    } finally {
      frames.restore();
      scrollTo.mockRestore();
    }
  });

  it('cancels the pending restoration frames when App unmounts', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const frames = handDrivenFrames();
    try {
      render(<App />);
      openFixture('signup');
      await screen.findByRole('heading', { level: 1, name: 'Sign-up' });
      window.sessionStorage.setItem('axiom.example.gallery-scroll', '120');

      window.history.back();
      await waitForGallery();

      scrollTo.mockClear();
      cleanup();
      frames.flush();
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      frames.restore();
      scrollTo.mockRestore();
    }
  });

  it('restores the saved scroll offset when the reader returns to the gallery', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      render(<App />);
      openFixture('signup');
      await screen.findByRole('heading', { level: 1, name: 'Sign-up' });
      // jsdom has no layout, so the reader's offset is seeded here in place of the value the
      // open above just saved (its `0` in this environment).
      window.sessionStorage.setItem('axiom.example.gallery-scroll', '120');

      window.history.back();
      await waitForGallery();

      await waitFor(() => {
        expect(scrollTo).toHaveBeenLastCalledWith(0, 120);
      });
    } finally {
      scrollTo.mockRestore();
    }
  });

  it('falls back to the top without throwing when storage refuses the saved offset', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const refusal = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage is refused', 'SecurityError');
    });
    try {
      render(<App />);
      openFixture('signup');
      await screen.findByRole('heading', { level: 1, name: 'Sign-up' });
      // Opening the fixture already requested a scroll to the form's top; clear that call so
      // only the restored gallery route can satisfy the assertion after Back.
      scrollTo.mockClear();

      window.history.back();
      await waitForGallery();

      await waitFor(() => {
        expect(scrollTo).toHaveBeenCalledTimes(1);
        expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
      });
      // Unmount and let queued animation frames drain while the spy still replaces jsdom's
      // unimplemented scrollTo, so a late frame cannot reach the real host method.
      cleanup();
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => resolve());
        });
      });
    } finally {
      refusal.mockRestore();
      scrollTo.mockRestore();
    }
  });
});
