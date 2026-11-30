/**
 * Extracts every fenced TypeScript block from the integration guides and the guide pages named
 * beside them into the executable corpus at `spec/corpus/integration/snippets.json`. The guides
 * speak to an adopting host, so a snippet that names an export the packages do not ship, or code
 * that no longer typechecks, is a claim: `test/integration-docs.test.ts` compiles each extracted
 * block against the packed tarballs, and this module is the extraction the test and the drift gate
 * share.
 *
 * Like every tool here, it runs in one of two modes: `--write` produces the corpus,
 * `--check` proves the committed corpus is current.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import type { Tool, ToolResult } from './cli.js';

/** Where the generated corpus lives, relative to the repository root. */
export const CORPUS_PATH = 'spec/corpus/integration/snippets.json';

/** The directory whose every page states the executable-snippet promise. */
export const GUIDES_DIR = 'docs/integration';

/**
 * Pages outside that directory that state the same promise.
 *
 * A guide that hands a host code is checked where a host would run it, whichever index the page
 * sits under: the configurator recipe states the propose, apply and decline snippet an adopter
 * copies, so it is compiled against the packed packages exactly as the integration guides are.
 * A page that only *shows* TypeScript is not listed here, and states in its own prose that its
 * blocks are illustrations.
 */
export const GUIDE_PAGES: readonly string[] = ['docs/authoring/configurators.md'];

/**
 * The fences that mark a TypeScript block: the full language name and the two short spellings
 * a TypeScript example is written with. A prose fence (```` ``` ````, ```` ```sh ````) is not
 * code, but a guide that promises "every snippet below is extracted" must not silently skip the
 * spelling a reader is most likely to reach for. A trailing fence modifier is allowed.
 */
export const TYPESCRIPT_FENCE = /^```(?:typescript|tsx|ts)(\s|$)/;

/** Fence modifier that marks a TypeScript block as illustrative rather than executable. */
const NO_EXTRACT_MODIFIER = /\bno-extract\b/;

/**
 * Returns true when a trimmed opening fence line starts a TypeScript block that belongs in the
 * executable snippet corpus. Fences carrying the `no-extract` info-string token opt out so
 * illustrative TypeScript examples keep syntax highlighting without breaking the compiled corpus.
 */
export function isExtractableTypeScriptFence(trimmedLine: string): boolean {
  return TYPESCRIPT_FENCE.test(trimmedLine) && !NO_EXTRACT_MODIFIER.test(trimmedLine);
}

/** One extracted block with the place a reader finds it in the guide. */
export interface DocSnippet {
  /** The guide's repository-relative path. */
  readonly file: string;
  /** The 1-based line of the opening fence, so a reviewer can jump from corpus to guide. */
  readonly line: number;
  /** The block's exact source between the fences. */
  readonly source: string;
}

export interface SnippetCorpus {
  readonly generator: 'tools/extract-doc-snippets.ts';
  readonly snippets: readonly DocSnippet[];
}

/**
 * Every page whose fenced TypeScript blocks are extracted, in one deterministic order: the guides
 * directory alphabetically, then the pages named beside it.
 */
export async function guideFiles(root: string): Promise<readonly string[]> {
  const entries = await readdir(path.join(root, GUIDES_DIR));
  const guides = entries
    .filter((entry) => entry.endsWith('.md'))
    .sort()
    .map((entry) => path.join(GUIDES_DIR, entry));
  return [...guides, ...GUIDE_PAGES];
}

/**
 * Extracts every fenced TypeScript block from one guide. An unclosed fence is a refusal,
 * not a truncated snippet: half a code example compiles for no one.
 */
export function extractFromGuide(relativePath: string, text: string): readonly DocSnippet[] {
  const lines = text.split('\n');
  const snippets: DocSnippet[] = [];
  let open: { line: number; source: string[] } | undefined;
  lines.forEach((line, index) => {
    if (open === undefined) {
      if (isExtractableTypeScriptFence(line.trim())) open = { line: index + 1, source: [] };
      return;
    }
    if (line.trim() === '```') {
      snippets.push({ file: relativePath, line: open.line, source: open.source.join('\n') });
      open = undefined;
      return;
    }
    open.source.push(line);
  });
  if (open !== undefined) {
    throw new Error(`${relativePath}: fence opened at line ${String(open.line)} is never closed`);
  }
  return snippets;
}

export async function buildCorpus(root: string): Promise<SnippetCorpus> {
  const snippets: DocSnippet[] = [];
  for (const file of await guideFiles(root)) {
    const text = await readFile(path.join(root, file), 'utf8');
    snippets.push(...extractFromGuide(file, text));
  }
  return { generator: 'tools/extract-doc-snippets.ts', snippets };
}

async function write(root: string): Promise<ToolResult> {
  const corpus = await buildCorpus(root);
  const destination = path.join(root, CORPUS_PATH);
  await writeFile(destination, `${JSON.stringify(corpus, null, 2)}\n`, 'utf8');
  return { message: `${CORPUS_PATH}: ${String(corpus.snippets.length)} snippets` };
}

async function check(root: string): Promise<ToolResult> {
  const corpus = await buildCorpus(root);
  const committed = await readFile(path.join(root, CORPUS_PATH), 'utf8');
  const current = `${JSON.stringify(corpus, null, 2)}\n`;
  if (committed !== current) {
    return {
      message: `${CORPUS_PATH} is stale`,
      problems: [
        'spec/corpus/integration/snippets.json does not match the configured guides; run `pnpm docs:gen`',
      ],
    };
  }
  return { message: `${CORPUS_PATH}: ${String(corpus.snippets.length)} snippets current` };
}

const tool: Tool = {
  name: 'extract-doc-snippets',
  root: repoRootFrom(import.meta.url),
  write: () => write(tool.root),
  check: () => check(tool.root),
};

if (isEntryPoint(import.meta.url)) {
  await runTool(tool);
}
