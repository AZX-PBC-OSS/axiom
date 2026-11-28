/**
 * Derive the text-direction oracle from a pinned CLDR release.
 *
 * `directionOf` answers from a vendored map because Hermes has no text-direction database and a
 * host's ICU release would make the answer device-dependent. A vendored map is only worth
 * trusting if it is derived from the upstream release by a stated rule and that derivation can
 * be repeated, so this tool is the rule: it reads the two CLDR files the map claims to come from
 * and writes the sets the runtime must answer, with the digest of each input.
 *
 * Usage (download the two files from the release tag first):
 *
 *   node --experimental-strip-types tools/derive-cldr-direction.ts \
 *     --release 49.0.0 \
 *     --script-metadata scriptMetadata.json \
 *     --likely-subtags likelySubtags.json \
 *     --out spec/cldr/direction-rtl.json
 *
 * Add `--check` to verify an existing record against the downloaded CLDR inputs without writing:
 * the tool re-derives the JSON (including both SHA-256 input digests) and exits non-zero when
 * the committed file differs by even one byte.
 *
 * The rule is CLDR's own: a script is right-to-left when `scriptMetadata[Script].rtl` is `YES`;
 * a language is right-to-left when its likely subtag in `supplemental/likelySubtags` names one of
 * those scripts. The runtime adds a small documented alias list beside the derivation, because a
 * host may forward an ISO 639 code the likely table never carries; the aliases are recorded here
 * so the test can prove the map is the derivation plus exactly that list.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const SOURCES = {
  scriptMetadata:
    'https://raw.githubusercontent.com/unicode-org/cldr-json/{release}/cldr-json/cldr-core/scriptMetadata.json',
  likelySubtags:
    'https://raw.githubusercontent.com/unicode-org/cldr-json/{release}/cldr-json/cldr-core/supplemental/likelySubtags.json',
} as const;

/**
 * The tags the runtime answers right-to-left that CLDR's derivation does not name.
 *
 * A host forwards the code its platform hands it: ISO 639-2 three-letter codes (`ara`, `heb`,
 * `fas`, `per`, `urd`, `pus`, `div`, `uig`, `yid`, `snd`, `kas`) and codes CLDR's likely table
 * omits (`arb`, `cld`, `pnb`, `prs`). Each is spelled here, not in the runtime, so the map is one
 * derivation plus one list this file owns.
 */
