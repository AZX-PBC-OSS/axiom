import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  describeFormState,
  evaluateSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, FieldAccess } from '@azx-pbc/axiom-runtime';
import {
  FULL_OVERLAY,
  SCHEMA,
  TRUST,
  allCanaries,
  surfacesOf,
  valuesOf,
  withheldCandidates,
} from './access-fixtures.js';
import { announce, assertProperty, summarize, SYSTEMATIC_RUNS } from '../support/systematic.js';

/**
 * Access is a narrowing, and a withheld value is not amplified by any surface.
 *
 * The record carries one unique canary per leaf. For a generated overlay the property first
 * finds which canaries the full projection shows and the narrowed projection does not, then
 * asserts every withheld canary is absent from the narrowed projection, report, rule results,
 * diagnostics, form state and a refusal detail. The full projection is the positive control: a
 * canary that was never readable proves nothing.
 *
 * The second property changes only values the overlay withholds and asserts the verdict and its
 * blocking facts do not move. That is the "declared presence, not the value" half: a hidden or
 * masked value may matter by existing, never by what it contains. The schema declares no rule
 * that reads those bindings, so any movement is a disclosure channel.
 */

const TARGETS = [
  'f_public',
  'f_masked',
  'f_writeonly',
  'f_hidden',
  'f_rec',
  'f_inner',
  'f_rows',
  'f_key',
  'f_cell',
] as const;

const ACCESS_STATES: readonly FieldAccess[] = [
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
];

const overlayArbitrary: fc.Arbitrary<AccessOverlay> = fc
  .dictionary(fc.constantFrom(...TARGETS), fc.constantFrom(...ACCESS_STATES), { maxKeys: 5 })
  .map((entries) => ({
    accessVersion: 1,
    defaultAccess: 'read_write' as const,
    rules: Object.entries(entries).map(([match, access]) => ({
      kind: 'exact' as const,
      match,
      access,
    })),
  }));

const FIXTURE_IMPORTS = [
  'import {',
  '  FULL_OVERLAY,',
  '  SCHEMA,',
  '  TRUST,',
  '  allCanaries,',
  '  surfacesOf,',
  '  valuesOf,',
  '  withheldCandidates,',
  "} from '../../systematic/access-fixtures.js';",
  "import { canonicalizeRestricted, describeFormState, evaluateForm, evaluateSubmission, projectSubmission, submissionVerdict } from '@azx-pbc/axiom-runtime';",
];

beforeAll(() => {
  announce('access-invariants');
});

