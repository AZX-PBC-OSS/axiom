// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCancellationPort } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FIXTURES, readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import { App } from '../App';
import { chromeFor, formatInstantValue } from '../host-copy';
import { mountStatusLine, statusText } from '../offline/status';
import type { StatusView } from '../offline/status';
import {
  apiPath,
  captureServedSignature,
  loadAccessMatrix,
  loadPrincipals,
  loadRecord,
  loadRecords,
  loadServedRecord,
  reportServed,
  servedOptionLoader,
  submitServed,
} from '../served';
import { clearHostState, openFixture } from './open-fixture';
import { markServed } from './served-api';

/**
 * Verifies host chrome localization across all nine locales, consistent API base resolution,
 * lazy-loaded authored rule expressions, and access-driven record summary visibility.
 */

const ALL_LOCALES = ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;
const NON_EN_LOCALES = ['es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.querySelector('meta[name="axiom-api"]')?.remove();
  document.querySelector('[data-offline-status]')?.remove();
  document.getElementById('axiom-offline-status-style')?.remove();
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('dir');
  clearHostState();
});

function signupFixture(): (typeof FIXTURES)[number] {
  const source = FIXTURES.find((fixture) => fixture.name === 'signup');
  if (source === undefined) throw new Error('no signup fixture');
  return source;
}

function schedulingArtifact(): CompiledSchema {
  const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
  if (source === undefined) throw new Error('no scheduling fixture');
  return readArtifact(source.artifact, 'scheduling');
}

describe('served API base resolution', () => {
  it('resolves apiPath against servedApiBase without double slashes', () => {
    markServed('/custom/v2/');
    expect(apiPath('/principals')).toBe('/custom/v2/principals');
    expect(apiPath('fixtures/signup')).toBe('/custom/v2/fixtures/signup');
  });

  it('routes every served helper through the declared API base', async () => {
    markServed('/custom/v2/');
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        urls.push(url);
        if (url.endsWith('/session')) {
          return Promise.resolve(new Response(JSON.stringify({ principal: 'default' })));
        }
        if (url.endsWith('/principals')) {
          return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
        }
        if (url.includes('/options/')) {
          return Promise.resolve(new Response(JSON.stringify({ items: [], nextCursor: null })));
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
      }),
    );

    await loadPrincipals();
    await loadServedRecord('signup', 'default');
    await submitServed('signup', {}, 'client-1', 1, 'default');
    await captureServedSignature('signup', {}, 'default');
    await loadRecords('default');
    await loadRecord('rec_1', 'default');
    await loadAccessMatrix('signup', 'default');
    await reportServed('signup', {}, 'default');
    const loader = servedOptionLoader('s_availability', schedulingArtifact(), 'scheduling');
    await loader({
      sourceId: 's_availability',
      fieldId: 'f_slot',
      dependsOn: {},
      context: {},
      query: '',
      cursor: null,
      pageSize: 50,
      signal: createCancellationPort().begin(),
    });

    expect(urls.length).toBeGreaterThanOrEqual(10);
    for (const url of urls) {
      expect(url.startsWith('/custom/v2/'), `expected /custom/v2/ prefix on ${url}`).toBe(true);
    }
    expect(urls.some((url) => url === '/custom/v2/principals')).toBe(true);
    expect(urls.some((url) => url.startsWith('/custom/v2/options/s_availability?'))).toBe(true);
  });
});

