import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FormProvider,
  renderLayout,
  seededIdFactory,
  useField,
  useForm,
  useFormState,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type {
  FormHandle,
  OptionLoader,
  OptionRequest,
  RenderNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  FieldAccess,
  FieldRef,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Platform, Pressable, Text, TextInput } from 'react-native';
import {
  Control,
  ErrorSummary,
  FormFocusProvider,
  HostActionsContext,
  InputChainContext,
  NATIVE_BREAKPOINTS,
  NativeConfigurator,
  NativeThemeProvider,
  NativeViewportProvider,
  RenderedForm,
  hostCopy,
  useConfirmationStage,
  useInputChain,
} from '@azx-pbc/axiom-native';
import type { ControlComponentProps, HostActions } from '@azx-pbc/axiom-native';
import App from '../App';
import { FIXTURES } from '../src/artifacts';
import type { FixtureSource } from '../src/artifacts';
import { admitFixture } from '../src/readiness';
import type { AdmittedFixture } from '../src/readiness';

/**
 * The React Native component tree, mounted and driven.
 *
 * `react-native` resolves to `react-native-web` for this lane (see `vitest.config.ts`), so
 * `App.tsx`, `tree.tsx` and `fields.tsx` execute against the platform's own `View`, `TextInput`,
 * `Pressable` and `Switch` in jsdom. That is a real render of this repository's components —
 * which is where the defects this lane exists to catch live: a control that never spreads the
 * projected props, a row list that paints nothing, a stale screen that never appears.
 */

/** The window a split view gives its rail and, on an expanded screen, its dock. */
const SPLIT_CHROME = 500;

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

function admitted(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admission = admitFixture(source);
  if (admission.kind !== 'ready') throw new Error(`${name} was refused`);
  return admission;
}

/**
 * Every control the page should paint, counted from the producer under the adapter's own rules:
 * a section the author collapsed is not painted, and a wizard paints its first step.
 */
function expectedControls(tree: readonly RenderNode[]): number {
  let count = 0;
  const visit = (node: RenderNode): void => {
    switch (node.kind) {
      case 'field':
        count += 1;
        return;
      case 'record':
        count += node.members.length;
        return;
      case 'records':
        count += node.members.length;
        return;
      case 'section':
      case 'group':
        if (node.collapsible && node.defaultExpanded === false) return;
        node.children.forEach(visit);
        return;
      case 'step':
        node.children.forEach(visit);
        return;
      case 'wizard': {
        const [first] = node.children;
        if (first !== undefined) visit(first);
        return;
      }
      default:
        return;
    }
  };
  tree.forEach(visit);
  return count;
}

function treeOf(fixture: AdmittedFixture): readonly RenderNode[] {
  const views = evaluatePresentation(fixture.artifact, fixture.vector.input, {
    ...fixture.vector.env,
    lookup: fixture.store,
  });
  return renderLayout({ layout: views, fields: fixture.artifact.fields, translate: (key) => key });
}

const paintedControls = (): readonly Element[] => [
  ...document.querySelectorAll('[data-testid^="control:"]'),
];

describe('the device application, mounted', () => {
  it.each(['signup', 'scheduling', 'home-inspection', 'request-info'])(
    '%s paints every control the renderer produced',
    (name) => {
      render(<App />);
      fireEvent.click(screen.getByLabelText(name));
      const expected = expectedControls(treeOf(admitted(name)));
      expect(paintedControls().length).toBe(expected);
      expect(expected).toBeGreaterThan(0);
    },
  );

  it('names every painted control for assistive technology', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    for (const control of paintedControls()) {
      const name =
        control.querySelector('input, textarea')?.getAttribute('aria-label') ??
        control.getAttribute('aria-label') ??
        control.querySelector('[aria-label]')?.getAttribute('aria-label');
      expect(name ?? '', control.getAttribute('data-testid') ?? '').not.toBe('');
    }
  });

  it('paints a non-blocking validation warning without marking it invalid', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    const input = document.querySelector('[data-testid="control:f_site:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no website input');
    fireEvent.change(input, { target: { value: 'not-a-url' } });

    const control = screen.getByTestId('control:f_site:');
    expect(control.textContent).toContain('This is not a website address.');
    expect(input.getAttribute('aria-invalid')).not.toBe('true');
  });

  it('groups multi-select checkboxes without calling them radio buttons', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    const channels = screen.getByTestId('control:f_channels:');
    expect(channels.querySelector('[role="group"]')).not.toBeNull();
    expect(channels.querySelector('[role="radiogroup"]')).toBeNull();
  });

  it('writes a typed value into the session and reads it back', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    const input = document.querySelector('[data-testid="control:f_full_name:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no full-name input');
    fireEvent.change(input, { target: { value: 'Ada Lovelace' } });
    expect(input.value).toBe('Ada Lovelace');
  });

  it('paints a wizard step with its authored columns', () => {
    // The step collapses on a compact container, so the case states a window wide enough to leave
    // the detail pane an expanded width of its own: the rail and the dock take 500dp of it. jsdom
    // reports no window size, and a device would measure its own screen here.
    render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.expanded + SPLIT_CHROME}>
        <App />
      </NativeViewportProvider>,
    );
    fireEvent.click(screen.getByLabelText('home-inspection'));
    const step = screen.getByTestId('step:step_intake');
    const body = step.lastElementChild;
    if (!(body instanceof HTMLElement)) throw new Error('no step body');
    // react-native-web serialises the shared stylesheet as classes; computed style is the page's
    // answer, while the percentage cell is inline.
    expect(getComputedStyle(body).flexDirection).toBe('row');
    expect(getComputedStyle(body).flexWrap).toBe('wrap');
    expect((body.firstElementChild as HTMLElement | null)?.style.width).toBe('50%');
  });

  it('collapses a wizard step on a compact window', () => {
    render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium - 1}>
        <App />
      </NativeViewportProvider>,
    );
    fireEvent.click(screen.getByLabelText('home-inspection'));
    const body = screen.getByTestId('step:step_intake').lastElementChild;
    if (!(body instanceof HTMLElement)) throw new Error('no step body');
    expect(Array.from(body.children, (cell) => (cell as HTMLElement).style.width)).toEqual([
      '100%',
      '100%',
      '100%',
    ]);
  });

  it('keeps the current wizard checkpoint at the touch-target floor', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    const checkpoint = screen.getByRole('button', { name: /Intake/u });
    expect(Number.parseFloat(getComputedStyle(checkpoint).minHeight)).toBeGreaterThanOrEqual(44);
  });

  it('names each wizard checkpoint by its place, its title and its state', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    const bar = screen.getByRole('group', { name: 'Steps' });
    expect(
      within(bar).getByRole('button', { name: 'Step 1 of 4: Intake, current step' }),
    ).toBeDefined();
    expect(
      within(bar).getByRole('button', { name: 'Step 2 of 4: Safety checks, not started' }),
    ).toBeDefined();

    fireEvent.click(within(bar).getByRole('button', { name: /Safety checks/u }));

    // Leaving a clean page states it as visited, and the cursor's own page as current.
    expect(
      within(bar).getByRole('button', { name: 'Step 1 of 4: Intake, complete' }),
    ).toBeDefined();
    expect(
      within(bar).getByRole('button', { name: 'Step 2 of 4: Safety checks, current step' }),
    ).toBeDefined();
  });

  it('uses reachable buttons and marks only the current step', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    const bar = screen.getByRole('group', { name: 'Steps' });
    const intake = within(bar).getByRole('button', { name: /Intake/u });
    const safety = within(bar).getByRole('button', { name: /Safety checks/u });
    expect(intake.getAttribute('aria-current')).toBe('step');
    expect(safety.getAttribute('aria-current')).toBeNull();
    expect(intake.tabIndex).toBe(0);
    expect(safety.tabIndex).toBe(0);
    expect(within(bar).queryAllByRole('tab')).toHaveLength(0);
  });

  it('paints the wizard one step at a time and paints every measure row', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    expect(document.querySelector('[data-testid="control:f_property_ref:"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="control:f_test_smoke:"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Safety checks/u }));
    expect(document.querySelector('[data-testid="control:f_test_smoke:"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Measures/u }));
    const rows = [...document.querySelectorAll('[data-testid^="row:f_measures:"]')];
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'row:f_measures:kitchen',
      'row:f_measures:garage',
    ]);
    for (const row of rows) {
      expect(row.querySelectorAll('[data-testid^="control:"]')).toHaveLength(3);
    }
  });

  it('paints the stale screen instead of the form for an artifact it cannot vouch for', () => {
    const signup = FIXTURES.find((fixture) => fixture.name === 'signup');
    if (signup === undefined) throw new Error('no signup fixture');
    const stale: FixtureSource = {
      ...signup,
      pin: { artifactCanonicalSha256: '0'.repeat(64) },
    };
    const admission = admitFixture(stale);
    if (admission.kind !== 'refused') throw new Error('the moved pin was admitted');

    render(<App fixtures={[stale]} />);

    expect(screen.getByTestId('stale-reason').textContent).toBe(
      hostCopy('en').cacheRefusal(admission.refusal),
    );
    expect(paintedControls()).toEqual([]);
  });

  it('opens the access-handover fixture with a blind-write note and its empty summary', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('access-handover'));

    const stored = screen.getByTestId('control:f_triage_note:');
    const note = stored.querySelector('textarea');
    if (!(note instanceof HTMLTextAreaElement)) throw new Error('no triage-note input');
    expect(note.value).toBe('');
    expect(note.readOnly).toBe(false);
    expect(note.getAttribute('aria-label')).not.toContain('(required)');
    expect(stored.textContent).toContain('The server did not send this value.');
    expect(stored.textContent).not.toContain('Referred by the regional office.');

    // A blind write replaces the note the server kept back and ends the deferral.
    fireEvent.change(note, { target: { value: 'Left with the site supervisor.' } });
    expect(note.value).toBe('Left with the site supervisor.');
    expect(stored.textContent).not.toContain('The server did not send this value.');

    const redacted = screen.getByTestId('control:f_client_name:');
    const client = redacted.querySelector('input');
    if (!(client instanceof HTMLInputElement)) throw new Error('no client-name input');
    expect(client.readOnly).toBe(true);
    expect(client.value).toBe('');
    expect(redacted.textContent).toContain('The server did not send this value.');

    expect(screen.queryByTestId('control:f_staff_ref:')).toBeNull();
    expect(screen.queryByTestId('control:f_staff_notes:')).toBeNull();
    const summary = screen.getByTestId('control:f_summary:').querySelector('textarea');
    if (!(summary instanceof HTMLTextAreaElement)) throw new Error('no summary textarea');
    expect(summary.readOnly).toBe(false);
    expect(summary.getAttribute('aria-label')).toContain('(required)');
  });

  it('submits through the device path and paints the report', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    fireEvent.click(screen.getByLabelText('Submit'));
    const report = await screen.findByTestId('report', undefined, { timeout: 2000 });
    expect(report.textContent).toContain('"reportHash"');
  });
});

/**
 * The five access states, painted by the native adapter.
 *
 * The committed handover fixture reaches these states in the mounted app above. These narrower
 * cases cross each access answer with the record's stored, empty and session-written values, so
 * the adapter cannot reduce them to one editable empty box. The assertions cover the painted
 * handoff, the required announcement, the write each empty or session-written arm permits, and
 * the hidden field that is not painted at all.
 */
