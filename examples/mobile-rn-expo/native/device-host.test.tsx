import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider, renderLayout, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { OptionLoader, RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, FieldAccess, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type { ClosableOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import {
  Control,
  HOST_COPY_LOCALES,
  HostActionsContext,
  HostCopyContext,
  RenderedForm,
  hostCopy,
} from '@azx-pbc/axiom-native';
import App from '../App';
import { FIXTURES } from '../src/artifacts';
import type { FixtureSource } from '../src/artifacts';
import { closableStore } from '../src/__tests__/closable-store';
import type { ClosableStoreOverrides } from '../src/__tests__/closable-store';
import { hostChrome } from '../src/host-chrome';
import CacheScreen from '../src/offline/CacheScreen';
import { availabilitySource } from '../src/options';
import { admitFixture } from '../src/readiness';
import type { AdmittedFixture } from '../src/readiness';
import { pressEnabled } from './press-responder';

/**
 * Mounted regression proofs for native device host accessibility, copy, wizard state, and
 * CacheScreen SQLite handle lifetime.
 *
 * Collected automatically by `examples/mobile-rn-expo/vitest.config.mts` (`native/**\/*.test.tsx`)
 * against `react-native-web`.
 */

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

function admitted(name: string): AdmittedFixture {
  const source = fixtureNamed(name);
  const admission = admitFixture(source);
  if (admission.kind !== 'ready') throw new Error(`${name} was refused`);
  return admission;
}

function fixtureNamed(name: string): FixtureSource {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  return source;
}

function compileOrThrow(source: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(JSON.stringify(source));
  if (!result.ok) {
    throw new Error(`compile failed: ${JSON.stringify(result.diagnostics, null, 2)}`);
  }
  return result.schema;
}

function accessOf(
  fields: readonly string[],
  level: FieldAccess = 'read_write',
): readonly { readonly fieldId: string; readonly access: FieldAccess }[] {
  return fields.map((fieldId) => ({ fieldId, access: level }));
}

function translateFrom(table: Readonly<Record<string, string>>): RenderTranslate {
  return (key) => table[key] ?? key;
}

/** A boundary double over `MemoryOfflineStore` that counts open and close calls. */
interface HandleTracker {
  opens: number;
  closes: number;
  readonly backing: MemoryOfflineStore;
}

function trackedStore(
  tracker: HandleTracker,
  overrides: ClosableStoreOverrides = {},
): ClosableOfflineStore {
  tracker.opens += 1;
  return closableStore(tracker.backing, {
    ...overrides,
    close: async () => {
      tracker.closes += 1;
    },
  });
}

describe('mounted choice, disclosure, and step states expose aria-* attributes', () => {
  it('exposes aria-checked on radio options and updates it on selection', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('request-info'));

    const rating = screen.getByTestId('control:f_visit_rating:');
    const radios = [...rating.querySelectorAll('[role="radio"]')];
    expect(radios.length).toBeGreaterThan(1);
    for (const radio of radios) {
      expect(['true', 'false']).toContain(radio.getAttribute('aria-checked'));
    }

    const first = radios[0];
    if (!(first instanceof HTMLElement)) throw new Error('no first radio');
    fireEvent.click(first);
    expect(first.getAttribute('aria-checked')).toBe('true');
    const second = radios[1];
    if (!(second instanceof HTMLElement)) throw new Error('no second radio');
    expect(second.getAttribute('aria-checked')).toBe('false');
  });

  it('exposes aria-checked on boolean choice and quantity unit radios', () => {
    const doc = compileOrThrow({
      schemaId: 's_aria_radios',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_flag',
          primitive: 'boolean',
          control: 'radio',
          labelKey: 'l.flag',
          options: [
            { code: 'true', labelKey: 'l.yes' },
            { code: 'false', labelKey: 'l.no' },
          ],
        },
        {
          fieldId: 'f_area',
          primitive: 'quantity',
          control: 'quantity',
          units: ['sqm', 'sqft'],
          scale: 0,
          labelKey: 'l.area',
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_flag', colSpan: 1 },
            { kind: 'field', fieldId: 'f_area', colSpan: 1 },
          ],
        },
      ],
      messages: {
        'l.section': { en: 'Choices' },
        'l.flag': { en: 'Proceed' },
        'l.yes': { en: 'Yes' },
        'l.no': { en: 'No' },
        'l.area': { en: 'Area' },
      },
    });
    const translate = translateFrom({
      'l.section': 'Choices',
      'l.flag': 'Proceed',
      'l.yes': 'Yes',
      'l.no': 'No',
      'l.area': 'Area',
    });
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={doc}
          initialValues={{ f_flag: true }}
          access={accessOf(['f_flag', 'f_area'])}
          idPrefix="aria-radios"
          idFactory={seededIdFactory('aria-radios')}
        >
          <RenderedForm fields={doc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const yesRadio = screen.getByText('Yes').closest('[role="radio"]');
    const noRadio = screen.getByText('No').closest('[role="radio"]');
    expect(yesRadio?.getAttribute('aria-checked')).toBe('true');
    expect(noRadio?.getAttribute('aria-checked')).toBe('false');

    const sqm = screen.getByText('sqm').closest('[role="radio"]');
    const sqft = screen.getByText('sqft').closest('[role="radio"]');
    expect(sqm?.getAttribute('aria-checked')).toBe('true');
    expect(sqft?.getAttribute('aria-checked')).toBe('false');
    if (sqft instanceof HTMLElement) fireEvent.click(sqft);
    expect(sqm?.getAttribute('aria-checked')).toBe('false');
    expect(sqft?.getAttribute('aria-checked')).toBe('true');
  });

  it('exposes aria-checked on multi-select checkboxes and updates it on toggle', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));

    const channels = screen.getByTestId('control:f_channels:');
    const boxes = [...channels.querySelectorAll('[role="checkbox"]')];
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(['true', 'false']).toContain(box.getAttribute('aria-checked'));
    }

    const first = boxes[0];
    if (!(first instanceof HTMLElement)) throw new Error('no first checkbox');
    const before = first.getAttribute('aria-checked');
    fireEvent.click(first);
    expect(first.getAttribute('aria-checked')).toBe(before === 'true' ? 'false' : 'true');
  });

  it('exposes aria-expanded on collapsible section disclosures', () => {
    const doc = compileOrThrow({
      schemaId: 's_collapsible_disclosure',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          collapsible: true,
          defaultExpanded: true,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
      ],
      messages: {
        'l.section': { en: 'Notes' },
        'l.note': { en: 'Note' },
      },
    });
    const translate = translateFrom({ 'l.section': 'Notes', 'l.note': 'Note' });
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={doc}
          initialValues={{}}
          access={accessOf(['f_note'])}
          idPrefix="disclosure"
          idFactory={seededIdFactory('disclosure')}
        >
          <RenderedForm fields={doc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const toggle = screen.getByRole('button', { name: 'Hide Notes' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(toggle);
    const collapsed = screen.getByRole('button', { name: 'Show Notes' });
    expect(collapsed.getAttribute('aria-expanded')).toBe('false');
  });

  it('marks the wizard page the reader is on as current and moves it on switch', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'home-inspection' }));

    const intake = screen.getByRole('button', { name: /Intake/u });
    const safety = screen.getByRole('button', { name: /Safety checks/u });
    expect(intake.getAttribute('aria-current')).toBe('step');
    expect(safety.getAttribute('aria-current')).toBeNull();

    fireEvent.click(safety);
    expect(intake.getAttribute('aria-current')).toBeNull();
    expect(safety.getAttribute('aria-current')).toBe('step');
  });
});

