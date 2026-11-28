import { createCancellationPort } from '@azx-pbc/axiom-runtime';
import type { OptionRequest } from '@azx-pbc/axiom-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import { servedOptionLoader } from '../served';

afterEach(() => {
  vi.unstubAllGlobals();
});

function request(signal: OptionRequest['signal']): OptionRequest {
  return {
    sourceId: 's_availability',
    fieldId: 'f_slot',
    dependsOn: {},
    query: '',
    cursor: null,
    pageSize: 50,
    signal,
  };
}

function loader(): ReturnType<typeof servedOptionLoader> {
  const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
  if (source === undefined) throw new Error('no scheduling fixture');
  return servedOptionLoader('s_availability', readArtifact(source.artifact, 'scheduling'));
}

describe('the served option boundary', () => {
  it('reads an option value against the requesting field declaration', async () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const slot = readVector(source.vector, 'scheduling').input.values['f_slot'];
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(JSON.stringify({ items: [{ labelKey: '', value: slot }] })),
        ),
    );

    const page = await loader()(request(createCancellationPort().begin()));
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.value).toEqual(slot);
  });

  it('refuses a malformed option instead of casting it to the wire contract', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ items: [{ labelKey: '', value: { localDate: 20260901 } }] }),
          ),
        ),
    );

    await expect(loader()(request(createCancellationPort().begin()))).rejects.toThrow(
      /\$\.items\[0\]\.value/,
    );
  });
});
