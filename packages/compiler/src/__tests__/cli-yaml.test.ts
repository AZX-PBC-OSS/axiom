import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeScratchDirs, runAxiom, scratchDir, scratchFile } from './cli-harness.js';

/**
 * The command line's two authoring spellings.
 *
 * Every command that reads a schema document chooses the front door from the extension, and the
 * artifact it writes is JSON either way. These cases spawn the built `dist/cli.js`, so the
 * binary a packed install ships is the one under test.
 */

afterEach(removeScratchDirs);

const SMALLEST_YAML = [
  '# A comment the JSON spelling cannot carry.',
  'schemaId: smallest',
  'schemaVersion: 1',
  'exprVersion: 1',
  'fields:',
  '  - fieldId: f_note',
  '    primitive: string',
  '    control: text',
  '',
].join('\n');

const SMALLEST_JSON = `${JSON.stringify(
  {
    schemaId: 'smallest',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  },
  null,
  2,
)}\n`;

/** Writes one YAML/JSON pair into a shared scratch directory, so a compile can name both. */
async function pair(): Promise<{
  readonly yaml: string;
  readonly json: string;
  readonly cwd: string;
}> {
  const cwd = await scratchDir();
  const yaml = path.join(cwd, 'schema.yaml');
  const json = path.join(cwd, 'schema.json');
  await writeFile(yaml, SMALLEST_YAML, 'utf8');
  await writeFile(json, SMALLEST_JSON, 'utf8');
  return { yaml, json, cwd };
}

describe('a YAML document on the command line', () => {
  it('checks a .yaml and a .yml document by extension', async () => {
    const yaml = await scratchFile('schema.yaml', SMALLEST_YAML);
    const yml = await scratchFile('schema.yml', SMALLEST_YAML);
    for (const file of [yaml, yml]) {
      const run = runAxiom(['check', file]);
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('valid (schemaId smallest');
    }
  });

  it('writes the same artifact bytes from the YAML and the JSON spelling', async () => {
    const { yaml, json, cwd } = await pair();
    const fromYaml = path.join(cwd, 'from-yaml.json');
    const fromJson = path.join(cwd, 'from-json.json');

    expect(runAxiom(['compile', yaml, '--out', fromYaml]).status).toBe(0);
    expect(runAxiom(['compile', json, '--out', fromJson]).status).toBe(0);
    expect(await readFile(fromYaml)).toEqual(await readFile(fromJson));
  });

  it('diffs a YAML spelling against the JSON source it mirrors', async () => {
    const { yaml, json } = await pair();
    const run = runAxiom(['diff', json, yaml]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('no changes');
  });

  it('explains dependencies of a YAML document', async () => {
    const yaml = await scratchFile('schema.yaml', SMALLEST_YAML);
    const run = runAxiom(['explain-deps', yaml]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('smallest: 0 rules');
  });

  it('tests a YAML document', async () => {
    const yaml = await scratchFile('schema.yaml', SMALLEST_YAML);
    const run = runAxiom(['test', yaml, '--coverage=report']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('0 cases');
  });

  it('reports a YAML refusal with its construct, path and line', async () => {
    const yaml = await scratchFile(
      'refused.yaml',
      'schemaId: a\nschemaVersion: 1.5\nexprVersion: 1\nfields: []\n',
    );
    const run = runAxiom(['check', yaml]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('YAML_INGEST_ERROR');
    expect(run.stderr).toContain('$.schemaVersion');
    expect(run.stderr).toContain('not a canonical JSON integer');
    expect(run.stderr).toContain('line 2');
  });

  it('does not sniff the content of a .json file', async () => {
    // A YAML spelling in a file named `.json` stays JSON: the JSON reader refuses it, and the
    // refusal is the JSON one, because the extension is the whole decision.
    const json = await scratchFile('yaml-in-json.json', SMALLEST_YAML);
    const run = runAxiom(['check', json]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('JSON_INGEST_ERROR');
    expect(run.stderr).not.toContain('YAML_INGEST_ERROR');
  });

  it('reports a cycle with the path where the value contains itself', async () => {
    const yaml = await scratchFile('cycle.yaml', 'schemaId: &a [*a]\n');
    const run = runAxiom(['check', yaml]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('YAML_INGEST_ERROR');
    expect(run.stderr).toContain('$.schemaId[0]');
    expect(run.stderr).toContain('cycle');
  });
});