describe('the host shell', () => {
  it('states which screen is open as the current page rather than selecting a button', () => {
    render(<App />);
    const signup = screen.getByRole('button', { name: 'signup' });
    const scheduling = screen.getByRole('button', { name: 'scheduling' });
    expect(signup.getAttribute('aria-current')).toBe('page');
    expect(scheduling.getAttribute('aria-current')).toBeNull();

    fireEvent.click(scheduling);

    expect(scheduling.getAttribute('aria-current')).toBe('page');
    expect(signup.getAttribute('aria-current')).toBeNull();
    // A button has no selection state: the switcher states the current page, and no chip claims
    // the tab widget's `aria-selected`.
    for (const button of screen.getAllByRole('button')) {
      expect(button.getAttribute('aria-selected')).toBeNull();
    }
  });

  it('presses the language being read and localizes the chrome around the form', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    const english = screen.getByRole('button', { name: 'en' });
    const spanish = screen.getByRole('button', { name: 'es' });
    expect(english.getAttribute('aria-pressed')).toBe('true');
    expect(spanish.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(spanish);

    expect(spanish.getAttribute('aria-pressed')).toBe('true');
    expect(english.getAttribute('aria-pressed')).toBe('false');
    // The shell around the form reads the language the form is read in, from the title down to
    // the submit control.
    const chrome = within(screen.getByTestId('screen-chrome'));
    expect(chrome.getByRole('heading').textContent).toBe(hostChrome('es').title);
    expect(screen.getByRole('button', { name: hostChrome('es').submit }).textContent).toBe(
      hostChrome('es').submit,
    );
    expect(screen.queryByText(hostChrome('en').title)).toBeNull();
  });

  it('uses the sole catalogue locale when the artifact declares no default', () => {
    const artifact = compileOrThrow({
      schemaId: 's_arabic_without_default',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
      ],
      messages: {
        'l.section': { ar: 'التفاصيل' },
        'l.note': { ar: 'الملاحظة' },
      },
    });
    const fixture: FixtureSource = {
      name: 'arabic-without-default',
      artifact,
      pin: { artifactCanonicalSha256: canonicalHash(artifact) },
      vector: { input: { values: {} }, env: {}, expectedReport: {} },
      tables: undefined,
    };

    render(<App fixtures={[fixture]} />);

    // The runtime resolves a one-locale catalogue without a default. The shell must describe that
    // same language rather than painting English chrome and a left-to-right form around it.
    expect(within(screen.getByTestId('screen-chrome')).getByRole('heading').textContent).toBe(
      hostChrome('ar').title,
    );
    expect(screen.getByTestId('screen-body').getAttribute('lang')).toBe('ar');
    expect(screen.getByTestId('screen-body').getAttribute('dir')).toBe('rtl');
  });

  it('paints a build that bundles no fixture in the shell language', () => {
    render(<App fixtures={[]} locale="fr" />);

    expect(screen.getByText(hostChrome('fr').empty).textContent).toBe(hostChrome('fr').empty);
    expect(screen.queryByText(hostChrome('en').empty)).toBeNull();
  });

  it('localizes a refusal in the stale artifact’s language and hides its digests', () => {
    const moved = fixtureNamed('signup');
    const readable = admitFixture(moved);
    if (readable.kind !== 'ready') throw new Error('the original fixture was not readable');
    // The artifact is readable and declares Spanish, but its bytes no longer match the pin. Its
    // refusal should not fall back to English merely because no form session may open.
    const stale: FixtureSource = {
      ...moved,
      artifact: { ...readable.artifact, defaultLocale: 'es' },
    };
    const admission = admitFixture(stale);
    if (admission.kind !== 'refused') throw new Error('the moved artifact was admitted');

    render(<App fixtures={[stale]} />);

    expect(screen.getByRole('alert').textContent).toContain(hostCopy('es').cacheOffline());
    expect(screen.getByTestId('stale-reason').textContent).toBe(
      hostCopy('es').cacheRefusal(admission.refusal),
    );
    expect(screen.getByTestId('stale-reason').textContent).not.toMatch(/[0-9a-f]{64}/u);
  });

  it('paints a structurally malformed fixture as a refusal instead of throwing out of the app', () => {
    const broken: FixtureSource = {
      ...fixtureNamed('signup'),
      artifact: { schemaId: 's_not_a_compiled_artifact' },
    };
    const admission = admitFixture(broken);
    expect(admission.kind).toBe('malformed');

    render(<App fixtures={[broken]} />);

    expect(screen.getByRole('alert').textContent).toContain(hostCopy('en').cacheOffline());
    expect(screen.getByTestId('stale-reason').textContent).toBe(
      hostCopy('en').cacheOpenFailedDetail(),
    );
    expect(screen.queryByTestId('control:f_full_name:')).toBeNull();
  });

  it('localizes a malformed vector in its readable artifact’s language', () => {
    const source = fixtureNamed('signup');
    const readable = admitFixture(source);
    if (readable.kind !== 'ready') throw new Error('the original fixture was not readable');
    const artifact = { ...readable.artifact, defaultLocale: 'es' };
    const vector = source.vector as {
      readonly input: { readonly values: Readonly<Record<string, unknown>> };
    };
    const broken: FixtureSource = {
      ...source,
      artifact,
      pin: { artifactCanonicalSha256: canonicalHash(artifact) },
      vector: {
        ...vector,
        input: {
          ...vector.input,
          values: { ...vector.input.values, f_full_name: 42 },
        },
      },
    };

    render(<App fixtures={[broken]} />);

    expect(screen.getByRole('alert').textContent).toContain(hostCopy('es').cacheOffline());
    expect(screen.getByTestId('stale-reason').textContent).toBe(
      hostCopy('es').cacheOpenFailedDetail(),
    );
    expect(screen.queryByTestId('control:f_full_name:')).toBeNull();
  });

  it('names the signer stand-in on the forms that sign, and steps aside for a host signer', () => {
    const view = render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));
    // A form with nothing to sign has no ceremony to describe.
    expect(screen.queryByTestId('demo-signer')).toBeNull();

    fireEvent.click(screen.getByLabelText('request-info'));
    expect(screen.getByTestId('demo-signer').textContent).toBe(hostChrome('en').demoSigner);
    view.unmount();

    render(<App actions={{ captureSignature: async () => undefined }} />);
    fireEvent.click(screen.getByLabelText('request-info'));
    expect(screen.queryByTestId('demo-signer')).toBeNull();
  });

  it('signs with the host’s media capture port and settles without a failure', async () => {
    const captureMedia = vi.fn(async () => ({
      id: 'demo_sig_1',
      sha256: 'a'.repeat(64),
      mime: 'image/png',
      byteSize: 512,
      tags: ['demo'],
      status: 'CAPTURED',
    }));
    render(<App actions={{ captureMedia }} />);
    fireEvent.click(screen.getByLabelText('request-info'));

    const sign = screen.getByRole('button', {
      name: hostCopy('en').captureSignature('Signature (required)'),
    });
    fireEvent.click(sign);

    // The reference signer asks the device for the image the signature is drawn on, so a host
    // that supplies captureMedia is the one the signature's media reference comes from rather
    // than a minted placeholder id.
    // The ceremony settles through the session's write, which this lane schedules across a
    // mounted form; the wait is stated rather than left to the 1s default this shared worker
    // sometimes misses on a loaded machine.
    await waitFor(
      () => {
        expect(captureMedia).toHaveBeenCalledWith('f_signature', {
          accept: ['image/*'],
          label: 'Signature',
          signal: expect.any(AbortSignal),
        });
      },
      { timeout: 5_000 },
    );
    await waitFor(
      () => {
        expect(sign.getAttribute('aria-disabled')).toBeNull();
      },
      { timeout: 5_000 },
    );
    expect(captureMedia).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(hostCopy('en').captureFailed())).toBeNull();
  });

  it('paints the cached screen’s loading line in the shell’s language while it loads', async () => {
    // A fresh module graph leaves the lazy screen unresolved, and a module that never settles
    // holds the Suspense fallback on screen: the timing is the test's, not the runner's.
    vi.resetModules();
    vi.doMock('../src/offline/CacheScreen', () => new Promise<never>(() => undefined));
    try {
      const { default: FreshApp } = await import('../App');
      render(<FreshApp locale="es" />);
      fireEvent.click(screen.getByLabelText('cache'));
      // The fallback is the shell's language, not the artifact default of the fixture that was
      // open a moment ago.
      expect((await screen.findByText(hostCopy('es').cacheLoading())).textContent).toBe(
        hostCopy('es').cacheLoading(),
      );
      expect(screen.queryByText(hostCopy('en').cacheLoading())).toBeNull();
    } finally {
      vi.doUnmock('../src/offline/CacheScreen');
      vi.resetModules();
    }
  });
});

