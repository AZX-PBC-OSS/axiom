import { readFileSync } from 'node:fs';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { describe, expect, it } from 'vitest';

const read = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8');

describe('the schema examples', () => {
  it('compiles the smallest form', () => {
    const result = compile(read('./smallest.json'));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.fields).toHaveLength(1);
  });

  it('compiles the minimal form with no locale declaration', () => {
    const result = compile(read('./minimal.json'));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.locales).toBeUndefined();
    expect(result.schema.defaultLocale).toBeUndefined();
    expect(result.schema.messages?.['rule.amount.message']?.['en']).toBeDefined();
  });

  it('compiles the multi-locale form with a plural in every declared locale', () => {
    const result = compile(read('./multi-locale.json'));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.locales).toEqual(['en', 'es', 'pt', 'fr']);
    expect(result.schema.defaultLocale).toBe('en');
  });

  it('compiles the dataset form against the table it names', () => {
    const table = compileDataset({ format: 'json', text: read('./categories.set.json') });
    if (!table.ok) throw new Error(JSON.stringify(table.diagnostics));
    const result = compile(read('./dataset.json'), {
      datasets: [table.dataset.declaration],
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    // The artifact pins the table's identity and the digest of its canonical bytes; rebuild both
    // from the compiled declaration rather than spelling a digest the next table edit would stale.
    const pin = table.dataset.declaration;
    expect(result.schema.datasets).toEqual([
      { tableId: pin.tableId, tableVersion: pin.tableVersion, sha256: pin.sha256 },
    ]);
  });
});
