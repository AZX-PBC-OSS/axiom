import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The domain-free vocabulary gate.
 *
 * Axiom's documentation and examples speak the engine's vocabulary — artifact, record,
 * field, overlay, gate — and never a client business domain's. An adopting team reading the
 * docs must see their own domain in their own terms, and a business noun that leaks into a
 * shipped surface reads as an endorsement of someone's workflow. This test walks every
 * surface an adopter reads — the guides, the language contract, the fixtures, the package
 * READMEs — and refuses every noun on the deny-list, matched on word boundaries so
 * `adoptInFlight` is not a domain noun and `signing` is not a fortepiano.
 *
 * Two lists, one walk. `DOMAIN_NOUNS` is the generic business vocabulary; `VENDOR_NOUNS` is
 * the programme, utility and product names a public repository must never carry. Both are
 * shared constants: a later ticket widens them here rather than forking a second list.
 *
 * The gate's reach is itself asserted below: a root dropped from the walk fails, because a
 * fence that silently stops covering the language contract is worse than no fence — it reads
 * as a guarantee. What this gate is *not*: it cannot tell a capability from a domain, so it
 * does not review a fixture whose nouns are generic but whose shape suits one industry. That
 * judgement stays with a reader.
 */

/** Every root the gate walks, repository-relative. */
export const DOMAIN_FREE_ROOTS: readonly string[] = [
  'docs',
  'spec',
  'README.md',
  'packages/runtime/README.md',
  'packages/compiler/README.md',
  'packages/react/README.md',
  'packages/native/README.md',
  'packages/builder/README.md',
  'examples',
];

/**
 * Client business-domain nouns no shipped surface may name. Word-boundary matched,
 * case-insensitive; a word a root legitimately uses (the fixture names, "tenant") stays
 * off the list, and a wider vocabulary arrives by widening this constant.
 */
export const DOMAIN_NOUNS: readonly string[] = [
  'invoice',
  'patient',
  'prescription',
  'clinic',
  'medical',
  'insurance',
  'payroll',
  'employee',
  'loan',
  'banking',
  'billing',
  'pharmacy',
  'hospital',
  'shipment',
  'warehouse',
  'fare',
  'hotel',
  'rider',
  'driver',
  'venue',
  'appointment',
];

/**
 * Programme, utility, product and organisation names that must never appear in a shipped
 * surface. These are not generic nouns: each names one prospective adopter or its regulator's
 * vocabulary, and a public repository that carries them reads as a product built for that
 * customer rather than a library any team can adopt.
 */
export const VENDOR_NOUNS: readonly string[] = [
  'mass save',
  'national grid',
  'eversource',
  'weatherization',
  'blower door',
  'combustion',
  'deemed savings',
  'hpxml',
  'incentive',
  'rebate',
  'lead vendor',
  'pacm',
  'wfa',
  'abode',
];

/** Both lists, the answer a walk asks for. */
export const ALL_NOUNS: readonly string[] = [...DOMAIN_NOUNS, ...VENDOR_NOUNS];

const REPOSITORY_ROOT = relative(process.cwd(), join(import.meta.dirname, '..'));

function walkFiles(root: string): readonly string[] {
  const stat = statSync(root);
  if (stat.isFile()) return [root];
  return readdirSync(root).flatMap((entry) => {
    // `node_modules` and build output never ship; dot directories are other tests'
    // scratch installs (`.packed-consumer-*`, `.integration-docs-*` under `examples/web`),
    // which a parallel worker may create or delete while this walk runs. `storybook-static` is
    // the same case as `dist`: a generated bundle of sources this walk already reads, which a
    // local build leaves behind and which no commit carries.
    if (
      entry === 'node_modules' ||
      entry === 'dist' ||
      entry === 'storybook-static' ||
      entry === 'test-results' ||
      entry.startsWith('.')
    ) {
      return [];
    }
    return walkFiles(join(root, entry));
  });
}

/** Every banned noun a text names, as `noun` — empty when the text is domain-free. */
export function domainNounsIn(
  text: string,
  nouns: readonly string[] = ALL_NOUNS,
): readonly string[] {
  return nouns.filter((noun) => new RegExp(`\\b${noun}\\b`, 'i').test(text));
}

describe('the domain-free vocabulary gate', () => {
  it('reports zero hits across every root an adopter reads', () => {
    const hits: string[] = [];
    for (const root of DOMAIN_FREE_ROOTS) {
      for (const file of walkFiles(join(REPOSITORY_ROOT, root))) {
        const found = domainNounsIn(readFileSync(file, 'utf8'));
        if (found.length > 0) hits.push(`${relative(REPOSITORY_ROOT, file)}: ${found.join(', ')}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('walks the language contract and the package doors, not only the guides', () => {
    // A gate that quietly stops covering `spec/semantics` still passes its zero-hit assertion,
    // because an unvisited file cannot report a noun. Listing the roots is not enough: the claim
    // is that the walk reaches a file under each root, so the walked set is what is asserted.
    const walked = new Set(
      DOMAIN_FREE_ROOTS.flatMap((root) =>
        walkFiles(join(REPOSITORY_ROOT, root)).map((file) => relative(REPOSITORY_ROOT, file)),
      ),
    );
    for (const file of [
      'docs/integration/adoption-limits.md',
      'spec/semantics/model-v1.md',
      'README.md',
      'packages/runtime/README.md',
      'packages/compiler/README.md',
      'packages/react/README.md',
      'packages/builder/README.md',
      'examples/studio/src/fixtures/time-window-booking.ts',
    ]) {
      expect(walked, `${file} is outside the gate's reach`).toContain(file);
    }
  });

  it('refuses a planted client noun', () => {
    expect(domainNounsIn('an invoice the warehouse approves')).toEqual(['invoice', 'warehouse']);
    expect(domainNounsIn('adoptInFlight keeps the recorded version')).toEqual([]);
  });

  it('refuses a programme or vendor name even when no generic noun is present', () => {
    expect(domainNounsIn('the weatherization programme approves a rebate')).toEqual([
      'weatherization',
      'rebate',
    ]);
    expect(domainNounsIn('a blower door test decided the measure')).toEqual(['blower door']);
    // The controls that make the list honest: an engine word and a near-miss stay clean.
    expect(domainNounsIn('a measure is a row in a dataset')).toEqual([]);
    expect(domainNounsIn('the fleet and the listener')).toEqual([]);
  });

  it('reads the studio fixtures, and refuses a noun planted in one of them', () => {
    const shipped = readFileSync(
      join(REPOSITORY_ROOT, 'examples', 'studio', 'src', 'fixtures', 'time-window-booking.ts'),
      'utf8',
    );
    // The shipped fixture is inside the gate's reach and states none of the banned nouns.
    expect(domainNounsIn(shipped)).toEqual([]);
    // The same text with one client noun is refused: the positive control for this root.
    expect(domainNounsIn(`${shipped}\n// a patient waits\n`)).toEqual(['patient']);
  });
});