describe('the access states on the device adapter', () => {
  function overlayFor(match: string, access: FieldAccess): AccessOverlay {
    return {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match, access }],
    };
  }

  function renderWithAccess(
    name: string,
    overlay: AccessOverlay,
    options: {
      readonly initialValues: Readonly<Record<string, WireValue>>;
      readonly maskedDisplay?: Readonly<Record<string, string>>;
      readonly redacted?: readonly FieldRef[];
      readonly sessionWrites?: readonly FieldRef[];
    },
  ): void {
    const fixture = admitted(name);
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={options.initialValues}
        idFactory={seededIdFactory(`${name}-access`)}
        overlay={overlay}
        {...(options.maskedDisplay === undefined ? {} : { maskedDisplay: options.maskedDisplay })}
        {...(options.redacted === undefined ? {} : { redacted: options.redacted })}
        {...(options.sessionWrites === undefined ? {} : { sessionWrites: options.sessionWrites })}
      >
        <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
      </FormProvider>,
    );
  }

  it('paints the host’s mask instead of an empty box for a masked field', () => {
    renderWithAccess('signup', overlayFor('f_full_name', 'masked'), {
      initialValues: { f_full_name: 'Ada Lovelace' },
      maskedDisplay: { f_full_name: '•••• ••••' },
    });

    const control = screen.getByTestId('control:f_full_name:');
    expect(control.textContent).toContain('•••• ••••');
    // A masked binding admits no write, so it is not painted as a control that offers one.
    expect(control.querySelector('input, textarea')).toBeNull();
    expect(control.textContent).not.toContain('Ada Lovelace');
    expect(control.textContent).toContain('The server did not send this value.');
  });

  it('offers a stored write-only value a blind replacement and keeps the stored text hidden', () => {
    renderWithAccess('signup', overlayFor('f_full_name', 'write_only'), {
      initialValues: { f_full_name: 'Ada Lovelace' },
      redacted: [{ fieldId: 'f_full_name' }],
    });

    const control = screen.getByTestId('control:f_full_name:');
    const input = control.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no blind-write input');
    expect(input.value).toBe('');
    expect(input.disabled).toBe(false);
    // A value the record withholds is one this reader is not asked to answer, so the required
    // rule stays unannounced even though the field declares one.
    expect(input.getAttribute('aria-label')).not.toContain('(required)');
    const note = within(control).getByText(/The server did not send this value/u);
    expect(note.id).not.toBe('');
    expect((input.getAttribute('aria-describedby') ?? '').split(/\s+/u)).toContain(note.id);
    expect(control.textContent).toContain('The server did not send this value.');
    expect(control.textContent).not.toContain('Ada Lovelace');
    expect(control.textContent).not.toContain('*');

    fireEvent.change(input, { target: { value: 'Grace Hopper' } });

    // The session's own write is the one value the control may read back.
    expect(input.value).toBe('Grace Hopper');
    expect((input.getAttribute('aria-describedby') ?? '').split(/\s+/u)).not.toContain(note.id);
    expect(control.textContent).not.toContain('The server did not send this value.');
    expect(control.textContent).not.toContain('*');
  });

  it('offers a stored write-only number an empty buffered entry and reads back the blind write', () => {
    renderWithAccess('signup', overlayFor('f_visits', 'write_only'), {
      initialValues: { f_visits: 7 },
      redacted: [{ fieldId: 'f_visits' }],
    });

    const control = screen.getByTestId('control:f_visits:');
    const input = control.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no blind-write number input');
    expect(input.value).toBe('');
    expect(input.readOnly).toBe(false);
    expect(control.textContent).toContain('The server did not send this value.');
    expect(control.textContent).not.toContain('7');

    fireEvent.change(input, { target: { value: '8' } });

    expect(input.value).toBe('8');
    expect(control.textContent).not.toContain('The server did not send this value.');
  });

  it('offers an empty write-only field to the reader and marks its requirement', () => {
    renderWithAccess('signup', overlayFor('f_full_name', 'write_only'), {
      initialValues: {},
    });

    const control = screen.getByTestId('control:f_full_name:');
    const input = control.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no full-name input');
    expect(input.value).toBe('');
    expect(input.disabled).toBe(false);
    expect(input.getAttribute('aria-label')).toContain('(required)');
    expect(control.textContent).not.toContain('The server did not send this value.');
    fireEvent.change(input, { target: { value: 'Grace Hopper' } });
    expect(input.value).toBe('Grace Hopper');
  });

  it('reads back a session-written write-only value without another handoff or required mark', () => {
    renderWithAccess('signup', overlayFor('f_full_name', 'write_only'), {
      initialValues: { f_full_name: 'Grace Hopper' },
      sessionWrites: [{ fieldId: 'f_full_name' }],
    });

    const control = screen.getByTestId('control:f_full_name:');
    const input = control.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no full-name input');
    expect(input.value).toBe('Grace Hopper');
    expect(input.disabled).toBe(false);
    expect(input.getAttribute('aria-label')).not.toContain('(required)');
    expect(control.textContent).not.toContain('The server did not send this value.');
  });

  it('states a redacted read-only handoff without calling it required', () => {
    renderWithAccess('signup', overlayFor('f_full_name', 'read_only'), {
      initialValues: { f_full_name: 'Ada Lovelace' },
      redacted: [{ fieldId: 'f_full_name' }],
    });

    const control = screen.getByTestId('control:f_full_name:');
    const input = control.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no redacted read-only input');
    expect(input.value).toBe('');
    expect(input.readOnly).toBe(true);
    expect(input.disabled).toBe(false);
    expect(input.getAttribute('aria-label')).not.toContain('(required)');
    expect(control.textContent).toContain('The server did not send this value.');
    expect(control.textContent).not.toContain('Ada Lovelace');
  });

  it('paints a read-only switch as static text rather than an interactive toggle', () => {
    renderWithAccess('request-info', overlayFor('f_has_pet', 'read_only'), {
      initialValues: { f_has_pet: false },
    });

    const control = screen.getByTestId('control:f_has_pet:');
    expect(control.querySelector('input')).toBeNull();
    expect(control.querySelector('[role="switch"]')).toBeNull();
  });

  it('paints a read-only choice as static text rather than interactive radio options', () => {
    renderWithAccess('request-info', overlayFor('f_visit_rating', 'read_only'), {
      initialValues: { f_visit_rating: 4 },
    });

    const control = screen.getByTestId('control:f_visit_rating:');
    expect(control.querySelectorAll('[role="radio"]')).toHaveLength(0);
    expect(control.textContent).toContain('4');
  });

  it('does not paint a hidden field at all', () => {
    renderWithAccess('signup', overlayFor('f_full_name', 'hidden'), {
      initialValues: { f_full_name: 'Ada Lovelace' },
    });

    expect(screen.queryByTestId('control:f_full_name:')).toBeNull();
    expect(document.body.textContent).not.toContain('Ada Lovelace');
  });
});

/**
 * The host capabilities the device adapter had to gain to paint the same forms as the browser.
 *
 * A `timeslot` states a host source and a `signature_capture` states a host ceremony, so both
 * are proven here from the adapter's own output: the picker requests the declared domain and
 * paints the items that come back, and a signature field offers the host action when — and only
 * when — the host supplies one.
 */
describe('the device adapters host capabilities', () => {
  it('requests the availability domain and paints the slots it returns', async () => {
    const fixture = admitted('scheduling');
    const requests: OptionRequest[] = [];
    const loader: OptionLoader = async (request) => {
      requests.push(request);
      return {
        items: [
          {
            value: {
              slotId: 'slot_a',
              localDate: '2026-09-01',
              start: '2026-09-01T09:00:00.000Z',
              end: '2026-09-01T11:00:00.000Z',
            },
            labelKey: '',
          },
          {
            value: {
              slotId: 'slot_b',
              localDate: '2026-09-02',
              start: '2026-09-02T09:00:00.000Z',
              end: '2026-09-02T11:00:00.000Z',
            },
            labelKey: '',
          },
        ],
        nextCursor: null,
      };
    };
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{ f_start_date: '2026-09-01', f_end_date: '2026-09-02' }}
        access={[
          { fieldId: 'f_start_date', access: 'read_write' },
          { fieldId: 'f_end_date', access: 'read_write' },
          { fieldId: 'f_slot', access: 'read_write' },
        ]}
        idFactory={seededIdFactory('scheduling')}
        optionSources={{ s_availability: loader }}
      >
        <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
      </FormProvider>,
    );

    // An unlabelled slot paints the service's day and the UTC window it covers, not the wire's
    // ISO pair: the device can state both facts without a zone database.
    const slots = await screen.findAllByText(/9:00 AM–11:00 AM UTC$/u);
    expect(slots).toHaveLength(2);
    expect(slots[0]?.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/u);
    expect(requests[0]?.sourceId).toBe('s_availability');
    expect(requests[0]?.fieldId).toBe('f_slot');
    expect(requests[0]?.dependsOn['f_start_date']).toBe('2026-09-01');
    expect(requests[0]?.dependsOn['f_end_date']).toBe('2026-09-02');
  });

  it('paints a generic host option refusal beside the choice that stays pressable', async () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'laptop');
    if (source === undefined) throw new Error('no laptop fixture');
    const loader: OptionLoader = async () => ({
      items: [
        { value: 'CA', labelKey: 'California', available: false },
        { value: 'OR', labelKey: 'Oregon' },
      ],
      nextCursor: null,
    });
    render(<App fixtures={[source]} optionSources={{ us_states: loader }} />);
    fireEvent.click(screen.getByRole('button', { name: /Delivery/u }));

    const refused = await screen.findByText('California');
    expect(refused.parentElement?.textContent).toContain(
      'California is not available for this answer. Pick another option.',
    );
    fireEvent.click(refused);
    // The host supplied no catalogue message, so the option carries the host fallback above and
    // the readiness summary names the blocker kind rather than inventing an artifact sentence.
    expect(screen.getByTestId('blocker:unavailableOption').textContent).toContain(
      'A chosen option is unavailable',
    );
  });

  it('lets a generic host choice request its next page', async () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'laptop');
    if (source === undefined) throw new Error('no laptop fixture');
    const requests: OptionRequest[] = [];
    const loader: OptionLoader = async (request) => {
      requests.push(request);
      return request.cursor === null
        ? {
            items: [{ value: 'CA', labelKey: 'California' }],
            nextCursor: 'page-2',
          }
        : {
            items: [{ value: 'TX', labelKey: 'Texas' }],
            nextCursor: null,
          };
    };
    render(<App fixtures={[source]} optionSources={{ us_states: loader }} />);
    fireEvent.click(screen.getByRole('button', { name: /Delivery/u }));
    expect(await screen.findByText('California')).toBeDefined();

    fireEvent.click(screen.getByLabelText('Load more options'));

    expect(await screen.findByText('Texas')).toBeDefined();
    expect(requests.map((request) => request.cursor)).toEqual([null, 'page-2']);
  });

  it('offers the host sign action for a captured signature', async () => {
    const fixture = admitted('request-info');
    const capture = vi.fn(async () => undefined);
    render(
      <HostActionsContext.Provider value={{ captureSignature: capture }}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{}}
          access={[{ fieldId: 'f_signature', access: 'read_write' }]}
          idFactory={seededIdFactory('request-info')}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByLabelText('Sign field.signature (required)'));
    await waitFor(() =>
      expect(capture).toHaveBeenCalledWith('f_signature', {
        label: 'field.signature',
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('keeps a signature read-only when the device has no signer', () => {
    const fixture = admitted('request-info');
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{}}
        idFactory={seededIdFactory('request-info')}
      >
        <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
      </FormProvider>,
    );
    expect(screen.queryByLabelText(/Sign field\.signature/u)).toBeNull();
  });

  it('derives a free row key across a wizard step change', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    fireEvent.click(screen.getByRole('button', { name: /Measures/u }));
    fireEvent.click(screen.getByLabelText('Add row'));
    fireEvent.click(screen.getByRole('button', { name: /Safety checks/u }));
    fireEvent.click(screen.getByRole('button', { name: /Measures/u }));
    fireEvent.click(screen.getByLabelText('Add row'));

    const keys = [...document.querySelectorAll('[data-testid^="row:f_measures:"]')].map(
      (row) => row.getAttribute('data-testid') ?? '',
    );
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((key) => key.includes(':row_'))).toHaveLength(2);
  });

  it('moves focus to the next row and announces the count after a removal', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    fireEvent.click(screen.getByRole('button', { name: /Measures/u }));

    const kitchen = screen.getByLabelText('Remove row kitchen');
    kitchen.focus();
    fireEvent.click(kitchen);

    const garage = await screen.findByLabelText('Remove row garage');
    await waitFor(() => expect(document.activeElement).toBe(garage));
    expect(screen.getByText('Row removed. 1 row remains.')).toBeTruthy();
  });

  it('announces row removal, append, and subsequent removal through the Android live region', async () => {
    const originalPlatform = Platform.OS;
    Platform.OS = 'android';
    const announce = vi
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    try {
      render(<App />);
      fireEvent.click(screen.getByLabelText('home-inspection'));
      fireEvent.click(screen.getByRole('button', { name: /Measures/u }));

      fireEvent.click(screen.getByLabelText('Remove row kitchen'));
      expect(screen.getByText('Row removed. 1 row remains.')).toBeDefined();
      // The changed live region owns each distinct announcement on Android.
      expect(announce).not.toHaveBeenCalled();

      fireEvent.click(screen.getByLabelText('Add row'));
      expect(screen.getByText('Row 2 added. The list now has 2 rows.')).toBeDefined();
      expect(announce).not.toHaveBeenCalled();

      fireEvent.click(screen.getByLabelText('Remove row garage'));
      expect(screen.getByText('Row removed. 1 row remains.')).toBeDefined();
      expect(announce).not.toHaveBeenCalled();
    } finally {
      Platform.OS = originalPlatform;
    }
  });

  it('paints a refused duplicate row key beside the control that wrote it', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-inspection'));
    fireEvent.click(screen.getByRole('button', { name: /Measures/u }));

    const garage = screen.getByTestId('row:f_measures:garage');
    const label = garage.querySelector('input');
    if (!(label instanceof HTMLInputElement)) throw new Error('no row label input');
    fireEvent.change(label, { target: { value: 'kitchen' } });

    const row = screen.getByTestId('row:f_measures:garage');
    expect(row.textContent).toContain(
      'Circuit: another row already uses kitchen. Pick a different one.',
    );
    // The rows keep their identities: the refused entry did not rename the row.
    expect(screen.getByTestId('row:f_measures:kitchen')).toBeDefined();
    expect(screen.getByTestId('row:f_measures:garage')).toBeDefined();
  });
});

/** A multi-operation user write that must retain its independent row when an alternative joins. */
function StageNativeStructuralBatch(props: {
  readonly workCode: 'heat_pump_install' | 'solar_thermal';
}): ReactElement {
  const form = useForm();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Stage structural batch"
      testID="stage-structural-batch"
      onPress={() => {
        form.batch([
          {
            kind: 'append',
            fieldId: 'f_works',
            value: {
              f_work_code: props.workCode,
              f_work_cost: { minor: '100000', currency: 'GBP', scale: 2 },
            },
            origin: 'user',
          },
          {
            kind: 'value',
            ref: { fieldId: 'f_subsidy' },
            value: true,
            origin: 'user',
          },
        ]);
      }}
    >
      <Text>Stage structural batch</Text>
    </Pressable>
  );
}

