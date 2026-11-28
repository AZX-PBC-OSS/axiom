import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Verifies the production client build keeps the raw authored corpus documents out of the
 * initial landing bundle.
 *
 * `panels.tsx` declares lazy `import.meta.glob` loaders for `schema.json` and `schema.yaml`
 * under `spec/corpus/business-process/`. Vite must split those files into on-demand chunks
 * rather than inlining ~344 KB of pretty-printed source text into the landing entry chunk.
 */

const DIST_DIR = path.resolve(import.meta.dirname, '../../dist');

describe('the built landing chunk', () => {
  it('splits raw authored corpus documents into lazy chunks instead of inlining them', async () => {
    const indexPath = path.join(DIST_DIR, 'index.html');
    const built = existsSync(indexPath);
    if (process.env['AXIOM_REQUIRE_WEB_DIST'] === '1') {
      expect(built, 'examples/web/dist/index.html must exist when AXIOM_REQUIRE_WEB_DIST=1').toBe(
        true,
      );
    }
    if (!built) return;

    const html = await readFile(indexPath, 'utf8');
    const entryMatch = /<script\b[^>]*type="module"[^>]*src="([^"]+)"/u.exec(html);
    if (entryMatch?.[1] === undefined) {
      throw new Error('dist/index.html declares no module entry script');
    }
    const entryPath = path.join(DIST_DIR, entryMatch[1].replace(/^\//u, ''));
    const entryCode = await readFile(entryPath, 'utf8');

    // Pretty-printed authored corpus documents contain `"titleKey": "form.title"` verbatim;
    // compiled artifacts bundled for the runtime are minified JS objects without that spacing.
    expect(entryCode).not.toContain('"titleKey": "form.title"');

    const assets = await readdir(path.join(DIST_DIR, 'assets'));
    const lazySchemaChunks = assets.filter(
      (name) => name.startsWith('schema-') && name.endsWith('.js'),
    );
    expect(lazySchemaChunks.length).toBeGreaterThanOrEqual(40);
  });
});