describe('field errors link to inputs via aria-invalid and aria-describedby', () => {
  it('marks an invalid text input with aria-invalid and connects its error element via aria-describedby', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));

    const control = screen.getByTestId('control:f_full_name:');
    const input = control.querySelector('input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no full name input');

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);

    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    expect(describedBy).not.toBe('');
    const ids = describedBy.split(/\s+/u).filter((token) => token !== '');
    const describedText = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(describedText).toContain('required');
  });

  it('connects a non-blocking warning via aria-describedby without marking the input invalid', () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('signup'));

    const input = document.querySelector('[data-testid="control:f_site:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no website input');
    fireEvent.change(input, { target: { value: 'not-a-url' } });

    expect(input.getAttribute('aria-invalid')).not.toBe('true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    expect(describedBy).not.toBe('');
    const ids = describedBy.split(/\s+/u).filter((token) => token !== '');
    const describedText = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(describedText).toContain('This is not a website address.');
  });

  it('marks a buffered input invalid and links its parse refusal via aria-describedby', () => {
    const doc = compileOrThrow({
      schemaId: 's_buffered_invalid',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_count', primitive: 'integer', control: 'integer', labelKey: 'l.count' },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_count', colSpan: 1 }],
        },
      ],
      messages: {
        'l.section': { en: 'Numbers' },
        'l.count': { en: 'Count' },
      },
    });
    const translate = translateFrom({ 'l.section': 'Numbers', 'l.count': 'Count' });
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={doc}
          initialValues={{}}
          access={accessOf(['f_count'])}
          idPrefix="buf-err"
          idFactory={seededIdFactory('buf-err')}
        >
          <RenderedForm fields={doc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const input = document.querySelector('[data-testid="control:f_count:"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no count input');
    fireEvent.change(input, { target: { value: '12.5' } });

    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    const ids = describedBy.split(/\s+/u).filter((token) => token !== '');
    const describedText = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(describedText).toContain('no decimal point');
  });
});

describe('signature field with no signer paints localized signatureUnavailable copy', () => {
  it.each(HOST_COPY_LOCALES)(
    'displays the %s signatureUnavailable sentence when captureSignature is absent',
    (locale) => {
      const fixture = admitted('request-info');
      const copy = hostCopy(locale);
      render(
        <HostCopyContext.Provider value={copy}>
          <FormProvider
            compiled={fixture.artifact}
            initialValues={{}}
            access={accessOf(['f_signature'])}
            idFactory={seededIdFactory(`sig-${locale}`)}
          >
            <RenderedForm
              fields={fixture.artifact.fields}
              translate={(key) => (key === 'field.signature' ? 'Consent' : key)}
            />
          </FormProvider>
        </HostCopyContext.Provider>,
      );

      const control = screen.getByTestId('control:f_signature:');
      expect(control.textContent).toContain(copy.signatureUnavailable('Consent'));
      expect(screen.queryByLabelText(copy.captureSignature('Consent'))).toBeNull();
    },
  );
});

