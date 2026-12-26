import { describe, expect, it } from 'vitest';
import { createCancellationPort } from '@azx-pbc/axiom-runtime';
import { DEMO_HOST_ACTIONS, DEMO_POSITION, DEMO_SCAN_CODE } from '../demo-host';
import { statesSource } from '../options';

/**
 * The capabilities the demonstration device answers itself.
 *
 * These ports stand in for a camera, a microphone and a scanner the device does not have, so the
 * cases below pin the part a field actually depends on: the reference is the media type the
 * declaration accepts, and it is inside the byte bounds the declaration states. The reference
 * itself is committed through the session in `native/form-factors.test.tsx`, which is where the
 * wire contract admits or refuses it.
 */

describe('the demonstration capture port', () => {
  it.each([
    [['audio/*'], 'audio/mp4'],
    [['audio/*', '.m4a'], 'audio/mp4'],
    [['.m4a'], 'audio/mp4'],
    [['image/*'], 'image/jpeg'],
    [['image/png', 'image/jpeg'], 'image/jpeg'],
    [['.pdf'], 'application/pdf'],
    [[], 'image/jpeg'],
  ] as const)('captures the %s declaration as %s', async (accept, mime) => {
    const reference = await DEMO_HOST_ACTIONS.captureMedia('f_media', { accept });
    expect(reference['mime']).toBe(mime);
  });

  it('captures a photo when the declaration names no media type', async () => {
    const reference = await DEMO_HOST_ACTIONS.captureMedia('f_media');
    expect(reference['mime']).toBe('image/jpeg');
  });

  it('reports the byte bounds the declaration states', async () => {
    const raised = await DEMO_HOST_ACTIONS.captureMedia('f_media', {
      accept: ['audio/*'],
      minBytes: 200_000,
    });
    expect(raised['byteSize']).toBe(200_000);

    const capped = await DEMO_HOST_ACTIONS.captureMedia('f_media', {
      accept: ['audio/*'],
      maxBytes: 4,
    });
    expect(capped['byteSize']).toBe(4);
  });

  it('commits a closed media reference the wire domain admits', async () => {
    const reference = await DEMO_HOST_ACTIONS.captureMedia('f_media', { accept: ['audio/*'] });
    expect(reference['id']).toMatch(/^[a-z][a-z0-9_]{0,63}$/u);
    expect(reference['sha256']).toMatch(/^[0-9a-f]{64}$/u);
    expect(reference['status']).toBe('CAPTURED');
    expect(reference['tags']).toEqual(['demo']);
  });

  it('names one reference for one capture, so attaching twice stores one asset', async () => {
    const first = await DEMO_HOST_ACTIONS.captureMedia('f_media', { accept: ['audio/*'] });
    const second = await DEMO_HOST_ACTIONS.captureMedia('f_media', { accept: ['audio/*'] });
    expect(second).toEqual(first);
  });
});

describe('the demonstration scan port', () => {
  it('reports the demo code', async () => {
    expect(await DEMO_HOST_ACTIONS.scanBarcode('f_code', { label: 'Asset barcode' })).toBe(
      DEMO_SCAN_CODE,
    );
  });

  it('reports a code a plain upper-case code rule admits', () => {
    expect(DEMO_SCAN_CODE).toMatch(/^[A-Z0-9-]{4,32}$/u);
  });
});

describe('the demonstration position port', () => {
  it('reports a granted position within valid latitude and longitude bounds', async () => {
    const result = await DEMO_HOST_ACTIONS.capturePosition('f_location', {
      label: 'Site location',
    });
    expect(result).toEqual(DEMO_POSITION);
    expect(result.outcome).toBe('granted');
    if (result.outcome === 'granted') {
      expect(result.latitude).toBeGreaterThanOrEqual(-90);
      expect(result.latitude).toBeLessThanOrEqual(90);
      expect(result.longitude).toBeGreaterThanOrEqual(-180);
      expect(result.longitude).toBeLessThanOrEqual(180);
    }
  });
});

describe('the delivery states option loader', () => {
  const signal = createCancellationPort().begin();
  const request = (query: string) => ({
    sourceId: 'us_states',
    fieldId: 'f_state',
    dependsOn: {},
    context: {},
    query,
    cursor: null,
    pageSize: 50,
    signal,
  });

  it('returns all five delivery states for an empty or whitespace query', async () => {
    const empty = await statesSource(request(''));
    const spaces = await statesSource(request('   '));
    expect(empty.items.map((item) => item.value)).toEqual(['AK', 'CA', 'HI', 'OR', 'TX']);
    expect(empty.nextCursor).toBeNull();
    expect(spaces.items).toEqual(empty.items);
  });

  it('filters delivery states case-insensitively by state name or state code', async () => {
    const byName = await statesSource(request('ore'));
    expect(byName.items).toEqual([{ value: 'OR', labelKey: 'Oregon' }]);

    const byCode = await statesSource(request('  tx  '));
    expect(byCode.items).toEqual([{ value: 'TX', labelKey: 'Texas' }]);

    const none = await statesSource(request('zzzz'));
    expect(none.items).toEqual([]);
    expect(none.nextCursor).toBeNull();
  });
});
