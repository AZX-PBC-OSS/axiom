// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompiledSchema, OptionPage, TimeslotValue, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  InvalidTimeslotClockProjectionError,
  seededIdFactory,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type {
  OptionRequest,
  TimeslotClockProjection,
  TimeslotClockProjector,
} from '@azx-pbc/axiom-react';
import {
  FormCopyContext,
  RenderedForm,
  SchedulePicker,
  formCopy,
  useFormCopy,
} from '@azx-pbc/axiom-web';
import type { FormCopy } from '@azx-pbc/axiom-web';
import * as copyDe from '@azx-pbc/axiom-web/copy/de';
import { formCopy as srcFormCopy } from '../copy/catalogue.js';
import { isShippedFormDisplay } from '../copy/core.js';
import { message } from './compiled-message.js';
import { withForbiddenIntl } from './forbidden-intl.js';

afterEach(cleanup);

function makeSlot(id: string, localDate: string, start: string, end: string): TimeslotValue {
  return { slotId: id, localDate, start, end };
}

const SLOT_NY_PREV_DAY = makeSlot(
  's_ny_prev',
  '2026-09-02',
  '2026-09-02T01:00:00.000Z',
  '2026-09-02T03:00:00.000Z',
);
const SLOT_MIDNIGHT_CROSS = makeSlot(
  's_midnight',
  '2026-09-02',
  '2026-09-02T14:00:00.000Z',
  '2026-09-02T16:00:00.000Z',
);
const SLOT_MIDNIGHT_END = makeSlot(
  's_mid_end',
  '2026-09-02',
  '2026-09-02T13:00:00.000Z',
  '2026-09-02T15:00:00.000Z',
);
const SLOT_DST_A = makeSlot(
  's_dst_a',
  '2026-11-01',
  '2026-11-01T05:30:00.000Z',
  '2026-11-01T07:30:00.000Z',
);
const SLOT_DST_B = makeSlot(
  's_dst_b',
  '2026-11-01',
  '2026-11-01T06:30:00.000Z',
  '2026-11-01T08:30:00.000Z',
);

