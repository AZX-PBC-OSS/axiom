import { afterAll, describe, expect, it, vi } from 'vitest';

const observed = { lastReport: undefined as unknown, canonicalizedReports: [] as unknown[] };

// A worker keeps one mock registry across files when isolation is off. Resetting the module
// graph around `doMock` keeps earlier cached modules from shadowing the mock and hands the real
// module to whatever runs next.
afterAll(() => {
  vi.doUnmock('@azx-pbc/axiom-runtime');
  vi.resetModules();
});

// Instrument the public engine factory without replacing the engine. A repeated object identity in
// the seal window is the memoised report of an earlier state, not a fresh commit's seal.
vi.resetModules();
vi.doMock('@azx-pbc/axiom-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@azx-pbc/axiom-runtime')>();
  return {
    ...actual,
    createEngine: (...args: Parameters<typeof actual.createEngine>) => {
      const engine = actual.createEngine(...args);
      const report = engine.report;
      return {
        ...engine,
        report: () => {
          observed.lastReport = report.call(engine);
          return observed.lastReport;
        },
      };
    },
    canonicalizeRestricted: (value: unknown) => {
      observed.canonicalizedReports.push(observed.lastReport);
      return actual.canonicalizeRestricted(value);
    },
  };
});

describe('the allocation workload', () => {
  it('seals a fresh committed state for every measured operation', async () => {
    const { runInteractiveBench } = await import('../bench-interactive.js');
    observed.canonicalizedReports.length = 0;
    await runInteractiveBench(4);

    expect(observed.canonicalizedReports).toHaveLength(8);
    expect(new Set(observed.canonicalizedReports).size).toBe(8);
  });
});
