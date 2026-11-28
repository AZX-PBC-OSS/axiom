import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { canonicalHash, canonicalizeRestricted, evaluate } from '@azx-pbc/axiom-runtime';
import { DOCUMENT_TEXT, INPUT } from './fixtures.js';

/**
 * Cross-process reproducibility proof.
 *
 * Compiles and evaluates the assurance fixture in a fresh Node process running in a temporary
 * directory under a different timezone (`Pacific/Kiritimati`) and locale (`tr_TR.UTF-8`), then
 * asserts identical artifact hash, report hash, and canonical byte length against this process.
 */
vi.setConfig({ testTimeout: 60_000 });

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const sandboxes: string[] = [];

afterAll(() => {
  for (const directory of sandboxes) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const CHILD_HARNESS = `
import { readFileSync } from 'node:fs';
import { compile } from __COMPILER__;
import { canonicalHash, canonicalizeRestricted, evaluate } from __RUNTIME__;

const documentText = readFileSync(process.argv[1], 'utf8');
const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const compiled = compile(documentText);
if (!compiled.ok) {
  console.error(JSON.stringify(compiled.diagnostics));
  process.exit(2);
}
const report = evaluate(compiled.schema, input, { tier: 'client' });
console.log(canonicalHash(compiled.schema));
console.log(report.reportHash);
console.log(canonicalizeRestricted(compiled.schema).length);
`;

function childDigests(): readonly string[] {
  for (const entry of ['packages/compiler/dist/index.js', 'packages/runtime/dist/index.js']) {
    if (!existsSync(path.join(repoRoot, entry))) {
      throw new Error(`${entry} is not built; run \`pnpm typecheck\` before this suite`);
    }
  }
  const root = mkdtempSync(path.join(tmpdir(), 'axiom-assurance-'));
  sandboxes.push(root);
  const documentPath = path.join(root, 'document.json');
  const inputPath = path.join(root, 'input.json');
  writeFileSync(documentPath, DOCUMENT_TEXT);
  writeFileSync(inputPath, canonicalizeRestricted(INPUT));

  const harness = CHILD_HARNESS.replace(
    '__COMPILER__',
    JSON.stringify(pathToFileURL(path.join(repoRoot, 'packages/compiler/dist/index.js')).href),
  ).replace(
    '__RUNTIME__',
    JSON.stringify(pathToFileURL(path.join(repoRoot, 'packages/runtime/dist/index.js')).href),
  );

  const run = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', harness, documentPath, inputPath],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        TZ: 'Pacific/Kiritimati',
        LANG: 'tr_TR.UTF-8',
        LC_ALL: 'tr_TR.UTF-8',
        NODE_OPTIONS: '',
      },
    },
  );
  if (run.status !== 0) throw new Error(`the child process failed: ${run.stderr}`);
  return run.stdout.trimEnd().split('\n');
}

describe('a rebuild answers the same thing', () => {
  it('compiles and evaluates identically in a fresh process', () => {
    const result = compile(DOCUMENT_TEXT);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const [artifactHash, reportHash, artifactLength] = childDigests();

    expect(artifactHash).toBe(canonicalHash(result.schema));
    expect(reportHash).toBe(evaluate(result.schema, INPUT, { tier: 'client' }).reportHash);
    expect(Number(artifactLength)).toBe(canonicalizeRestricted(result.schema).length);
  });

  it('does not read a clock, a locale or a working directory', () => {
    const result = compile(DOCUMENT_TEXT);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(childDigests()[1]).toBe(evaluate(result.schema, INPUT, { tier: 'client' }).reportHash);
  });
});
