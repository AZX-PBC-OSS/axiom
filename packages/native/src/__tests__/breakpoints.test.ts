import { describe, expect, it } from 'vitest';
import {
  NATIVE_BREAKPOINTS,
  columnStyle,
  effectiveColumns,
  sizeClassForWidth,
} from '@azx-pbc/axiom-native/projection';
import type { NativeSizeClass } from '@azx-pbc/axiom-native/projection';

/**
 * The width-band vocabulary a native host reads before it paints.
 *
 * The layout tree is the only consumer, but the math lives on the platform-free projection door so
 * a host that measures its own pane (a tablet split view, a mounted test) can ask the same
 * question without importing `react-native`.
 */

describe('sizeClassForWidth', () => {
  it.each([
    [0, 'compact'],
    [320, 'compact'],
    [599, 'compact'],
    [600, 'medium'],
    [719, 'medium'],
    [839, 'medium'],
    [840, 'expanded'],
    [1024, 'expanded'],
    [1366, 'expanded'],
    [-1, 'compact'],
  ] as const)('reads %s points as %s', (width, sizeClass) => {
    expect(sizeClassForWidth(width)).toBe(sizeClass);
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ] as const)('stacks a width the platform cannot measure (%s)', (_name, width) => {
    expect(sizeClassForWidth(width)).toBe('compact');
  });

  it('uses the exported breakpoints rather than restating them', () => {
    expect(NATIVE_BREAKPOINTS).toEqual({ medium: 600, expanded: 840 });
    expect(sizeClassForWidth(NATIVE_BREAKPOINTS.medium)).toBe('medium');
    expect(sizeClassForWidth(NATIVE_BREAKPOINTS.medium - 1)).toBe('compact');
    expect(sizeClassForWidth(NATIVE_BREAKPOINTS.expanded)).toBe('expanded');
    expect(sizeClassForWidth(NATIVE_BREAKPOINTS.expanded - 1)).toBe('medium');
  });
});

describe('effectiveColumns', () => {
  it.each<readonly [number, NativeSizeClass, number]>([
    [1, 'compact', 1],
    [2, 'compact', 1],
    [3, 'compact', 1],
    [6, 'compact', 1],
    [1, 'medium', 1],
    [2, 'medium', 2],
    [3, 'medium', 2],
    [6, 'medium', 2],
    [1, 'expanded', 1],
    [2, 'expanded', 2],
    [3, 'expanded', 3],
    [6, 'expanded', 6],
  ])('paints %s authored columns on %s as %s', (authored, sizeClass, painted) => {
    expect(effectiveColumns(authored, sizeClass)).toBe(painted);
  });

  it.each<readonly [number, NativeSizeClass, number]>([
    [2.9, 'medium', 2],
    [2.9, 'expanded', 2],
    [3.9, 'expanded', 3],
    [0.5, 'expanded', 1],
    [0, 'expanded', 1],
    [-3, 'expanded', 1],
  ])('truncates %s authored columns on %s to %s', (authored, sizeClass, painted) => {
    expect(effectiveColumns(authored, sizeClass)).toBe(painted);
  });

  it('never paints zero or a fractional column', () => {
    for (const sizeClass of ['compact', 'medium', 'expanded'] as const) {
      for (const authored of [Number.NaN, Number.POSITIVE_INFINITY, 0, -2, 1.5, 2.5]) {
        const painted = effectiveColumns(authored, sizeClass);
        expect(Number.isInteger(painted), `${String(authored)} on ${sizeClass}`).toBe(true);
        expect(painted).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe('columnStyle', () => {
  it('keeps the authored share it always painted', () => {
    expect(columnStyle(1, 1)).toEqual({ width: '100%' });
    expect(columnStyle(2, 1)).toEqual({ width: '50%' });
    expect(columnStyle(2, 2)).toEqual({ width: '100%' });
    const third = columnStyle(3, 1).width;
    expect(third.endsWith('%')).toBe(true);
    expect(Number.parseFloat(third)).toBeCloseTo(100 / 3, 6);
    expect(columnStyle(3, 3)).toEqual({ width: '100%' });
  });

  it('lets a chrome node span the whole row and a span exceed the column count safely', () => {
    expect(columnStyle(2, Number.POSITIVE_INFINITY)).toEqual({ width: '100%' });
    expect(columnStyle(3, 5)).toEqual({ width: '100%' });
    expect(columnStyle(0, 1)).toEqual({ width: '100%' });
  });

  it('paints every cell full width once effectiveColumns collapses the row', () => {
    const columns = effectiveColumns(3, 'compact');
    expect(columns).toBe(1);
    expect(columnStyle(columns, 1)).toEqual({ width: '100%' });
  });
});
