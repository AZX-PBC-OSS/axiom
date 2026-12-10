/**
 * Extracts every fenced TypeScript block the documentation promises is executable into the corpus
 * at `spec/corpus/integration/snippets.json`.
 *
 * A page that hands a host code makes a claim, and a claim nobody compiles is prose: `pnpm
 * docs:snippets:check` (`tools/check-doc-snippets.ts`) typechecks every snippet here against the
 * packed tarballs and runs the README Quickstart, while the example apps import a snippet through
 * this corpus rather than a copy of it. The metadata is assigned here, at the page that owns the
 * block, so no consumer has to guess it back out of the source:
 *
 *   * `id` is the block's stable address. A fence may name one in its info string — `` ```ts
 *     ladder-l0 `` — and a page another tool addresses states its id that way, so an insertion
 *     above it cannot move it. Every other block is addressed by its page and its position on that
 *     page (`docs/integration/first-form.md#2`), which is all a diagnostic needs.
 *   * `language` is the fence's own dialect, and it is the extension the block is written to when
 *     a consumer compiles it.
 *   * `reactNative` states whether the block imports the device renderer. React Native's own
 *     declarations redeclare the DOM globals a program typechecks against, so the flag selects the
 *     one TypeScript program that can check the block; a block whose imports reach React Native
 *     carries the fence modifier, and the author says so where the block is written.
 *
 * Like every tool here, it runs in one of two modes: `--write` produces the corpus, `--check`
 * proves the committed corpus is current.
 */
import { readFileSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import type { Tool, ToolResult } from './cli.js';

/** Where the generated corpus lives, relative to the repository root. */
export const CORPUS_PATH = 'spec/corpus/integration/snippets.json';

/** The directory whose every page states the executable-snippet promise. */
const GUIDES_DIR = 'docs/integration';

/**
 * Guide pages outside that directory that state the same promise.
 *
 * A guide that hands a host code is checked where a host would run it, whichever index the page
 * sits under: the configurator recipe states the propose, apply and decline snippet an adopter
 * copies, so it is compiled against the packed packages exactly as the integration guides are.
 * A page that only *shows* TypeScript is not listed here, and states in its own prose that its
 * blocks are illustrations.
 */
const GUIDE_PAGES: readonly string[] = ['docs/authoring/configurators.md'];

/**
 * Pages beside the guides that hand a reader a program rather than describe one: the README's
 * quickstart is the front door, the architecture guides carry the runnable sample for every layer
 * and every rung of the adoption ladder, and a later gate builds the ladder samples as they stand.
 */
const STANDALONE_PAGES: readonly string[] = [
  'README.md',
  'docs/architecture/layers.md',
  'docs/architecture/adoption-ladder.md',
];

/**
 * The id of the README's quickstart, which `tools/check-doc-snippets.ts` executes.
 *
 * Stated here and on the fence it names, so the runner and the page cannot drift: a page that
 * loses the id fails the runner by name instead of quietly running a different block.
 */
export const QUICKSTART_ID = 'quickstart';

/** The dialect a fence states, which is also the extension its snippet is written to. */
export type SnippetLanguage = 'ts' | 'tsx';

/** The fence tags that open a TypeScript block, and the dialect each one states. */
const LANGUAGE_BY_TAG: Readonly<Record<string, SnippetLanguage>> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
};

/** Fence modifiers that state a fact about the block rather than naming it. */
const NO_EXTRACT = 'no-extract';
const REACT_NATIVE = 'react-native';

/**
 * The shape an explicit id takes: lowercase words joined by hyphens.
 *
 * A modifier outside this set is a refusal rather than a silently anonymous block, so a typo in
 * `ladder-l0` fails the gate at the fence instead of producing a corpus with a plausible-looking
 * id nothing reads.
 */
const EXPLICIT_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * What one fenced block's info string states. `extract` is false for a block that opts out, which
 * keeps an illustration syntax-highlighted without promising to compile it.
 */
