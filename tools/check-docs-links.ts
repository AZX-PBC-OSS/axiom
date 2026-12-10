/**
 * `pnpm docs:check`'s link gate: every page a reader is pointed at, resolved offline.
 *
 * A page a reader cannot reach is not delivered, and a link that resolves to a dead end costs the
 * reader the same trust as a wrong answer. The pages are parsed with `marked` — a CommonMark parser
 * with GitHub's extensions — so a link is the destination the renderer would produce, and a
 * heading's anchor comes from `github-slugger`, GitHub's own anchor algorithm. Nothing here strips
 * HTML by hand or guesses where a fence ends: a fenced block is a code token and inline code is a
 * codespan, so neither is a destination, while a reference-style link is the link token it
 * resolves to.
 *
 * Three classes of destination are refused:
 *
 *   * a relative path or image that no file answers;
 *   * a fragment that names no heading on the page it reaches — including a fragment on the page
 *     that states it, and including the `-1`, `-2` suffixes a repeated heading earns;
 *   * a host a reader must never be told to visit: `localhost`, a loopback address, or
 *     `example.com`.
 *
 * `docs/expr/reference/<name>.md` cited inside a fenced command or inline code is checked too,
 * because that is a page a reader is told to open.
 *
 * The check is a pure function of the pages and a reader, so its refusals are proved over synthetic
 * Markdown rather than over the repository's own prose.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { decodeHTMLStrict } from 'entities';
import GithubSlugger from 'github-slugger';
import { lexer, walkTokens } from 'marked';
import type { Token, Tokens } from 'marked';
import { isEntryPoint, repoRootFrom } from './cli.js';

/** The root files a new reader is pointed at, in the order a failure should report them. */
const ROOT_PAGES: readonly string[] = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'SUPPORT.md',
  'GOVERNANCE.md',
  'CODE_OF_CONDUCT.md',
];

/** The directories whose every Markdown page is part of the documented set. */
const DOC_DIRECTORIES: readonly string[] = ['docs', 'spec'];

/** One page as the gate sees it: its repository-relative path and its exact text. */
export interface DocPage {
  readonly path: string;
  readonly text: string;
}

/** The filesystem the gate resolves against. A fixture tree makes the refusals testable. */
export interface DocTree {
  exists(repositoryPath: string): boolean;
  read(repositoryPath: string): string | undefined;
}

/** What one audit saw, so a caller can state the scope it actually checked. */
export interface DocLinkCheck {
  readonly pages: number;
  readonly links: number;
  readonly anchors: number;
  readonly references: number;
  readonly problems: readonly string[];
}

/** Every Markdown page of the documented set, in a deterministic order. */
function documentedPages(root: string): readonly string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const child = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && entry.name.endsWith('.md')) found.push(child);
    }
  };
  for (const directory of DOC_DIRECTORIES) walk(directory);
  const packageReadmes = readdirSync(path.join(root, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}/README.md`)
    .filter((candidate) => existsSync(path.join(root, candidate)))
    .toSorted();
  return [...ROOT_PAGES, ...found.toSorted(), ...packageReadmes];
}

/** Reads every documented page from the repository. */
function repositoryPages(root: string): readonly DocPage[] {
  return documentedPages(root).map((page) => ({
    path: page,
    text: readFileSync(path.join(root, page), 'utf8'),
  }));
}

/** The repository's own filesystem, as the gate reads it. */
function repositoryTree(root: string): DocTree {
  return {
    exists: (repositoryPath) => existsSync(path.join(root, repositoryPath)),
    read: (repositoryPath) => {
      try {
        return readFileSync(path.join(root, repositoryPath), 'utf8');
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * The text a heading's anchor is made from: its words, with markup dropped.
 *
 * Only `text`, `codespan` and escaped characters are content; `html` is markup a reader never sees
 * as a heading's name, and an image contributes no word. Character references in text are decoded
 * as the renderer decodes them, while a code span keeps its literal spelling. Link, emphasis and
 * deletion tokens are descended into because their text is what the heading renders.
 */
function headingText(tokens: readonly Token[]): string {
  let text = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'text':
        // `Token`'s generic extension arm leaves members `any`; this case proves the text shape.
        text += decodeHTMLStrict((token as Tokens.Text).text);
        break;
      case 'codespan':
      case 'escape':
        text += token.text;
        break;
      case 'link':
      case 'strong':
      case 'em':
      case 'del':
        text += headingText(token.tokens ?? []);
        break;
      default:
        break;
    }
  }
  return text;
}

/** Every anchor a page answers, with GitHub's `-1`, `-2` suffixes for repeated headings. */
function anchorsOf(text: string): ReadonlySet<string> {
  const slugger = new GithubSlugger();
  const anchors = new Set<string>();
  // The callback is synchronous: `walkTokens` returns an empty promise list, and the `void` states
  // that the walk is the whole operation.
  void walkTokens(lexer(text), (token) => {
    // An inline-less heading (`##`) has no words, so it answers the empty anchor and nothing more.
    if (token.type === 'heading') anchors.add(slugger.slug(headingText(token.tokens ?? [])));
  });
  return anchors;
}

