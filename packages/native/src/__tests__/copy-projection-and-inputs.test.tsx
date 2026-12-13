// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { createContext, useContext, useEffect } from 'react';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  InvalidTimeslotClockProjectionError,
  translateMessage,
} from '@azx-pbc/axiom-react';
import type {
  TimeslotClockProjection,
  TimeslotClockProjector,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import type { CompiledSchema, TimeslotValue } from '@azx-pbc/axiom-runtime';
import {
  HOST_COPY_LOCALES,
  HostCopyContext,
  LocaleContext,
  hostCopy,
  useHostCopy,
  useLocale,
} from '../copy.js';
import type { HostCopy } from '../copy.js';
import type { ControlComponents } from '../controls.js';
import { useHostValueDisplay } from '../display.js';
import type {
  BarcodeScanRequest,
  HostAbortSignal,
  HostActions,
  HostPositionResult,
  MediaCaptureRequest,
  PositionCaptureRequest,
  SignatureCaptureRequest,
} from '../host.js';
import type { InputChainTarget } from '../input-chain.js';
import type { LayoutComponents } from '../render/layout.js';
import { mergeDefined } from '../render/merge-defined.js';
import { controlA11yProps, toNativeProps } from '../render/native.js';
import type { ControlA11yProps, NativeNodeProps } from '../render/native.js';

afterEach(cleanup);

const SLOT: TimeslotValue = {
  slotId: 'slot_1',
  localDate: '2026-09-01',
  start: '2026-09-01T09:00:00.000Z',
  end: '2026-09-01T10:30:00.000Z',
};

const MINIMAL_SCHEMA: CompiledSchema = (() => {
  const result = compile(
    JSON.stringify({
      schemaId: 's_copy_context',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
      ],
      messages: {
        'l.section': { en: 'Section', fr: 'Section' },
        'l.note': { en: 'Note', fr: 'Note' },
      },
    }),
  );
  if (!result.ok) throw new Error(`compile failed: ${JSON.stringify(result.diagnostics)}`);
  return result.schema;
})();

describe('withheldMessage and notAnswered copy across all nine locales', () => {
  it.each(HOST_COPY_LOCALES)(
    'provides non-empty localized withheldMessage and notAnswered sentences in %s',
    (locale) => {
      const copy = hostCopy(locale);
      const english = hostCopy('en');

      expect(copy.withheldMessage().length).toBeGreaterThan(0);
      expect(copy.notAnswered('Amount')).toContain('Amount');
      expect(copy.notAnswered('Amount', 'kitchen')).toContain('Amount');
      expect(copy.notAnswered('Amount', 'kitchen')).toContain('kitchen');
      expect(copy.notAnswered('Amount', 'kitchen')).not.toBe(copy.notAnswered('Amount'));

      if (locale !== 'en') {
        expect(copy.withheldMessage()).not.toBe(english.withheldMessage());
        expect(copy.notAnswered('Amount')).not.toBe(english.notAnswered('Amount'));
        expect(copy.notAnswered('Amount', 'kitchen')).not.toBe(
          english.notAnswered('Amount', 'kitchen'),
        );
      }
    },
  );
});

describe('translateMessage helper', () => {
  const fallback = (): string => hostCopy('en').withheldMessage();

  it('forwards { paramsWithheld: true } and falls back to withheldMessage when raw key is returned', () => {
    const translate = vi.fn((key: string) => key);

    const rendered = translateMessage(translate, 'm.secret', undefined, true, fallback);

    expect(translate).toHaveBeenCalledWith('m.secret', undefined, { paramsWithheld: true });
    expect(rendered).toBe(fallback());
  });

  it('preserves custom host wording when translate answers with something other than the raw key', () => {
    const translate = vi.fn(() => 'Custom host restricted explanation');

    const rendered = translateMessage(translate, 'm.secret', undefined, true, fallback);

    expect(translate).toHaveBeenCalledWith('m.secret', undefined, { paramsWithheld: true });
    expect(rendered).toBe('Custom host restricted explanation');
  });

  it('omits trailing options and preserves the raw key when params were not withheld', () => {
    const translate = vi.fn((key: string) => key);
    const withheldSpy = vi.fn(fallback);

    const rendered = translateMessage(
      translate,
      'm.undeclared',
      { limit: 10 },
      undefined,
      withheldSpy,
    );

    expect(translate).toHaveBeenCalledWith('m.undeclared', { limit: 10 });
    expect(rendered).toBe('m.undeclared');
    expect(withheldSpy).not.toHaveBeenCalled();
  });
});

