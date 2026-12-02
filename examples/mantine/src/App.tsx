import { MantineProvider } from '@mantine/core';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { OptionItem } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { COMPILED, EDITABLE, INITIAL_VALUES, displayValue } from './artifact';
import { MantineForm } from './MantineForm';
import {
  BarcodeScanContext,
  PositionCaptureContext,
  demoBarcodeScan,
  geolocationCapture,
} from './host-actions';

/**
 * The windows this host offers for a follow-up visit.
 *
 * A `timeslot` field names a host source rather than a fixed list, so the domain is the host's
 * answer and can depend on the principal, the site or a server call. The example answers from a
 * constant so the page needs no server, and the picker still loads through the same bounded,
 * cancellable page list a network loader uses.
 */
const FOLLOW_UP_SLOTS: readonly OptionItem[] = [
  {
    value: {
      slotId: 'slot_morning',
      localDate: '2026-11-25',
      start: '2026-11-25T09:00:00.000Z',
      end: '2026-11-25T11:00:00.000Z',
    },
    labelKey: 'slot.morning',
  },
  {
    value: {
      slotId: 'slot_afternoon',
      localDate: '2026-11-25',
      start: '2026-11-25T13:00:00.000Z',
      end: '2026-11-25T15:00:00.000Z',
    },
    labelKey: 'slot.afternoon',
  },
];

/** The source id the artifact names, answered by this page's own data. */
const OPTION_SOURCES = {
  follow_up_slots: async () => ({ items: FOLLOW_UP_SLOTS, nextCursor: null }),
};

/** The browser's position source, absent on a platform that has none. */
const POSITION_CAPTURE = geolocationCapture();

/**
 * The page: Mantine's provider outside, one Axiom session inside.
 *
 * `FormProvider` is the whole integration. It takes the committed artifact, the starting record,
 * the access answer and the host's option sources; every hook below it reads that session. The
 * page adds no Axiom CSS and no Axiom component: Mantine owns every pixel and the bindings own
 * the record.
 */
export function App(): ReactElement {
  return (
    <MantineProvider defaultColorScheme="light">
      <PositionCaptureContext value={POSITION_CAPTURE}>
        <BarcodeScanContext value={demoBarcodeScan}>
          <FormProvider
            compiled={COMPILED}
            initialValues={INITIAL_VALUES}
            access={EDITABLE}
            optionSources={OPTION_SOURCES}
            valueDisplay={displayValue}
            idPrefix="mantine-example"
          >
            <MantineForm />
          </FormProvider>
        </BarcodeScanContext>
      </PositionCaptureContext>
    </MantineProvider>
  );
}