/** One destination a page states, split from its Markdown spelling. */
interface Destination {
  readonly path: string;
  readonly anchor: string | undefined;
}

/** One URL component, decoded when its percent escapes are valid and otherwise kept as written. */
function decodedPart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The repository path and fragment a relative destination names. */
function destinationOf(href: string): Destination | undefined {
  const [rawPath = '', anchor] = href.split('#', 2);
  const target = rawPath.split('?', 1)[0] ?? '';
  if (target === '' && anchor === undefined) return undefined;
  return {
    path: target,
    anchor: anchor === '' || anchor === undefined ? undefined : decodedPart(anchor),
  };
}

/** The repository path a destination names, read from the page that states it. */
function repositoryPath(from: string, target: string): string {
  const decoded = decodedPart(target);
  if (decoded.startsWith('/')) return path.posix.normalize(decoded.slice(1));
  return path.posix.normalize(path.posix.join(path.posix.dirname(from), decoded));
}

/** Whether a destination leaves the repository entirely. */
function isExternal(href: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(href);
}

/** The host a destination names, when it names one at all. */
function hostOf(destination: string): string | undefined {
  try {
    return new URL(destination, 'https://documentation.invalid/').hostname;
  } catch {
    return undefined;
  }
}

/** The placeholder hosts a reader must never be told to visit. */
function placeholderHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === 'example.com' ||
    host.endsWith('.example.com')
  );
}

/**
 * A generated reference page a page cites by path, inside a fenced command or inline code.
 * `docs/expr/reference/*.md` is generated from the runtime's registries, so a built-in that is
 * renamed renames its page: a guide that still tells a reader to open the old one sends them to
 * nothing, and no relative link catches it because the path is quoted text, not a link.
 */
const CITED_REFERENCE = /docs\/expr\/reference\/([A-Za-z0-9_]+\.md)/gu;

/** Whether a destination names a Markdown page, the only kind whose fragment is a heading anchor. */
function isMarkdown(target: string): boolean {
  return target.toLowerCase().endsWith('.md');
}

/** The anchors a page answers, read once per audit and reused by every link that reaches it. */
function anchorIndex(
  tree: DocTree,
): (repositoryRelativePath: string) => ReadonlySet<string> | undefined {
  const cache = new Map<string, ReadonlySet<string> | undefined>();
  return (repositoryRelativePath) => {
    if (!cache.has(repositoryRelativePath)) {
      const text = tree.read(repositoryRelativePath);
      cache.set(repositoryRelativePath, text === undefined ? undefined : anchorsOf(text));
    }
    return cache.get(repositoryRelativePath);
  };
}