export interface FenceInfo {
  readonly language: SnippetLanguage;
  readonly id: string | undefined;
  readonly reactNative: boolean;
  readonly extract: boolean;
}

/** One extracted block with the metadata a consumer needs and the place a reader finds it. */
export interface DocSnippet {
  /** The block's stable address: an explicit fence id, or its page and position on that page. */
  readonly id: string;
  /** The page's repository-relative path. */
  readonly file: string;
  /** The 1-based line of the opening fence, so a reviewer can jump from corpus to page. */
  readonly line: number;
  readonly language: SnippetLanguage;
  /** Whether the block imports the device renderer, which selects the program that checks it. */
  readonly reactNative: boolean;
  /** The block's exact source between the fences. */
  readonly source: string;
}

export interface SnippetCorpus {
  readonly generator: 'tools/extract-doc-snippets.ts';
  readonly snippets: readonly DocSnippet[];
}

/**
 * Reads the committed corpus. The artifact is generated, but it is still read at a boundary: a
 * missing or malformed entry is a named refusal rather than a crash inside the compile step.
 */
export function readCorpus(root: string): SnippetCorpus {
  const text = readFileSync(path.join(root, CORPUS_PATH), 'utf8');
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${CORPUS_PATH}: expected an object`);
  }
  const snippets = (parsed as { readonly snippets?: unknown }).snippets;
  if (!Array.isArray(snippets) || snippets.length === 0) {
    throw new Error(`${CORPUS_PATH}: names no snippets; run \`pnpm docs:gen\``);
  }
  const ids = new Set<string>();
  for (const [index, value] of snippets.entries()) {
    const where = `${CORPUS_PATH}: snippet ${String(index)}`;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${where} is not an object`);
    }
    const entry = value as Partial<Record<keyof DocSnippet, unknown>>;
    if (typeof entry.id !== 'string' || entry.id === '') throw new Error(`${where} has no id`);
    if (ids.has(entry.id)) {
      throw new Error(`${where} has duplicate snippet id \`${entry.id}\`; ids must be unique`);
    }
    ids.add(entry.id);
    if (typeof entry.file !== 'string') throw new Error(`${where} names no page`);
    if (typeof entry.line !== 'number') throw new Error(`${where} names no line`);
    if (entry.language !== 'ts' && entry.language !== 'tsx') {
      throw new Error(`${where} states no language; run \`pnpm docs:gen\``);
    }
    if (typeof entry.reactNative !== 'boolean' || typeof entry.source !== 'string') {
      throw new Error(`${where} states no reactNative flag or source; run \`pnpm docs:gen\``);
    }
  }
  return parsed as SnippetCorpus;
}

/** The opening-fence marker and its info string, on one trimmed line. */
const OPENING_FENCE = /^```(\S+)(.*)$/;

/**
 * Reads one trimmed opening fence line. Returns undefined when the fence states no dialect this
 * corpus owns — a `sh`, `axiom` or bare fence is a different kind of block, not a snippet — and
 * refuses an info-string token it does not define.
 */
export function fenceInfoOf(trimmedLine: string): FenceInfo | undefined {
  const opening = OPENING_FENCE.exec(trimmedLine);
  if (opening === null) return undefined;
  const language = LANGUAGE_BY_TAG[opening[1] ?? ''];
  if (language === undefined) return undefined;
  const modifiers = (opening[2] ?? '')
    .trim()
    .split(/\s+/)
    .filter((token) => token !== '');
  let id: string | undefined;
  let reactNative = false;
  let extract = true;
  for (const modifier of modifiers) {
    if (modifier === NO_EXTRACT) {
      extract = false;
      continue;
    }
    if (modifier === REACT_NATIVE) {
      reactNative = true;
      continue;
    }
    if (!EXPLICIT_ID.test(modifier)) {
      throw new Error(
        `\`${modifier}\` is not a fence modifier this corpus defines; state \`${NO_EXTRACT}\`, \`${REACT_NATIVE}\`, or a lowercase-hyphenated id`,
      );
    }
    if (id !== undefined) {
      throw new Error(`the fence states two ids, \`${id}\` and \`${modifier}\``);
    }
    id = modifier;
  }
  return { language, id, reactNative, extract };
}