describe('TimeslotClockProjector in hostCopy', () => {
  it('returns the exact module-static singleton when projectTimeslot is omitted or undefined', () => {
    const bare = hostCopy('en');
    expect(hostCopy('en', undefined)).toBe(bare);
    expect(hostCopy(undefined)).toBe(bare);
    expect(hostCopy('es', undefined)).toBe(hostCopy('es'));
  });

  it('caches per (projector, locale) in a WeakMap without caching slot results', () => {
    let minuteOffset = 0;
    const projector = vi.fn<TimeslotClockProjector>((slot) => ({
      localDate: slot.localDate,
      startMinutes: 540 + minuteOffset,
      endMinutes: 600 + minuteOffset,
      zoneLabel: 'EST',
    }));
    const otherProjector: TimeslotClockProjector = () => undefined;

    const firstEn = hostCopy('en', projector);
    const secondEn = hostCopy('en', projector);
    const fr = hostCopy('fr', projector);
    const otherEn = hostCopy('en', otherProjector);

    expect(firstEn).toBe(secondEn);
    expect(firstEn).not.toBe(hostCopy('en'));
    expect(firstEn).not.toBe(fr);
    expect(firstEn).not.toBe(otherEn);

    // Slot projection results are never cached across calls.
    expect(firstEn.display(SLOT, 'timeslot')).toBe('1 September 2026, 9:00 AM–10:00 AM EST');
    minuteOffset = 60;
    expect(firstEn.display(SLOT, 'timeslot')).toBe('1 September 2026, 10:00 AM–11:00 AM EST');
    expect(projector).toHaveBeenCalledTimes(2);
  });

  it('formats projected localDate, midnight end, cross-midnight ranges, optional zoneLabel, and never appends UTC', () => {
    const withZone = hostCopy('es', () => ({
      localDate: '2026-09-02',
      startMinutes: 1410,
      endMinutes: 30,
      zoneLabel: 'CEST',
    }));
    expect(withZone.display(SLOT, 'timeslot')).toBe('2 de septiembre de 2026, 23:30–00:30 CEST');
    expect(withZone.display(SLOT, 'timeslot')).not.toContain('UTC');

    const midnightEnd = hostCopy('en', () => ({
      localDate: '2026-09-01',
      startMinutes: 1380,
      endMinutes: 0,
    }));
    expect(midnightEnd.display(SLOT, 'timeslot')).toBe('1 September 2026, 11:00 PM–12:00 AM');
    expect(midnightEnd.display(SLOT, 'timeslot')).not.toContain('UTC');

    const blankZone = hostCopy('en', () => ({
      localDate: '2026-09-01',
      startMinutes: 0,
      endMinutes: 59,
      zoneLabel: '   ',
    }));
    expect(blankZone.display(SLOT, 'timeslot')).toBe('1 September 2026, 12:00 AM–12:59 AM');
  });

  it('falls back cleanly to explicit UTC when the projector returns undefined', () => {
    const fallback = hostCopy('en', () => undefined);
    expect(fallback.display(SLOT, 'timeslot')).toBe('1 September 2026, 9:00 AM–10:30 AM UTC');
  });

  it.each([
    ['non-object', null],
    ['invalid calendar date', { localDate: '2026-02-30', startMinutes: 60, endMinutes: 120 }],
    ['non-date string', { localDate: 'tomorrow', startMinutes: 60, endMinutes: 120 }],
    ['negative startMinutes', { localDate: '2026-09-01', startMinutes: -1, endMinutes: 120 }],
    ['startMinutes >= 1440', { localDate: '2026-09-01', startMinutes: 1440, endMinutes: 120 }],
    ['fractional startMinutes', { localDate: '2026-09-01', startMinutes: 90.5, endMinutes: 120 }],
    ['NaN startMinutes', { localDate: '2026-09-01', startMinutes: Number.NaN, endMinutes: 120 }],
    ['negative endMinutes', { localDate: '2026-09-01', startMinutes: 60, endMinutes: -1 }],
    ['endMinutes >= 1440', { localDate: '2026-09-01', startMinutes: 60, endMinutes: 1440 }],
    ['fractional endMinutes', { localDate: '2026-09-01', startMinutes: 60, endMinutes: 120.25 }],
    [
      'non-string zoneLabel',
      { localDate: '2026-09-01', startMinutes: 60, endMinutes: 120, zoneLabel: 42 },
    ],
  ] as const)('throws a named Error on malformed projection (%s)', (_caseName, malformed) => {
    const copy = hostCopy('en', () => malformed as unknown as TimeslotClockProjection);
    let caught: unknown;
    try {
      copy.display(SLOT, 'timeslot');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(InvalidTimeslotClockProjectionError);
    expect((caught as Error).name).toBe('InvalidTimeslotClockProjectionError');
  });

  it('projects timeslots without calling Intl', () => {
    const originalIntl = globalThis.Intl;
    const poisoned = new Proxy(
      {},
      {
        get() {
          throw new Error('Intl must not be touched by native copy');
        },
      },
    );
    Object.defineProperty(globalThis, 'Intl', { value: poisoned, configurable: true });
    try {
      const copy = hostCopy('ar', () => ({
        localDate: '2026-09-01',
        startMinutes: 540,
        endMinutes: 630,
        zoneLabel: 'AST',
      }));
      expect(copy.display(SLOT, 'timeslot')).toBe('1 سبتمبر 2026، 9:00 ص–10:30 ص AST');
    } finally {
      Object.defineProperty(globalThis, 'Intl', { value: originalIntl, configurable: true });
    }
  });
});

describe('LocaleContext, sentinel HostCopyContext, and useHostCopy auto-localization', () => {
  interface Observed {
    readonly locale: string | undefined;
    readonly copy: HostCopy;
    readonly rawContext: HostCopy;
  }

  function Observer({ onRead }: { readonly onRead: (value: Observed) => void }): null {
    const locale = useLocale();
    const copy = useHostCopy();
    const rawContext = useContext(HostCopyContext);
    useEffect(() => {
      onRead({ locale, copy, rawContext });
    });
    return null;
  }

  it('auto-localizes from LocaleContext when no explicit HostCopyContext.Provider is mounted', () => {
    let observed: Observed | undefined;
    render(
      <LocaleContext.Provider value="es">
        <Observer
          onRead={(value) => {
            observed = value;
          }}
        />
      </LocaleContext.Provider>,
    );
    expect(observed?.locale).toBe('es');
    expect(observed?.copy).toBe(hostCopy('es'));
    // Default sentinel is distinct by identity from hostCopy('en') while still satisfying HostCopy.
    expect(observed?.rawContext).not.toBe(hostCopy('en'));
    expect(observed?.rawContext.required('Name')).toBe(hostCopy('en').required('Name'));
  });

  it('lets an explicit HostCopyContext.Provider value={hostCopy("en")} override LocaleContext', () => {
    let observed: Observed | undefined;
    render(
      <LocaleContext.Provider value="es">
        <HostCopyContext.Provider value={hostCopy('en')}>
          <Observer
            onRead={(value) => {
              observed = value;
            }}
          />
        </HostCopyContext.Provider>
      </LocaleContext.Provider>,
    );
    expect(observed?.locale).toBe('es');
    expect(observed?.copy).toBe(hostCopy('en'));
    expect(observed?.rawContext).toBe(hostCopy('en'));
  });

  it('auto-projects timeslots from FormProvider.projectTimeslot when no explicit HostCopyContext.Provider is mounted', () => {
    const projector: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 600,
      endMinutes: 660,
      zoneLabel: 'EDT',
    });
    let observed: Observed | undefined;
    render(
      <FormProvider
        compiled={MINIMAL_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        projectTimeslot={projector}
      >
        <LocaleContext.Provider value="fr">
          <Observer
            onRead={(value) => {
              observed = value;
            }}
          />
        </LocaleContext.Provider>
      </FormProvider>,
    );
    expect(observed?.copy).toBe(hostCopy('fr', projector));
    expect(observed?.copy.display(SLOT, 'timeslot')).toBe('1 septembre 2026, 10:00–11:00 EDT');
  });

  it('keeps HostCopyContext typed as Context<HostCopy> for backwards compatibility', () => {
    expectTypeOf(HostCopyContext).toEqualTypeOf<ReturnType<typeof createContext<HostCopy>>>();
    expectTypeOf(LocaleContext).toEqualTypeOf<
      ReturnType<typeof createContext<string | undefined>>
    >();
  });
});