/**
 * The inline token a destination is read from, or undefined for a token that names none.
 *
 * `marked`'s `Token` union carries a `Tokens.Generic` arm — an `any` index signature an extension
 * can add to — so narrowing on `token.type` alone leaves every member `any`. The check in this
 * function proves the cast, and the walk that uses it stays typed.
 */
function destinationToken(token: Token): Tokens.Link | Tokens.Image | undefined {
  return token.type === 'link' || token.type === 'image'
    ? (token as Tokens.Link | Tokens.Image)
    : undefined;
}

/** The text of a fenced block or an inline code span, the two tokens a path is cited in. */
function codeText(token: Token): string | undefined {
  return token.type === 'code' || token.type === 'codespan'
    ? (token as Tokens.Code | Tokens.Codespan).text
    : undefined;
}

/** Audits every page against the tree, collecting one problem per refused destination. */
export function auditPages(pages: readonly DocPage[], tree: DocTree): DocLinkCheck {
  const anchors = anchorIndex(tree);
  const problems: string[] = [];
  let links = 0;
  let anchorCount = 0;
  let references = 0;

  for (const page of pages) {
    const report = (detail: string): void => {
      problems.push(`${page.path} ${detail}`);
    };
    // The callback is synchronous, so the promise list `walkTokens` returns is always empty; the
    // `void` says the walk is the whole operation rather than a promise nobody awaits.
    void walkTokens(lexer(page.text), (token) => {
      const cited = codeText(token);
      if (cited !== undefined) {
        for (const match of cited.matchAll(CITED_REFERENCE)) {
          references += 1;
          const named = `docs/expr/reference/${match[1] ?? ''}`;
          if (!tree.exists(named)) report(`names ${named}, which does not exist`);
        }
        return;
      }
      const link = destinationToken(token);
      if (link === undefined) return;
      // A link destination is HTML attribute content: the renderer decodes its character
      // references before a reader follows it, just as it decodes heading text.
      const href = decodeHTMLStrict(link.href);
      if (href === '') return;
      if (isExternal(href)) {
        const host = hostOf(href);
        if (host !== undefined && placeholderHost(host)) {
          report(`tells a reader to visit ${href}`);
        }
        return;
      }
      if (href.startsWith('#')) {
        const fragment = destinationOf(href)?.anchor;
        if (fragment === undefined) return;
        anchorCount += 1;
        if (anchors(page.path)?.has(fragment) !== true) {
          report(`links ${href}, which names no heading on this page`);
        }
        return;
      }
      const destination = destinationOf(href);
      if (destination === undefined) return;
      links += 1;
      const target = repositoryPath(page.path, destination.path);
      if (!tree.exists(target)) {
        report(`links ${href}, but ${target} does not exist`);
        return;
      }
      if (destination.anchor === undefined || link.type === 'image') return;
      if (!isMarkdown(target)) return;
      anchorCount += 1;
      if (anchors(target)?.has(destination.anchor) !== true) {
        report(`links ${href}, which names no heading in ${target}`);
      }
    });
  }

  return { pages: pages.length, links, anchors: anchorCount, references, problems };
}

/** The link gate against one repository root. */
function checkDocs(root: string): DocLinkCheck {
  return auditPages(repositoryPages(root), repositoryTree(root));
}

if (isEntryPoint(import.meta.url)) {
  const root = repoRootFrom(import.meta.url);
  try {
    const result = checkDocs(root);
    if (result.problems.length === 0) {
      console.log(
        `docs-links: ${String(result.pages)} pages, ${String(result.links)} relative links, ${String(result.anchors)} anchors and ${String(result.references)} reference pages resolve offline`,
      );
    } else {
      for (const problem of result.problems) console.error(`docs-links: ${problem}`);
      process.exitCode = 1;
    }
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error(`docs-links: ${cause}`);
    process.exitCode = 1;
  }
}