/** A subscribed readout of the committed row keys, with no test-only handle export. */
function CommittedWorkCodes(): ReactElement {
  const form = useForm();
  useFormState();
  const works = form.getValues()['f_works'];
  if (!Array.isArray(works)) throw new Error('the committed record has no quoted-work list');
  return (
    <Text testID="committed-work-codes">
      {works
        .map((row) =>
          typeof row === 'object' && row !== null && !Array.isArray(row)
            ? String(row['f_work_code'])
            : '',
        )
        .join(',')}
    </Text>
  );
}

function NativeStructuralAlternativeHost(props: {
  readonly fixture: AdmittedFixture;
  readonly stagedWorkCode: 'heat_pump_install' | 'solar_thermal';
  readonly initialWorks?: WireValue;
  readonly locale?: string;
}): ReactElement {
  const stage = useConfirmationStage();
  const overlay = props.fixture.vector.input.overlay;
  if (overlay === undefined) throw new Error('the home fixture has no access overlay');
  return (
    <FormProvider
      compiled={props.fixture.artifact}
      initialValues={{
        ...props.fixture.vector.input.values,
        f_subsidy: false,
        ...(props.initialWorks === undefined ? {} : { f_works: props.initialWorks }),
      }}
      overlay={overlay}
      env={{ ...props.fixture.vector.env, lookup: props.fixture.store }}
      onWriteProposed={stage.onWriteProposed}
    >
      <StageNativeStructuralBatch workCode={props.stagedWorkCode} />
      <NativeConfigurator
        stage={stage}
        fields={props.fixture.artifact.fields}
        locale={props.locale}
        display={undefined}
      />
      <CommittedWorkCodes />
    </FormProvider>
  );
}

function nativeStructuralCodes(props: {
  readonly stagedWorkCode: 'heat_pump_install' | 'solar_thermal';
  readonly alternativeLabel: string;
  readonly initialWorks?: WireValue;
}): string {
  render(<NativeStructuralAlternativeHost {...props} fixture={admitted('home-upgrade')} />);
  fireEvent.click(screen.getByTestId('stage-structural-batch'));
  fireEvent.click(screen.getByTestId(`alternative:${props.alternativeLabel}`));
  fireEvent.click(screen.getByTestId('configurator-apply'));
  expect(screen.queryByTestId('configurator-confirm')).toBeNull();
  return screen.getByTestId('committed-work-codes').textContent ?? '';
}

/**
 * The three configurators, mounted on the device.
 *
 * The laptop document is the one that proves the arm a phone could otherwise lose: an offered
 * option the record refuses, its reason painted beside the control and reachable as an
 * accessibility hint, the change set the press stages, and the same accept and decline path the
 * browser takes. The carrier methods and the ZIP-derived total are the mid-checkout row this
 * suite verifies.
 */
describe('the configurators on the device', () => {
  it('mounts the confirmation journey only for a document with something to confirm', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('laptop'));
    expect(screen.getByTestId('configurator')).toBeDefined();

    // Sign-up declares no alternative and no condition on an option, so the readiness answer is
    // the one the form already states and a second panel would repeat it.
    fireEvent.click(screen.getByLabelText('signup'));
    expect(screen.queryByTestId('configurator')).toBeNull();
  });

  it('keeps configurator actions at the touch-target floor', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('laptop'));
    fireEvent.click(screen.getByText('128 GB'));
    await screen.findByTestId('configurator-confirm');
    const actions = within(screen.getByTestId('configurator')).getAllByRole('button');
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      expect(Number.parseFloat(getComputedStyle(action).minHeight)).toBeGreaterThanOrEqual(44);
    }
  });

  it('paints an unavailable option with its reason and keeps it pressable', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('laptop'));

    const refused = screen.getByText('128 GB');
    // The reason is painted beside the option and carried as the control's hint, so a reader
    // hears why before pressing. The option is not disabled: the press stages the change set.
    expect(refused.parentElement?.textContent).toContain(
      '128 GB is fitted only with the 40 core processor.',
    );
    fireEvent.click(refused);
    expect(await screen.findByTestId('configurator-confirm')).toBeDefined();
    expect(screen.getByTestId('configurator-reason').textContent).toContain(
      '128 GB is fitted only with the 40 core processor.',
    );
  });

  it('declines the staged selection and leaves the record as it was', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('laptop'));
    fireEvent.click(screen.getByText('128 GB'));
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('configurator-cancel'));

    expect(screen.queryByTestId('configurator-confirm')).toBeNull();
    expect(screen.getByTestId('configurator-verdict').textContent).toBe('Ready to submit');
    // No refusal is stated: nothing was committed, so nothing new blocks the record.
    expect(screen.queryByTestId('blocker:unavailableOption')).toBeNull();
  });

  it('applies the alternative the refusal offers and clears it', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('laptop'));
    fireEvent.click(screen.getByText('128 GB'));
    await screen.findByTestId('configurator-confirm');

    fireEvent.click(screen.getByTestId('alternative:suggest.cpu_40'));
    // The alternative's own change set states the processor it writes and the subtotal it
    // recomputes, before anything is committed.
    expect(screen.getByTestId('computed:f_subtotal').textContent).toContain('Recomputes');
    fireEvent.click(screen.getByTestId('configurator-apply'));

    expect(screen.queryByTestId('configurator-confirm')).toBeNull();
    expect(screen.getByTestId('configurator-verdict').textContent).toBe('Ready to submit');
    // The 128 GB the reader asked for is kept: the alternative repaired the selection, and the
    // option now has no reason beside it because nothing refuses it.
    expect(screen.getByText('128 GB').parentElement?.textContent).toBe('128 GB');
  });

  it('declines and accepts the car alternative through the native proposal path', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('car'));

    fireEvent.click(screen.getByText('19 inch'));
    fireEvent.click(screen.getByText('21 inch'));
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('configurator-cancel'));
    expect(screen.queryByTestId('configurator-confirm')).toBeNull();
    expect(screen.getByTestId('control:f_price:').textContent).toContain('$36,000.00');

    fireEvent.click(screen.getByText('21 inch'));
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('alternative:suggest.trim_sport'));
    fireEvent.click(screen.getByTestId('configurator-apply'));

    expect(screen.queryByTestId('configurator-confirm')).toBeNull();
    expect(screen.getByTestId('control:f_price:').textContent).toContain('$44,500.00');
    expect(screen.getByTestId('configurator-verdict').textContent).toBe('Ready to submit');
  });

  it('paints the availability reason on a boolean choice as well as a string choice', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-upgrade'));
    fireEvent.click(screen.getByText('Gas boiler'));
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('configurator-apply'));

    expect(screen.getByTestId('control:f_subsidy:').textContent).toContain(
      'The grant is offered only for a heat pump',
    );
  });

  it('applies the drop-grant alternative and leaves the server check visible', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-upgrade'));
    fireEvent.click(screen.getByText('Gas boiler'));
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('alternative:suggest.drop_grant'));
    expect(screen.getByTestId('configurator-confirm').textContent).toContain(
      'the server decides this check',
    );
    fireEvent.click(screen.getByTestId('configurator-apply'));

    expect(screen.queryByTestId('configurator-confirm')).toBeNull();
    expect(screen.queryByTestId('blocker:unavailableOption')).toBeNull();
    expect(screen.getByTestId('control:f_subsidy:').textContent).toContain('Do not claim');
    expect(screen.getByTestId('configurator-deferred').textContent).toContain(
      'the server decides this check',
    );
  });

  it('keeps a summary alternative attached to the staged write during an alternative preview', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('home-upgrade'));
    fireEvent.click(screen.getByText('Gas boiler'));
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('alternative:suggest.drop_grant'));
    expect(screen.getByTestId('configurator-confirm')).toBeDefined();

    // The inline summary remains visible on a phone. Its row repair must not become an unrelated
    // proposal behind the original staged heating write, which the session would then supersede.
    fireEvent.click(screen.getByTestId('alternative:suggest.remove_work'));
    fireEvent.click(screen.getByTestId('configurator-apply'));

    expect(screen.queryByTestId('configurator-confirm')).toBeNull();
    expect(screen.queryByTestId('row:f_works:solar_thermal')).toBeNull();
    expect(screen.getByTestId('row:f_works:loft_insulation')).toBeDefined();
  });

  it('keeps an unrelated append when a row-removal alternative joins its batch', () => {
    expect(
      nativeStructuralCodes({
        stagedWorkCode: 'heat_pump_install',
        alternativeLabel: 'suggest.remove_work',
      }),
    ).toBe('loft_insulation,heat_pump_install');
  });

  it('keeps an unrelated append when an append alternative joins its batch', () => {
    expect(
      nativeStructuralCodes({
        initialWorks: [
          {
            f_work_code: 'loft_insulation',
            f_work_cost: { minor: '120000', currency: 'GBP', scale: 2 },
          },
        ],
        stagedWorkCode: 'solar_thermal',
        alternativeLabel: 'suggest.add_heat_pump',
      }),
    ).toBe('loft_insulation,solar_thermal,heat_pump_install');
  });

  it('reports the mid-checkout state change and clears both failures with pickup', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('laptop'));
    fireEvent.click(screen.getByRole('button', { name: /Delivery/u }));
    await screen.findByText('California');

    // The expedited method is chosen on the mainland, so the total carries its fee.
    fireEvent.click(screen.getByText('Expedited'));
    expect(screen.getByText('Total: $1,577.98')).toBeDefined();

    // The state then moves, which makes the held method unavailable.
    fireEvent.click(screen.getByText('Hawaii'));
    await screen.findByTestId('configurator-confirm');
    expect(screen.getByTestId('configurator-reason').textContent).toContain(
      'Expedited freight does not serve Hawaii or Alaska.',
    );

    fireEvent.click(screen.getByTestId('configurator-cancel'));
    expect(screen.queryByTestId('configurator-confirm')).toBeNull();
    expect(screen.getByText('Total: $1,577.98')).toBeDefined();
    expect(screen.getByTestId('configurator-verdict').textContent).toBe('Ready to submit');

    fireEvent.click(screen.getByText('Hawaii'));
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('configurator-apply'));

    // The value is retained and refused, and the shipping rule fails beside it.
    expect(screen.getByTestId('configurator-verdict').textContent).toBe('Cannot be submitted');
    expect(screen.getByTestId('blocker:unavailableOption').textContent).toContain(
      'Expedited freight does not serve Hawaii or Alaska.',
    );
    expect(screen.getByTestId('blocker:rule').textContent).toContain(
      'A carrier method is held for a state we do not ship to',
    );

    // Pickup clears both in one change set and recomputes the total. Both the refusal and the
    // rule offer it, so the first press is the one asserted.
    fireEvent.click(screen.getAllByTestId('alternative:suggest.pickup')[0] as HTMLElement);
    await screen.findByTestId('configurator-confirm');
    fireEvent.click(screen.getByTestId('configurator-apply'));
    expect(screen.getByTestId('configurator-verdict').textContent).toBe('Ready to submit');
    expect(screen.getByText('Total: $1,552.98')).toBeDefined();
  });

  it.each([
    [
      'es',
      'Preparación',
      'Confirma este cambio',
      'Mantener esta respuesta',
      'Aplicar este cambio',
      'Cancelar',
    ],
    [
      'ru',
      'Готовность',
      'Подтвердите изменение',
      'Оставить этот ответ',
      'Применить изменение',
      'Отмена',
    ],
  ] as const)(
    'paints its own chrome in %s rather than always in English',
    (locale, verdict, confirmTitle, keep, apply, cancel) => {
      render(
        <NativeStructuralAlternativeHost
          fixture={admitted('home-upgrade')}
          locale={locale}
          stagedWorkCode="heat_pump_install"
        />,
      );
      expect(screen.getByText(verdict)).toBeDefined();
      expect(screen.queryByText('Readiness')).toBeNull();

      // The panel stages the change set before it offers an alternative, so the accept control
      // reads as keeping the answer and as applying the alternative in the two states.
      fireEvent.click(screen.getByTestId('stage-structural-batch'));
      expect(screen.getByText(confirmTitle)).toBeDefined();
      expect(screen.getByTestId('configurator-apply').textContent).toBe(keep);

      fireEvent.click(screen.getByTestId('alternative:suggest.remove_work'));
      expect(screen.getByTestId('configurator-apply').textContent).toBe(apply);
      expect(screen.getByTestId('configurator-cancel').textContent).toBe(cancel);
    },
  );

  it('falls back to English for a locale no catalogue carries', () => {
    render(
      <NativeStructuralAlternativeHost
        fixture={admitted('home-upgrade')}
        locale="ja"
        stagedWorkCode="heat_pump_install"
      />,
    );
    expect(screen.getByText('Readiness')).toBeDefined();
  });

  it('re-reads a visible refusal in the locale the panel moves to', () => {
    const fixture = admitted('home-upgrade');
    const { rerender } = render(
      <NativeStructuralAlternativeHost
        fixture={fixture}
        locale="en"
        stagedWorkCode="heat_pump_install"
      />,
    );
    fireEvent.click(screen.getByTestId('stage-structural-batch'));
    fireEvent.click(screen.getByTestId('alternative:suggest.remove_work'));
    // A newer staged write supersedes the proposal the alternative was derived from, so applying
    // that alternative is refused and leaves its notice on screen.
    fireEvent.click(screen.getByTestId('stage-structural-batch'));
    fireEvent.click(screen.getByTestId('configurator-apply'));
    expect(
      screen.getByText(
        'The session refused this change, so nothing was saved. Reload the record, then try again.',
      ),
    ).toBeDefined();

    rerender(
      <NativeStructuralAlternativeHost
        fixture={fixture}
        locale="es"
        stagedWorkCode="heat_pump_install"
      />,
    );

    expect(
      screen.getByText(
        'La sesión rechazó este cambio, así que no se guardó nada. Vuelve a cargar el registro e inténtalo de nuevo.',
      ),
    ).toBeDefined();
    expect(
      screen.queryByText(
        'The session refused this change, so nothing was saved. Reload the record, then try again.',
      ),
    ).toBeNull();
  });
});

