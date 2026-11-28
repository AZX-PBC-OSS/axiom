import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServedServer } from '../examples/web/server.js';
import type { RunningServer } from '../examples/web/server.js';

const directories: string[] = [];
const servers: RunningServer[] = [];

afterEach(async () => {
  while (servers.length > 0) await servers.pop()?.close();
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

describe('the built client server', () => {
  it('falls back for a client route but not for a missing asset', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'axiom-served-static-'));
    directories.push(root);
    await writeFile(
      path.join(root, 'index.html'),
      '<html><head></head><body></body></html>',
      'utf8',
    );
    const running = await createServedServer({ root, port: 0 });
    servers.push(running);

    const route = await fetch(`${running.url}/review/123`);
    expect(route.status).toBe(200);
    expect(await route.text()).toContain('<meta name="axiom-api"');
    const asset = await fetch(`${running.url}/assets/missing.js`);
    expect(asset.status).toBe(404);
  });

  it('serves the built client but never the source map beside it', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'axiom-served-maps-'));
    directories.push(root);
    await writeFile(
      path.join(root, 'index.html'),
      '<html><head></head><body></body></html>',
      'utf8',
    );
    await writeFile(path.join(root, 'app.js'), 'export const served = true;\n', 'utf8');
    await writeFile(
      path.join(root, 'app.js.map'),
      '{"version":3,"sources":["../src/App.tsx"],"mappings":"AAAA"}',
      'utf8',
    );
    const running = await createServedServer({ root, port: 0 });
    servers.push(running);

    const bundle = await fetch(`${running.url}/app.js`);
    expect(bundle.status).toBe(200);
    expect(await bundle.text()).toContain('served');
    // The map is on disk for the build-time check; it is not a response the application serves.
    const map = await fetch(`${running.url}/app.js.map`);
    expect(map.status).toBe(404);
    expect(await map.text()).toBe('');
  });
});