describe('formCopy(locale, projectTimeslot) caching, validation, and formatting', () => {
  it('keeps the exact module-static singleton when projectTimeslot is undefined and caches per-projector per-locale without caching slot results', () => {
    expect(formCopy('en')).toBe(formCopy('en'));
    expect(formCopy(undefined)).toBe(formCopy('en'));
    expect(formCopy('de')).toBe(formCopy('de'));

    let calls = 0;
    const projector: TimeslotClockProjector = () => {
      calls += 1;
      return {
        localDate: '2026-09-01',
        startMinutes: 1260,
        endMinutes: 1380,
        zoneLabel: `EDT#${String(calls)}`,
      };
    };

    const first = formCopy('en', projector);
    const second = formCopy('en', projector);
    const german = formCopy('de', projector);
    expect(first).toBe(second);
    expect(first).not.toBe(formCopy('en'));
    expect(german).not.toBe(first);
    expect(isShippedFormDisplay(srcFormCopy('en', projector).display)).toBe(true);
    expect(isShippedFormDisplay(srcFormCopy('de', projector).display)).toBe(true);

    // Individual slot results are NEVER cached: each call invokes `projector` live.
    const label1 = first.display(SLOT_NY_PREV_DAY, 'timeslot');
    const label2 = first.display(SLOT_NY_PREV_DAY, 'timeslot');
    expect(label1).toBe('1 September 2026, 9:00 PM–11:00 PM EDT#1');
    expect(label2).toBe('1 September 2026, 9:00 PM–11:00 PM EDT#2');
    expect(calls).toBe(2);

    const otherProjector: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 540,
      endMinutes: 600,
      zoneLabel: 'OTHER',
    });
    const other = formCopy('en', otherProjector);
    expect(other).not.toBe(first);
    expect(other.display(SLOT_NY_PREV_DAY, 'timeslot')).toBe(
      '1 September 2026, 9:00 AM–10:00 AM OTHER',
    );
    expect(formCopy('en', projector)).toBe(first);
  });

  it('handles non-UTC offsets, midnight crossings, midnight end (0), omitted zoneLabel, and undefined UTC fallback', () => {
    const projector: TimeslotClockProjector = (slot) => {
      if (slot.slotId === SLOT_NY_PREV_DAY.slotId) {
        return { localDate: '2026-09-01', startMinutes: 1260, endMinutes: 1380, zoneLabel: 'EDT' };
      }
      if (slot.slotId === SLOT_MIDNIGHT_CROSS.slotId) {
        return { localDate: '2026-09-02', startMinutes: 1380, endMinutes: 60, zoneLabel: 'JST' };
      }
      if (slot.slotId === SLOT_MIDNIGHT_END.slotId) {
        return { localDate: '2026-09-02', startMinutes: 1320, endMinutes: 0 };
      }
      return undefined;
    };

    const en = formCopy('en', projector);
    const de = formCopy('de', projector);

    expect(en.display(SLOT_NY_PREV_DAY, 'timeslot')).toBe('1 September 2026, 9:00 PM–11:00 PM EDT');
    expect(en.display(SLOT_MIDNIGHT_CROSS, 'timeslot')).toBe(
      '2 September 2026, 11:00 PM–1:00 AM JST',
    );
    expect(de.display(SLOT_MIDNIGHT_END, 'timeslot')).toBe('2. September 2026, 22:00–00:00');
    expect(de.display(SLOT_MIDNIGHT_END, 'timeslot')).not.toContain('UTC');

    // `undefined` falls back cleanly to explicit `UTC`.
    expect(en.display(SLOT_DST_A, 'timeslot')).toBe('1 November 2026, 5:30 AM–7:30 AM UTC');

    // Array of timeslots formats each slot with the projector / UTC fallback.
    expect(en.display([SLOT_NY_PREV_DAY, SLOT_DST_A], 'array', 'timeslot')).toBe(
      '1 September 2026, 9:00 PM–11:00 PM EDT, 1 November 2026, 5:30 AM–7:30 AM UTC',
    );
  });

  it.each([
    {
      label: 'non-existent calendar date',
      projection: { localDate: '2026-02-30', startMinutes: 540, endMinutes: 600 },
    },
    {
      label: 'negative startMinutes',
      projection: { localDate: '2026-09-02', startMinutes: -1, endMinutes: 600 },
    },
    {
      label: 'startMinutes === 1440',
      projection: { localDate: '2026-09-02', startMinutes: 1440, endMinutes: 60 },
    },
    {
      label: 'endMinutes === 1440',
      projection: { localDate: '2026-09-02', startMinutes: 1320, endMinutes: 1440 },
    },
    {
      label: 'fractional startMinutes',
      projection: { localDate: '2026-09-02', startMinutes: 540.5, endMinutes: 600 },
    },
    {
      label: 'non-string zoneLabel',
      projection: {
        localDate: '2026-09-02',
        startMinutes: 540,
        endMinutes: 600,
        zoneLabel: 123 as unknown as string,
      },
    },
  ])(
    'throws InvalidTimeslotClockProjectionError on malformed projection ($label)',
    ({ projection }) => {
      const badProjector: TimeslotClockProjector = () => projection as TimeslotClockProjection;
      const copy = formCopy('en', badProjector);
      let caught: unknown;
      try {
        copy.display(SLOT_NY_PREV_DAY, 'timeslot');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(InvalidTimeslotClockProjectionError);
      expect((caught as Error).name).toBe('InvalidTimeslotClockProjectionError');
    },
  );
});

