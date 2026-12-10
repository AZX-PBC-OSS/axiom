import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The studio application's built output check.
 *
 * `pnpm --dir examples/studio build` is a declared gate, but an exit code alone does not prove an
 * application was emitted: a build that produced only an HTML shell would pass it. The emitted
 * HTML and script assets are verified here; the studio's workspace import boundary is enforced
 * statically by `oxlint.config.ts`.
 */

const ROOT = path.resolve(import.meta.dirname, '..');
const APP = path.join(ROOT, 'examples', 'studio');

describe('the studio application', () => {
  it('builds and emits a script asset, not only an HTML shell', () => {
    // The output directory is the build's, not a fixture: clearing it first means the assertions
    // below read the artifact this run emitted, never one an earlier build left behind.
    rmSync(path.join(APP, 'dist'), { recursive: true, force: true });
    execFileSync('pnpm', ['run', 'build'], { cwd: APP, stdio: 'pipe' });
    const dist = path.join(APP, 'dist');
    expect(existsSync(path.join(dist, 'index.html'))).toBe(true);
    const scripts = readdirSync(path.join(dist, 'assets')).filter((name) => name.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
  }, 120_000);
});