/** The size one painted heading's own text renders at, in points. */
function headingSizeOf(name: string): number {
  const heading = screen.getByRole('heading', { name });
  const text = heading.firstElementChild;
  if (!(text instanceof HTMLElement)) throw new Error(`no text inside ${name}`);
  return Number.parseFloat(getComputedStyle(text).fontSize);
}

/**
 * The `derived-worklist` document, compiled from the committed corpus.
 *
 * It is the case a synthetic tree cannot stand in for: a section whose only child is a heading, so
 * the heading's rank is measured against the section title that encloses it.
 */
function derivedWorklist(): ReturnType<typeof compile> {
  const source = readFileSync(
    resolve(
      import.meta.dirname,
      '../../../spec/corpus/business-process/derived-worklist/artifact.json',
    ),
    'utf8',
  );
  return compile(source);
}

/** An address whose required record can be decided before the reader submits. */
function singleAddressDocument(): CompiledSchema {
  const compiled = compile(
    JSON.stringify({
      schemaId: 's_single_address',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_home', primitive: 'address', control: 'address', labelKey: 'l.home' }],
      rules: [
        {
          ruleId: 'r_home_required',
          kind: 'required',
          scope: 'field',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          fieldId: 'f_home',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_home', colSpan: 1 }],
        },
      ],
      messages: { 'l.section': { en: 'Details' }, 'l.home': { en: 'Home address' } },
    }),
  );
  if (!compiled.ok) throw new Error('the single-address document did not compile');
  return compiled.schema;
}

/** A one-field document whose required answer can be decided before the reader submits. */
function singleRequirementDocument(): CompiledSchema {
  const compiled = compile(
    JSON.stringify({
      schemaId: 's_single_requirement',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_only', primitive: 'string', control: 'text', labelKey: 'l.only' }],
      rules: [
        {
          ruleId: 'r_only_required',
          kind: 'required',
          scope: 'field',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          fieldId: 'f_only',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_only', colSpan: 1 }],
        },
      ],
      messages: { 'l.section': { en: 'Details' }, 'l.only': { en: 'Only field' } },
    }),
  );
  if (!compiled.ok) throw new Error('the single-requirement document did not compile');
  return compiled.schema;
}

describe('the summary of a refused submit', () => {
  it('announces assertively, keeps one element per reason, and moves focus into it', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    const input = document.querySelector('[data-testid="control:f_full_name:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no full name input');
    fireEvent.change(input, { target: { value: '' } });

    fireEvent.click(screen.getByLabelText('Submit'));

    const summary = await screen.findByRole('alert');
    expect(summary.getAttribute('aria-live')).toBe('assertive');
    // Each reason is its own element, and a reason that names a control is that control.
    await waitFor(() => expect(within(summary).getAllByRole('button').length).toBeGreaterThan(0));
    expect(summary.textContent).toContain('Full name is required');
    expect(summary.textContent).not.toContain('Full name: Full name');
    await waitFor(() => expect(document.activeElement).toBe(summary));
  });

  it('paints the summary in the theme danger colour rather than the neutral callout', () => {
    const compiled = singleRequirementDocument();
    render(
      <NativeThemeProvider theme={{ color: { danger: 'rgb(1, 2, 3)', border: 'rgb(7, 8, 9)' } }}>
        <FormProvider
          compiled={compiled}
          initialValues={{}}
          access={[{ fieldId: 'f_only', access: 'read_write' }]}
          idPrefix="single-requirement-theme"
          idFactory={seededIdFactory('single-requirement-theme')}
        >
          <SummaryAndForm doc={compiled} translate={(key) => key} />
        </FormProvider>
      </NativeThemeProvider>,
    );
    const input = document.querySelector('[data-testid="control:f_only:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no only-field input');
    // Answering and clearing decides the requirement, so the summary paints without a submit.
    fireEvent.change(input, { target: { value: 'typed' } });
    fireEvent.change(input, { target: { value: '' } });

    const summary = screen.getByRole('alert');
    expect(getComputedStyle(summary).borderTopColor).toBe('rgb(1, 2, 3)');
    expect(getComputedStyle(within(summary).getByText('l.only is required')).color).toBe(
      'rgb(1, 2, 3)',
    );
  });

  it('does not replay a refused submit when the summary moves into the dock', async () => {
    const view = render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium}>
        <App />
      </NativeViewportProvider>,
    );
    fireEvent.click(screen.getByLabelText('signup'));
    const input = document.querySelector('[data-testid="control:f_full_name:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no full name input');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Submit'));
    const summary = await screen.findByRole('alert');
    await waitFor(() => expect(document.activeElement).toBe(summary));
    input.focus();

    view.rerender(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.expanded + SPLIT_CHROME}>
        <App />
      </NativeViewportProvider>,
    );

    expect(within(screen.getByTestId('validation-panel')).getByRole('alert')).toBeDefined();
    expect(document.activeElement).toBe(input);
  });

  it('addresses iOS accessibility focus to the first accessible reason', async () => {
    const originalPlatform = Platform.OS;
    Platform.OS = 'ios';
    try {
      // `react-native-web` implements no accessibility-event call at all, so the device-only wire
      // is installed for the length of this case rather than assumed: the summary's real effect is
      // what asks the platform to move focus. Removing it in `finally` keeps the shared module
      // surface clean for the cases that follow in this no-isolation lane.
      const sent = vi.fn<(handle: object, eventType: string) => void>();
      Reflect.set(AccessibilityInfo, 'sendAccessibilityEvent', sent);

      render(<App />);
      fireEvent.click(screen.getByLabelText('signup'));
      const input = document.querySelector('[data-testid="control:f_full_name:"] input');
      if (!(input instanceof HTMLInputElement)) throw new Error('no full name input');
      fireEvent.change(input, { target: { value: '' } });
      fireEvent.click(screen.getByLabelText('Submit'));
      const reason = await screen.findByRole('button', {
        name: 'Full name is required',
      });

      await waitFor(() => expect(sent).toHaveBeenCalledWith(reason, 'focus'));
    } finally {
      Platform.OS = originalPlatform;
      Reflect.deleteProperty(AccessibilityInfo, 'sendAccessibilityEvent');
    }
  });

  it('moves the reader from a reason to the field it names', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    const input = document.querySelector('[data-testid="control:f_full_name:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no full name input');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Submit'));

    const reason = await screen.findByRole('button', {
      name: 'Full name is required',
    });
    fireEvent.click(reason);

    expect(document.activeElement).toBe(input);
  });

  it('moves an address reason to its first member input', async () => {
    const compiled = singleAddressDocument();
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_home', access: 'read_write' }]}
        idPrefix="single-address"
        idFactory={seededIdFactory('single-address')}
      >
        <FormFocusProvider>
          <SummaryAndForm doc={compiled} translate={(key) => key} />
        </FormFocusProvider>
      </FormProvider>,
    );
    const input = screen.getByRole('textbox', { name: 'l.home: Line 1 (required)' });
    fireEvent.click(screen.getByLabelText('Submit'));

    const reason = await screen.findByRole('button', {
      name: 'l.home is required',
    });
    fireEvent.click(reason);

    expect(document.activeElement).toBe(input);
  });

  it('announces each Android refusal when the same reasons were already visible', async () => {
    const originalPlatform = Platform.OS;
    Platform.OS = 'android';
    const announce = vi
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    try {
      render(<App />);
      fireEvent.click(screen.getByLabelText('signup'));
      const input = document.querySelector('[data-testid="control:f_full_name:"] input');
      if (!(input instanceof HTMLInputElement)) throw new Error('no full name input');
      fireEvent.change(input, { target: { value: '' } });
      const summary = screen.getByRole('alert');
      const reasons = summary.textContent;

      fireEvent.click(screen.getByLabelText('Submit'));
      await waitFor(() => expect(announce).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByLabelText('Submit'));

      expect(summary.textContent).toBe(reasons);
      expect(summary.getAttribute('aria-live')).toBe('assertive');
      await waitFor(() => expect(announce).toHaveBeenCalledTimes(2));
    } finally {
      Platform.OS = originalPlatform;
    }
  });

  it('does not speak or take focus again when a reason leaves and returns after one refusal', () => {
    const compiled = singleRequirementDocument();

    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_only', access: 'read_write' }]}
        idPrefix="single-requirement"
        idFactory={seededIdFactory('single-requirement')}
      >
        <SummaryAndForm doc={compiled} translate={(key) => key} />
      </FormProvider>,
    );

    const input = document.querySelector('[data-testid="control:f_only:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no only-field input');
    // Answering and clearing decides the requirement, so the summary states it before a submit.
    fireEvent.change(input, { target: { value: 'typed' } });
    fireEvent.change(input, { target: { value: '' } });

    fireEvent.click(screen.getByLabelText('Submit'));
    const summary = screen.getByRole('alert');
    expect(document.activeElement).toBe(summary);

    // The last reason is answered, so the summary leaves; the reader keeps typing.
    input.focus();
    fireEvent.change(input, { target: { value: 'answered' } });
    expect(screen.queryByRole('alert')).toBeNull();

    // A new reason appears without another submit, so the summary returns.
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByRole('alert')).toBeDefined();
    expect(document.activeElement).toBe(input);
  });

  it('does not focus a later reason painted after a successful submit', async () => {
    const compiled = singleRequirementDocument();
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_only', access: 'read_write' }]}
        idPrefix="single-requirement-success"
        idFactory={seededIdFactory('single-requirement-success')}
      >
        <SummaryAndForm doc={compiled} translate={(key) => key} />
      </FormProvider>,
    );
    const input = document.querySelector('[data-testid="control:f_only:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no only-field input');
    fireEvent.change(input, { target: { value: 'answered' } });
    fireEvent.click(screen.getByLabelText('Submit'));
    await waitFor(() => expect(screen.getByTestId('submit-count').textContent).toBe('1'));
    expect(screen.queryByRole('alert')).toBeNull();

    input.focus();
    fireEvent.change(input, { target: { value: '' } });

    expect(screen.getByRole('alert')).toBeDefined();
    expect(document.activeElement).toBe(input);
  });

  it('moves focus for the first refusal after the submit count resets', async () => {
    const compiled = singleRequirementDocument();
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{}}
        access={[{ fieldId: 'f_only', access: 'read_write' }]}
        idPrefix="single-requirement-reset"
        idFactory={seededIdFactory('single-requirement-reset')}
      >
        <SummaryAndForm doc={compiled} translate={(key) => key} />
      </FormProvider>,
    );
    const input = document.querySelector('[data-testid="control:f_only:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no only-field input');
    fireEvent.change(input, { target: { value: 'typed' } });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Submit'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('alert')));

    fireEvent.change(input, { target: { value: 'answered' } });
    fireEvent.click(screen.getByLabelText('Reset'));
    fireEvent.change(input, { target: { value: 'typed again' } });
    fireEvent.change(input, { target: { value: '' } });
    input.focus();
    fireEvent.click(screen.getByLabelText('Submit'));

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('alert')));
  });
});

/**
 * A compiled document built from a declaration, failing loudly with the compiler's own diagnostics.
 *
 * The cases below hand the runtime the shapes its readiness derivation turns into blocker prose, so
 * the sentences are read from a real form session rather than from a projection exercised in
 * isolation.
 */
function compiledDocument(document: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((entry) => `${entry.path}: ${entry.code} ${entry.detail}`).join('\n'),
    );
  }
  return result.schema;
}

/** One blocker's document, its own translator, its starting record, and its sentences. */
interface BlockerCase {
  readonly blocker: string;
  readonly document: CompiledSchema;
  readonly translate: (key: string) => string;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly sentences: readonly string[];
}

/**
 * One blocker case: the declaration, the artifact's English messages, and the starting record.
 *
 * The messages a declaration names are compiled into the artifact and also become the case's
 * translator, so a label a sentence interpolates and the sentence itself are the document's own
 * words rather than a phrase retyped beside it.
 */
function blockerCase(
  blocker: string,
  declaration: Readonly<Record<string, unknown>>,
  messages: Readonly<Record<string, string>>,
  values: Readonly<Record<string, WireValue>>,
  sentences: readonly string[],
): BlockerCase {
  const document = compiledDocument({
    schemaId: `s_blocker_${blocker.toLowerCase().replaceAll('-', '_')}`,
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    ...declaration,
    messages: Object.fromEntries(
      Object.entries(messages).map(([key, text]) => [key, { en: text }]),
    ),
  });
  return { blocker, document, translate: (key) => messages[key] ?? key, values, sentences };
}

/** One captured `media_ref` the wire admits, with the members its declaration constrains. */
function capturedFile(mime: string, byteSize: number): WireValue {
  return { id: 'm_1', sha256: '1'.repeat(64), mime, byteSize, tags: [], status: 'CAPTURED' };
}

/**
 * Every blocker arm the device writes its own sentence for.
 *
 * `blockingOf` reads the host's words for six decided facts the artifact states no message for, and
 * every one of those sentences takes three to six positional facts. One table states them all, so
 * an argument taken in the wrong order fails here rather than reaching a reader as a record's count
 * stated as its limit. Each `sentences` list is the summary's own order, and the interpolation
 * values are deliberately distinct (a required 2 against a held 1, an offending 6 MB against a
 * 5 MB ceiling, an expected 2 against an actual 3) so a swap cannot pass.
 */
