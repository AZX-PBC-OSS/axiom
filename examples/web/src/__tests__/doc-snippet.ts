import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Imports the guide's own fenced source, so a case renders what an adopter copies rather than a
 * copy of it in this repository. A copied component would keep passing after the guide dropped a
 * provider port, renamed a prop, or painted a state it no longer means.
 *
 * The block is selected out of the executable corpus by the declaration it exports
 * (`tools/extract-doc-snippets.ts` produces that corpus, `pnpm docs:snippets:check` proves every
 * entry compiles against the packed tarballs), written to a scratch module beside the repository
 * root so Node resolves the workspace packages a host installs, and removed once it has been
 * imported.
 */
export async function importSnippet<T>(file: string, exportedName: string): Promise<T> {
  const repository = join(import.meta.dirname, '../../../..');
  const corpus = JSON.parse(
    readFileSync(join(repository, 'spec/corpus/integration/snippets.json'), 'utf8'),
  ) as {
    readonly snippets: readonly { readonly file: string; readonly source: string }[];
  };
  const snippet = corpus.snippets.find(
    (entry) => entry.file === file && entry.source.includes(`export function ${exportedName}`),
  );
  if (snippet === undefined) throw new Error(`${file} exports no ${exportedName} snippet`);
  const directory = mkdtempSync(join(repository, '.guide-example-'));
  try {
    const target = join(directory, 'snippet.tsx');
    writeFileSync(target, snippet.source, 'utf8');
    return (await import(pathToFileURL(target).href)) as T;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