/**
 * Every page whose fenced TypeScript blocks are extracted, in one deterministic order: the guides
 * directory alphabetically, then the pages named beside it and the standalone pages.
 */
async function snippetPages(root: string): Promise<readonly string[]> {
  const entries = await readdir(path.join(root, GUIDES_DIR), {
    recursive: true,
    encoding: 'utf8',
  });
  const guides = entries
    .map((entry) => entry.split(path.sep).join('/'))
    .filter((entry) => entry.endsWith('.md'))
    .toSorted()
    .map((entry) => path.posix.join(GUIDES_DIR, entry));
  return [...guides, ...GUIDE_PAGES, ...STANDALONE_PAGES];
}

/**
 * Extracts every fenced TypeScript block from one page. An unclosed fence is a refusal, not a
 * truncated snippet: half a code example compiles for no one.
 *
 * A block without an explicit id is addressed by its position among the page's extracted blocks,
 * and the position is the snippet's, not the fence's: an illustrative `no-extract` block above it
 * does not move it.
 */
export function extractSnippets(relativePath: string, text: string): readonly DocSnippet[] {
  const lines = text.split('\n');
  const snippets: DocSnippet[] = [];
  let open:
    | { readonly line: number; readonly info: FenceInfo; readonly source: string[] }
    | undefined;
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (open === undefined) {
      let info: FenceInfo | undefined;
      try {
        info = fenceInfoOf(trimmed);
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`${relativePath}:${String(index + 1)}: ${detail}`);
      }
      if (info !== undefined) open = { line: index + 1, info, source: [] };
      return;
    }
    if (trimmed === '```') {
      const { info } = open;
      if (info.extract) {
        snippets.push({
          id: info.id ?? `${relativePath}#${String(snippets.length + 1)}`,
          file: relativePath,
          line: open.line,
          language: info.language,
          reactNative: info.reactNative,
          source: open.source.join('\n'),
        });
      }
      open = undefined;
      return;
    }
    open.source.push(line);
  });
  if (open !== undefined) {
    throw new Error(`${relativePath}:${String(open.line)}: fence is never closed`);
  }
  return snippets;
}

export async function buildCorpus(root: string): Promise<SnippetCorpus> {
  const snippets: DocSnippet[] = [];
  const claimed = new Map<string, DocSnippet>();
  for (const file of await snippetPages(root)) {
    for (const snippet of extractSnippets(file, await readFile(path.join(root, file), 'utf8'))) {
      const first = claimed.get(snippet.id);
      if (first !== undefined) {
        throw new Error(
          `${snippet.file}:${String(snippet.line)}: id \`${snippet.id}\` is already the id of ${first.file}:${String(first.line)}; a consumer addresses a snippet by its id alone`,
        );
      }
      claimed.set(snippet.id, snippet);
      snippets.push(snippet);
    }
  }
  return { generator: 'tools/extract-doc-snippets.ts', snippets };
}

/** The corpus file's exact bytes. */
function renderCorpus(corpus: SnippetCorpus): string {
  return `${JSON.stringify(corpus, null, 2)}\n`;
}

async function write(root: string): Promise<ToolResult> {
  const corpus = await buildCorpus(root);
  await writeFile(path.join(root, CORPUS_PATH), renderCorpus(corpus), 'utf8');
  return { message: `${CORPUS_PATH}: ${String(corpus.snippets.length)} snippets` };
}

async function check(root: string): Promise<ToolResult> {
  const corpus = await buildCorpus(root);
  const committed = await readFile(path.join(root, CORPUS_PATH), 'utf8');
  if (committed !== renderCorpus(corpus)) {
    return {
      message: `${CORPUS_PATH} is stale`,
      problems: [`${CORPUS_PATH} does not match the configured pages; run \`pnpm docs:gen\``],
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