describe('access invariants', () => {
  it('never spells a withheld value on a projection, report, diagnostic or form surface', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'a withheld canary appears on no surface',
      area: 'access',
      arbitrary: fc.tuple(fc.stringMatching(/^[A-Za-z0-9]{6,10}$/u), overlayArbitrary),
      render: ([token, overlay]) => `token ${token} with overlay ${summarize(overlay)}`,
      regression: ([token, overlay]) =>
        [
          `const token = ${JSON.stringify(token)};`,
          `const overlay = ${JSON.stringify(overlay)};`,
          'const canaries = allCanaries(token);',
          'const full = surfacesOf({ values: valuesOf(token), overlay: FULL_OVERLAY });',
          'const narrowed = surfacesOf({ values: valuesOf(token), overlay });',
          'for (const canary of canaries) {',
          '  if (!full[0].includes(canary)) continue;',
          '  if (narrowed[0].includes(canary)) continue;',
          '  for (const surface of narrowed) expect(surface).not.toContain(canary);',
          '}',
        ].join('\n'),
      imports: FIXTURE_IMPORTS,
      predicate: ([token, overlay]) => {
        const canaries = allCanaries(token);
        const full = surfacesOf({ values: valuesOf(token), overlay: FULL_OVERLAY });
        const narrowed = surfacesOf({ values: valuesOf(token), overlay });
        const fullProjection = full[0];
        const narrowedProjection = narrowed[0];
        if (fullProjection === undefined || narrowedProjection === undefined) {
          throw new Error('the projection surface is missing');
        }
        const withheld = canaries.filter(
          (canary) => fullProjection.includes(canary) && !narrowedProjection.includes(canary),
        );
        for (const canary of withheld) {
          for (const surface of narrowed) {
            expect(surface, `a withheld canary reached a surface: ${canary}`).not.toContain(canary);
          }
        }
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('does not let a withheld value move the verdict or its blocking facts', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'changing a withheld value moves no verdict',
      area: 'access',
      arbitrary: fc.tuple(fc.stringMatching(/^[A-Za-z0-9]{6,10}$/u), overlayArbitrary),
      render: ([token, overlay]) => `token ${token} with overlay ${summarize(overlay)}`,
      regression: ([token, overlay]) =>
        [
          `const token = ${JSON.stringify(token)};`,
          `const overlay = ${JSON.stringify(overlay)};`,
          'const base = describeFormState(SCHEMA, { values: valuesOf(token), overlay }, {});',
          'const changed = describeFormState(SCHEMA, { values: valuesOf(`${token}x`), overlay }, {});',
          'expect(changed.verdict).toBe(base.verdict);',
          'expect(canonicalizeRestricted(changed.blockers)).toBe(canonicalizeRestricted(base.blockers));',
        ].join('\n'),
      imports: FIXTURE_IMPORTS,
      predicate: ([token, overlay]) => {
        const base = describeFormState(SCHEMA, { values: valuesOf(token), overlay }, {});
        const changed = describeFormState(SCHEMA, { values: valuesOf(`${token}x`), overlay }, {});
        expect(changed.verdict).toBe(base.verdict);
        expect(canonicalizeRestricted(changed.blockers)).toBe(
          canonicalizeRestricted(base.blockers),
        );
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('keeps a withheld value out of a refusal detail', { timeout: 300_000 }, () => {
    assertProperty({
      name: 'a refusal detail does not echo a withheld value',
      area: 'access',
      arbitrary: fc.tuple(fc.stringMatching(/^[A-Za-z0-9]{6,10}$/u), overlayArbitrary),
      render: ([token, overlay]) => `token ${token} with overlay ${summarize(overlay)}`,
      regression: ([token, overlay]) =>
        [
          `const token = ${JSON.stringify(token)};`,
          `const overlay = ${JSON.stringify(overlay)};`,
          'const canaries = withheldCandidates(token);',
          'const body = { values: { ...valuesOf(token), f_public: 42 } };',
          'const submission = evaluateSubmission(SCHEMA, body, {}, { overlay }, TRUST);',
          'if (!submission.ok) {',
          '  const detail = canonicalizeRestricted(submission.refusal);',
          '  for (const canary of canaries) expect(detail).not.toContain(canary);',
          '}',
          'const decision = submissionVerdict(SCHEMA, body, {}, { overlay }, TRUST);',
          'if (decision.outcome === "REFUSED") {',
          '  const detail = canonicalizeRestricted(decision.refusal);',
          '  for (const canary of canaries) expect(detail).not.toContain(canary);',
          '}',
        ].join('\n'),
      imports: FIXTURE_IMPORTS,
      predicate: ([token, overlay]) => {
        const body = { values: { ...valuesOf(token), f_public: 42 } };
        const canaries = withheldCandidates(token);
        const submission = evaluateSubmission(SCHEMA, body, {}, { overlay }, TRUST);
        if (submission.outcome === 'refused') {
          const detail = canonicalizeRestricted(submission.refusal);
          for (const canary of canaries) {
            expect(detail, `a refusal detail echoed a withheld value: ${canary}`).not.toContain(
              canary,
            );
          }
        }
        const decision = submissionVerdict(SCHEMA, body, {}, { overlay }, TRUST);
        if (decision.outcome === 'REFUSED') {
          const detail = canonicalizeRestricted(decision.refusal);
          for (const canary of canaries) {
            expect(detail, `a verdict refusal echoed a withheld value: ${canary}`).not.toContain(
              canary,
            );
          }
        }
      },
      runs: SYSTEMATIC_RUNS,
    });
  });
});