describe('availability field with unset dependencies explains missing prerequisites', () => {
  it('explains missing date prerequisites instead of claiming no options are offered', async () => {
    const fixture = admitted('scheduling');
    const translate = translateFrom({
      'field.start_date': 'Start date',
      'field.end_date': 'End date',
      'field.slot': 'Visit slot',
    });
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{}}
          access={accessOf(['f_start_date', 'f_end_date', 'f_slot'])}
          idFactory={seededIdFactory('sched-missing')}
          optionSources={{ s_availability: availabilitySource }}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const slot = screen.getByTestId('control:f_slot:');
    await waitFor(() => {
      expect(slot.textContent).toContain(
        hostCopy('en').optionsNeedDependencies(['Start date', 'End date']),
      );
    });
    expect(slot.textContent).not.toContain(hostCopy('en').emptyOptions());
  });

  it('names only the still-missing prerequisite when one date is already filled', async () => {
    const fixture = admitted('scheduling');
    const translate = translateFrom({
      'field.start_date': 'Start date',
      'field.end_date': 'End date',
      'field.slot': 'Visit slot',
    });
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{ f_start_date: '2026-09-01' }}
          access={accessOf(['f_start_date', 'f_end_date', 'f_slot'])}
          idFactory={seededIdFactory('sched-partial')}
          optionSources={{ s_availability: availabilitySource }}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const slot = screen.getByTestId('control:f_slot:');
    await waitFor(() => {
      expect(slot.textContent).toContain(hostCopy('en').optionsNeedDependencies(['End date']));
    });
    expect(slot.textContent).not.toContain('Start date');
  });

  it('still reports emptyOptions when prerequisites are met and the loader returns no items', async () => {
    const fixture = admitted('scheduling');
    const emptyLoader: OptionLoader = async () => ({ items: [], nextCursor: null });
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{ f_start_date: '2026-09-01', f_end_date: '2026-09-02' }}
          access={accessOf(['f_start_date', 'f_end_date', 'f_slot'])}
          idFactory={seededIdFactory('sched-empty')}
          optionSources={{ s_availability: emptyLoader }}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    expect(await screen.findByText(hostCopy('en').emptyOptions())).toBeDefined();
  });
});

describe('CacheScreen handle lifetime, clean alerts, and principal', () => {
  it('closes the SQLite handle on unmount after reaching ready state and queues principal', async () => {
    const tracker: HandleTracker = { opens: 0, closes: 0, backing: new MemoryOfflineStore() };
    const { unmount } = render(
      <CacheScreen openStore={async () => trackedStore(tracker)} principal="user:field-tech-42" />,
    );

    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });
    expect(tracker.opens).toBe(1);
    expect(tracker.closes).toBe(0);

    fireEvent.click(submitButton);
    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
    });

    const submissions = await tracker.backing.readSubmissions();
    expect(submissions).toHaveLength(1);
    expect(submissions[0]?.submission.principal).toBe('user:field-tech-42');

    unmount();
    expect(tracker.opens).toBe(1);
    expect(tracker.closes).toBe(1);
  });

  it('defaults SubmissionEnvelope.principal to a non-blank local device authority', async () => {
    const tracker: HandleTracker = { opens: 0, closes: 0, backing: new MemoryOfflineStore() };
    const { unmount } = render(<CacheScreen openStore={async () => trackedStore(tracker)} />);

    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });
    fireEvent.click(submitButton);
    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
    });

    const submissions = await tracker.backing.readSubmissions();
    expect(submissions).toHaveLength(1);
    expect(submissions[0]?.submission.principal).toBe('device:local');

    unmount();
    expect(tracker.closes).toBe(1);
  });

  it('closes the handle on error and retry, keeping machine codes out of visible alert text', async () => {
    const tracker: HandleTracker = { opens: 0, closes: 0, backing: new MemoryOfflineStore() };
    let attempts = 0;
    const { unmount } = render(
      <CacheScreen
        openStore={async () => {
          attempts += 1;
          if (attempts === 1) {
            return trackedStore(tracker, {
              publish: async () => ({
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
              }),
            });
          }
          if (attempts === 2) {
            return trackedStore(tracker, {
              readArtifact: async () => {
                throw new Error('SQLITE_CORRUPT: raw internal engine detail');
              },
            });
          }
          return trackedStore(tracker);
        }}
      />,
    );

    // Attempt 1: publish refusal closes handle immediately and hides raw machine code.
    const conflictAlert = await screen.findByTestId('cache-failure:dataset_conflict');
    expect(conflictAlert.textContent).not.toContain('dataset_conflict');
    expect(conflictAlert.textContent).not.toContain('aaaa');
    expect(tracker.opens).toBe(1);
    expect(tracker.closes).toBe(1);

    // Retry 1 -> Attempt 2: thrown error closes handle and hides raw error.message.
    fireEvent.click(screen.getByRole('button', { name: hostCopy('en').cacheRetry() }));
    const errorAlert = await screen.findByTestId('cache-failure');
    expect(errorAlert.textContent).toContain(hostCopy('en').cacheOpenFailedDetail());
    expect(errorAlert.textContent).not.toContain('SQLITE_CORRUPT');
    expect(tracker.opens).toBe(2);
    expect(tracker.closes).toBe(2);

    // Retry 2 -> Attempt 3: succeeds; unmount closes the third handle.
    fireEvent.click(screen.getByRole('button', { name: hostCopy('en').cacheRetry() }));
    await screen.findByRole('button', { name: hostCopy('en').cacheSubmit() });
    expect(tracker.opens).toBe(3);
    expect(tracker.closes).toBe(2);

    unmount();
    expect(tracker.opens).toBe(3);
    expect(tracker.closes).toBe(3);
  });

  it('closes the handle on offline admission refusal and hides the refusal reason code', async () => {
    const tracker: HandleTracker = { opens: 0, closes: 0, backing: new MemoryOfflineStore() };
    const { unmount } = render(
      <CacheScreen
        openStore={async () =>
          trackedStore(tracker, {
            readDatasets: async () => [],
          })
        }
      />,
    );

    const refusalAlert = await screen.findByTestId('cache-refusal:table_missing');
    expect(refusalAlert.textContent).toContain(hostCopy('en').cacheOffline());
    expect(refusalAlert.textContent).not.toContain('table_missing');
    expect(tracker.opens).toBe(1);
    expect(tracker.closes).toBe(1);

    unmount();
    expect(tracker.closes).toBe(1);
  });

  it('hides raw error messages on submit write failure', async () => {
    const tracker: HandleTracker = { opens: 0, closes: 0, backing: new MemoryOfflineStore() };
    const { unmount } = render(
      <CacheScreen
        openStore={async () =>
          trackedStore(tracker, {
            enqueue: async () => {
              throw new Error('SQLITE_FULL: database or disk is full');
            },
          })
        }
      />,
    );

    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });
    fireEvent.click(submitButton);

    const writeAlert = await screen.findByTestId('cache-submit-failure');
    expect(writeAlert.textContent).toContain(hostCopy('en').cacheSubmitWriteFailed());
    expect(writeAlert.textContent).not.toContain('SQLITE_FULL');

    unmount();
    expect(tracker.opens).toBe(1);
    expect(tracker.closes).toBe(1);
  });

  it('closes a handle whose open resolves after the screen has unmounted (cancel exit)', async () => {
    const tracker: HandleTracker = { opens: 0, closes: 0, backing: new MemoryOfflineStore() };
    let resolveOpen: ((store: ClosableOfflineStore) => void) | undefined;
    const pendingOpen = new Promise<ClosableOfflineStore>((resolve) => {
      resolveOpen = resolve;
    });

    const { unmount } = render(<CacheScreen locale="es" openStore={() => pendingOpen} />);
    expect(screen.getByText(hostCopy('es').cacheLoading())).toBeDefined();

    unmount();
    resolveOpen?.(trackedStore(tracker));
    await waitFor(() => {
      expect(tracker.opens).toBe(1);
      expect(tracker.closes).toBe(1);
    });
  });
});