describe('SchedulePicker pageSize, TimeslotClockProjector, read-only & summary rendering, and FormErrorBoundary', () => {
  const SCHEMA: CompiledSchema = {
    schemaId: 'timeslot_projector_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en', 'de'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        labelKey: 'l.slot',
        optionSource: { kind: 'host', sourceId: 's_slots' },
      },
      {
        fieldId: 'f_readonly_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        labelKey: 'l.ro_slot',
      },
      {
        fieldId: 'f_readonly_slots',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.ro_slots',
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.sec',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
          { kind: 'field', fieldId: 'f_readonly_slot', colSpan: 1 },
          { kind: 'field', fieldId: 'f_readonly_slots', colSpan: 1 },
          {
            kind: 'summary_card',
            titleKey: 'l.summary',
            readouts: [
              { labelKey: 'l.ro_slot', value: { kind: 'path', path: 'f_readonly_slot' } },
              { labelKey: 'l.ro_slots', value: { kind: 'path', path: 'f_readonly_slots' } },
            ],
            fields: ['f_readonly_slot', 'f_readonly_slots'],
          },
        ],
      },
    ],
    messages: {
      'l.sec': { en: message('Booking'), de: { ...message('Buchung'), locale: 'de' } },
      'l.slot': { en: message('Appointment'), de: { ...message('Termin'), locale: 'de' } },
      'l.ro_slot': {
        en: message('Confirmed slot'),
        de: { ...message('Bestätigter Termin'), locale: 'de' },
      },
      'l.ro_slots': {
        en: message('Confirmed slots'),
        de: { ...message('Bestätigte Termine'), locale: 'de' },
      },
      'l.summary': {
        en: message('Summary'),
        de: { ...message('Zusammenfassung'), locale: 'de' },
      },
    },
  };

  it('forwards SchedulePicker.pageSize to useAsyncOptions and lets prop projectTimeslot override provider projectTimeslot', async () => {
    const requests: OptionRequest[] = [];
    const loader = async (req: OptionRequest): Promise<OptionPage> => {
      requests.push(req);
      return {
        items: [
          { labelKey: '', value: SLOT_NY_PREV_DAY },
          { labelKey: '', value: SLOT_DST_A },
          { labelKey: '', value: SLOT_DST_B },
        ],
        nextCursor: null,
      };
    };

    const providerProjector: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 600,
      endMinutes: 720,
      zoneLabel: 'PROV',
    });
    const propProjector: TimeslotClockProjector = (slot) => {
      // DST fall-back: both slots show 1:30 AM–3:30 AM EDT/EST, sorting must keep canonical UTC order
      // and duration must remain canonical 2 hours.
      if (slot.slotId === SLOT_DST_A.slotId) {
        return { localDate: '2026-11-01', startMinutes: 90, endMinutes: 210, zoneLabel: 'EDT' };
      }
      if (slot.slotId === SLOT_DST_B.slotId) {
        return { localDate: '2026-11-01', startMinutes: 90, endMinutes: 210, zoneLabel: 'EST' };
      }
      return undefined;
    };

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_slot', access: 'read_write' }]}
        optionSources={{ s_slots: loader }}
        optionPageSize={25}
        projectTimeslot={providerProjector}
        idPrefix="sp-override"
      >
        <SchedulePicker
          fieldId="f_slot"
          label="Appointment"
          value={SLOT_DST_A}
          hasHostSource
          controlId="sp-override-f_slot"
          describedBy={undefined}
          required={false}
          invalid={false}
          busy={false}
          disabled={false}
          readOnly={false}
          pageSize={7}
          projectTimeslot={propProjector}
          chosenDate="2026-11-01"
          onChooseDate={() => {}}
          onBlur={() => {}}
          onChange={() => {}}
        />
      </FormProvider>,
    );

    await waitFor(() => {
      expect(requests.length).toBeGreaterThan(0);
    });
    expect(requests[0]?.pageSize).toBe(7);

    const options = await screen.findAllByRole('option');
    // Chronological UTC order preserved: SLOT_DST_A (EDT) before SLOT_DST_B (EST); duration is 2 hours.
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain('1:30 AM–3:30 AM EDT');
    expect(options[0]?.textContent).toContain('2 hours');
    expect(options[0]?.textContent).not.toContain('UTC');
    expect(options[0]?.textContent).not.toContain('PROV');
    expect(options[1]?.textContent).toContain('1:30 AM–3:30 AM EST');
    expect(options[1]?.textContent).toContain('2 hours');
  });

  it('projects ScheduleField, ReadOnlyValue, SummaryField, and useFormCopy with zero Intl calls', async () => {
    await withForbiddenIntl(async (intlCalls) => {
      const loader = async (): Promise<OptionPage> => ({
        items: [
          { labelKey: '', value: SLOT_NY_PREV_DAY },
          { labelKey: '', value: SLOT_MIDNIGHT_CROSS },
        ],
        nextCursor: null,
      });

      const projector: TimeslotClockProjector = (slot) => {
        if (slot.slotId === SLOT_NY_PREV_DAY.slotId) {
          return {
            localDate: '2026-09-01',
            startMinutes: 1260,
            endMinutes: 1380,
            zoneLabel: 'EDT',
          };
        }
        return undefined;
      };

      let copyDisplayResult: string | undefined;
      function Page(): ReactElement {
        const translate = useFormatMessage('de');
        const copy = useFormCopy();
        copyDisplayResult = copy.display(SLOT_NY_PREV_DAY, 'timeslot');
        return <RenderedForm translate={translate} locale="de" />;
      }

      const initialValues: Readonly<Record<string, WireValue>> = {
        f_slot: SLOT_NY_PREV_DAY,
        f_readonly_slot: SLOT_NY_PREV_DAY,
        f_readonly_slots: [SLOT_NY_PREV_DAY, SLOT_MIDNIGHT_CROSS],
      };

      render(
        <FormProvider
          compiled={SCHEMA}
          initialValues={initialValues}
          access={[
            { fieldId: 'f_slot', access: 'read_write' },
            { fieldId: 'f_readonly_slot', access: 'read_only' },
            { fieldId: 'f_readonly_slots', access: 'read_only' },
          ]}
          idFactory={seededIdFactory('timeslot-test')}
          optionSources={{ s_slots: loader }}
          projectTimeslot={projector}
          idPrefix="intlfree"
        >
          <FormCopyContext.Provider value={formCopy('de')}>
            <Page />
          </FormCopyContext.Provider>
        </FormProvider>,
      );

      // ScheduleField groups `SLOT_NY_PREV_DAY` under projected `2026-09-01` (German 24h clock + EDT).
      const options = await screen.findAllByRole('option');
      expect(options[0]?.textContent).toContain('21:00–23:00 EDT');
      expect(options[0]?.textContent).not.toContain('UTC');

      // `useFormCopy()` automatically reflected provider `projectTimeslot` in German.
      expect(copyDisplayResult).toBe('1. September 2026, 21:00–23:00 EDT');

      // Read-only single timeslot and array of timeslots reflect both projection and UTC fallback.
      const roSingle = document.getElementById('intlfree-f_readonly_slot');
      expect(roSingle?.textContent).toBe('1. September 2026, 21:00–23:00 EDT');

      const roArray = document.getElementById('intlfree-f_readonly_slots');
      expect(roArray?.textContent).toBe(
        '1. September 2026, 21:00–23:00 EDT, 2. September 2026, 14:00–16:00 UTC',
      );

      // Summary card renders the same projected single and array values.
      const summarySection = document.querySelector('[data-summary]');
      expect(summarySection?.textContent).toContain('1. September 2026, 21:00–23:00 EDT');
      expect(summarySection?.textContent).toContain('2. September 2026, 14:00–16:00 UTC');

      expect(intlCalls).toEqual([]);
    });
  });

  it('projects host-composed and spread catalogues onto the provider clock while leaving custom display ports untouched', () => {
    const projector: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 1260,
      endMinutes: 1380,
      zoneLabel: 'EDT',
    });
    const composed = copyDe.createFormCopy();
    const spread: FormCopy = { ...copyDe.formCopy(), summaryHeading: () => 'Mine' };
    const customDisplay: FormCopy = {
      ...copyDe.formCopy(),
      summaryHeading: () => 'CustomDisplay',
      display: (_value, primitive) => (primitive === 'timeslot' ? 'Eigenes Fenster' : undefined),
    };
    const observed: string[] = [];

    function CopyReader({ value }: { readonly value: FormCopy }): ReactElement {
      const copy = useFormCopy();
      observed.push(
        copy === value ? 'untouched' : (copy.display(SLOT_NY_PREV_DAY, 'timeslot') ?? 'none'),
      );
      return <span>{copy.summaryHeading()}</span>;
    }

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={[]}
        projectTimeslot={projector}
        idPrefix="composed"
      >
        <FormCopyContext.Provider value={composed}>
          <CopyReader value={composed} />
        </FormCopyContext.Provider>
        <FormCopyContext.Provider value={spread}>
          <CopyReader value={spread} />
        </FormCopyContext.Provider>
        <FormCopyContext.Provider value={customDisplay}>
          <CopyReader value={customDisplay} />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    // Both `createFormCopy()` and a spread over a shipped catalogue still carry a shipped
    // unprojected `display` port, so both project onto the provider's clock in German while
    // preserving host overrides. A catalogue with a custom `display` port is returned untouched.
    expect(observed).toEqual([
      '1. September 2026, 21:00–23:00 EDT',
      '1. September 2026, 21:00–23:00 EDT',
      'untouched',
    ]);
    expect(screen.getAllByText('Bitte prüfen Sie das Formular')).toHaveLength(1);
    expect(screen.getByText('Mine')).toBeDefined();
    expect(screen.getByText('CustomDisplay')).toBeDefined();
    expect(customDisplay.display(SLOT_NY_PREV_DAY, 'timeslot')).toBe('Eigenes Fenster');
  });

  it('retains German wording under useValueDisplay when a host spreads formCopy("de") with projectTimeslot', () => {
    const projector: TimeslotClockProjector = (slot) =>
      slot.slotId === SLOT_NY_PREV_DAY.slotId
        ? { localDate: '2026-09-01', startMinutes: 1260, endMinutes: 1380, zoneLabel: 'EDT' }
        : undefined;
    const spread: FormCopy = { ...formCopy('de'), summaryHeading: () => 'Eigene Prüfung' };

    function Page(): ReactElement {
      const translate = useFormatMessage('de');
      // Deliberately omit `locale` on `RenderedForm` so `useValueDisplay` derives the language
      // from the spread catalogue's shipped `display` port rather than falling back to English.
      return <RenderedForm translate={translate} />;
    }

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          f_readonly_slot: SLOT_NY_PREV_DAY,
          f_readonly_slots: [SLOT_NY_PREV_DAY, SLOT_MIDNIGHT_CROSS],
        }}
        access={[
          { fieldId: 'f_readonly_slot', access: 'read_only' },
          { fieldId: 'f_readonly_slots', access: 'read_only' },
        ]}
        idFactory={seededIdFactory('spread-value-display')}
        projectTimeslot={projector}
        idPrefix="spread-de"
      >
        <FormCopyContext.Provider value={spread}>
          <Page />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    expect(document.getElementById('spread-de-f_readonly_slot')?.textContent).toBe(
      '1. September 2026, 21:00–23:00 EDT',
    );
    expect(document.getElementById('spread-de-f_readonly_slots')?.textContent).toBe(
      '1. September 2026, 21:00–23:00 EDT, 2. September 2026, 14:00–16:00 UTC',
    );
  });

  it('keeps projections of fresh catalogues cached per catalogue rather than per locale', () => {
    const projector: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 1260,
      endMinutes: 1380,
      zoneLabel: 'EDT',
    });
    const first = copyDe.createFormCopy({ countryNames: { DE: 'Erste' } });
    const second = copyDe.createFormCopy({ countryNames: { DE: 'Zweite' } });
    const observed: FormCopy[] = [];

    function CopyReader(): ReactElement {
      const active = useFormCopy();
      observed.push(active);
      return <span>{active.countryName('DE')}</span>;
    }

    const page = (): ReactElement => (
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={[]}
        projectTimeslot={projector}
        idPrefix="fresh-copies"
      >
        <FormCopyContext.Provider value={first}>
          <CopyReader />
        </FormCopyContext.Provider>
        <FormCopyContext.Provider value={second}>
          <CopyReader />
        </FormCopyContext.Provider>
      </FormProvider>
    );

    const view = render(page());
    const firstProjection = observed[0];
    const secondProjection = observed[1];
    expect(observed).toHaveLength(2);
    expect(firstProjection).not.toBe(first);
    expect(secondProjection).not.toBe(second);
    expect(firstProjection).not.toBe(secondProjection);
    expect(firstProjection).not.toBe(copyDe.formCopy(projector));
    expect(firstProjection?.countryName('DE')).toBe('Erste');
    expect(secondProjection?.countryName('DE')).toBe('Zweite');
    expect(firstProjection?.display(SLOT_NY_PREV_DAY, 'timeslot')).toBe(
      '1. September 2026, 21:00–23:00 EDT',
    );

    view.rerender(page());
    expect(observed).toHaveLength(4);
    expect(observed[2]).toBe(firstProjection);
    expect(observed[3]).toBe(secondProjection);
  });

  it('leaves a catalogue the page already bound to its own clock as it stands', () => {
    const providerClock: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 600,
      endMinutes: 720,
      zoneLabel: 'PROV',
    });
    const pageClock: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 1260,
      endMinutes: 1380,
      zoneLabel: 'PAGE',
    });
    const bound = copyDe.formCopy(pageClock);
    let sameObject = false;
    let shown: string | undefined;

    function CopyReader(): ReactElement {
      const copy = useFormCopy();
      sameObject = copy === bound;
      shown = copy.display(SLOT_NY_PREV_DAY, 'timeslot');
      return <span>{shown ?? 'none'}</span>;
    }

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={[]}
        projectTimeslot={providerClock}
        idPrefix="bound"
      >
        <FormCopyContext.Provider value={bound}>
          <CopyReader />
        </FormCopyContext.Provider>
      </FormProvider>,
    );

    // A page that bound its catalogue to its own service clock keeps it: the provider's clock is
    // a default for catalogues that state none, never an override of one that already has.
    expect(sameObject).toBe(true);
    expect(shown).toBe('1. September 2026, 21:00–23:00 PAGE');
    expect(screen.getByText('1. September 2026, 21:00–23:00 PAGE')).toBeDefined();
  });

  it('catches a malformed TimeslotClockProjection inside RenderedForm FormErrorBoundary', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const brokenProjector: TimeslotClockProjector = () => ({
        localDate: '2026-09-02',
        startMinutes: 540,
        endMinutes: 1440,
      });

      const singleSchema: CompiledSchema = {
        schemaId: 'broken_proj',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_ro',
            primitive: 'timeslot',
            control: 'timeslot',
            labelKey: 'l.ro',
          },
        ],
        layout: [
          {
            kind: 'section',
            titleKey: 'l.sec',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_ro', colSpan: 1 }],
          },
        ],
        messages: {
          'l.sec': { en: message('Slot') },
          'l.ro': { en: message('Slot') },
        },
      };

      function Page(): ReactElement {
        const translate = useFormatMessage('en');
        return <RenderedForm translate={translate} />;
      }

      render(
        <FormProvider
          compiled={singleSchema}
          initialValues={{ f_ro: SLOT_NY_PREV_DAY }}
          access={[{ fieldId: 'f_ro', access: 'read_only' }]}
          projectTimeslot={brokenProjector}
          idPrefix="broken"
        >
          <Page />
        </FormProvider>,
      );

      const alert = screen.getByRole('alert');
      expect(alert.hasAttribute('data-form-render-error')).toBe(true);
      expect(alert.textContent).toContain('Invalid TimeslotClockProjection');
      expect(alert.textContent).toContain('endMinutes');
    } finally {
      errorSpy.mockRestore();
    }
  });
});