const BLOCKER_CASES: readonly BlockerCase[] = [
  blockerCase(
    'cardinality',
    {
      fields: [
        {
          fieldId: 'f_crew',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
          minItems: 2,
          labelKey: 'l.crew',
        },
      ],
      rules: [],
    },
    { 'l.crew': 'Crew' },
    { f_crew: ['Ada'] },
    // `limit` before `count`: the entry the declaration needs, then the entry the record holds.
    ['Crew needs at least 2 entries. It has 1 entry.'],
  ),
  blockerCase(
    'media',
    {
      fields: [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          accept: ['image/jpeg', 'image/png'],
          maxBytes: 5_000_000,
          labelKey: 'l.photo',
        },
      ],
      rules: [],
    },
    { 'l.photo': 'Site photo' },
    { f_photo: capturedFile('application/zip', 6_000_000) },
    // The admitted types, then the offending type; then the offending size, then the ceiling.
    [
      'Site photo takes JPEG images or PNG images. The file is a ZIP file.',
      'Site photo is 6 MB; the limit is 5 MB.',
    ],
  ),
  blockerCase(
    'media-minimum',
    {
      fields: [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          accept: ['image/jpeg'],
          minBytes: 500,
          labelKey: 'l.photo',
        },
      ],
      rules: [],
    },
    { 'l.photo': 'Site photo' },
    { f_photo: capturedFile('image/jpeg', 100) },
    ['Site photo is 100 B; the minimum is 500 B.'],
  ),
  blockerCase(
    'rowCount',
    {
      fields: [
        {
          fieldId: 'f_count',
          primitive: 'integer',
          control: 'integer',
          minimum: 0,
          maximum: 20,
          minimumMessageKey: 'l.min',
          maximumMessageKey: 'l.max',
          labelKey: 'l.count',
        },
        {
          fieldId: 'f_pets',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          rowsFrom: 'f_count',
          fields: [{ fieldId: 'f_pet_name', primitive: 'string', control: 'text' }],
          labelKey: 'l.pets',
        },
      ],
      rules: [],
    },
    {
      'l.count': 'Pets expected',
      'l.min': 'At least none',
      'l.max': 'At most twenty',
      'l.pets': 'Pets',
    },
    {
      f_count: 2,
      f_pets: [{ f_pet_name: 'Ada' }, { f_pet_name: 'Bo' }, { f_pet_name: 'Cy' }],
    },
    // The expected count, then the actual, then the authored source it is compared with.
    ['Pets: expected 2 rows from f_count; the record has 3 rows.'],
  ),
  blockerCase(
    'rowCount-negative',
    {
      fields: [
        {
          fieldId: 'f_count',
          primitive: 'integer',
          control: 'integer',
          minimum: 0,
          maximum: 20,
          minimumMessageKey: 'l.min',
          maximumMessageKey: 'l.max',
          labelKey: 'l.count',
        },
        {
          fieldId: 'f_pets',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          rowsFrom: 'f_count - 5',
          fields: [{ fieldId: 'f_pet_name', primitive: 'string', control: 'text' }],
          labelKey: 'l.pets',
        },
      ],
      rules: [],
    },
    {
      'l.count': 'Pets expected',
      'l.min': 'At least none',
      'l.max': 'At most twenty',
      'l.pets': 'Pets',
    },
    { f_count: 0, f_pets: [] },
    ['Pets: the row count f_count - 5 is not a valid whole number.'],
  ),
  blockerCase(
    'rowCount-ceiling',
    {
      fields: [
        {
          fieldId: 'f_count',
          primitive: 'integer',
          control: 'integer',
          minimum: 0,
          maximum: 20,
          minimumMessageKey: 'l.min',
          maximumMessageKey: 'l.max',
          labelKey: 'l.count',
        },
        {
          fieldId: 'f_pets',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          rowsFrom: 'f_count * 1000',
          fields: [{ fieldId: 'f_pet_name', primitive: 'string', control: 'text' }],
          labelKey: 'l.pets',
        },
      ],
      rules: [],
    },
    {
      'l.count': 'Pets expected',
      'l.min': 'At least none',
      'l.max': 'At most twenty',
      'l.pets': 'Pets',
    },
    { f_count: 2, f_pets: [] },
    ['Pets: the row count f_count * 1000 exceeds the limit of 1000.'],
  ),
  blockerCase(
    'invalidOption',
    {
      fields: [
        {
          fieldId: 'f_route',
          primitive: 'string',
          control: 'select',
          labelKey: 'l.route',
          options: [
            { code: 'road', labelKey: 'l.road' },
            { code: 'rail', labelKey: 'l.rail' },
          ],
        },
      ],
      rules: [],
    },
    { 'l.route': 'Route', 'l.road': 'By road', 'l.rail': 'By rail' },
    { f_route: 'sea' },
    ['Route no longer has that choice. Pick another one.'],
  ),
  blockerCase(
    'scale',
    {
      fields: [
        {
          fieldId: 'f_amount',
          primitive: 'decimal',
          control: 'decimal',
          maxScale: 2,
          maxScaleMessageKey: 'l.scale',
          labelKey: 'l.amount',
        },
      ],
      rules: [],
    },
    { 'l.amount': 'Amount', 'l.scale': 'Use at most two decimal places.' },
    { f_amount: '1.234' },
    // A scale blocker states the sentence the declaration carries, not one the host invents.
    ['Use at most two decimal places.'],
  ),
  blockerCase(
    'screen',
    {
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
      rules: [
        {
          ruleId: 'r_claim_screen',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'l.screen.refers',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          referWhen: { kind: 'literal', domain: 'boolean', value: true },
          reasons: [
            {
              code: 'PROOF_MISSING',
              messageKey: 'l.screen.proof.missing',
              when: { kind: 'literal', domain: 'boolean', value: true },
            },
          ],
        },
      ],
      primaryScreenId: 'r_claim_screen',
    },
    {
      'l.note': 'Note',
      'l.screen.refers': 'A person must review this claim.',
      'l.screen.proof.missing': 'The proof of purchase is missing.',
    },
    {},
    // The screen's own sentence, then each declared reason in declaration order.
    ['A person must review this claim.', 'The proof of purchase is missing.'],
  ),
];

describe('the sentences a blocker states', () => {
  it.each(BLOCKER_CASES)(
    '$blocker states its own facts in order',
    ({ document, translate, values, sentences }) => {
      render(
        <FormProvider
          compiled={document}
          initialValues={values}
          access={document.fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_write' as const,
          }))}
          idPrefix="blocker-sentences"
          idFactory={seededIdFactory('blocker-sentences')}
        >
          <SummaryAndForm doc={document} translate={translate} />
        </FormProvider>,
      );

      const summary = screen.getByRole('alert');
      expect([...summary.children].map((item) => item.textContent)).toEqual(sentences);
      // The live region announces the same sentences a reader can see.
      expect(summary.getAttribute('aria-live')).toBe('assertive');
    },
  );
});

/** The device host for one compiled document: the announced summary, the form, and its controls. */
function SummaryAndForm({
  doc,
  translate,
}: {
  readonly doc: CompiledSchema;
  readonly translate: (key: string) => string;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  return (
    <>
      <Text testID="submit-count">{summary.submitCount}</Text>
      <ErrorSummary fields={doc.fields} translate={translate} />
      <RenderedForm fields={doc.fields} translate={translate} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Submit"
        onPress={() => {
          void form.handleSubmit(() => undefined);
        }}
      >
        <Text>Submit</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Reset"
        onPress={() => {
          form.reset();
        }}
      >
        <Text>Reset</Text>
      </Pressable>
    </>
  );
}

/**
 * The host's own words for the validation journeys below.
 *
 * A sentence a case asserts is either the message the document declares or the host's copy for a
 * fact the document states no message for, so a case never retypes a phrase beside the artifact.
 */
const JOURNEY_MESSAGES: Readonly<Record<string, string>> = {
  'l.section': 'Details',
  'l.code': 'Asset code',
  'l.code.short': 'Use at least three characters.',
  'l.lines': 'Inspection lines',
  'l.line.ref': 'Line reference',
  'l.line.qty': 'Line quantity',
  'l.line.qty.short': 'Count at least ten of everything.',
  'l.owner': 'Report owner',
  'l.owner.due': 'Name the person who signs this report off.',
  'l.owner.short': 'Use at least three characters for the owner.',
  'l.report': 'Report details',
  'l.budget': 'Requested budget',
  'l.budget.gate': 'A budget of 1000 or less is needed to submit.',
};

const journeyTranslate: RenderTranslate = (key) => JOURNEY_MESSAGES[key] ?? key;

/** One compiled English document whose catalogue is the journey copy a case asserts. */
function journeyDocument(declaration: Readonly<Record<string, unknown>>): CompiledSchema {
  return compiledDocument({
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    ...declaration,
    messages: Object.fromEntries(
      Object.entries(JOURNEY_MESSAGES).map(([key, text]) => [key, { en: text }]),
    ),
  });
}

/** One entry per declared binding, containers' members included: a session that may write all. */
function writableAccess(
  fields: readonly CompiledField[],
): readonly { readonly fieldId: string; readonly access: 'read_write' }[] {
  return fields.flatMap((field) => [
    { fieldId: field.fieldId, access: 'read_write' as const },
    ...writableAccess(field.fields ?? []),
  ]);
}

/** One document in a real session: the announced summary, the form, and its submit control. */
function mountJourney(
  document: CompiledSchema,
  values: Readonly<Record<string, WireValue>> = {},
  translate: RenderTranslate = journeyTranslate,
): void {
  render(
    <FormProvider
      compiled={document}
      initialValues={values}
      access={writableAccess(document.fields)}
      idPrefix={document.schemaId}
      idFactory={seededIdFactory(document.schemaId)}
    >
      <SummaryAndForm doc={document} translate={translate} />
    </FormProvider>,
  );
}

/** One control's painted region, by the binding and row the tree addresses it with. */
function paintedControl(fieldId: string, rowKey?: string | number): HTMLElement {
  const control = document.querySelector(
    `[data-testid="control:${fieldId}:${rowKey === undefined ? '' : String(rowKey)}"]`,
  );
  if (!(control instanceof HTMLElement)) throw new Error(`no control painted for ${fieldId}`);
  return control;
}

/** The text entry inside one control's painted region. */
function entryOf(fieldId: string, rowKey?: string | number): HTMLInputElement {
  const entry = paintedControl(fieldId, rowKey).querySelector('input');
  if (!(entry instanceof HTMLInputElement)) throw new Error(`no text entry painted for ${fieldId}`);
  return entry;
}

/** The sentences the announced summary states, one per reason. */
function summarySentences(): readonly (string | null)[] {
  return [...screen.getByRole('alert').children].map((reason) => reason.textContent);
}

/** One section holding the field nodes a case names, so the document paints them in that order. */
function sectionOf(fieldIds: readonly string[]): readonly Record<string, unknown>[] {
  return [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: fieldIds.map((fieldId) => ({ kind: 'field', fieldId, colSpan: 1 })),
    },
  ];
}