describe('wizard step switches preserve section collapse and row refusal state', () => {
  const wizardDoc = compileOrThrow({
    schemaId: 's_wizard_state',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        labelKey: 'l.rows',
        fields: [
          { fieldId: 'f_code', primitive: 'integer', control: 'integer', labelKey: 'l.code' },
        ],
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 'step_one',
            titleKey: 'l.step_one',
            columns: 1,
            children: [
              {
                kind: 'section',
                titleKey: 'l.section',
                columns: 1,
                collapsible: true,
                defaultExpanded: true,
                children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
              },
            ],
          },
          {
            kind: 'step',
            stepId: 'step_two',
            titleKey: 'l.step_two',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
          },
        ],
      },
    ],
    messages: {
      'l.step_one': { en: 'Step One' },
      'l.step_two': { en: 'Step Two' },
      'l.section': { en: 'Details' },
      'l.note': { en: 'Note' },
      'l.rows': { en: 'Items' },
      'l.code': { en: 'Code' },
    },
  });

  const translate = translateFrom({
    'l.step_one': 'Step One',
    'l.step_two': 'Step Two',
    'l.section': 'Details',
    'l.note': 'Note',
    'l.rows': 'Items',
    'l.code': 'Code',
  });

  it('keeps a collapsed section closed and a row refusal visible after switching steps and returning', () => {
    const initial: Readonly<Record<string, WireValue>> = { f_rows: [{ f_code: 1 }] };
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={wizardDoc}
          initialValues={initial}
          access={accessOf(['f_note', 'f_rows', 'f_code'])}
          idPrefix="wiz-state"
          idFactory={seededIdFactory('wiz-state')}
        >
          <RenderedForm fields={wizardDoc.fields} translate={translate} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    // Step 1: collapse the section.
    expect(screen.getByTestId('control:f_note:')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Details' }));
    expect(screen.queryByTestId('control:f_note:')).toBeNull();

    // Step 2: trigger a structural row refusal on append (natural key is integer, generated key is string).
    fireEvent.click(screen.getByRole('button', { name: /Step Two/u }));
    expect(screen.getByTestId('step:step_two')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: hostCopy('en').addRow() }));
    expect(screen.getByRole('alert').textContent).toContain(hostCopy('en').rowAddFailed());

    // Return to Step 1: collapsed section stays collapsed.
    fireEvent.click(screen.getByRole('button', { name: /Step One/u }));
    expect(screen.queryByTestId('control:f_note:')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show Details' }).getAttribute('aria-expanded')).toBe(
      'false',
    );

    // Return to Step 2: row refusal message is still painted.
    fireEvent.click(screen.getByRole('button', { name: /Step Two/u }));
    expect(screen.getByRole('alert').textContent).toContain(hostCopy('en').rowAddFailed());
  });
});

describe('write_only media capture on native', () => {
  it.each([
    { mode: 'empty', initial: null },
    {
      mode: 'stored',
      initial: {
        id: 'm_server_secret',
        sha256: 'b'.repeat(64),
        mime: 'audio/wav',
        byteSize: 512,
        status: 'READY',
        tags: [],
      },
    },
  ])('captures a $mode write_only media_ref without disclosure', async ({ initial }) => {
    const doc = compileOrThrow({
      schemaId: 'native_write_only_media',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_voice',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.voice',
          accept: ['audio/*'],
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_voice', colSpan: 1 }],
        },
      ],
      messages: {
        'l.voice': { en: 'Voice note' },
        'l.section': { en: 'Evidence' },
      },
    });
    const copy = hostCopy('en');
    render(
      <HostCopyContext.Provider value={copy}>
        <HostActionsContext.Provider
          value={{
            captureMedia: async () => ({
              id: 'm_wo_1',
              sha256: 'a'.repeat(64),
              mime: 'audio/wav',
              byteSize: 256,
              status: 'READY',
              tags: [],
            }),
          }}
        >
          <FormProvider
            compiled={doc}
            initialValues={{ f_voice: initial }}
            access={accessOf(['f_voice'], 'write_only')}
            idPrefix="native-wo-media"
            idFactory={seededIdFactory('native-wo-media')}
          >
            <RenderedForm
              fields={doc.fields}
              translate={translateFrom({ 'l.voice': 'Voice note', 'l.section': 'Evidence' })}
            />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>,
    );

    const attach = screen.getByRole('button', { name: `Voice note: ${copy.attachMedia()}` });
    const control = screen.getByTestId('control:f_voice:');
    if (initial !== null) {
      const note = within(control).getByText(/The server did not send this value/u);
      expect(control.textContent).not.toContain('m_server_secret');
      expect((attach.getAttribute('aria-describedby') ?? '').split(/\s+/u)).toContain(note.id);
    }

    fireEvent.click(attach);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: copy.removeMedia('Voice note') })).toBeDefined();
    });
    expect(control.textContent).not.toContain('The server did not send this value.');
  });
});

describe('a media capture whose access is revoked while it is in flight', () => {
  function VoiceValue(): ReactElement {
    const field = useField('f_voice');
    return <span data-testid="value:revoked-f_voice">{JSON.stringify(field.value ?? null)}</span>;
  }

  it('states the refusal when the value becomes read-only', async () => {
    const doc = compileOrThrow({
      schemaId: 'native_media_access_revoked',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_voice',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.voice',
          accept: ['audio/*'],
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_voice', colSpan: 1 }],
        },
      ],
      messages: {
        'l.voice': { en: 'Voice note' },
        'l.section': { en: 'Evidence' },
      },
    });
    const pending = Promise.withResolvers<WireRecord | undefined>();
    const copy = hostCopy('en');
    const surface = (access: FieldAccess): ReactElement => (
      <HostCopyContext.Provider value={copy}>
        <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
          <FormProvider
            compiled={doc}
            initialValues={{ f_voice: null }}
            access={accessOf(['f_voice'], access)}
            idPrefix="native-media-access-revoked"
            idFactory={seededIdFactory('native-media-access-revoked')}
          >
            <RenderedForm
              fields={doc.fields}
              translate={translateFrom({ 'l.voice': 'Voice note', 'l.section': 'Evidence' })}
            />
            <VoiceValue />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>
    );
    const view = render(surface('read_write'));
    fireEvent.click(screen.getByRole('button', { name: `Voice note: ${copy.attachMedia()}` }));
    view.rerender(surface('read_only'));

    pending.resolve({
      id: 'm_late',
      sha256: 'a'.repeat(64),
      mime: 'audio/wav',
      byteSize: 256,
      status: 'READY',
      tags: [],
    });

    // Read-only keeps the media component mounted, so its late completion reaches the guarded
    // write. The engine refuses it and the reader gets the same visible refusal as every other
    // control, rather than a capture that disappears without an answer.
    expect((await screen.findByRole('alert')).textContent).toBe(
      copy.notEditable('Voice note', 'read_only'),
    );
    expect(screen.getByTestId('value:revoked-f_voice').textContent).toBe('null');
  });
});

