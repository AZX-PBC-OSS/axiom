import { describe, expect, it } from 'vitest';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  loadExample,
  resultOf,
} from './support.js';

/**
 * Localisation: one message in two locales, each with a plural branch, asserted in both.
 *
 * The report states the message key and its parameters; the renderer — the runtime's own
 * `formatCatalogueMessage`, which reads the vendored CLDR registry — turns them into words.
 * Both the singular and the plural are asserted, so a category regression cannot pass by
 * matching only the `other` branch.
 */

const example = loadExample('localisation');

describe('the localisation capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('answers the vector and states the plural message with its parameter', () => {
    const evaluated = evaluateExample(example);

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(evaluated.report.status).toBe('FAIL');
    expect(resultOf(evaluated.report, 'r_count_limit')).toMatchObject({
      status: 'FAIL',
      messageKey: 'count.rows',
      params: { count: 2 },
    });
    expect(evaluated.readiness.verdict).toBe('BLOCKED');
  });

  it('renders the message in English and Spanish, singular and plural', () => {
    expect(formatCatalogueMessage(example.artifact, 'count.rows', 'en', { count: 1 })).toBe(
      '1 row exceeds the limit',
    );
    expect(formatCatalogueMessage(example.artifact, 'count.rows', 'en', { count: 2 })).toBe(
      '2 rows exceed the limit',
    );
    expect(formatCatalogueMessage(example.artifact, 'count.rows', 'es', { count: 1 })).toBe(
      '1 fila supera el límite',
    );
    expect(formatCatalogueMessage(example.artifact, 'count.rows', 'es', { count: 2 })).toBe(
      '2 filas superan el límite',
    );
  });
});
