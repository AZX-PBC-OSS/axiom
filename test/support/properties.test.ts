import { describe, expect, it } from 'vitest';
import { restoreProperty } from './properties.js';

/**
 * The two branches every suite that installs a host property depends on.
 *
 * A helper that only put a value back would leave a property the platform never installed, and
 * one that always deleted would remove a host method it was meant to keep. Either survives
 * per-file isolation and surfaces as an unrelated failure in a later file of a shared worker.
 */
describe('restoring an installed host property', () => {
  it('puts an existing property back with the descriptor it had', () => {
    const target: Record<string, unknown> = {};
    Object.defineProperty(target, 'method', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: () => 'original',
    });
    const original = Object.getOwnPropertyDescriptor(target, 'method');

    Object.defineProperty(target, 'method', { configurable: true, value: () => 'stub' });
    restoreProperty(target, 'method', original);

    expect(Object.getOwnPropertyDescriptor(target, 'method')).toEqual(original);
  });

  it('leaves a property that never existed absent', () => {
    const target: Record<string, unknown> = {};
    const absent = Object.getOwnPropertyDescriptor(target, 'method');

    Object.defineProperty(target, 'method', { configurable: true, value: () => 'stub' });
    restoreProperty(target, 'method', absent);

    expect(Object.hasOwn(target, 'method')).toBe(false);
  });
});