describe('a shipped catalogue under FormProvider.projectTimeslot', () => {
  const sessionProjector: TimeslotClockProjector = () => ({
    localDate: '2026-09-01',
    startMinutes: 600,
    endMinutes: 660,
    zoneLabel: 'EDT',
  });

  const providedProjector: TimeslotClockProjector = () => ({
    localDate: '2026-09-01',
    startMinutes: 540,
    endMinutes: 630,
    zoneLabel: 'PDT',
  });

  function CopyObserver({ onRead }: { readonly onRead: (copy: HostCopy) => void }): null {
    const copy = useHostCopy();
    useEffect(() => {
      onRead(copy);
    });
    return null;
  }

  function DisplayObserver({
    onRead,
  }: {
    readonly onRead: (text: string | undefined) => void;
  }): null {
    const display = useHostValueDisplay();
    useEffect(() => {
      onRead(display(SLOT, 'timeslot'));
    });
    return null;
  }

  function renderWithProvidedCopy(provided: HostCopy, onRead: (copy: HostCopy) => void): void {
    render(
      <FormProvider
        compiled={MINIMAL_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        projectTimeslot={sessionProjector}
      >
        <HostCopyContext.Provider value={provided}>
          <CopyObserver onRead={onRead} />
        </HostCopyContext.Provider>
      </FormProvider>,
    );
  }

  function renderWithProvidedDisplay(
    provided: HostCopy,
    valueDisplay: ValueDisplay,
    onRead: (text: string | undefined) => void,
  ): void {
    render(
      <HostCopyContext.Provider value={provided}>
        <FormProvider
          compiled={MINIMAL_SCHEMA}
          initialValues={{}}
          access={[{ fieldId: 'f_note', access: 'read_write' }]}
          projectTimeslot={sessionProjector}
          valueDisplay={valueDisplay}
        >
          <DisplayObserver onRead={onRead} />
        </FormProvider>
      </HostCopyContext.Provider>,
    );
  }

  it('upgrades an explicit unprojected hostCopy(locale) to the session clock', () => {
    let observed: HostCopy | undefined;
    renderWithProvidedCopy(hostCopy('de'), (copy) => {
      observed = copy;
    });

    expect(observed).toBe(hostCopy('de', sessionProjector));
    expect(observed?.display(SLOT, 'timeslot')).toBe('1. September 2026, 10:00–11:00 EDT');
  });

  it('projects the display port when the provider also receives the shipped catalogue formatter', () => {
    const provided = hostCopy('de');
    let observed: string | undefined;
    renderWithProvidedDisplay(provided, provided.display, (text) => {
      observed = text;
    });

    expect(observed).toBe('1. September 2026, 10:00–11:00 EDT');
  });

  it('projects the display port when LocaleContext supplies the shipped catalogue', () => {
    let observed: string | undefined;
    render(
      <LocaleContext.Provider value="de">
        <FormProvider
          compiled={MINIMAL_SCHEMA}
          initialValues={{}}
          access={[{ fieldId: 'f_note', access: 'read_write' }]}
          projectTimeslot={sessionProjector}
          valueDisplay={hostCopy('de').display}
        >
          <DisplayObserver
            onRead={(text) => {
              observed = text;
            }}
          />
        </FormProvider>
      </LocaleContext.Provider>,
    );

    expect(observed).toBe('1. September 2026, 10:00–11:00 EDT');
  });

  it('keeps a distinct provider formatter ahead of the projected shipped catalogue', () => {
    const provided = hostCopy('de');
    const valueDisplay: ValueDisplay = (_value, primitive) =>
      primitive === 'timeslot' ? 'Host-selected window' : undefined;
    let observed: string | undefined;
    renderWithProvidedDisplay(provided, valueDisplay, (text) => {
      observed = text;
    });

    expect(observed).toBe('Host-selected window');
  });

  it('leaves a catalogue the host already bound to its own clock untouched', () => {
    const provided = hostCopy('fr', providedProjector);
    let observed: HostCopy | undefined;
    renderWithProvidedCopy(provided, (copy) => {
      observed = copy;
    });

    expect(observed).toBe(provided);
    expect(observed?.display(SLOT, 'timeslot')).toBe('1 septembre 2026, 09:00–10:30 PDT');
  });

  it('projects a spread over a shipped catalogue in German while keeping host overrides', () => {
    const spread: HostCopy = {
      ...hostCopy('de'),
      searchOptions: (label) => `Suche ${label}`,
    };
    let observedCopy: HostCopy | undefined;
    renderWithProvidedCopy(spread, (copy) => {
      observedCopy = copy;
    });

    expect(observedCopy).not.toBe(spread);
    expect(observedCopy?.searchOptions('Ort')).toBe('Suche Ort');
    expect(observedCopy?.display(SLOT, 'timeslot')).toBe('1. September 2026, 10:00–11:00 EDT');

    // Passing the spread catalogue's own unprojected `display` to `FormProvider.valueDisplay`
    // steps aside in `useHostValueDisplay` so the projected German port still answers.
    let observedDisplay: string | undefined;
    renderWithProvidedDisplay(spread, spread.display, (text) => {
      observedDisplay = text;
    });

    expect(observedDisplay).toBe('1. September 2026, 10:00–11:00 EDT');
  });

  it('leaves a catalogue with a custom display port untouched', () => {
    const customDisplay: ValueDisplay = (_value, primitive) =>
      primitive === 'timeslot' ? 'Eigenes Zeitfenster' : undefined;
    const provided: HostCopy = {
      ...hostCopy('de'),
      display: customDisplay,
    };
    let observedCopy: HostCopy | undefined;
    renderWithProvidedCopy(provided, (copy) => {
      observedCopy = copy;
    });

    expect(observedCopy).toBe(provided);
    expect(observedCopy?.display(SLOT, 'timeslot')).toBe('Eigenes Zeitfenster');

    let observedDisplay: string | undefined;
    renderWithProvidedDisplay(provided, customDisplay, (text) => {
      observedDisplay = text;
    });

    expect(observedDisplay).toBe('Eigenes Zeitfenster');
  });

  it('reprojects in French when HostCopyContext or LocaleContext switches from de to fr', () => {
    let observedExplicit: string | undefined;
    const explicitView = render(
      <FormProvider
        compiled={MINIMAL_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        projectTimeslot={sessionProjector}
      >
        <HostCopyContext.Provider value={hostCopy('de')}>
          <DisplayObserver
            onRead={(text) => {
              observedExplicit = text;
            }}
          />
        </HostCopyContext.Provider>
      </FormProvider>,
    );

    expect(observedExplicit).toBe('1. September 2026, 10:00–11:00 EDT');

    explicitView.rerender(
      <FormProvider
        compiled={MINIMAL_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        projectTimeslot={sessionProjector}
      >
        <HostCopyContext.Provider value={hostCopy('fr')}>
          <DisplayObserver
            onRead={(text) => {
              observedExplicit = text;
            }}
          />
        </HostCopyContext.Provider>
      </FormProvider>,
    );

    expect(observedExplicit).toBe('1 septembre 2026, 10:00–11:00 EDT');

    let observedLocale: string | undefined;
    const localeView = render(
      <FormProvider
        compiled={MINIMAL_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        projectTimeslot={sessionProjector}
      >
        <LocaleContext.Provider value="de">
          <DisplayObserver
            onRead={(text) => {
              observedLocale = text;
            }}
          />
        </LocaleContext.Provider>
      </FormProvider>,
    );

    expect(observedLocale).toBe('1. September 2026, 10:00–11:00 EDT');

    localeView.rerender(
      <FormProvider
        compiled={MINIMAL_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        projectTimeslot={sessionProjector}
      >
        <LocaleContext.Provider value="fr">
          <DisplayObserver
            onRead={(text) => {
              observedLocale = text;
            }}
          />
        </LocaleContext.Provider>
      </FormProvider>,
    );

    expect(observedLocale).toBe('1 septembre 2026, 10:00–11:00 EDT');
  });
});

describe('exactOptionalPropertyTypes input widening while keeping strict output types', () => {
  it('accepts explicit undefined on capture requests, HostActions, HostPositionResult, InputChainTarget, controlA11yProps options, and slot maps', () => {
    const mediaReq: MediaCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      accept: undefined,
      minBytes: undefined,
      maxBytes: undefined,
      signal: undefined,
    };
    const sigReq: SignatureCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const barcodeReq: BarcodeScanRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const posReq: PositionCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const actions: HostActions = {
      captureSignature: undefined,
      captureMedia: undefined,
      mediaSrc: undefined,
      scanBarcode: undefined,
      capturePosition: undefined,
    };
    const granted: HostPositionResult = {
      outcome: 'granted',
      latitude: 10,
      longitude: 20,
      accuracy: undefined,
      capturedAt: undefined,
    };
    const signal: HostAbortSignal = {
      aborted: false,
      reason: undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const target: InputChainTarget = { focus: undefined, blur: undefined };
    const controls: ControlComponents = { date: undefined, text: undefined };
    const layouts: LayoutComponents = { section: undefined, group: undefined };

    expect(mediaReq.label).toBeUndefined();
    expect(sigReq.rowKey).toBeUndefined();
    expect(barcodeReq.signal).toBeUndefined();
    expect(posReq.label).toBeUndefined();
    expect(actions.captureMedia).toBeUndefined();
    expect(granted.outcome).toBe('granted');
    expect(signal.aborted).toBe(false);
    expect(target.focus).toBeUndefined();
    expect(controls.date).toBeUndefined();
    expect(layouts.section).toBeUndefined();

    const nodeProps: NativeNodeProps = toNativeProps({
      kind: 'divider',
      nodeId: 'layout[0]',
    });
    const a11y: ControlA11yProps = controlA11yProps(nodeProps, {
      errorHint: undefined,
      describedBy: undefined,
      invalid: undefined,
    });
    expect(a11y).toEqual({ accessibilityLabel: '' });
    expect('accessibilityHint' in a11y).toBe(false);
    expect('aria-describedby' in a11y).toBe(false);
    expect('aria-invalid' in a11y).toBe(false);

    // Output types stay strict (no `| undefined` widened onto optional output keys).
    const strictNode: NativeNodeProps = {
      accessibilityRole: 'text',
      accessibilityLabel: 'Note',
      invalid: false,
    };
    expect(strictNode.accessibilityRole).toBe('text');
  });
});

describe('mergeDefined slot composition and prototype guard', () => {
  it('preserves outer entries on explicit undefined, ignores inherited keys, and guards against own __proto__', () => {
    const outer: { readonly text?: string | undefined; readonly date?: string | undefined } = {
      text: 'OuterText',
      date: 'OuterDate',
    };

    expect(mergeDefined(outer, undefined)).toBe(outer);
    expect(mergeDefined(undefined, outer)).toBe(outer);
    expect(mergeDefined(outer, { text: undefined, date: 'InnerDate' })).toEqual({
      text: 'OuterText',
      date: 'InnerDate',
    });

    const inheritedProto = { text: 'InheritedText' };
    const inheritedInner = Object.assign(Object.create(inheritedProto) as Record<string, unknown>, {
      date: 'OwnDate',
    }) as typeof outer;
    expect(mergeDefined(outer, inheritedInner)).toEqual({
      text: 'OuterText',
      date: 'OwnDate',
    });

    const maliciousProto = { polluted: true };
    const innerWithOwnProto = Object.defineProperty(
      { date: 'GuardedDate' } as Record<string, unknown>,
      '__proto__',
      { value: maliciousProto, enumerable: true, configurable: true },
    ) as typeof outer;
    const merged = mergeDefined(outer, innerWithOwnProto);
    expect(merged).toEqual({
      text: 'OuterText',
      date: 'GuardedDate',
    });
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged !== undefined && 'polluted' in merged).toBe(false);
  });
});
