// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createFixedOffsetTimeslotProjector,
  useTimeslotClockProjector,
  validateTimeslotClockProjection,
} from '@azx-pbc/axiom-react';
import type { TimeslotClockProjection, TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { addMinutesToInstant, AxiomError } from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';

afterEach(cleanup);

function slot(slotId: string, start: string, end: string): TimeslotValue {
  return { slotId, localDate: start.slice(0, 10), start, end };
}

function slotAt(start: string, end = addMinutesToInstant(start, 60)): TimeslotValue {
  return slot('fixed-offset-slot', start, end);
}

/** Narrows the projector's union: a fixed-offset projector never returns the UTC fallback. */
function projected(projection: TimeslotClockProjection | undefined): TimeslotClockProjection {
  if (projection === undefined) {
    throw new Error('the fixed-offset projector never falls back');
  }
  return projection;
}

describe('createFixedOffsetTimeslotProjector', () => {
  it('projects a positive whole-hour offset onto the shifted civil date', () => {
    const project = createFixedOffsetTimeslotProjector(60);
    expect(project(slotAt('2026-09-02T14:00:00.000Z'))).toEqual({
      localDate: '2026-09-02',
      startMinutes: 900,
      endMinutes: 960,
    });
  });

  it('projects a negative whole-hour offset and omits an absent zoneLabel', () => {
    const project = createFixedOffsetTimeslotProjector(-60);
    const projection = project(slotAt('2026-09-02T02:30:00.000Z', '2026-09-02T04:00:00.000Z'));
    expect(projection).toEqual({
      localDate: '2026-09-02',
      startMinutes: 90,
      endMinutes: 180,
    });
    expect('zoneLabel' in projected(projection)).toBe(false);
  });

  it('projects zero as the UTC clock unchanged', () => {
    const project = createFixedOffsetTimeslotProjector(0);
    expect(project(slotAt('2026-09-02T23:15:00.000Z'))).toEqual({
      localDate: '2026-09-02',
      startMinutes: 1395,
      endMinutes: 15,
    });
  });

  it('projects half-hour offsets in both directions', () => {
    const plus = createFixedOffsetTimeslotProjector(330);
    expect(plus(slotAt('2026-09-02T00:15:00.000Z'))).toEqual({
      localDate: '2026-09-02',
      startMinutes: 345,
      endMinutes: 405,
    });
    const minus = createFixedOffsetTimeslotProjector(-90);
    expect(minus(slotAt('2026-09-02T02:00:00.000Z'))).toEqual({
      localDate: '2026-09-02',
      startMinutes: 30,
      endMinutes: 90,
    });
  });

  it('accepts the symmetric fixed-offset validation bound, UTC-14:00 and UTC+14:00', () => {
    const plus = createFixedOffsetTimeslotProjector(840);
    expect(plus(slotAt('2026-06-15T12:00:00.000Z'))).toEqual({
      localDate: '2026-06-16',
      startMinutes: 120,
      endMinutes: 180,
    });
    const minus = createFixedOffsetTimeslotProjector(-840);
    expect(minus(slotAt('2026-06-15T12:00:00.000Z'))).toEqual({
      localDate: '2026-06-14',
      startMinutes: 1320,
      endMinutes: 1380,
    });
  });

  it('rolls forward over midnight, the year boundary, and a leap day', () => {
    const project = createFixedOffsetTimeslotProjector(60);
    expect(project(slotAt('2026-12-31T23:30:00.000Z'))).toEqual({
      localDate: '2027-01-01',
      startMinutes: 30,
      endMinutes: 90,
    });
    expect(project(slotAt('2028-02-28T23:30:00.000Z'))).toEqual({
      localDate: '2028-02-29',
      startMinutes: 30,
      endMinutes: 90,
    });
  });

  it('rolls backward over midnight and the year boundary', () => {
    const project = createFixedOffsetTimeslotProjector(-60);
    expect(project(slotAt('2026-01-01T00:30:00.000Z'))).toEqual({
      localDate: '2025-12-31',
      startMinutes: 1410,
      endMinutes: 30,
    });
  });

  it('permits a midnight-crossing window whose endMinutes precede its startMinutes', () => {
    const project = createFixedOffsetTimeslotProjector(240);
    const projection = project(
      slot('night-shift', '2026-09-02T19:00:00.000Z', '2026-09-03T02:00:00.000Z'),
    );
    expect(projection).toEqual({
      localDate: '2026-09-02',
      startMinutes: 1380,
      endMinutes: 360,
    });
  });

  it('trims a zoneLabel and omits a blank or whitespace-only one', () => {
    const labelled = createFixedOffsetTimeslotProjector(60, '  UTC+01:00  ');
    expect(labelled(slotAt('2026-09-02T14:00:00.000Z'))).toEqual({
      localDate: '2026-09-02',
      startMinutes: 900,
      endMinutes: 960,
      zoneLabel: 'UTC+01:00',
    });
    const blank = createFixedOffsetTimeslotProjector(60, '   ');
    expect(blank(slotAt('2026-09-02T14:00:00.000Z'))).toEqual({
      localDate: '2026-09-02',
      startMinutes: 900,
      endMinutes: 960,
    });
  });

  it('round-trips every projection through validateTimeslotClockProjection', () => {
    const project = createFixedOffsetTimeslotProjector(330, 'UTC+05:30');
    expect(
      validateTimeslotClockProjection(
        projected(
          project(slot('round-trip', '2026-12-31T20:30:00.000Z', '2027-01-01T01:15:00.000Z')),
        ),
      ),
    ).toEqual({
      localDate: '2027-01-01',
      startMinutes: 120,
      endMinutes: 405,
      zoneLabel: 'UTC+05:30',
    });
    const unlabelled = createFixedOffsetTimeslotProjector(-840)(slotAt('2026-06-15T12:00:00.000Z'));
    expect(validateTimeslotClockProjection(projected(unlabelled)).zoneLabel).toBeUndefined();
  });

  it('rejects invalid offsets at factory time with RangeError', () => {
    const invalidOffsets: readonly unknown[] = [
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '60',
      -841,
      841,
      2 ** 53,
    ];
    for (const offsetMinutes of invalidOffsets) {
      expect(() => createFixedOffsetTimeslotProjector(offsetMinutes as number)).toThrow(RangeError);
      expect(() => createFixedOffsetTimeslotProjector(offsetMinutes as number)).toThrow(
        'offsetMinutes must be a safe integer in -840..840',
      );
    }
  });

  it('throws through for a slot instant outside the TimeslotValue contract instead of swallowing it', () => {
    const project = createFixedOffsetTimeslotProjector(60);
    const malformed = {
      slotId: 'malformed',
      localDate: '2026-09-02',
      start: 'not-an-instant',
      end: '2026-09-02T14:00:00.000Z',
    } as unknown as TimeslotValue;
    expect(() => project(malformed)).toThrow(AxiomError);
  });
});

describe('no-projector fallback signal', () => {
  it('reads undefined with no projector supplied, the signal renderers answer with the explicit UTC label', () => {
    let observed: 'unset' | TimeslotClockProjector | undefined = 'unset';
    function ProjectorReader(): null {
      observed = useTimeslotClockProjector();
      return null;
    }
    render(<ProjectorReader />);
    expect(observed).toBeUndefined();
  });
});