const ALIASES: readonly string[] = [
  'ara',
  'arb',
  'cld',
  'fas',
  'heb',
  'kas',
  'per',
  'pnb',
  'prs',
  'pus',
  'div',
  'snd',
  'uig',
  'urd',
  'yid',
];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordAt(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} is not a JSON object`);
  return value;
}

function readJson(file: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return parsed;
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** The scripts CLDR marks right-to-left, and every script it names, lower-cased. */
function readScripts(metadataPath: string): { rtl: string[]; all: string[] } {
  const metadata = recordAt(readJson(metadataPath), 'scriptMetadata.json');
  const scripts = recordAt(metadata['scriptMetadata'], 'scriptMetadata.scriptMetadata');
  const rtl: string[] = [];
  const all: string[] = [];
  for (const [script, entry] of Object.entries(scripts)) {
    const code = script.toLowerCase();
    all.push(code);
    // `rtl` is `YES` or `NO`; absent means CLDR does not claim the script runs right-to-left.
    if (isRecord(entry) && entry['rtl'] === 'YES') rtl.push(code);
  }
  return { rtl: rtl.sort(), all: all.sort() };
}

/** Every bare language subtag CLDR derives, and the ones whose likely script is right-to-left. */
function readLanguages(
  likelyPath: string,
  rtlScripts: ReadonlySet<string>,
): { rtl: string[]; all: string[] } {
  const likely = recordAt(readJson(likelyPath), 'likelySubtags.json');
  const table = recordAt(
    recordAt(likely['supplemental'], 'likelySubtags.supplemental')['likelySubtags'],
    'likelySubtags.supplemental.likelySubtags',
  );
  const rtl: string[] = [];
  const all: string[] = [];
  for (const [tag, maximized] of Object.entries(table)) {
    // A key with a script or region is a script/region default, not a language's likely script.
    if (tag.includes('-')) continue;
    all.push(tag);
    if (typeof maximized !== 'string') continue;
    const script = maximized.split('-')[1];
    if (script !== undefined && rtlScripts.has(script.toLowerCase())) rtl.push(tag);
  }
  return { rtl: rtl.sort(), all: all.sort() };
}

interface DirectionOracle {
  readonly $comment: string;
  readonly release: string;
  readonly derivation: {
    readonly scriptMetadata: string;
    readonly scriptMetadataSha256: string;
    readonly likelySubtags: string;
    readonly likelySubtagsSha256: string;
    readonly rule: string;
  };
  readonly aliases: readonly string[];
  readonly scripts: readonly string[];
  readonly rtlScripts: readonly string[];
  readonly languages: readonly string[];
  readonly rtlLanguages: readonly string[];
}

function deriveOracle(
  release: string,
  metadataPath: string,
  likelyPath: string,
): { readonly oracle: DirectionOracle; readonly json: string } {
  const scripts = readScripts(metadataPath);
  const rtlScripts: ReadonlySet<string> = new Set(scripts.rtl);
  const languages = readLanguages(likelyPath, rtlScripts);

  const oracle: DirectionOracle = {
    $comment:
      'Derived by tools/derive-cldr-direction.ts; do not edit. Re-run the tool against the same release to reproduce these sets.',
    release,
    derivation: {
      scriptMetadata: SOURCES.scriptMetadata.replace('{release}', release),
      scriptMetadataSha256: sha256(metadataPath),
      likelySubtags: SOURCES.likelySubtags.replace('{release}', release),
      likelySubtagsSha256: sha256(likelyPath),
      rule: 'rtl script = scriptMetadata[Script].rtl === "YES"; rtl language = the language key of supplemental/likelySubtags whose value names an rtl script. The runtime answers these, plus aliases, right-to-left.',
    },
    aliases: [...ALIASES].sort(),
    scripts: scripts.all,
    rtlScripts: scripts.rtl,
    languages: languages.all,
    rtlLanguages: languages.rtl,
  };
  return { oracle, json: `${JSON.stringify(oracle, undefined, 2)}\n` };
}

function describeDrift(expected: DirectionOracle, actualRaw: string): readonly string[] {
  const problems: string[] = [];
  let actual: unknown;
  try {
    actual = JSON.parse(actualRaw);
  } catch (error) {
    return [`committed oracle is not valid JSON: ${String(error)}`];
  }
  if (!isRecord(actual)) return ['committed oracle is not a JSON object'];
  if (actual['release'] !== expected.release) {
    problems.push(
      `release differs: expected ${JSON.stringify(expected.release)}, observed ${JSON.stringify(actual['release'])}`,
    );
  }
  const derivation = isRecord(actual['derivation']) ? actual['derivation'] : undefined;
  if (derivation?.['scriptMetadataSha256'] !== expected.derivation.scriptMetadataSha256) {
    problems.push(
      `scriptMetadataSha256 differs: expected ${expected.derivation.scriptMetadataSha256}, observed ${String(derivation?.['scriptMetadataSha256'])}`,
    );
  }
  if (derivation?.['likelySubtagsSha256'] !== expected.derivation.likelySubtagsSha256) {
    problems.push(
      `likelySubtagsSha256 differs: expected ${expected.derivation.likelySubtagsSha256}, observed ${String(derivation?.['likelySubtagsSha256'])}`,
    );
  }
  const setFields: readonly (keyof DirectionOracle)[] = [
    'aliases',
    'scripts',
    'rtlScripts',
    'languages',
    'rtlLanguages',
  ];
  for (const field of setFields) {
    if (JSON.stringify(actual[field]) !== JSON.stringify(expected[field])) {
      problems.push(`${field} differs from derived CLDR ${expected.release}`);
    }
  }
  if (problems.length === 0) {
    problems.push('committed oracle bytes differ from canonical derived output');
  }
  return problems;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

function main(): void {
  const { values } = parseArgs({
    options: {
      release: { type: 'string' },
      'script-metadata': { type: 'string' },
      'likely-subtags': { type: 'string' },
      out: { type: 'string' },
      check: { type: 'boolean' },
    },
    strict: true,
  });
  const release = values.release;
  const metadataPath = values['script-metadata'];
  const likelyPath = values['likely-subtags'];
  const out = values.out;
  const check = values.check === true;
  if (
    release === undefined ||
    metadataPath === undefined ||
    likelyPath === undefined ||
    out === undefined
  ) {
    throw new Error(
      'usage: --release <tag> --script-metadata <path> --likely-subtags <path> --out <path> [--check]',
    );
  }

  const { oracle, json } = deriveOracle(release, metadataPath, likelyPath);
  const summary = `${release}: ${oracle.rtlScripts.length}/${oracle.scripts.length} scripts, ${oracle.rtlLanguages.length}/${oracle.languages.length} languages, ${oracle.aliases.length} aliases`;

  if (check) {
    if (!existsSync(out)) {
      process.stderr.write(`derive-cldr-direction: ${out} does not exist\n`);
      process.exitCode = 1;
      return;
    }
    const existing = readFileSync(out, 'utf8');
    if (existing !== json) {
      for (const problem of describeDrift(oracle, existing)) {
        process.stderr.write(`derive-cldr-direction: ${problem}\n`);
      }
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`OK (${out}): ${summary}\n`);
    return;
  }

  writeFileSync(out, json);
  process.stdout.write(`${summary}\n`);
}

if (isEntryPoint()) {
  main();
}