/** An inspection line list whose members carry a requirement and a count check. */
function lineListDocument(): CompiledSchema {
  return journeyDocument({
    schemaId: 's_line_list',
    fields: [
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_line_ref' },
        labelKey: 'l.lines',
        fields: [
          { fieldId: 'f_line_ref', primitive: 'string', control: 'text', labelKey: 'l.line.ref' },
          {
            fieldId: 'f_line_qty',
            primitive: 'integer',
            control: 'integer',
            required: true,
            labelKey: 'l.line.qty',
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_line_qty_check',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_lines',
        targetFieldId: 'f_line_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'l.line.qty.short',
        expr: '$it.f_line_qty >= 10',
      },
    ],
    layout: sectionOf(['f_lines']),
  });
}

/**
 * The failing-check journeys a reader walks on a device: field and container checks, repeating
 * rows, authored requirement sentences, and a submission gate.
 *
 * Each one enters a failing value, reads the failure from the announced summary and from the
 * control it belongs to, corrects it, and reads both clean again. The summary's sentences are
 * the document's own labels and messages, which is what makes a raw `fieldId` in a sentence a
 * failure here rather than a wording preference.
 */
describe('a failing check on the device', () => {
  it('states a failing field check in the summary and beside the control, then clears both', () => {
    const document = journeyDocument({
      schemaId: 's_code_check',
      fields: [
        {
          fieldId: 'f_code',
          primitive: 'string',
          control: 'text',
          minLength: 3,
          minLengthMessageKey: 'l.code.short',
          labelKey: 'l.code',
        },
      ],
      layout: sectionOf(['f_code']),
    });
    mountJourney(document);

    const entry = entryOf('f_code');
    fireEvent.change(entry, { target: { value: 'ab' } });
    fireEvent.click(screen.getByLabelText('Submit'));

    expect(summarySentences()).toEqual(['Asset code: Use at least three characters.']);
    expect(paintedControl('f_code').textContent).toContain('Use at least three characters.');

    fireEvent.change(entry, { target: { value: 'abc' } });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(paintedControl('f_code').textContent).not.toContain('Use at least three characters.');
  });

  it('names a repeating-row failure by its column label and row rather than its fieldId', () => {
    mountJourney(lineListDocument(), {
      f_lines: [{ f_line_ref: 'Roof' }, { f_line_ref: 'Cellar', f_line_qty: 5 }],
    });

    fireEvent.click(screen.getByLabelText('Submit'));

    expect(summarySentences()).toEqual([
      'Line quantity: Count at least ten of everything.',
      'Line quantity in Roof is required',
    ]);
    // The binding identifiers are the runtime's own vocabulary, never a reader's.
    expect(screen.getByRole('alert').textContent).not.toMatch(/f_line/u);
    expect(paintedControl('f_line_qty', 'Cellar').textContent).toContain(
      'Count at least ten of everything.',
    );
    expect(paintedControl('f_line_qty', 'Roof').textContent).toContain(
      'Line quantity in Roof is required',
    );

    fireEvent.change(entryOf('f_line_qty', 'Cellar'), { target: { value: '10' } });
    fireEvent.change(entryOf('f_line_qty', 'Roof'), { target: { value: '10' } });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(paintedControl('f_line_qty', 'Cellar').textContent).not.toContain(
      'Count at least ten of everything.',
    );
    expect(paintedControl('f_line_qty', 'Roof').textContent).not.toContain('is required');
  });

  it('states the sentence a required declaration authored instead of the generic one', () => {
    const document = journeyDocument({
      schemaId: 's_owner_required',
      fields: [
        {
          fieldId: 'f_owner',
          primitive: 'string',
          control: 'text',
          required: true,
          requiredMessageKey: 'l.owner.due',
          labelKey: 'l.owner',
        },
      ],
      layout: sectionOf(['f_owner']),
    });
    mountJourney(document);

    fireEvent.click(screen.getByLabelText('Submit'));

    expect(summarySentences()).toEqual(['Name the person who signs this report off.']);
    expect(paintedControl('f_owner').textContent).toContain(
      'Name the person who signs this report off.',
    );
    expect(paintedControl('f_owner').textContent).not.toContain('is required');

    fireEvent.change(entryOf('f_owner'), { target: { value: 'Dana' } });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(paintedControl('f_owner').textContent).not.toContain('Name the person');
    expect(paintedControl('f_owner').textContent).not.toContain('is required');
  });

  it('names a nested record member in its summary and inline failures, then clears both', () => {
    const document = journeyDocument({
      schemaId: 's_record_owner',
      fields: [
        {
          fieldId: 'f_report',
          primitive: 'record',
          labelKey: 'l.report',
          fields: [
            {
              fieldId: 'f_owner',
              primitive: 'string',
              control: 'text',
              required: true,
              minLength: 3,
              minLengthMessageKey: 'l.owner.short',
              labelKey: 'l.owner',
            },
          ],
        },
      ],
      layout: sectionOf(['f_report']),
    });
    mountJourney(document);

    fireEvent.click(screen.getByLabelText('Submit'));

    expect(summarySentences()).toEqual(['Report owner is required']);
    expect(paintedControl('f_owner').textContent).toContain('Report owner is required');
    expect(screen.getByRole('alert').textContent).not.toContain('f_owner');

    fireEvent.change(entryOf('f_owner'), { target: { value: 'ab' } });

    expect(summarySentences()).toEqual([
      'Report owner: Use at least three characters for the owner.',
    ]);
    expect(paintedControl('f_owner').textContent).toContain(
      'Use at least three characters for the owner.',
    );

    fireEvent.change(entryOf('f_owner'), { target: { value: 'Dana' } });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(paintedControl('f_owner').textContent).not.toContain('Use at least three characters');
    expect(paintedControl('f_owner').textContent).not.toContain('Report owner is required');
  });

  it('passes a hand-built required declaration’s params to the summary and inline sentence', () => {
    const document: CompiledSchema = {
      schemaId: 's_owner_required_params',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_owner', primitive: 'string', control: 'text', labelKey: 'l.owner' }],
      rules: [
        {
          ruleId: 'r_owner_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_owner',
          evaluateOn: 'client',
          messageKey: 'l.owner.due',
          params: { role: { kind: 'literal', domain: 'string', value: 'manager' } },
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_owner', colSpan: 1 }],
        },
      ],
    };
    const translate: RenderTranslate = (key, params) => {
      if (key !== 'l.owner.due') return journeyTranslate(key);
      const role = params?.['role'];
      return `Name the ${typeof role === 'string' ? role : 'missing role'} who signs this report off.`;
    };
    mountJourney(document, {}, translate);

    fireEvent.click(screen.getByLabelText('Submit'));

    expect(summarySentences()).toEqual(['Name the manager who signs this report off.']);
    expect(paintedControl('f_owner').textContent).toContain(
      'Name the manager who signs this report off.',
    );

    fireEvent.change(entryOf('f_owner'), { target: { value: 'Dana' } });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(paintedControl('f_owner').textContent).not.toContain('Name the manager');
    expect(paintedControl('f_owner').textContent).not.toContain('is required');
  });

  it('states a submission gate’s sentence and clears it once the gate passes', () => {
    const document = journeyDocument({
      schemaId: 's_budget_gate',
      fields: [
        { fieldId: 'f_budget', primitive: 'integer', control: 'integer', labelKey: 'l.budget' },
      ],
      rules: [
        {
          ruleId: 'r_budget_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'l.budget.gate',
          expr: 'f_budget <= 1000',
          gate: {
            hard: true,
            items: [{ itemId: 'i_budget', expr: 'f_budget <= 1000', messageKey: 'l.budget.gate' }],
          },
        },
      ],
      primaryGateId: 'r_budget_gate',
      layout: sectionOf(['f_budget']),
    });
    mountJourney(document);

    const entry = entryOf('f_budget');
    fireEvent.change(entry, { target: { value: '2000' } });
    fireEvent.click(screen.getByLabelText('Submit'));

    expect(summarySentences()).toEqual(['A budget of 1000 or less is needed to submit.']);

    fireEvent.change(entry, { target: { value: '500' } });

    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the visual heading hierarchy', () => {
  it('paints a nested heading smaller than the section that holds it', () => {
    const compiled = derivedWorklist();
    if (!compiled.ok) throw new Error('the derived-worklist artifact did not compile');
    const schema = compiled.schema;
    render(
      <FormProvider
        compiled={schema}
        initialValues={{}}
        idPrefix="derived-worklist"
        idFactory={seededIdFactory('derived-worklist')}
      >
        <RenderedForm fields={schema.fields} translate={(key) => key} />
      </FormProvider>,
    );

    // The tree translates through the key, so the section and its one child are named by key.
    const section = headingSizeOf('layout.signoff');
    const nested = headingSizeOf('layout.signoff.heading');
    expect(nested).toBeLessThan(section);
  });

  it('paints a page heading above its sections and a group title below them', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    const pageHeading = headingSizeOf('Before you start');
    const section = headingSizeOf('Your details');
    expect(pageHeading).toBeGreaterThan(section);

    fireEvent.click(screen.getByLabelText('scheduling'));
    expect(headingSizeOf('Requested window')).toBeLessThan(headingSizeOf('Who and where'));
  });
});

function FieldValueDisplay({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <Text testID={`field-value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</Text>;
}

function FormHandleCapture({
  onHandle,
}: {
  readonly onHandle: (handle: FormHandle) => void;
}): ReactElement {
  onHandle(useForm());
  return <Text testID="form-handle-capture" />;
}

describe('media capture reset ownership and storage id privacy', () => {
  const CAPTURED_MEDIA: WireRecord = {
    id: 'm_photo_internal_1',
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    byteSize: 4100,
    tags: [],
    status: 'CAPTURED',
  };

  function mediaCaptureDocument(): CompiledSchema {
    return compiledDocument({
      schemaId: 's_native_media_capture',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.photo',
          accept: ['image/jpeg'],
        },
      ],
      messages: { 'l.photo': { en: 'Site photo' } },
      layout: [
        {
          kind: 'section',
          titleKey: 'l.photo',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_photo', colSpan: 1 }],
        },
      ],
    });
  }

  it('ignores a capture resolution that settles after handle.reset()', async () => {
    const pending = Promise.withResolvers<WireRecord | undefined>();
    let handle: FormHandle | undefined;
    const schema = mediaCaptureDocument();
    const initial: WireRecord = {};
    render(
      <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
        <FormProvider
          compiled={schema}
          initialValues={initial}
          access={[{ fieldId: 'f_photo', access: 'read_write' }]}
          idPrefix="media-reset-resolve"
          idFactory={seededIdFactory('media-reset-resolve')}
        >
          <RenderedForm translate={(key) => (key === 'l.photo' ? 'Site photo' : key)} />
          <FieldValueDisplay fieldId="f_photo" />
          <FormHandleCapture
            onHandle={(next) => {
              handle = next;
            }}
          />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    act(() => {
      handle?.reset(initial);
    });

    await act(async () => {
      pending.resolve(CAPTURED_MEDIA);
      await pending.promise;
    });

    expect(JSON.parse(screen.getByTestId('field-value:f_photo').textContent ?? 'null')).toBeNull();
  });

  it('ignores a capture rejection that settles after handle.reset() without surfacing stale error text', async () => {
    const pending = Promise.withResolvers<WireRecord | undefined>();
    let handle: FormHandle | undefined;
    const schema = mediaCaptureDocument();
    const initial: WireRecord = {};
    const { container } = render(
      <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
        <FormProvider
          compiled={schema}
          initialValues={initial}
          access={[{ fieldId: 'f_photo', access: 'read_write' }]}
          idPrefix="media-reset-reject"
          idFactory={seededIdFactory('media-reset-reject')}
        >
          <RenderedForm translate={(key) => (key === 'l.photo' ? 'Site photo' : key)} />
          <FormHandleCapture
            onHandle={(next) => {
              handle = next;
            }}
          />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText('Site photo: Attach file'));
    act(() => {
      handle?.reset(initial);
    });

    await act(async () => {
      pending.reject(new Error('Camera permission revoked'));
      await pending.promise.catch(() => undefined);
    });

    expect(container.textContent).not.toContain('Camera permission revoked');
    expect(container.textContent).not.toContain(hostCopy('en').mediaFailed());
  });

  it('paints media type and size instead of the internal storage id', () => {
    const schema = mediaCaptureDocument();
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_photo: CAPTURED_MEDIA }}
        access={[{ fieldId: 'f_photo', access: 'read_write' }]}
        idPrefix="media-id-redacted"
        idFactory={seededIdFactory('media-id-redacted')}
      >
        <RenderedForm translate={(key) => (key === 'l.photo' ? 'Site photo' : key)} />
      </FormProvider>,
    );

    const text = container.textContent ?? '';
    expect(text).not.toContain('m_photo_internal_1');
    expect(text).toContain('JPEG');
    expect(text).toContain('4.1 KB');
  });
});

describe('host action rowKey forwarding', () => {
  it('omits rowKey on top-level capture controls and forwards rowKey for repeating-row controls', async () => {
    const captureMedia = vi.fn<NonNullable<HostActions['captureMedia']>>(async () => undefined);
    const captureSignature = vi.fn<NonNullable<HostActions['captureSignature']>>(
      async () => undefined,
    );
    const scanBarcode = vi.fn<NonNullable<HostActions['scanBarcode']>>(async () => undefined);
    const capturePosition = vi.fn<NonNullable<HostActions['capturePosition']>>(async () => ({
      outcome: 'denied',
    }));

    const schema = compiledDocument({
      schemaId: 's_host_action_row_keys',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_top_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.top_photo',
          accept: ['image/jpeg'],
        },
        {
          fieldId: 'f_top_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_top_code'],
          labelKey: 'l.top_sig',
        },
        {
          fieldId: 'f_top_code',
          primitive: 'string',
          control: 'barcode',
          labelKey: 'l.top_code',
        },
        {
          fieldId: 'f_top_pos',
          primitive: 'coordinate',
          control: 'map',
          labelKey: 'l.top_pos',
        },
        {
          fieldId: 'f_stops',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_stop_id' },
          labelKey: 'l.stops',
          fields: [
            { fieldId: 'f_stop_id', primitive: 'string', control: 'text', labelKey: 'l.stop_id' },
            {
              fieldId: 'f_row_photo',
              primitive: 'media_ref',
              control: 'media_capture',
              labelKey: 'l.row_photo',
              accept: ['image/jpeg'],
            },
            {
              fieldId: 'f_row_sig',
              primitive: 'signature_ref',
              control: 'signature_capture',
              covers: ['f_top_code'],
              labelKey: 'l.row_sig',
            },
            {
              fieldId: 'f_row_code',
              primitive: 'string',
              control: 'barcode',
              labelKey: 'l.row_code',
            },
            {
              fieldId: 'f_row_pos',
              primitive: 'coordinate',
              control: 'map',
              labelKey: 'l.row_pos',
            },
          ],
        },
      ],
      messages: {
        'l.section': { en: 'Deliveries' },
        'l.top_photo': { en: 'Top photo' },
        'l.top_sig': { en: 'Top signature' },
        'l.top_code': { en: 'Top barcode' },
        'l.top_pos': { en: 'Top position' },
        'l.stops': { en: 'Stops' },
        'l.stop_id': { en: 'Stop' },
        'l.row_photo': { en: 'Stop photo' },
        'l.row_sig': { en: 'Stop signature' },
        'l.row_code': { en: 'Stop barcode' },
        'l.row_pos': { en: 'Stop position' },
      },
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_top_photo', colSpan: 1 },
            { kind: 'field', fieldId: 'f_top_sig', colSpan: 1 },
            { kind: 'field', fieldId: 'f_top_code', colSpan: 1 },
            { kind: 'field', fieldId: 'f_top_pos', colSpan: 1 },
            { kind: 'field', fieldId: 'f_stops', colSpan: 1 },
          ],
        },
      ],
    });

    const labels: Readonly<Record<string, string>> = {
      'l.section': 'Deliveries',
      'l.top_photo': 'Top photo',
      'l.top_sig': 'Top signature',
      'l.top_code': 'Top barcode',
      'l.top_pos': 'Top position',
      'l.stops': 'Stops',
      'l.stop_id': 'Stop',
      'l.row_photo': 'Stop photo',
      'l.row_sig': 'Stop signature',
      'l.row_code': 'Stop barcode',
      'l.row_pos': 'Stop position',
    };

    render(
      <HostActionsContext.Provider
        value={{ captureMedia, captureSignature, scanBarcode, capturePosition }}
      >
        <FormProvider
          compiled={schema}
          initialValues={{ f_stops: [{ f_stop_id: 'dock_a' }] }}
          access={writableAccess(schema.fields)}
          idPrefix="host-row-keys"
          idFactory={seededIdFactory('host-row-keys')}
        >
          <RenderedForm translate={(key) => labels[key] ?? key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(within(paintedControl('f_top_photo')).getByLabelText('Top photo: Attach file'));
    fireEvent.click(within(paintedControl('f_top_sig')).getByLabelText('Sign Top signature'));
    fireEvent.click(
      within(paintedControl('f_top_code')).getByLabelText('Scan barcode for Top barcode'),
    );
    fireEvent.click(
      within(paintedControl('f_top_pos')).getByLabelText('Use my location for Top position'),
    );

    fireEvent.click(
      within(paintedControl('f_row_photo', 'dock_a')).getByLabelText('Stop photo: Attach file'),
    );
    fireEvent.click(
      within(paintedControl('f_row_sig', 'dock_a')).getByLabelText('Sign Stop signature'),
    );
    fireEvent.click(
      within(paintedControl('f_row_code', 'dock_a')).getByLabelText(
        'Scan barcode for Stop barcode',
      ),
    );
    fireEvent.click(
      within(paintedControl('f_row_pos', 'dock_a')).getByLabelText(
        'Use my location for Stop position',
      ),
    );

    await waitFor(() => {
      expect(captureMedia).toHaveBeenCalledTimes(2);
      expect(captureSignature).toHaveBeenCalledTimes(2);
      expect(scanBarcode).toHaveBeenCalledTimes(2);
      expect(capturePosition).toHaveBeenCalledTimes(2);
    });

    const topMediaReq = captureMedia.mock.calls[0]?.[1];
    expect(topMediaReq).toEqual({
      label: 'Top photo',
      accept: ['image/jpeg'],
      signal: expect.any(AbortSignal),
    });
    expect('rowKey' in (topMediaReq ?? {})).toBe(false);
    expect(captureMedia.mock.calls[1]).toEqual([
      'f_row_photo',
      {
        label: 'Stop photo',
        rowKey: 'dock_a',
        accept: ['image/jpeg'],
        signal: expect.any(AbortSignal),
      },
    ]);

    const topSigReq = captureSignature.mock.calls[0]?.[1];
    expect(topSigReq).toEqual({ label: 'Top signature', signal: expect.any(AbortSignal) });
    expect('rowKey' in (topSigReq ?? {})).toBe(false);
    expect(captureSignature.mock.calls[1]).toEqual([
      'f_row_sig',
      { label: 'Stop signature', rowKey: 'dock_a', signal: expect.any(AbortSignal) },
    ]);

    const topScanReq = scanBarcode.mock.calls[0]?.[1];
    expect(topScanReq).toEqual({ label: 'Top barcode', signal: expect.any(AbortSignal) });
    expect('rowKey' in (topScanReq ?? {})).toBe(false);
    expect(scanBarcode.mock.calls[1]).toEqual([
      'f_row_code',
      { label: 'Stop barcode', rowKey: 'dock_a', signal: expect.any(AbortSignal) },
    ]);

    const topPosReq = capturePosition.mock.calls[0]?.[1];
    expect(topPosReq).toEqual({ label: 'Top position', signal: expect.any(AbortSignal) });
    expect('rowKey' in (topPosReq ?? {})).toBe(false);
    expect(capturePosition.mock.calls[1]).toEqual([
      'f_row_pos',
      { label: 'Stop position', rowKey: 'dock_a', signal: expect.any(AbortSignal) },
    ]);
  });
});

describe('error summary row targeting, optional fields, and custom focus registration', () => {
  it('jumps focus to the exact repeating-row control for both required and rule blockers without passing fields', () => {
    const doc = lineListDocument();
    render(
      <FormProvider
        compiled={doc}
        initialValues={{
          f_lines: [
            { f_line_ref: 'Roof' },
            { f_line_ref: 'Cellar' },
            { f_line_ref: 'Attic', f_line_qty: 3 },
          ],
        }}
        access={writableAccess(doc.fields)}
        idPrefix="row-jump-summary"
        idFactory={seededIdFactory('row-jump-summary')}
      >
        <FormFocusProvider>
          <ErrorSummary translate={journeyTranslate} />
          <RenderedForm translate={journeyTranslate} />
        </FormFocusProvider>
      </FormProvider>,
    );

    const roofInput = entryOf('f_line_qty', 'Roof');
    const cellarInput = entryOf('f_line_qty', 'Cellar');
    const atticInput = entryOf('f_line_qty', 'Attic');

    const alert = screen.getByRole('alert');
    const buttons = within(alert).getAllByRole('button');
    expect(buttons).toHaveLength(3);

    fireEvent.click(within(alert).getByRole('button', { name: /Count at least ten/u }));
    expect(document.activeElement).toBe(atticInput);

    fireEvent.click(within(alert).getByRole('button', { name: /in Roof still needs an answer/u }));
    expect(document.activeElement).toBe(roofInput);

    fireEvent.click(
      within(alert).getByRole('button', { name: /in Cellar still needs an answer/u }),
    );
    expect(document.activeElement).toBe(cellarInput);
  });

  it('lets a custom host control register with useInputChain and InputChainContext so ErrorSummary jumps to it', () => {
    const focusSpy = vi.fn();

    function CustomTextControl({ field, a11y }: ControlComponentProps): ReactElement {
      const { setInputRef } = useInputChain(field.fieldId, field.rowKey);
      return (
        <InputChainContext.Consumer>
          {(registry) => (
            <>
              <Text testID="custom-has-registry">{String(registry !== undefined)}</Text>
              <TextInput
                {...a11y}
                value={typeof field.value === 'string' ? field.value : ''}
                onChangeText={(next) => field.setValue(next === '' ? null : next)}
                ref={(instance) => {
                  if (instance === null) {
                    setInputRef(null);
                  } else {
                    setInputRef({
                      focus: () => {
                        focusSpy();
                        instance.focus();
                      },
                    });
                  }
                }}
              />
            </>
          )}
        </InputChainContext.Consumer>
      );
    }

    const doc = journeyDocument({
      schemaId: 's_custom_focus_control',
      fields: [
        {
          fieldId: 'f_code',
          primitive: 'string',
          control: 'text',
          required: true,
          labelKey: 'l.code',
        },
      ],
      layout: sectionOf(['f_code']),
    });

    render(
      <FormProvider
        compiled={doc}
        initialValues={{}}
        access={writableAccess(doc.fields)}
        idPrefix="custom-focus"
        idFactory={seededIdFactory('custom-focus')}
      >
        <FormFocusProvider>
          <ErrorSummary translate={journeyTranslate} />
          <RenderedForm translate={journeyTranslate} components={{ text: CustomTextControl }} />
        </FormFocusProvider>
      </FormProvider>,
    );

    expect(screen.getByTestId('custom-has-registry').textContent).toBe('true');
    const shortcut = within(screen.getByRole('status')).getByRole('button', {
      name: /Asset code still needs an answer/u,
    });
    fireEvent.click(shortcut);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(entryOf('f_code'));
  });
});

describe('field.mayWrite enforcement, QuantityEntry readOnly, and write guard reset', () => {
  it('paints QuantityEntry as static read-only text when access is read_only', () => {
    const doc = compiledDocument({
      schemaId: 's_readonly_quantity',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_area',
          primitive: 'quantity',
          control: 'quantity',
          units: ['sqm', 'sqft'],
          scale: 2,
          labelKey: 'l.area',
        },
      ],
      messages: { 'l.section': { en: 'Measurements' }, 'l.area': { en: 'Floor area' } },
      layout: sectionOf(['f_area']),
    });

    render(
      <FormProvider
        compiled={doc}
        initialValues={{ f_area: { value: '125.5', unit: 'sqm' } }}
        access={[{ fieldId: 'f_area', access: 'read_only' }]}
        idPrefix="readonly-quantity"
        idFactory={seededIdFactory('readonly-quantity')}
      >
        <RenderedForm translate={(key) => (key === 'l.area' ? 'Floor area' : 'Measurements')} />
      </FormProvider>,
    );

    const region = paintedControl('f_area');
    expect(region.querySelector('input')).toBeNull();
    expect(region.querySelectorAll('[role="radio"]')).toHaveLength(0);
    expect(region.textContent).toContain('125.5 sqm');
  });

  it('disables ListEntry, QuantityEntry, DurationEntry, and BufferedEntry when mayWrite is false', () => {
    const doc = compiledDocument({
      schemaId: 's_may_write_controls',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
          labelKey: 'l.tags',
        },
        {
          fieldId: 'f_qty',
          primitive: 'quantity',
          control: 'quantity',
          units: ['kg', 'lb'],
          scale: 1,
          labelKey: 'l.qty',
        },
        {
          fieldId: 'f_dur',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
          labelKey: 'l.dur',
        },
        {
          fieldId: 'f_dec',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'l.dec',
        },
      ],
      rules: [
        {
          ruleId: 'r_disable_tags',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_tags',
          evaluateOn: 'client',
          expr: 'false',
        },
        {
          ruleId: 'r_disable_qty',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_qty',
          evaluateOn: 'client',
          expr: 'false',
        },
        {
          ruleId: 'r_disable_dur',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_dur',
          evaluateOn: 'client',
          expr: 'false',
        },
      ],
      messages: {
        'l.section': { en: 'Controls' },
        'l.tags': { en: 'Tags' },
        'l.qty': { en: 'Weight' },
        'l.dur': { en: 'Duration' },
        'l.dec': { en: 'Rate' },
      },
      layout: sectionOf(['f_tags', 'f_qty', 'f_dur', 'f_dec']),
    });

    render(
      <FormProvider
        compiled={doc}
        initialValues={{
          f_tags: ['alpha'],
          f_qty: { value: '10', unit: 'kg' },
          f_dur: { amount: 30, unit: 'minutes' },
          f_dec: '42.5',
        }}
        access={[
          { fieldId: 'f_tags', access: 'read_write' },
          { fieldId: 'f_qty', access: 'read_write' },
          { fieldId: 'f_dur', access: 'read_write' },
          { fieldId: 'f_dec', access: 'read_only' },
        ]}
        idPrefix="may-write-controls"
        idFactory={seededIdFactory('may-write-controls')}
      >
        <RenderedForm translate={(key) => key} />
      </FormProvider>,
    );

    expect(entryOf('f_tags').readOnly).toBe(true);
    expect(entryOf('f_qty').readOnly).toBe(true);
    expect(
      paintedControl('f_qty').querySelector('[role="radio"]')?.getAttribute('aria-disabled'),
    ).toBe('true');
    expect(entryOf('f_dur').readOnly).toBe(true);
    // Read-only buffered decimal stays focusable and copyable, but non-editable via `field.mayWrite`.
    expect(entryOf('f_dec').readOnly).toBe(true);
  });

  it('clears useWriteGuard refusal text cleanly on handle.reset()', async () => {
    let handle: FormHandle | undefined;
    const pending = Promise.withResolvers<string | undefined>();
    const actions: HostActions = { scanBarcode: () => pending.promise };
    const doc = compiledDocument({
      schemaId: 's_write_guard_reset',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_code',
          primitive: 'string',
          control: 'barcode',
          labelKey: 'l.code',
        },
      ],
      messages: { 'l.section': { en: 'Details' }, 'l.code': { en: 'Asset code' } },
      layout: sectionOf(['f_code']),
    });
    const labels = (key: string): string => (key === 'l.code' ? 'Asset code' : 'Details');

    const view = render(
      <HostActionsContext.Provider value={actions}>
        <FormProvider
          compiled={doc}
          initialValues={{ f_code: 'OLD-1' }}
          access={[{ fieldId: 'f_code', access: 'read_write' }]}
          idPrefix="write-guard-reset"
          idFactory={seededIdFactory('write-guard-reset')}
        >
          <RenderedForm translate={labels} />
          <FormHandleCapture
            onHandle={(next) => {
              handle = next;
            }}
          />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByLabelText(hostCopy('en').scanBarcode('Asset code')));
    view.rerender(
      <HostActionsContext.Provider value={actions}>
        <FormProvider
          compiled={doc}
          initialValues={{ f_code: 'OLD-1' }}
          access={[{ fieldId: 'f_code', access: 'read_only' }]}
          idPrefix="write-guard-reset"
          idFactory={seededIdFactory('write-guard-reset')}
        >
          <RenderedForm translate={labels} />
          <FormHandleCapture
            onHandle={(next) => {
              handle = next;
            }}
          />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    await act(async () => {
      pending.resolve('LATE-5');
      await pending.promise;
    });

    await waitFor(() => {
      expect(paintedControl('f_code').textContent).toContain(
        hostCopy('en').notEditable('Asset code', 'read_only'),
      );
    });

    act(() => {
      handle?.reset({ f_code: 'OLD-1' });
    });

    expect(paintedControl('f_code').textContent).not.toContain(
      hostCopy('en').notEditable('Asset code', 'read_only'),
    );
  });
});

describe('hidden record and repeating-row members', () => {
  const MEMBER_LABELS: Readonly<Record<string, string>> = {
    'l.section': 'Details',
    'l.toggle': 'Show conditional member',
    'l.record': 'Primary record',
    'l.visible': 'Visible sibling',
    'l.secret': 'Hidden scalar',
    'l.conditional': 'Conditional member',
    'l.nested_record': 'Hidden nested record',
    'l.nested_leaf': 'Nested leaf',
    'l.rows': 'Entries',
    'l.row_key': 'Row key',
    'l.row_note': 'Row note',
    'l.row_hidden': 'Hidden row column',
    'l.subrows': 'Nested row list',
    'l.sub_tag': 'Subitem tag',
  };

  const memberTranslate: RenderTranslate = (key) => MEMBER_LABELS[key] ?? key;

  function recordVisibilityDocument(): CompiledSchema {
    return compiledDocument({
      schemaId: 's_native_record_member_visibility',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_toggle', primitive: 'boolean', control: 'switch', labelKey: 'l.toggle' },
        {
          fieldId: 'f_record',
          primitive: 'record',
          labelKey: 'l.record',
          fields: [
            { fieldId: 'f_visible', primitive: 'string', control: 'text', labelKey: 'l.visible' },
            { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'l.secret' },
            {
              fieldId: 'f_conditional',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.conditional',
            },
            {
              fieldId: 'f_nested_record',
              primitive: 'record',
              labelKey: 'l.nested_record',
              fields: [
                {
                  fieldId: 'f_nested_leaf',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.nested_leaf',
                },
              ],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_conditional_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_conditional',
          evaluateOn: 'client',
          expr: 'f_toggle',
        },
      ],
      layout: sectionOf(['f_toggle', 'f_record']),
      messages: Object.fromEntries(
        Object.entries(MEMBER_LABELS).map(([key, text]) => [key, { en: text }]),
      ),
    });
  }

  it('omits hidden scalar and nested record members inside a visible record', () => {
    const doc = recordVisibilityDocument();
    let handle: FormHandle | undefined;
    const { container } = render(
      <FormProvider
        compiled={doc}
        initialValues={{
          f_toggle: false,
          f_record: {
            f_visible: 'open-value',
            f_secret: 'SECRET-SCALAR',
            f_nested_record: { f_nested_leaf: 'SECRET-LEAF' },
          },
        }}
        access={[
          { fieldId: 'f_toggle', access: 'read_write' },
          { fieldId: 'f_record', access: 'read_write' },
          { fieldId: 'f_visible', access: 'read_write' },
          { fieldId: 'f_secret', access: 'hidden' },
          { fieldId: 'f_conditional', access: 'read_write' },
          { fieldId: 'f_nested_record', access: 'hidden' },
          { fieldId: 'f_nested_leaf', access: 'read_write' },
        ]}
        idPrefix="native-rec-vis"
        idFactory={seededIdFactory('native-rec-vis')}
      >
        <RenderedForm translate={memberTranslate} />
        <FormHandleCapture
          onHandle={(next) => {
            handle = next;
          }}
        />
      </FormProvider>,
    );

    expect(screen.queryByTestId('control:f_secret:')).toBeNull();
    expect(screen.queryByText('Hidden scalar')).toBeNull();
    expect(screen.queryByText('Hidden nested record')).toBeNull();
    expect(screen.queryByTestId('control:f_nested_leaf:')).toBeNull();
    expect(screen.queryByTestId('control:f_conditional:')).toBeNull();
    expect(container.textContent).not.toContain('SECRET-SCALAR');
    expect(container.textContent).not.toContain('SECRET-LEAF');

    const visibleInput = entryOf('f_visible');
    fireEvent.change(visibleInput, { target: { value: 'updated-native' } });
    expect(handle?.exportSubmission()['f_record']).toEqual({ f_visible: 'updated-native' });
  });

  it('toggles a conditionally hidden record member when its visible rule flips', () => {
    const doc = recordVisibilityDocument();
    render(
      <FormProvider
        compiled={doc}
        initialValues={{ f_toggle: false, f_record: { f_visible: 'open-value' } }}
        access={writableAccess(doc.fields)}
        idPrefix="native-rec-cond"
        idFactory={seededIdFactory('native-rec-cond')}
      >
        <RenderedForm translate={memberTranslate} />
      </FormProvider>,
    );

    expect(screen.queryByTestId('control:f_conditional:')).toBeNull();

    fireEvent.click(screen.getByLabelText('Show conditional member'));
    const conditionalInput = entryOf('f_conditional');
    fireEvent.change(conditionalInput, { target: { value: 'revealed' } });
    expect(conditionalInput.value).toBe('revealed');

    fireEvent.click(screen.getByLabelText('Show conditional member'));
    expect(screen.queryByTestId('control:f_conditional:')).toBeNull();
  });

  it('omits per-row hidden members in repeating records and keeps nested list refusal working', () => {
    const doc = compiledDocument({
      schemaId: 's_native_rows_member_visibility',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          labelKey: 'l.rows',
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text', labelKey: 'l.row_key' },
            { fieldId: 'f_row_note', primitive: 'string', control: 'text', labelKey: 'l.row_note' },
            {
              fieldId: 'f_row_hidden',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.row_hidden',
            },
            {
              fieldId: 'f_subrows',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              labelKey: 'l.subrows',
              fields: [
                {
                  fieldId: 'f_sub_tag',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.sub_tag',
                },
              ],
            },
          ],
        },
      ],
      layout: sectionOf(['f_rows']),
      messages: Object.fromEntries(
        Object.entries(MEMBER_LABELS).map(([key, text]) => [key, { en: text }]),
      ),
    });

    const { container } = render(
      <FormProvider
        compiled={doc}
        initialValues={{
          f_rows: [
            { f_row_key: 'r1', f_row_note: 'visible-r1', f_row_hidden: 'SECRET-COL-1' },
            { f_row_key: 'r2', f_row_note: 'SECRET-ROW-2', f_row_hidden: 'SECRET-COL-2' },
          ],
        }}
        access={[
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_row_key', access: 'read_write' },
          { fieldId: 'f_row_note', access: 'read_write' },
          { fieldId: 'f_row_note', rowKey: 'r2', access: 'hidden' },
          { fieldId: 'f_row_hidden', access: 'hidden' },
          { fieldId: 'f_subrows', access: 'read_write' },
          { fieldId: 'f_sub_tag', access: 'read_write' },
        ]}
        idPrefix="native-rows-vis"
        idFactory={seededIdFactory('native-rows-vis')}
      >
        <RenderedForm translate={memberTranslate} />
      </FormProvider>,
    );

    expect(screen.queryByTestId('control:f_row_hidden:r1')).toBeNull();
    expect(screen.queryByTestId('control:f_row_hidden:r2')).toBeNull();
    expect(screen.queryByTestId('control:f_row_note:r2')).toBeNull();
    expect(container.textContent).not.toContain('SECRET-COL-1');
    expect(container.textContent).not.toContain('SECRET-COL-2');
    expect(container.textContent).not.toContain('SECRET-ROW-2');

    const row1Input = entryOf('f_row_note', 'r1');
    fireEvent.change(row1Input, { target: { value: 'edited-r1' } });
    expect(row1Input.value).toBe('edited-r1');

    const refusals = screen.getAllByTestId('nested-records:f_subrows');
    expect(refusals).toHaveLength(2);
    for (const refusal of refusals) {
      expect(refusal.textContent).toBe(hostCopy('en').nestedListRefused());
    }
  });

  it('omits the nested repeating-array refusal when hidden by access or a failing visible rule', () => {
    const doc = compiledDocument({
      schemaId: 's_native_rows_nested_array_visibility',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_toggle', primitive: 'boolean', control: 'switch', labelKey: 'l.toggle' },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          labelKey: 'l.rows',
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text', labelKey: 'l.row_key' },
            {
              fieldId: 'f_subrows',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              labelKey: 'l.subrows',
              fields: [
                {
                  fieldId: 'f_sub_tag',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.sub_tag',
                },
              ],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_subrows_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_subrows',
          evaluateOn: 'client',
          expr: 'f_toggle',
        },
      ],
      layout: sectionOf(['f_toggle', 'f_rows']),
      messages: Object.fromEntries(
        Object.entries(MEMBER_LABELS).map(([key, text]) => [key, { en: text }]),
      ),
    });

    const rows = [{ f_row_key: 'r1' }, { f_row_key: 'r2' }];

    // Hidden by access: refusal testID and copy are omitted even when the visible rule passes.
    const { container: hiddenByAccess, unmount } = render(
      <FormProvider
        compiled={doc}
        initialValues={{ f_toggle: true, f_rows: rows }}
        access={[
          { fieldId: 'f_toggle', access: 'read_write' },
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_row_key', access: 'read_write' },
          { fieldId: 'f_subrows', access: 'hidden' },
          { fieldId: 'f_sub_tag', access: 'read_write' },
        ]}
        idPrefix="native-subrows-access"
        idFactory={seededIdFactory('native-subrows-access')}
      >
        <RenderedForm translate={memberTranslate} />
      </FormProvider>,
    );
    expect(screen.queryByTestId('nested-records:f_subrows')).toBeNull();
    expect(hiddenByAccess.textContent).not.toContain(hostCopy('en').nestedListRefused());
    unmount();

    // Hidden by failing visible rule: omitted until toggled on, then refusal renders in each row.
    const { container: conditional } = render(
      <FormProvider
        compiled={doc}
        initialValues={{ f_toggle: false, f_rows: rows }}
        access={writableAccess(doc.fields)}
        idPrefix="native-subrows-rule"
        idFactory={seededIdFactory('native-subrows-rule')}
      >
        <RenderedForm translate={memberTranslate} />
      </FormProvider>,
    );
    expect(screen.queryByTestId('nested-records:f_subrows')).toBeNull();
    expect(conditional.textContent).not.toContain(hostCopy('en').nestedListRefused());

    fireEvent.click(screen.getByLabelText('Show conditional member'));
    const refusals = screen.getAllByTestId('nested-records:f_subrows');
    expect(refusals).toHaveLength(2);
    for (const refusal of refusals) {
      expect(refusal.textContent).toBe(hostCopy('en').nestedListRefused());
    }
  });

  it('renders nothing when Control is mounted directly against a hidden binding', () => {
    const doc = recordVisibilityDocument();
    const node = renderLayout({
      layout: [{ kind: 'field', nodeId: 'direct', fieldId: 'f_toggle', colSpan: 1, visible: true }],
      fields: doc.fields,
      translate: memberTranslate,
    })[0];
    if (node?.kind !== 'field') throw new Error('expected direct control node');

    const { container } = render(
      <FormProvider
        compiled={doc}
        initialValues={{ f_toggle: true }}
        access={[{ fieldId: 'f_toggle', access: 'hidden' }]}
        idPrefix="native-direct-hidden"
        idFactory={seededIdFactory('native-direct-hidden')}
      >
        <Control node={node} translate={memberTranslate} />
      </FormProvider>,
    );

    expect(container.innerHTML).toBe('');
  });
});

describe('write_only diagnostic message non-disclosure on native', () => {
  it('never renders a session-written write_only password value in ErrorSummary or field error detail', () => {
    const schema: CompiledSchema = {
      schemaId: 's_native_write_only_password_error',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password', labelKey: 'field.pin' },
      ],
      rules: [
        {
          ruleId: 'r_pin_min',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_echo',
          expr: {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'call', op: 'len', args: [{ kind: 'path', path: 'f_pin' }] },
              { kind: 'literal', domain: 'integer', value: 12 },
            ],
          },
          params: { pin: { kind: 'path', path: 'f_pin' } },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'section.auth',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_pin', colSpan: 1 }],
        },
      ],
      messages: {
        'section.auth': {
          en: {
            source: 'Authentication',
            nodes: [{ kind: 'content', value: 'Authentication' }],
            locale: 'en',
          },
        },
        'field.pin': {
          en: {
            source: 'Access PIN',
            nodes: [{ kind: 'content', value: 'Access PIN' }],
            locale: 'en',
          },
        },
        'validate.pin_echo': {
          en: {
            source: 'The PIN reads {pin}',
            nodes: [
              { kind: 'content', value: 'The PIN reads ' },
              { kind: 'argument', name: 'pin' },
            ],
            locale: 'en',
          },
        },
      },
    };

    function Harness(): ReactElement {
      const translate = useFormatMessage('en');
      const form = useForm();
      return (
        <>
          <ErrorSummary fields={schema.fields} translate={translate} />
          <RenderedForm fields={schema.fields} translate={translate} />
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void form.handleSubmit(() => undefined);
            }}
          >
            <Text>Submit</Text>
          </Pressable>
        </>
      );
    }

    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{}}
        access={[{ fieldId: 'f_pin', access: 'write_only' }]}
        idPrefix="native-wo-pin"
        idFactory={seededIdFactory('native-wo-pin')}
      >
        <Harness />
      </FormProvider>,
    );

    const control = screen.getByTestId('control:f_pin:');
    const input = control.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('expected masked password input');
    expect(input.type).toBe('password');

    fireEvent.change(input, { target: { value: 'PIN-9931' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    // The masked input retains the session-written value and the blocking rule fires,
    // yet neither ErrorSummary nor the field error detail may print the secret in plain text.
    expect(input.value).toBe('PIN-9931');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(container.textContent).not.toContain('PIN-9931');
  });
});
