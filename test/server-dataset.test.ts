import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTables } from '../examples/web/server.js';

describe('the served fixture dataset boundary', () => {
  it('reads no tables only when the optional document is absent', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'axiom-served-dataset-'));
    try {
      expect(await readTables(directory)).toEqual([]);
      await writeFile(path.join(directory, 'dataset.json'), 'not json', 'utf8');
      await expect(readTables(directory)).rejects.toThrow('expected null at $');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
