/**
 * Attack 4 — the one I/O path must not be redirected.
 *
 * `--out` is an operator-named destination and a build tool may write where it is told; what it
 * may not do is replace a document the same run read, follow a planted symlink onto another
 * file, leave a truncated artifact behind, or write through a path it did not name.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { chmod, link, lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MINIMAL_SCHEMA, runCli, scratchDir } from './support.js';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  // Reverse order: a test pushes its mode reset after the fixture pushed the directory removal,
  // and a directory must still exist when its mode is restored.
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** One scratch directory with a schema document in it. */
async function fixture(): Promise<{
  readonly directory: string;
  readonly schemaPath: string;
  readonly schemaText: string;
}> {
  const scratch = await scratchDir();
  cleanups.push(scratch.cleanup);
  const schemaPath = path.join(scratch.directory, 'schema.json');
  const schemaText = `${JSON.stringify(MINIMAL_SCHEMA, null, 2)}\n`;
  await writeFile(schemaPath, schemaText, 'utf8');
  return { directory: scratch.directory, schemaPath, schemaText };
}

/** The emitted artifact, checked rather than asserted. */
function schemaIdOf(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  return (parsed as Record<string, unknown>)['schemaId'];
}

describe('a destination that names an input is refused by identity, not spelling', () => {
  it('refuses --out that is a symlink to the schema it read', async () => {
    const { directory, schemaPath, schemaText } = await fixture();
    const out = path.join(directory, 'out.json');
    await symlink(schemaPath, out);

    const run = runCli(['compile', schemaPath, '--out', out]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('would replace an input document');
    // The document is untouched and the planted link is still a link; nothing was renamed.
    expect(await readFile(schemaPath, 'utf8')).toBe(schemaText);
    expect((await lstat(out)).isSymbolicLink()).toBe(true);
  });

  it('refuses --out that is a hard link to the schema it read', async () => {
    const { directory, schemaPath, schemaText } = await fixture();
    const out = path.join(directory, 'out.json');
    await link(schemaPath, out);

    const run = runCli(['compile', schemaPath, '--out', out]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('would replace an input document');
    expect(await readFile(schemaPath, 'utf8')).toBe(schemaText);
  });

  it('refuses an --out whose directory reaches the input through a symlink', async () => {
    const { directory, schemaPath, schemaText } = await fixture();
    const linked = path.join(directory, 'linked-dir');
    await symlink(directory, linked);
    const out = path.join(linked, 'schema.json');

    const run = runCli(['compile', schemaPath, '--out', out]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('would replace an input document');
    expect(await readFile(schemaPath, 'utf8')).toBe(schemaText);
  });
});

describe('a planted destination symlink is replaced, never followed', () => {
  it('writes the artifact at the name and leaves the link target alone', async () => {
    const { directory, schemaPath } = await fixture();
    const victim = path.join(directory, 'victim.json');
    const out = path.join(directory, 'out.json');
    await writeFile(victim, '{"victim":true}\n', 'utf8');
    await symlink(victim, out);

    const run = runCli(['compile', schemaPath, '--out', out]);
    expect(run.status).toBe(0);
    // The victim is not an input, so the write is allowed — but only at the named path.
    expect(await readFile(victim, 'utf8')).toBe('{"victim":true}\n');
    expect((await lstat(out)).isSymbolicLink()).toBe(false);
    expect(schemaIdOf(await readFile(out, 'utf8'))).toBe(MINIMAL_SCHEMA.schemaId);
  });
});

describe('the write is staged and renamed into place', () => {
  it('replaces an existing regular file with a whole artifact', async () => {
    const { directory, schemaPath } = await fixture();
    const out = path.join(directory, 'out.json');
    await writeFile(out, 'this is not json\n', 'utf8');

    const run = runCli(['compile', schemaPath, '--out', out]);
    expect(run.status).toBe(0);
    expect(schemaIdOf(await readFile(out, 'utf8'))).toBe(MINIMAL_SCHEMA.schemaId);
  });

  it('leaves no staging directory behind on success or refusal', async () => {
    const { directory, schemaPath } = await fixture();
    const out = path.join(directory, 'out.json');
    expect(runCli(['compile', schemaPath, '--out', out]).status).toBe(0);
    const missing = path.join(directory, 'missing', 'out.json');
    expect(runCli(['compile', schemaPath, '--out', missing]).status).toBe(2);
    const names = await readdir(directory);
    expect(names.filter((name) => name.startsWith('.axiom-out-'))).toEqual([]);
  });

  it('refuses an unwritable destination without writing a partial artifact', async () => {
    if (process.getuid?.() === 0) return; // root ignores the directory mode
    const { directory, schemaPath } = await fixture();
    const locked = path.join(directory, 'locked');
    await mkdir(locked);
    await chmod(locked, 0o500);
    cleanups.push(async () => {
      await chmod(locked, 0o700);
    });
    const out = path.join(locked, 'out.json');

    const run = runCli(['compile', schemaPath, '--out', out]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot write');
    await expect(readFile(out, 'utf8')).rejects.toThrow();
    expect(await readdir(locked)).toEqual([]);
  });

  it('refuses a destination whose parent directory does not exist', async () => {
    const { directory, schemaPath } = await fixture();
    const out = path.join(directory, 'absent-dir', 'out.json');
    const run = runCli(['compile', schemaPath, '--out', out]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot write');
    await expect(readFile(out, 'utf8')).rejects.toThrow();
  });
});

describe('a relative path writes only where it resolves to', () => {
  it('resolves a traversal spelling to the named directory, not past it', async () => {
    const { directory, schemaText } = await fixture();
    await writeFile(path.join(directory, 'schema.json'), schemaText, 'utf8');
    await mkdir(path.join(directory, 'sub'));

    const run = runCli(
      ['compile', 'schema.json', '--out', path.join('sub', '..', 'escaped.json')],
      directory,
    );
    expect(run.status).toBe(0);
    // The named path resolves to the working directory: the artifact is there and nowhere else.
    expect(schemaIdOf(await readFile(path.join(directory, 'escaped.json'), 'utf8'))).toBe(
      MINIMAL_SCHEMA.schemaId,
    );
    await expect(readFile(path.join(directory, 'sub', 'escaped.json'), 'utf8')).rejects.toThrow();
    await expect(
      readFile(path.join(directory, '..', 'axiom-security-escape.json'), 'utf8'),
    ).rejects.toThrow();
  });
});