describe('a media control rebound to another binding', () => {
  function mediaNode(schema: CompiledSchema, fieldId: string): RenderControlNode {
    const [node] = renderLayout({
      layout: [{ kind: 'field', nodeId: 'selected', fieldId, colSpan: 1, visible: true }],
      fields: schema.fields,
      translate: translateFrom({ 'l.voice': 'Voice note', 'l.section': 'Evidence' }),
    });
    if (node?.kind !== 'field') throw new Error('the rebind fixture painted no media control');
    return node;
  }

  function FieldValueReaders(): ReactElement {
    const voice = useField('f_voice');
    const other = useField('f_other');
    return (
      <>
        <span data-testid="value:f_voice">{JSON.stringify(voice.value ?? null)}</span>
        <span data-testid="value:f_other">{JSON.stringify(other.value ?? null)}</span>
      </>
    );
  }

  it('ignores a capture settlement for the binding it no longer shows', async () => {
    const doc = compileOrThrow({
      schemaId: 'native_media_rebind',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_voice',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.voice',
          accept: ['audio/*'],
        },
        {
          fieldId: 'f_other',
          primitive: 'media_ref',
          control: 'media_capture',
          labelKey: 'l.voice',
          accept: ['audio/*'],
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_voice', colSpan: 1 }],
        },
      ],
      messages: { 'l.voice': { en: 'Voice note' }, 'l.section': { en: 'Evidence' } },
    });
    const pending = Promise.withResolvers<WireRecord | undefined>();
    const surface = (fieldId: string): ReactElement => (
      <HostCopyContext.Provider value={hostCopy('en')}>
        <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
          <FormProvider
            compiled={doc}
            initialValues={{ f_voice: null, f_other: null }}
            access={accessOf(['f_voice', 'f_other'])}
            idPrefix="native-media-rebind"
            idFactory={seededIdFactory('native-media-rebind')}
          >
            <Control node={mediaNode(doc, fieldId)} translate={translateFrom({})} />
            <FieldValueReaders />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>
    );
    const view = render(surface('f_voice'));
    fireEvent.click(
      screen.getByRole('button', { name: `Voice note: ${hostCopy('en').attachMedia()}` }),
    );
    view.rerender(surface('f_other'));

    pending.resolve({
      id: 'm_late',
      sha256: 'a'.repeat(64),
      mime: 'audio/wav',
      byteSize: 256,
      status: 'READY',
      tags: [],
    });
    await pending.promise;
    await Promise.resolve();

    expect(screen.getByTestId('value:f_voice').textContent).toBe('null');
    expect(screen.getByTestId('value:f_other').textContent).toBe('null');
  });
});