describe('nine-locale host chrome parity', () => {
  it('provides non-English translations across all eight non-English locales', () => {
    const en = chromeFor('en');
    const sampleView: StatusView = {
      online: false,
      pending: 2,
      failed: 0,
      unreadable: 1,
      shell: 'ready',
      queue: 'ready',
    };
    const enStatus = statusText(sampleView, 'en');

    for (const locale of NON_EN_LOCALES) {
      const chrome = chromeFor(locale);
      expect(chrome.receiptSavedLocal, `${locale}.receiptSavedLocal`).not.toBe(
        en.receiptSavedLocal,
      );
      expect(chrome.receiptLocalOnly, `${locale}.receiptLocalOnly`).not.toBe(en.receiptLocalOnly);
      expect(chrome.receiptLocalOnly, `${locale}.receiptLocalOnly != deferred`).not.toBe(
        chrome.receiptDeferred,
      );
      expect(chrome.signatureUnavailable, `${locale}.signatureUnavailable`).not.toBe(
        en.signatureUnavailable,
      );
      expect(chrome.signatureRefused, `${locale}.signatureRefused`).not.toBe(en.signatureRefused);
      expect(chrome.signatureWhileSubmitting, `${locale}.signatureWhileSubmitting`).not.toBe(
        en.signatureWhileSubmitting,
      );
      expect(chrome.signatureSubmissionStarted, `${locale}.signatureSubmissionStarted`).not.toBe(
        en.signatureSubmissionStarted,
      );
      expect(
        chrome.signatureWhileSubmitting,
        `${locale}.signatureWhileSubmitting != signatureSubmissionStarted`,
      ).not.toBe(chrome.signatureSubmissionStarted);
      expect(chrome.staleTitle, `${locale}.staleTitle`).not.toBe(en.staleTitle);
      expect(chrome.loadFailedTitle, `${locale}.loadFailedTitle`).not.toBe(en.loadFailedTitle);
      expect(chrome.receiptRetiredAcceptedTitle, `${locale}.receiptRetiredAcceptedTitle`).not.toBe(
        en.receiptRetiredAcceptedTitle,
      );
      expect(chrome.receiptRetiredAccepted, `${locale}.receiptRetiredAccepted`).not.toBe(
        en.receiptRetiredAccepted,
      );
      expect(
        chrome.receiptRetiredUnavailableTitle,
        `${locale}.receiptRetiredUnavailableTitle`,
      ).not.toBe(en.receiptRetiredUnavailableTitle);
      expect(chrome.receiptRetiredUnavailable, `${locale}.receiptRetiredUnavailable`).not.toBe(
        en.receiptRetiredUnavailable,
      );
      expect(chrome.openBundledOffline, `${locale}.openBundledOffline`).not.toBe(
        en.openBundledOffline,
      );
      expect(chrome.recordMismatchTitle, `${locale}.recordMismatchTitle`).not.toBe(
        en.recordMismatchTitle,
      );
      expect(chrome.versionTitle, `${locale}.versionTitle`).not.toBe(en.versionTitle);
      expect(chrome.versionRecordedNote(1), `${locale}.versionRecordedNote`).not.toBe(
        en.versionRecordedNote(1),
      );
      expect(chrome.signedAt('2026'), `${locale}.signedAt`).not.toBe(en.signedAt('2026'));
      expect(chrome.submitApplyingSignature, `${locale}.submitApplyingSignature`).not.toBe(
        en.submitApplyingSignature,
      );
      expect(chrome.statusRemoveFromDevice, `${locale}.statusRemoveFromDevice`).not.toBe(
        en.statusRemoveFromDevice,
      );
      expect(statusText(sampleView, locale), `${locale}.statusText`).not.toBe(enStatus);
    }
  });

  it('names accepted and unavailable retired-receipt screens distinctly in all nine locales', () => {
    const keys = [
      'receiptRetiredAcceptedTitle',
      'receiptRetiredAccepted',
      'receiptRetiredUnavailableTitle',
      'receiptRetiredUnavailable',
    ] as const;
    for (const locale of ALL_LOCALES) {
      const chrome = chromeFor(locale);
      for (const key of keys) {
        expect(chrome[key].trim(), `${locale}.${key}`).not.toBe('');
      }
      expect(
        chrome.receiptRetiredAcceptedTitle,
        `${locale}.receiptRetiredAcceptedTitle != receiptRetiredUnavailableTitle`,
      ).not.toBe(chrome.receiptRetiredUnavailableTitle);
      expect(
        chrome.receiptRetiredAccepted,
        `${locale}.receiptRetiredAccepted != receiptRetiredUnavailable`,
      ).not.toBe(chrome.receiptRetiredUnavailable);
    }
  });

  it('renders accepted and unavailable retired-receipt screens in a non-English locale', () => {
    const locale = 'es';
    const chrome = chromeFor(locale);
    const acceptedHash = '1'.repeat(64);
    window.localStorage.setItem(`axiom.example.web.delivered.signup.${acceptedHash}`, '1');
    document.documentElement.setAttribute('lang', locale);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${acceptedHash}`);
    render(<App />);

    const accepted = screen.getByRole('status', { name: chrome.receiptRetiredAcceptedTitle });
    expect(within(accepted).getByText(chrome.receiptRetiredAccepted)).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Registro' })).toBeDefined();
    expect(screen.getByRole('button', { name: `← ${chrome.allFixtures}` })).toBeDefined();
    expect(
      screen.queryByRole('status', { name: chromeFor('en').receiptRetiredAcceptedTitle }),
    ).toBeNull();

    cleanup();
    const unavailableHash = '2'.repeat(64);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${unavailableHash}`);
    render(<App />);

    const unavailable = screen.getByRole('status', {
      name: chrome.receiptRetiredUnavailableTitle,
    });
    expect(within(unavailable).getByText(chrome.receiptRetiredUnavailable)).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Registro' })).toBeDefined();
    expect(screen.getByRole('button', { name: `← ${chrome.allFixtures}` })).toBeDefined();
  });

  it.each([
    { label: 'an RTL locale', lang: 'ar', title: 'التسجيل', dir: 'rtl' },
    {
      label: 'a regional tag resolving to a declared locale',
      lang: 'es-MX',
      title: 'Registro',
      dir: 'ltr',
    },
  ])('renders the admitted title on a retired receipt for $label', ({ lang, title, dir }) => {
    const hash = '3'.repeat(64);
    window.localStorage.setItem(`axiom.example.web.delivered.signup.${hash}`, '1');
    document.documentElement.setAttribute('lang', lang);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${hash}`);
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: title })).toBeDefined();
    expect(screen.getByRole('main').getAttribute('lang')).toBe(lang);
    expect(screen.getByRole('main').getAttribute('dir')).toBe(dir);
    expect(
      screen.getByRole('status', { name: chromeFor(lang).receiptRetiredAcceptedTitle }),
    ).toBeDefined();
  });

  it('omits lang and dir on a retired receipt when the document states no language', () => {
    const hash = '6'.repeat(64);
    window.localStorage.setItem(`axiom.example.web.delivered.signup.${hash}`, '1');
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${hash}`);
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Sign-up' })).toBeDefined();
    expect(screen.getByRole('main').getAttribute('lang')).toBeNull();
    expect(screen.getByRole('main').getAttribute('dir')).toBeNull();
    expect(document.documentElement.getAttribute('dir')).toBeNull();
  });

  it.each([
    { label: 'the default locale', lang: 'en', dir: 'ltr' },
    { label: 'a regional tag resolving to the default locale', lang: 'en-US', dir: 'ltr' },
    { label: 'an undeclared locale', lang: 'de', dir: 'ltr' },
    { label: 'an invalid language tag', lang: 'not a locale', dir: 'ltr' },
  ])('keeps the showcase title on a retired receipt for $label', ({ lang, dir }) => {
    const hash = '4'.repeat(64);
    window.localStorage.setItem(`axiom.example.web.delivered.signup.${hash}`, '1');
    document.documentElement.setAttribute('lang', lang);
    window.history.replaceState({}, '', `/?fixture=signup&receipt=${hash}`);
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Sign-up' })).toBeDefined();
    expect(screen.getByRole('main').getAttribute('lang')).toBe(lang);
    expect(screen.getByRole('main').getAttribute('dir')).toBe(dir);
  });

  it('keeps the showcase title on a retired receipt for a single-locale fixture', () => {
    const hash = '5'.repeat(64);
    window.localStorage.setItem(`axiom.example.web.delivered.scheduling.${hash}`, '1');
    document.documentElement.setAttribute('lang', 'es');
    window.history.replaceState({}, '', `/?fixture=scheduling&receipt=${hash}`);
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Service visit' })).toBeDefined();
  });

  it('localizes every failed queue row copy across all nine locales', () => {
    const en = chromeFor('en');
    const keys = [
      'queueNotSent',
      'queueRefused',
      'queueNoSealedReport',
      'queueNoSignature',
    ] as const;
    for (const locale of ALL_LOCALES) {
      const chrome = chromeFor(locale);
      const failureCopy = keys.map((key) => chrome[key]);
      expect(new Set(failureCopy).size, `${locale}.failedQueue`).toBe(keys.length);
      for (const key of keys) {
        expect(chrome[key].trim(), `${locale}.${key}`).not.toBe('');
        if (locale !== 'en') {
          expect(chrome[key], `${locale}.${key}`).not.toBe(en[key]);
        }
      }
    }
  });

  it('gives every record-detail and access failure cause its own localized copy', () => {
    const en = chromeFor('en');
    const recordDetailKeys = [
      'recordDetailMissing',
      'recordDetailRefused',
      'recordDetailUnavailable',
      'recordDetailMalformed',
    ] as const;
    const accessKeys = ['accessRefused', 'accessUnavailable', 'accessMalformed'] as const;

    for (const locale of ALL_LOCALES) {
      const chrome = chromeFor(locale);
      const recordDetailCopy = recordDetailKeys.map((key) => chrome[key]);
      const accessCopy = accessKeys.map((key) => chrome[key]);
      expect(new Set(recordDetailCopy).size, `${locale}.recordDetail`).toBe(
        recordDetailKeys.length,
      );
      expect(new Set(accessCopy).size, `${locale}.access`).toBe(accessKeys.length);
      if (locale === 'en') continue;
      for (const key of recordDetailKeys) {
        expect(chrome[key], `${locale}.${key}`).not.toBe(en[key]);
      }
      for (const key of accessKeys) {
        expect(chrome[key], `${locale}.${key}`).not.toBe(en[key]);
      }
    }
  });

  it('formats instants deterministically across all nine locales without Intl and labels UTC', () => {
    for (const locale of ALL_LOCALES) {
      const morning = formatInstantValue('2026-09-12T10:30:00.000Z', locale);
      expect(morning, locale).toContain('2026');
      expect(morning, locale).toContain('10:30 UTC');

      const afternoon = formatInstantValue('2026-09-12T17:45:00.000Z', locale);
      expect(afternoon, locale).toContain('2026');
      expect(afternoon, locale).toContain('17:45 UTC');
    }
    expect(formatInstantValue('not-an-instant', 'en')).toBe('not-an-instant');
  });

  it('localizes the offline status line and tracks document lang and direction', async () => {
    document.documentElement.setAttribute('lang', 'ar');
    const line = mountStatusLine();
    const container = document.querySelector<HTMLElement>('[data-offline-status]');
    if (container === null) throw new Error('status line did not mount');

    line.update({
      online: false,
      pending: 0,
      failed: 1,
      unreadable: 0,
      shell: 'ready',
      queue: 'ready',
    });
    expect(container.getAttribute('lang')).toBe('ar');
    expect(container.getAttribute('dir')).toBe('rtl');
    expect(container.textContent).toContain(chromeFor('ar').statusOffline);
    expect(within(container).getByRole('status').getAttribute('aria-live')).toBe('polite');
    const arabicRemove = within(container).getByRole('button', {
      name: chromeFor('ar').statusRemoveFailedLabel,
    });
    expect(arabicRemove.textContent).toBe(chromeFor('ar').statusRemoveFromDevice);

    // Switching the document language repaints the mounted status line in the new locale.
    document.documentElement.setAttribute('lang', 'fr');
    await waitFor(() => {
      expect(container.getAttribute('lang')).toBe('fr');
    });
    expect(container.getAttribute('dir')).toBe('ltr');
    expect(container.textContent).toContain(chromeFor('fr').statusOffline);
    const frenchRemove = within(container).getByRole('button', {
      name: chromeFor('fr').statusRemoveFailedLabel,
    });
    expect(frenchRemove.textContent).toBe(chromeFor('fr').statusRemoveFromDevice);
  });
});

