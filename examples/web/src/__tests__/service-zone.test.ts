import { describe, expect, it } from 'vitest';
import { nextServiceDay, serviceWindow } from '../service-zone';

describe('the demonstration service clock', () => {
  it('does not reinterpret early civil years as years in the twentieth century', () => {
    expect(nextServiceDay('0099-12-31')).toBe('0100-01-01');
    expect(
      serviceWindow({
        slotId: 'slot_early',
        localDate: '0099-01-01',
        fromMinutes: 8 * 60,
        toMinutes: 10 * 60,
      }),
    ).toEqual({
      slotId: 'slot_early',
      localDate: '0099-01-01',
      start: '0099-01-01T09:00:00.000Z',
      end: '0099-01-01T11:00:00.000Z',
    });
  });
});
