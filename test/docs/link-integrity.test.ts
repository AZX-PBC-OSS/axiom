import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The documentation set's links are part of the product.
 *
 * A page a reader cannot reach is not delivered, and a link that resolves to a dead end costs the
 * reader the same trust as a wrong answer. This gate reads every page a newcomer is pointed at and
 * resolves each relative path, each image, each in-page anchor and each `docs/expr/reference`
 * page named inside a fenced command or listing.
 *
 * Two exclusions are deliberate. A fenced block is code, not destination: the built-in reference
 * pages demonstrate `is_email("clerk@example.com")` and `is_url("https://example.com/a")`, and a
 * scanner that read inside a fence would refuse the language's own examples. Inline code is not a
 * link either: `docs/release.md` quotes a release-please heading as `## [0.0.1](…)`, which is an
 * illustration of the duplicate-heading defect rather than a destination. Both are stripped before
 * a path is read; both are still checked for the reference-page rule, because that rule is about a
 * command a reader pastes.
 */

const ROOT = join(import.meta.dirname, '..', '..');

/** The files a reader is pointed at, in the order a failure should report them. */
const ROOT_FILES = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'SUPPORT.md',
  'GOVERNANCE.md',
  'CODE_OF_CONDUCT.md',
] as const;

/** One page as the scanner sees it: its repository-relative path and its exact text. */
interface DocFile {
  readonly path: string;
  readonly text: string;
}

/** The filesystem the gate resolves against. A scratch tree makes the refusals testable. */
interface DocIo {
  exists(repositoryPath: string): boolean;
  read(repositoryPath: string): string | undefined;
}

/** What one audit saw, so a caller can state the scope it actually checked. */
interface AuditResult {
  readonly files: number;
  readonly links: number;
  readonly anchors: number;
  readonly fencedReferences: number;
  readonly problems: readonly string[];
}

function markdownFiles(root: string): readonly string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const relative = posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (entry.isFile() && entry.name.endsWith('.md')) found.push(relative);
    }
  };
  walk('docs');
  return [...ROOT_FILES, ...found.sort()];
}

function repositoryDocs(): readonly DocFile[] {
  return markdownFiles(ROOT).map((path) => ({
    path,
    text: readFileSync(join(ROOT, path), 'utf8'),
  }));
}

const REPOSITORY_IO: DocIo = {
  exists: (path) => existsSync(join(ROOT, path)),
  read: (path) => {
    try {
      return readFileSync(join(ROOT, path), 'utf8');
    } catch {
      return undefined;
    }
  },
};

/** A map-backed checkout for the planted cases: what a test states is all the gate can see. */
function memoryIo(files: readonly DocFile[]): DocIo {
  const byPath = new Map(files.map((file) => [file.path, file.text]));
  return {
    exists: (path) => byPath.has(path),
    read: (path) => byPath.get(path),
  };
}

/**
 * The text outside fenced blocks, with inline code removed but every line kept.
 *
 * Line numbers in a failure are the reader's line numbers, so a stripped line is an empty string
 * rather than a dropped entry. A fence closes only on its own marker character with at least the
 * opening length, which is the rule CommonMark states.
 */