describe('a media_ref array on native', () => {
  /** A `media_ref[]` binding whose rows the session names, so an append has somewhere to land. */
  function arrayDoc(schemaId: string): CompiledSchema {
    return compileOrThrow({
      schemaId,
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_photos',
          primitive: 'array',
          control: 'tags',
          labelKey: 'l.photos',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_photos', colSpan: 1 }],
        },
      ],
      messages: {
        'l.photos': { en: 'Photos' },
        'l.section': { en: 'Evidence' },
      },
    });
  }

  const CAPTURE = async (): Promise<WireRecord> => ({
    id: 'm_photo_1',
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    byteSize: 4096,
    status: 'READY',
    tags: [],
  });

  function surface(
    doc: CompiledSchema,
    options: {
      readonly access: FieldAccess;
      readonly redacted?: boolean;
      readonly initialValues?: WireRecord;
    },
  ): ReactElement {
    return (
      <HostCopyContext.Provider value={hostCopy('en')}>
        <HostActionsContext.Provider value={{ captureMedia: CAPTURE }}>
          <FormProvider
            compiled={doc}
            initialValues={options.initialValues ?? {}}
            access={accessOf(['f_photos'], options.access)}
            {...(options.redacted === true ? { redacted: [{ fieldId: 'f_photos' }] } : {})}
            idPrefix="native-media-array"
            idFactory={seededIdFactory('native-media-array')}
          >
            <RenderedForm
              fields={doc.fields}
              translate={translateFrom({ 'l.photos': 'Photos', 'l.section': 'Evidence' })}
            />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>
    );
  }

  it('offers capture on an empty writable list', () => {
    const copy = hostCopy('en');
    render(surface(arrayDoc('native_media_array_write'), { access: 'read_write' }));
    expect(screen.getByRole('button', { name: `Photos: ${copy.attachMedia()}` })).toBeDefined();
  });

  it('fills an empty write_only list and paints the row it committed', async () => {
    // A blind list the record holds nothing in is the control's to fill: the session's own append
    // delivers the list it wrote, so the reader sees the attachment instead of an empty list.
    const copy = hostCopy('en');
    render(surface(arrayDoc('native_media_array_write_only_fill'), { access: 'write_only' }));
    fireEvent.click(screen.getByRole('button', { name: `Photos: ${copy.attachMedia()}` }));
    await waitFor(() => {
      expect(screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'))).toHaveLength(1);
    });
    expect(screen.getByRole('button', { name: `Photos: ${copy.attachMedia()}` })).toBeDefined();
  });

  it('offers no capture on a write_only list that already holds rows', () => {
    const copy = hostCopy('en');
    render(
      surface(arrayDoc('native_media_array_write_only_stored'), {
        access: 'write_only',
        initialValues: {
          f_photos: [
            {
              id: 'm_photo_1',
              sha256: 'a'.repeat(64),
              mime: 'image/jpeg',
              byteSize: 4096,
              status: 'READY',
              tags: [],
            },
          ],
        },
      }),
    );
    expect(screen.queryByRole('button', { name: `Photos: ${copy.attachMedia()}` })).toBeNull();
  });

  it('keeps the surviving row mounted when one of two identical references is removed', () => {
    const copy = hostCopy('en');
    const reference: WireRecord = {
      id: 'm_photo_1',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      byteSize: 4096,
      status: 'READY',
      tags: [],
    };
    render(
      surface(arrayDoc('native_media_array_duplicate_rows'), {
        access: 'read_write',
        initialValues: { f_photos: [reference, reference] },
      }),
    );
    // Both rows hold the same reference, so they state the same name and the same remove label.
    // The rows are the session's identities, so removing the first leaves the *second* element
    // mounted; a key derived from the value would reconcile the survivor as the removed row and
    // render a fresh element in its place.
    const before = screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'));
    expect(before).toHaveLength(2);
    const [first, later] = before;
    if (first === undefined || later === undefined) throw new Error('expected two rows');
    fireEvent.click(first);
    const after = screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'));
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(later);
  });

  /** A `media_ref[]` that lives inside a repeating record row, which the engine does not address. */
  function nestedMediaDoc(schemaId: string): CompiledSchema {
    return compileOrThrow({
      schemaId,
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_visits',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          labelKey: 'l.visits',
          fields: [
            {
              fieldId: 'f_photos',
              primitive: 'array',
              control: 'tags',
              labelKey: 'l.photos',
              rowKey: { mode: 'assigned' },
              items: { primitive: 'media_ref' },
            },
          ],
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_visits', colSpan: 1 }],
        },
      ],
      messages: {
        'l.visits': { en: 'Visits' },
        'l.photos': { en: 'Photos' },
        'l.section': { en: 'Evidence' },
      },
    });
  }

  function nestedSurface(
    doc: CompiledSchema,
    initialValues: WireRecord,
    overlay?: NonNullable<Parameters<typeof FormProvider>[0]['overlay']>,
  ): ReactElement {
    return (
      <HostCopyContext.Provider value={hostCopy('en')}>
        <HostActionsContext.Provider value={{ captureMedia: CAPTURE }}>
          <FormProvider
            compiled={doc}
            initialValues={initialValues}
            {...(overlay === undefined
              ? { access: accessOf(['f_visits', 'f_photos']) }
              : { overlay })}
            idPrefix="native-nested-media"
            idFactory={seededIdFactory('native-nested-media')}
          >
            <RenderedForm
              fields={doc.fields}
              translate={translateFrom({
                'l.visits': 'Visits',
                'l.photos': 'Photos',
                'l.section': 'Evidence',
              })}
            />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>
    );
  }

  it('fills an empty write_only list inside a record row and paints the row it committed', async () => {
    // A blind list the record holds nothing in is fillable inside a row for the same reason it is
    // at the top level.
    const copy = hostCopy('en');
    render(
      nestedSurface(
        nestedMediaDoc('native_nested_media_blind'),
        { f_visits: [{}] },
        {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_photos', access: 'write_only' }],
        },
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: `Photos: ${copy.attachMedia()}` }));
    await waitFor(() => {
      expect(screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'))).toHaveLength(1);
    });
  });

  it('keeps the surviving row mounted when one of two identical references leaves a record row', () => {
    const copy = hostCopy('en');
    const reference: WireRecord = {
      id: 'm_photo_1',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      byteSize: 4096,
      status: 'READY',
      tags: [],
    };
    render(
      nestedSurface(nestedMediaDoc('native_nested_media_duplicate_rows'), {
        f_visits: [{ f_photos: [reference, reference] }],
      }),
    );
    // The engine addresses no row of a list inside a repeating record row, so this list's keys are
    // its own: the survivor keeps the key it had, rather than inheriting the removed row's.
    const before = screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'));
    expect(before).toHaveLength(2);
    const [first, later] = before;
    if (first === undefined || later === undefined) throw new Error('expected two rows');
    fireEvent.click(first);
    const after = screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'));
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(later);
  });

  it('removes only one duplicate when the same stale row button fires twice', () => {
    const copy = hostCopy('en');
    const reference: WireRecord = {
      id: 'm_photo_1',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      byteSize: 4096,
      status: 'READY',
      tags: [],
    };
    render(
      nestedSurface(nestedMediaDoc('native_nested_media_double_remove'), {
        f_visits: [{ f_photos: [reference, reference] }],
      }),
    );
    const [first] = screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'));
    if (first === undefined) throw new Error('expected the first row');

    act(() => {
      first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'))).toHaveLength(1);
  });

  it('keeps the surviving row mounted when a capture appends after a duplicate left a record row', async () => {
    const copy = hostCopy('en');
    const reference: WireRecord = {
      id: 'm_photo_1',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      byteSize: 4096,
      status: 'READY',
      tags: [],
    };
    render(
      nestedSurface(nestedMediaDoc('native_nested_media_append_rows'), {
        f_visits: [{ f_photos: [reference, reference] }],
      }),
    );
    const before = screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'));
    expect(before).toHaveLength(2);
    const [first, later] = before;
    if (first === undefined || later === undefined) throw new Error('expected two rows');
    fireEvent.click(first);

    fireEvent.click(screen.getByRole('button', { name: `Photos: ${copy.attachMedia()}` }));
    // The appended row carries the same reference, so the list holds two rows again; the row the
    // reader left alone is the one that must still be mounted.
    await waitFor(() => {
      expect(screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'))).toHaveLength(2);
    });
    const after = screen.getAllByLabelText(copy.removeMedia('JPEG · 4.1 KB'));
    expect(after[0]).toBe(later);
  });

  it('renders, removes, and captures through a media list bound to a repeating record row', async () => {
    const copy = hostCopy('en');
    const first: WireRecord = {
      id: 'm_photo_1',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      byteSize: 4096,
      status: 'READY',
      tags: [],
    };
    const second: WireRecord = { ...first, id: 'm_photo_2', byteSize: 8192 };
    render(
      nestedSurface(nestedMediaDoc('native_nested_media_array'), {
        f_visits: [{ f_photos: [first, second] }],
      }),
    );
    expect(screen.getByRole('button', { name: copy.removeMedia('JPEG · 4.1 KB') })).toBeDefined();
    expect(screen.getByRole('button', { name: copy.removeMedia('JPEG · 8.2 KB') })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: copy.removeMedia('JPEG · 4.1 KB') }));

    expect(screen.queryByRole('button', { name: copy.removeMedia('JPEG · 4.1 KB') })).toBeNull();
    expect(screen.getByRole('button', { name: copy.removeMedia('JPEG · 8.2 KB') })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: `Photos: ${copy.attachMedia()}` }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: copy.removeMedia('JPEG · 4.1 KB') })).toBeDefined();
    });
    expect(screen.getByRole('button', { name: copy.removeMedia('JPEG · 8.2 KB') })).toBeDefined();
  });

  it('offers no capture on a redacted list, which an append would replace', () => {
    const copy = hostCopy('en');
    render(
      surface(arrayDoc('native_media_array_redacted'), {
        access: 'read_write',
        redacted: true,
      }),
    );
    expect(screen.queryByRole('button', { name: `Photos: ${copy.attachMedia()}` })).toBeNull();
  });
});

