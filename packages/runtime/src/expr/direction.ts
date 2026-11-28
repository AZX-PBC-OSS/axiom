/**
 * Text direction for a locale, from a vendored CLDR script map.
 *
 * The host sets `dir` and `lang` on the element that holds the text; this module never mutates
 * a document, and never reads `Intl`. Hermes has no text-direction database, and a host's ICU
 * release would make the answer device-dependent, so the map travels with the runtime.
 *
 * Direction is a property of the script the text is written in, not of the language it spells:
 * `ar` is right-to-left, `ar-Latn` is left-to-right, and `sd-Deva` is left-to-right while `sd`
 * is right-to-left. A four-letter subtag immediately after the language therefore wins over the
 * language's likely script; everything else falls back to the language, then to left-to-right.
 *
 * The data is CLDR 49.0.0: the right-to-left scripts its script metadata names, and every
 * language subtag whose likely script in `supplemental/likelySubtags.json` is one of them.
 * Fifteen tags a host may forward that the likely table does not name — ISO 639-2 codes (`ara`,
 * `heb`, `fas`, `per`, `urd`, `pus`, `div`, `uig`, `yid`, `snd`, `kas`) and codes CLDR omits
 * (`arb`, `cld`, `pnb`, `prs`) — are answered beside their canonical forms. A tag neither set
 * names is `ltr`.
 *
 * Both sets are derived from the release, not typed from memory: `tools/derive-cldr-direction.ts`
 * reproduces them from the two CLDR files, and `spec/cldr/direction-rtl.json` records the
 * derivation with the digest of each input. `__tests__/direction.test.ts` holds this module to
 * that record over its whole inventory, while `tools/derive-cldr-direction.ts --check` verifies
 * the record against the upstream CLDR files and their recorded digests.
 */

/** The one direction a document can run. */
export type Direction = 'ltr' | 'rtl';

/**
 * The scripts CLDR 49.0.0 marks right-to-left, lower-cased for comparison.
 *
 * Historical scripts are included because a host may carry a region's historical text, and a
 * script subtag is a positive statement of how that text runs. A script this set does not name
 * is left-to-right: the alternative would make every unfamiliar tag right-to-left. Ugaritic is
 * one such historical script and it runs left-to-right, so it is not here.
 */
const RTL_SCRIPTS: ReadonlySet<string> = new Set(
  `
  adlm arab armi avst chrs cprt elym gara hatr hebr hung khar lydi mand mani mend merc mero narb
  nbat nkoo orkh ougr palm phli phlp phnx prti rohg samr sarb sidt sogd sogo syrc thaa yezi
  `
    .trim()
    .split(/\s+/u),
);

/**
 * The language subtags whose CLDR 49.0.0 likely script is one of `RTL_SCRIPTS`, plus the alias
 * list the module comment names.
 *
 * A language tag without a script reaches its likely script through this table. The list is
 * exhaustive for the release rather than a sample: an unlisted language is left-to-right, so a
 * missing entry would silently render RTL text in the wrong direction.
 */
const RTL_LANGUAGES: ReadonlySet<string> = new Set(
  `
  aao abh abv acm acq acw acx adf ae aeb aec aee aeq afb aib aii aij aiq amw apc apd ar ara arb
  arc arq ars ary arz ask atn auj auz avd avl ayh ayl ayn ayp azb bal bdz bej bft bgn bgp bhe bhm
  bhn bjf bjm bqi brh brk bsh bsk chg cja ckb cld clh czk dcc def deh dgl div dmk dml dv ecy esh
  fa fas fay faz fia fub gbz ggg gha ghr gig gjk gju glh glk grr gwc gwf gwt gzi hac haz hbo he heb
  hkh hnd hno hoh hrt hrz hss huy isk itk iw jad jat jbe jbn jdg ji jnd jog jpa jpr jrb jye kas
  kbu kby kcy kfm khw klj kmz kqd ks ktl kvx kxp lad lah lhs lki lrc lrk lrl lsa lsd lss luv luz
  mby mde mey mfa mfi mhj mid mki mnj mve mvy myz mzb mzn nli nlm nqo ntz nyq oar obm odk omy oru
  ota otk oui pal pbt per pgd phl phn phr phv plk pnb prc prd prs prx ps psh psi pst pus qxq rdb rhg
  rmt sam sbn scl sd sdb sdf sdg sdh sds sgr sgy shd shm shu shv siy siz skr smp smy snd sog sqo
  sqt srh srz ssh sts swb syc syn syr tjo tks tmr tov tra trg trm trw ug uig ur urd ush uzs
  vaf vgr vmh wbk wne wni wsv xco xhe xka xkc xkj xkp xld xly xmn xmr xna xpr xsa xsd xvi ydg yhd yi
  yid yih yud zba zdj zrp zum
  `
    .trim()
    .split(/\s+/u),
);

/** `locale`'s text direction, from its script subtag or its language's likely script. */
export function directionOf(locale: string): Direction {
  const parts = locale.trim().toLowerCase().replaceAll('_', '-').split('-');
  const language = parts[0] ?? '';
  // BCP-47 puts the script immediately after the language. Reading only that position keeps a
  // private-use or Unicode-extension subtag (`ar-u-nu-arab`, `en-x-fooo`) from being mistaken for
  // a script.
  const script = parts[1];
  if (script !== undefined && /^[a-z]{4}$/u.test(script)) {
    return RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr';
  }
  return RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr';
}