function visibleLines(text: string): readonly string[] {
  const lines = text.split('\n');
  const visible: string[] = [];
  let fence: { readonly marker: string; readonly length: number } | undefined;
  for (const line of lines) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence === undefined) {
      if (marker !== null) {
        fence = { marker: marker[1]?.charAt(0) ?? '`', length: marker[1]?.length ?? 3 };
        visible.push('');
      } else {
        visible.push(line.replace(/(`+)[\s\S]*?\1/g, ''));
      }
      continue;
    }
    if (
      marker !== null &&
      marker[1]?.charAt(0) === fence.marker &&
      (marker[1]?.length ?? 0) >= fence.length
    ) {
      fence = undefined;
    }
    visible.push('');
  }
  return visible;
}

/** The headings a reader can link to, from the lines outside fenced blocks. */
function headingLines(text: string): readonly string[] {
  const headings: string[] = [];
  let open: string | undefined;
  for (const line of text.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (marker !== null) {
      open = open === undefined ? (marker[1]?.charAt(0) ?? '`') : undefined;
      continue;
    }
    if (open !== undefined) continue;
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading !== null && heading[2] !== undefined) headings.push(heading[2]);
  }
  return headings;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isHtmlTagOpener(text: string, index: number): boolean {
  if (text.charCodeAt(index) !== 60 /* '<' */) return false;
  const next = text.charCodeAt(index + 1);
  if (isAsciiLetter(next)) return true;
  return next === 47 /* '/' */ && isAsciiLetter(text.charCodeAt(index + 2));
}

/**
 * Strips inline HTML tags from a heading in one linear pass without regexes.
 *
 * Only `<` followed by an ASCII letter (or `/` and an ASCII letter) with a closing `>` ahead
 * starts a tag; literal comparisons such as `10 < epsilon` or unclosed `<` sequences stay
 * verbatim so heading anchors are never truncated.
 */
function stripHtmlTags(text: string): string {
  let result = '';
  let nextGt = text.indexOf('>');
  let index = 0;

  while (index < text.length) {
    if (isHtmlTagOpener(text, index)) {
      if (nextGt !== -1 && nextGt <= index) {
        nextGt = text.indexOf('>', index + 1);
      }
      if (nextGt === -1) {
        result += text.slice(index);
        break;
      }
      let nestedOpener = -1;
      for (let cursor = index + 1; cursor < nextGt; cursor += 1) {
        if (isHtmlTagOpener(text, cursor)) {
          nestedOpener = cursor;
          break;
        }
      }
      if (nestedOpener !== -1) {
        result += text.slice(index, nestedOpener);
        index = nestedOpener;
      } else {
        index = nextGt + 1;
      }
      continue;
    }

    const nextLt = text.indexOf('<', index + 1);
    if (nextLt === -1) {
      result += text.slice(index);
      break;
    }
    result += text.slice(index, nextLt);
    index = nextLt;
  }

  return result;
}

/**
 * GitHub's heading slug, narrowed to what this documentation uses.
 *
 * Lowercase; HTML, images and links reduced to their text; code markers and emphasis removed;
 * punctuation dropped; spaces to hyphens. Underscore is kept because a diagnostic heading is
 * `### \`ENGINE_ERROR\`` and its anchor is `#engine_error`.
 */
function slugify(heading: string): string {
  return stripHtmlTags(heading.trim().toLowerCase())
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[*~]/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

/** Every anchor a page answers, with GitHub's `-1`, `-2` suffixes for repeated headings. */
function anchorsOf(text: string): ReadonlySet<string> {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const heading of headingLines(text)) {
    const base = slugify(heading);
    const count = seen.get(base) ?? 0;
    anchors.add(count === 0 ? base : `${base}-${String(count)}`);
    seen.set(base, count + 1);
  }
  return anchors;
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

/** One repository-relative path with an optional anchor, split from a Markdown destination. */
interface Destination {
  readonly path: string;
  readonly anchor: string | undefined;
}

function destinationOf(href: string): Destination | undefined {
  const [pathPart = '', anchorPart] = href.split('#', 2);
  const path = pathPart.split('?', 1)[0] ?? '';
  if (path === '' && anchorPart === undefined) return undefined;
  return { path, anchor: anchorPart === '' ? undefined : anchorPart };
}

/** The repository path a relative destination names, from the page that states it. */
function repositoryPath(from: string, target: string): string {
  const decoded = decodeURIComponent(target);
  if (decoded.startsWith('/')) return posix.normalize(decoded.slice(1));
  return posix.normalize(posix.join(dirname(from), decoded));
}

function audit(files: readonly DocFile[], io: DocIo): AuditResult {
  const problems: string[] = [];
  let links = 0;
  let anchors = 0;
  let fencedReferences = 0;

  for (const file of files) {
    // A fenced command may name a reference page a reader is told to open.
    let fenced = false;
    file.text.split('\n').forEach((line, index) => {
      if (/^\s*(`{3,}|~{3,})/.test(line)) {
        fenced = !fenced;
        return;
      }
      if (!fenced) return;
      for (const match of line.matchAll(/docs\/expr\/reference\/([A-Za-z0-9_]+\.md)/g)) {
        fencedReferences += 1;
        const named = `docs/expr/reference/${match[1] ?? ''}`;
        if (!io.exists(named)) {
          problems.push(`${file.path}:${String(index + 1)} names ${named}, which does not exist`);
        }
      }
    });

    const lines = visibleLines(file.text);
    lines.forEach((line, index) => {
      const where = `${file.path}:${String(index + 1)}`;

      // A bare URL in prose is a destination a reader may copy, even when it is not a link.
      for (const match of line.matchAll(/https?:\/\/[^\s<>()\]]+/g)) {
        const url = match[0];
        const host = hostOf(url);
        if (host !== undefined && placeholderHost(host)) {
          problems.push(`${where} tells a reader to visit ${url}`);
        }
      }
      for (const match of line.matchAll(/\b127\.0\.0\.1(:\d+)?\b/g)) {
        problems.push(`${where} tells a reader to visit ${match[0]}`);
      }

      for (const match of line.matchAll(
        /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g,
      )) {
        const href = match[1];
        if (href === undefined) continue;
        const host = hostOf(href);
        if (host !== undefined && placeholderHost(host)) {
          problems.push(`${where} tells a reader to visit ${href}`);
        }
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue;
        if (href.startsWith('#')) {
          anchors += 1;
          const anchor = destinationOf(href)?.anchor;
          if (anchor !== undefined) {
            const available = anchorsOf(file.text);
            if (!available.has(anchor))
              problems.push(`${where} links ${href}, which names no heading`);
          }
          continue;
        }
        const destination = destinationOf(href);
        if (destination === undefined) continue;
        links += 1;
        const target = repositoryPath(file.path, destination.path);
        if (!io.exists(target)) {
          problems.push(`${where} links ${href}, but ${target} does not exist`);
          continue;
        }
        if (destination.anchor === undefined) continue;
        anchors += 1;
        const targetText = io.read(target);
        if (targetText === undefined) continue;
        if (!anchorsOf(targetText).has(destination.anchor)) {
          problems.push(`${where} links ${href}, which names no heading`);
        }
      }
    });
  }

  return {
    files: files.length,
    links,
    anchors,
    fencedReferences,
    problems,
  };
}

describe('the documentation link gate', () => {
  it('resolves every relative link, image and anchor in the documented set', () => {
    const result = audit(repositoryDocs(), REPOSITORY_IO);
    // A walk that found nothing would pass every case below without checking a link.
    expect(result.files).toBeGreaterThan(20);
    expect(result.links).toBeGreaterThan(100);
    expect(result.problems).toEqual([]);
    console.info(
      `link gate: ${String(result.files)} pages, ${String(result.links)} relative links, ` +
        `${String(result.anchors)} anchors, ${String(result.fencedReferences)} fenced reference names`,
    );
  });

  it.each([
    {
      label: 'a relative path',
      files: [{ path: 'README.md', text: '# Readme\n\nSee [the guide](./missing.md).\n' }],
      expected: 'README.md:3 links ./missing.md, but missing.md does not exist',
    },
    {
      label: 'an in-page anchor',
      files: [{ path: 'README.md', text: '# Readme\n\n## Present\n\n[dead](#absent)\n' }],
      expected: 'README.md:5 links #absent, which names no heading',
    },
    {
      label: 'an anchor in another page',
      files: [
        { path: 'README.md', text: '# Readme\n\n[dead](./guide.md#absent)\n' },
        { path: 'guide.md', text: '# Guide\n\n## Present\n' },
      ],
      expected: 'README.md:3 links ./guide.md#absent, which names no heading',
    },
    {
      label: 'a localhost URL',
      files: [{ path: 'README.md', text: '# Readme\n\n[dev](http://localhost:3000/)\n' }],
      expected: 'README.md:3 tells a reader to visit http://localhost:3000/',
    },
    {
      label: 'a loopback address',
      files: [{ path: 'README.md', text: '# Readme\n\nOpen http://127.0.0.1:4173 now.\n' }],
      expected: 'README.md:3 tells a reader to visit http://127.0.0.1:4173',
    },
    {
      label: 'an example.com placeholder',
      files: [{ path: 'README.md', text: '# Readme\n\n[site](https://example.com/start)\n' }],
      expected: 'README.md:3 tells a reader to visit https://example.com/start',
    },
    {
      label: 'a fenced reference page that does not exist',
      files: [
        {
          path: 'docs/guide.md',
          text: '# Guide\n\n```sh\ncat docs/expr/reference/nope.md\n```\n',
        },
      ],
      expected: 'docs/guide.md:4 names docs/expr/reference/nope.md, which does not exist',
    },
  ])('refuses $label', ({ files, expected }) => {
    const result = audit(files, memoryIo(files));
    expect(result.problems.join('\n')).toContain(expected);
  });

  it('reads an example and an illustration inside a fence or inline code as neither link nor destination', () => {
    // The reference pages demonstrate example.com inside an `axiom` fence, and `docs/release.md`
    // quotes `## [0.0.1](…)` as an illustration. Refusing either would make the gate fight the
    // documentation it exists to protect.
    const files = [
      {
        path: 'docs/example.md',
        text: [
          '# Example',
          '',
          '```axiom',
          'expr: is_email("clerk@example.com")',
          'expected: true',
          '```',
          '',
          'A release heading such as `## [0.0.1](…)` is the duplicate this page describes.',
          '',
        ].join('\n'),
      },
    ];
    expect(audit(files, memoryIo(files)).problems).toEqual([]);
  });

  it('follows a real page to a real heading with a code span in it', () => {
    // `docs/expr/diagnostics.md` links `#engine_error`, and the heading it reaches is
    // `### \`ENGINE_ERROR\``. A slug that dropped the identifier would make every diagnostics
    // anchor a false failure.
    const files = [
      { path: 'README.md', text: '# Readme\n\n[ENGINE_ERROR](./diagnostics.md#engine_error)\n' },
      { path: 'diagnostics.md', text: '# Diagnostics\n\n### `ENGINE_ERROR`\n' },
    ];
    expect(audit(files, memoryIo(files)).problems).toEqual([]);
  });

  it('strips inline HTML tags while preserving literal angle brackets when slugging headings', () => {
    const files = [
      {
        path: 'README.md',
        text: [
          '# Readme',
          '',
          '[bold](./guide.md#bold-lead)',
          '[code](./guide.md#foo-bar)',
          '[span](./guide.md#new-feature)',
          '[comparison](./guide.md#values-below-10-epsilon)',
          '',
        ].join('\n'),
      },
      {
        path: 'guide.md',
        text: [
          '# Guide',
          '',
          '## <b>Bold</b> lead',
          '## <code>foo</code> bar',
          '## <span class="badge">New</span> feature',
          '## Values below 10 < epsilon',
          '',
        ].join('\n'),
      },
    ];
    const result = audit(files, memoryIo(files));
    expect(result.links).toBe(4);
    expect(result.anchors).toBe(4);
    expect(result.problems).toEqual([]);
  });

  it('reports a truncated anchor when a heading contains a literal less-than sign', () => {
    const files = [
      {
        path: 'README.md',
        text: '# Readme\n\n[truncated](./guide.md#values-below-10-)\n',
      },
      {
        path: 'guide.md',
        text: '# Guide\n\n## Values below 10 < epsilon\n',
      },
    ];
    const result = audit(files, memoryIo(files));
    expect(result.links).toBe(1);
    expect(result.anchors).toBe(1);
    expect(result.problems).toEqual([
      'README.md:3 links ./guide.md#values-below-10-, which names no heading',
    ]);
  });
});