describe('the wizard’s checkpoints', () => {
  const checkpointDoc = compileOrThrow({
    schemaId: 's_wizard_checkpoints',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en', 'es'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
      { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
    ],
    rules: [
      {
        ruleId: 'r_first_required',
        kind: 'required',
        scope: 'field',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        fieldId: 'f_first',
      },
    ],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 'step_first',
            titleKey: 'l.step_first',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_first', colSpan: 1 }],
          },
          {
            kind: 'step',
            stepId: 'step_second',
            titleKey: 'l.step_second',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_second', colSpan: 1 }],
          },
        ],
      },
    ],
    messages: {
      'l.step_first': { en: 'First step', es: 'Primer paso' },
      'l.step_second': { en: 'Second step', es: 'Segundo paso' },
      'l.first': { en: 'First field', es: 'Primer campo' },
      'l.second': { en: 'Second field', es: 'Segundo campo' },
    },
  });

  const TITLES = {
    en: { 'l.step_first': 'First step', 'l.step_second': 'Second step' },
    es: { 'l.step_first': 'Primer paso', 'l.step_second': 'Segundo paso' },
  } as const;

  function renderCheckpoints(locale: 'en' | 'es'): void {
    render(
      <HostCopyContext.Provider value={hostCopy(locale)}>
        <FormProvider
          compiled={checkpointDoc}
          initialValues={{}}
          access={accessOf(['f_first', 'f_second'])}
          idPrefix={`checkpoints-${locale}`}
          idFactory={seededIdFactory(`checkpoints-${locale}`)}
        >
          <RenderedForm fields={checkpointDoc.fields} translate={translateFrom(TITLES[locale])} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
  }

  /** The checkpoint whose accessible name is exactly `name`, inside the wizard's bar. */
  function checkpointOf(copy: ReturnType<typeof hostCopy>, name: string): HTMLElement {
    return within(screen.getByRole('group', { name: copy.stepsLabel() })).getByRole('button', {
      name,
    });
  }

  it('names each page by its place and state, including blockers on the current page', () => {
    renderCheckpoints('en');
    const copy = hostCopy('en');
    const bar = screen.getByRole('group', { name: copy.stepsLabel() });

    const current = checkpointOf(
      copy,
      `${copy.stepAnnouncement(1, 2, 'First step')}, ${copy.stepStateCurrent()}, ${copy.stepStateBlocked(1)}`,
    );
    expect(current.getAttribute('aria-current')).toBe('step');
    expect(current.textContent).toContain(copy.stepStateBlocked(1));

    const unvisited = checkpointOf(
      copy,
      `${copy.stepAnnouncement(2, 2, 'Second step')}, ${copy.stepStateUnvisited()}`,
    );
    expect(unvisited.getAttribute('aria-current')).toBeNull();
    // Buttons carry valid current-step semantics, never the tab widget's selection state.
    for (const button of within(bar).getAllByRole('button')) {
      expect(button.getAttribute('aria-selected')).toBeNull();
    }
  });

  it('gates an unvisited step while current step is blocked, and states a visited blocked page with its count', async () => {
    renderCheckpoints('en');
    const copy = hostCopy('en');

    const first = document.querySelector('[data-testid="control:f_first:"] input');
    if (!(first instanceof HTMLInputElement)) throw new Error('no first input');
    const unvisitedSecond = checkpointOf(
      copy,
      `${copy.stepAnnouncement(2, 2, 'Second step')}, ${copy.stepStateUnvisited()}`,
    );
    // While Step 1 has an unsatisfied requirement, the unvisited Step 2 checkpoint is gated.
    expect(unvisitedSecond.getAttribute('aria-disabled')).toBe('true');

    // Satisfy Step 1 so Step 2 unlocks, visit Step 2, return to Step 1, then clear the answer.
    fireEvent.change(first, { target: { value: 'typed' } });
    await pressEnabled(screen.getByRole('button', { name: copy.stepNext() }));
    fireEvent.click(screen.getByRole('button', { name: copy.stepPrevious() }));

    const firstAgain = document.querySelector('[data-testid="control:f_first:"] input');
    if (!(firstAgain instanceof HTMLInputElement)) throw new Error('no first input on return');
    fireEvent.change(firstAgain, { target: { value: '' } });

    // Step 2 was already visited, so the reader can revisit it and Step 1 reports its blocker count.
    fireEvent.click(
      checkpointOf(
        copy,
        `${copy.stepAnnouncement(2, 2, 'Second step')}, ${copy.stepStateComplete()}`,
      ),
    );

    const blocked = checkpointOf(
      copy,
      `${copy.stepAnnouncement(1, 2, 'First step')}, ${copy.stepStateBlocked(1)}`,
    );
    expect(blocked.getAttribute('aria-current')).toBeNull();
    expect(blocked.textContent).toContain(copy.stepStateBlocked(1));
  });

  it('states the checkpoints in the active locale', () => {
    renderCheckpoints('es');
    const copy = hostCopy('es');

    expect(screen.getByRole('group', { name: copy.stepsLabel() })).toBeDefined();
    expect(
      checkpointOf(
        copy,
        `${copy.stepAnnouncement(1, 2, 'Primer paso')}, ${copy.stepStateCurrent()}, ${copy.stepStateBlocked(1)}`,
      ),
    ).toBeDefined();
    expect(
      checkpointOf(
        copy,
        `${copy.stepAnnouncement(2, 2, 'Segundo paso')}, ${copy.stepStateUnvisited()}`,
      ),
    ).toBeDefined();
  });
});

describe('a collapsible section’s failure count', () => {
  const collapsibleDoc = compileOrThrow({
    schemaId: 's_collapsible_errors',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
    rules: [
      {
        ruleId: 'r_note_required',
        kind: 'required',
        scope: 'field',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        fieldId: 'f_note',
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        collapsible: true,
        defaultExpanded: false,
        children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
      },
    ],
    messages: { 'l.section': { en: 'Details' }, 'l.note': { en: 'Note' } },
  });

  it('speaks the visible count in both disclosure states', () => {
    render(
      <HostCopyContext.Provider value={hostCopy('en')}>
        <FormProvider
          compiled={collapsibleDoc}
          initialValues={{}}
          access={accessOf(['f_note'])}
          idPrefix="collapsible"
          idFactory={seededIdFactory('collapsible')}
          showErrors="always"
        >
          <RenderedForm
            fields={collapsibleDoc.fields}
            translate={translateFrom({ 'l.section': 'Details', 'l.note': 'Note' })}
          />
        </FormProvider>
      </HostCopyContext.Provider>,
    );

    const toggle = screen.getByRole('button', { name: 'Show Details (1)' });
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide Details (1)' })).toBeDefined();
  });
});
