import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as pluralCategories from 'make-plural/pluralCategories';
import { describe, expect, it } from 'vitest';
import { directionOf } from '@azx-pbc/axiom-runtime';

/**
 * Text direction: agreement between the runtime module and the recorded CLDR derivation.
 *
 * The runtime vendors the map because Hermes has no text-direction database. This offline suite
 * proves that `directionOf` agrees with `spec/cldr/direction-rtl.json` over every script,
 * language, and alias in that record. Because every expectation is read from the committed
 * record, a paired edit to both the record and `direction.ts` is not detected by this suite
 * alone; upstream provenance is verified separately by re-deriving the record against the pinned
 * CLDR inputs with `tools/derive-cldr-direction.ts --check`, which compares both input SHA-256
 * digests and the generated JSON byte for byte.
 *
 * Direction is a script fact. A script subtag states how the text runs and wins over the
 * language's likely script, which is what keeps `ar-Latn`, `sd-Deva` and `pa-Arab` from being
 * answered by their language alone.
 */

const ORACLE_PATH = path.resolve(import.meta.dirname, '../../../../spec/cldr/direction-rtl.json');

interface Derivation {
  readonly scriptMetadata: string;
  readonly scriptMetadataSha256: string;
  readonly likelySubtags: string;
  readonly likelySubtagsSha256: string;
  readonly rule: string;
}

interface Oracle {
  readonly release: string;
  readonly derivation: Derivation;
  readonly aliases: readonly string[];
  readonly scripts: readonly string[];
  readonly rtlScripts: readonly string[];
  readonly languages: readonly string[];
  readonly rtlLanguages: readonly string[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === 'string');
}

function isDerivation(value: unknown): value is Derivation {
  return (
    isRecord(value) &&
    typeof value['scriptMetadata'] === 'string' &&
    typeof value['scriptMetadataSha256'] === 'string' &&
    typeof value['likelySubtags'] === 'string' &&
    typeof value['likelySubtagsSha256'] === 'string' &&
    typeof value['rule'] === 'string'
  );
}

function isOracle(value: unknown): value is Oracle {
  return (
    isRecord(value) &&
    typeof value['release'] === 'string' &&
    isDerivation(value['derivation']) &&
    isStringArray(value['aliases']) &&
    isStringArray(value['scripts']) &&
    isStringArray(value['rtlScripts']) &&
    isStringArray(value['languages']) &&
    isStringArray(value['rtlLanguages'])
  );
}

function readOracle(): Oracle {
  const value: unknown = JSON.parse(readFileSync(ORACLE_PATH, 'utf8'));
  if (!isOracle(value)) throw new Error(`${ORACLE_PATH} does not hold a direction oracle`);
  return value;
}

const ORACLE = readOracle();
const RTL_SCRIPTS: ReadonlySet<string> = new Set(ORACLE.rtlScripts);
const RTL_LANGUAGES: ReadonlySet<string> = new Set([...ORACLE.rtlLanguages, ...ORACLE.aliases]);

/** The plural catalogue the runtime already carries, keyed the same way the registry keys it. */
const REGISTRY: Readonly<Record<string, unknown>> =
  (pluralCategories as unknown as { readonly default?: Readonly<Record<string, unknown>> })
    .default ?? pluralCategories;