describe('rules tab lazy authored expressions', () => {
  it('loads authored rule expressions lazily when the Rules tab opens', async () => {
    render(<App />);
    openFixture('signup');
    fireEvent.click(screen.getByRole('tab', { name: 'Rules' }));

    await waitFor(() => {
      expect(document.querySelector('[data-rules-view]')).not.toBeNull();
      expect(document.querySelector('[data-rules-view]')?.textContent).toContain('is_email(');
    });
  });
});

describe('record summary filtering by access and visibility', () => {
  it('uses the access answer rather than an English titleKey regex', async () => {
    markServed('/api');
    const source = signupFixture();
    const vector = readVector(source.vector, 'signup/vector.json');
    const artifact = readArtifact(source.artifact, 'signup');
    // Grant read_write to `f_staff_notes` (whose layout section is `layout.staff`), and hide
    // `f_full_name` (whose layout section has no staff/internal keyword) via the overlay.
    const overlay = {
      accessVersion: 2,
      defaultAccess: 'read_only',
      rules: artifact.fields.map((field) => ({
        kind: 'exact',
        match: field.fieldId,
        access: field.fieldId === 'f_full_name' ? 'hidden' : 'read_write',
      })),
    };
    const record = {
      values: vector.input.values,
      context: {},
      env: { ...vector.env, tier: 'client', capabilities: ['staff_notes'] },
      overlay,
      redacted: [],
      withheld: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/api/session')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true })));
        }
        if (url.endsWith('/api/principals')) {
          return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
        }
        return Promise.resolve(new Response(JSON.stringify(record)));
      }),
    );

    render(<App />);
    openFixture('signup');
    await screen.findAllByText('Budget');

    // Hidden by access (`f_full_name`): absent from the record summary regardless of titleKey.
    expect(document.querySelector('[data-rail-field="f_full_name"]')).toBeNull();
    // Granted and visible (`f_staff_notes`, in `layout.staff`): included because access permits it.
    expect(document.querySelector('[data-rail-field="f_staff_notes"]')).not.toBeNull();
  });
});