describe('the oracle record', () => {
  it('names its release, both inputs and the rule that turns them into sets', () => {
    expect(ORACLE.release).toBe('49.0.0');
    expect(ORACLE.rtlScripts).toHaveLength(37);
    expect(ORACLE.rtlLanguages).toHaveLength(258);
    expect(ORACLE.derivation.scriptMetadata).toContain('/49.0.0/');
    expect(ORACLE.derivation.likelySubtags).toContain('/49.0.0/');
    expect(ORACLE.derivation.scriptMetadata).toMatch(/scriptMetadata\.json$/u);
    expect(ORACLE.derivation.likelySubtags).toMatch(/likelySubtags\.json$/u);
    expect(ORACLE.derivation.scriptMetadataSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(ORACLE.derivation.likelySubtagsSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(ORACLE.derivation.rule.length).toBeGreaterThan(0);
  });

  it('states each set sorted, unique and drawn from the whole inventory it names', () => {
    const isSortedUnique = (values: readonly string[]): boolean =>
      values.every((value, index) => index === 0 || (values[index - 1] ?? '') < value);
    for (const [name, values] of [
      ['scripts', ORACLE.scripts],
      ['rtlScripts', ORACLE.rtlScripts],
      ['languages', ORACLE.languages],
      ['rtlLanguages', ORACLE.rtlLanguages],
      ['aliases', ORACLE.aliases],
    ] as const) {
      expect(isSortedUnique(values), name).toBe(true);
    }
    for (const script of ORACLE.rtlScripts) expect(ORACLE.scripts, script).toContain(script);
    for (const language of ORACLE.rtlLanguages) {
      expect(ORACLE.languages, language).toContain(language);
    }
    // An alias is a tag CLDR's likely table never carries; the runtime answers it beside the
    // derivation rather than as part of it, so the two sets must not overlap.
    for (const alias of ORACLE.aliases) expect(ORACLE.languages, alias).not.toContain(alias);
    expect(ORACLE.scripts.length).toBeGreaterThan(ORACLE.rtlScripts.length);
    expect(ORACLE.languages.length).toBeGreaterThan(ORACLE.rtlLanguages.length);
  });
});

describe('every script CLDR names', () => {
  it('answers each script from the script alone, both directions', () => {
    // Whole recorded inventory, not a sample: a count change in the record fails here.
    expect(ORACLE.scripts).toHaveLength(184);
    for (const script of ORACLE.scripts) {
      expect(directionOf(`und-${script}`), script).toBe(RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr');
    }
  });
});

describe('every language CLDR derives', () => {
  it('answers each language from its likely script, both directions', () => {
    expect(ORACLE.languages).toHaveLength(7284);
    for (const language of ORACLE.languages) {
      expect(directionOf(language), language).toBe(RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr');
    }
  });
});

describe('the aliases the likely table does not name', () => {
  it('answers every recorded alias right-to-left, and only the recorded ones', () => {
    expect([...ORACLE.aliases].sort()).toEqual(
      [
        'ara',
        'arb',
        'cld',
        'div',
        'fas',
        'heb',
        'kas',
        'per',
        'pnb',
        'prs',
        'pus',
        'snd',
        'uig',
        'urd',
        'yid',
      ].sort(),
    );
    for (const alias of ORACLE.aliases) expect(directionOf(alias), alias).toBe('rtl');
  });
});

describe('a script subtag outranks the language', () => {
  it('answers Arabic written in a Latin script left-to-right', () => {
    expect(directionOf('ar-Latn')).toBe('ltr');
    expect(directionOf('ar-Latn-EG')).toBe('ltr');
    expect(directionOf('he-Latn')).toBe('ltr');
  });

  it('answers a left-to-right language written in an Arabic script right-to-left', () => {
    expect(directionOf('en-Arab')).toBe('rtl');
    expect(directionOf('az-Arab')).toBe('rtl');
    expect(directionOf('pa-Arab')).toBe('rtl');
    expect(directionOf('ms-Arab')).toBe('rtl');
    expect(directionOf('uz-Arab')).toBe('rtl');
  });

  it('answers a right-to-left language written in a left-to-right script left-to-right', () => {
    expect(directionOf('sd-Deva')).toBe('ltr');
    expect(directionOf('ks-Deva')).toBe('ltr');
    expect(directionOf('ug-Cyrl')).toBe('ltr');
    expect(directionOf('yi-Latn')).toBe('ltr');
  });

  it('reads only the subtag BCP-47 puts immediately after the language', () => {
    // `ar-a-4abc` puts a four-letter private subtag third; `en-x-fooo` puts one after `x`.
    expect(directionOf('ar-a-4abc')).toBe('rtl');
    expect(directionOf('en-x-fooo')).toBe('ltr');
    expect(directionOf('en-u-ca-islamic')).toBe('ltr');
    expect(directionOf('ar-EG-u-nu-arab')).toBe('rtl');
  });

  it('accepts a host spelling: case, underscore and region', () => {
    for (const locale of ['AR', 'ar_EG', 'he-IL', 'fa-IR', 'ur-PK']) {
      expect(directionOf(locale), locale).toBe('rtl');
    }
    expect(directionOf('EN_us')).toBe('ltr');
  });

  it('ignores surrounding whitespace a host may have kept', () => {
    expect(directionOf(' AR ')).toBe('rtl');
    expect(directionOf('\tar_EG\n')).toBe('rtl');
  });

  it('falls back to the language when the second subtag is not a four-letter script', () => {
    // `arabx` is five letters: not a script subtag, so the language's likely script answers.
    // A regex anchored at only one end would read `arab` as a script and answer left-to-right.
    expect(directionOf('ar-arabx')).toBe('rtl');
    expect(directionOf('en-arabx')).toBe('ltr');
  });

  it('answers the three-letter and legacy codes a host may forward', () => {
    for (const locale of ['iw', 'ji', 'jpr', 'ara', 'heb', 'snd', 'kas']) {
      expect(directionOf(locale), locale).toBe('rtl');
    }
  });
});

describe('Ugaritic runs left-to-right', () => {
  /*
   * The previous map listed `ugar` as a right-to-left script and `uga` as a right-to-left
   * language. CLDR 49 marks Ugaritic `rtl: "NO"`, so both entries laid Ugaritic text out
   * backwards. The derivation now fails if they return, and these cases say why in one place.
   */
  it('answers the script and the language left-to-right', () => {
    expect(directionOf('und-Ugar')).toBe('ltr');
    expect(directionOf('uga')).toBe('ltr');
    expect(directionOf('uga-Ugar-SY')).toBe('ltr');
    expect(RTL_SCRIPTS.has('ugar')).toBe(false);
    expect(RTL_LANGUAGES.has('uga')).toBe(false);
  });
});

describe('an unknown tag falls back deterministically', () => {
  it.each(['', 'und', 'xx', 'zz-ZZ', 'qqq', 'not a tag', 'und-Xxxx', 'en-9999'])(
    'answers %j left-to-right, whatever it was asked in between',
    (locale) => {
      const first = directionOf(locale);
      expect(first).toBe('ltr');
      // A stateful map would carry the last answer across calls; a pure lookup cannot.
      for (const other of ['ar', 'en-Arab', 'und', 'he', 'sd-Deva']) directionOf(other);
      expect(directionOf(locale)).toBe(first);
    },
  );
});

describe('the whole plural registry has an answer', () => {
  it('answers all 225 catalogue locales the way the oracle does', () => {
    const locales = Object.keys(REGISTRY);
    expect(locales).toHaveLength(225);
    for (const locale of locales) {
      const tag = locale.replaceAll('_', '-');
      const language = tag.split('-')[0] ?? '';
      expect(directionOf(tag), locale).toBe(RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr');
    }
  });

  it('answers the sixteen catalogue locales that select a right-to-left plural rule', () => {
    const rtl = Object.keys(REGISTRY)
      .map((locale) => locale.replaceAll('_', '-'))
      .filter((locale) => directionOf(locale) === 'rtl')
      .sort();
    expect(rtl).toEqual(
      [
        'ar',
        'ars',
        'bal',
        'ckb',
        'dv',
        'fa',
        'he',
        'ks',
        'nqo',
        'ps',
        'sd',
        'sdh',
        'syr',
        'ug',
        'ur',
        'yi',
      ].sort(),
    );
  });
});

describe('tools/derive-cldr-direction.ts --check', () => {
  const TOOL_PATH = path.resolve(import.meta.dirname, '../../../../tools/derive-cldr-direction.ts');
  // Run through `tsx` rather than Node's `--experimental-strip-types`, which refuses TypeScript
  // files located under any `node_modules/` path (including Stryker's mutation sandbox).
  const TSX_CLI = path.resolve(import.meta.dirname, '../../../../node_modules/tsx/dist/cli.mjs');

  it('passes on a freshly derived oracle and fails without modifying on drift', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'axiom-cldr-direction-'));
    try {
      const metadataPath = path.join(dir, 'scriptMetadata.json');
      const likelyPath = path.join(dir, 'likelySubtags.json');
      const outPath = path.join(dir, 'direction-rtl.json');

      writeFileSync(
        metadataPath,
        JSON.stringify({
          scriptMetadata: {
            Arab: { rtl: 'YES' },
            Latn: { rtl: 'NO' },
            Hebr: { rtl: 'YES' },
          },
        }),
      );
      writeFileSync(
        likelyPath,
        JSON.stringify({
          supplemental: {
            likelySubtags: {
              ar: 'ar-Arab-EG',
              en: 'en-Latn-US',
              he: 'he-Hebr-IL',
              'zh-TW': 'zh-Hant-TW',
            },
          },
        }),
      );

      const baseArgs = [
        TSX_CLI,
        TOOL_PATH,
        '--release',
        '49.0.0',
        '--script-metadata',
        metadataPath,
        '--likely-subtags',
        likelyPath,
        '--out',
        outPath,
      ];

      execFileSync(process.execPath, baseArgs, { encoding: 'utf8' });
      const derivedBefore = readFileSync(outPath, 'utf8');

      const okRun = spawnSync(process.execPath, [...baseArgs, '--check'], { encoding: 'utf8' });
      expect(okRun.status).toBe(0);
      expect(okRun.stdout).toContain('OK');
      expect(readFileSync(outPath, 'utf8')).toBe(derivedBefore);

      // Dropping an RTL language from the oracle must make `--check` fail without rewriting it.
      const parsed: unknown = JSON.parse(derivedBefore);
      if (!isOracle(parsed)) throw new Error('derived oracle has unexpected shape');
      const drifted = `${JSON.stringify(
        {
          ...parsed,
          rtlLanguages: parsed.rtlLanguages.filter((language) => language !== 'he'),
        },
        undefined,
        2,
      )}\n`;
      expect(drifted).not.toBe(derivedBefore);
      writeFileSync(outPath, drifted);

      const driftRun = spawnSync(process.execPath, [...baseArgs, '--check'], { encoding: 'utf8' });
      expect(driftRun.status).toBe(1);
      expect(driftRun.stderr).toContain('rtlLanguages differs');
      expect(readFileSync(outPath, 'utf8')).toBe(drifted);

      // Mutating an upstream CLDR input changes its SHA-256 digest, which `--check` must report.
      writeFileSync(outPath, derivedBefore);
      writeFileSync(
        metadataPath,
        JSON.stringify({
          scriptMetadata: {
            Arab: { rtl: 'YES' },
            Latn: { rtl: 'NO' },
            Hebr: { rtl: 'YES' },
            Ugar: { rtl: 'NO' },
          },
        }),
      );
      const digestRun = spawnSync(process.execPath, [...baseArgs, '--check'], { encoding: 'utf8' });
      expect(digestRun.status).toBe(1);
      expect(digestRun.stderr).toContain('scriptMetadataSha256 differs');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
