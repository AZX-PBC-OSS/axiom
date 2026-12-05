/**
 * No shipped path reads a host locale formatter.
 *
 * The nine locales are vendored tables precisely so a value renders the same on Node, in a
 * browser and on Hermes. A dependency, a calendar library or a stray `toLocaleString` would
 * quietly reintroduce the host's locale database and the bytes would diverge per device, so the
 * check has to be execution rather than a reading of the source: expensive, but it is the only
 * form that also covers a dependency's own call.
 */
import { cleanup } from '@testing-library/react';

/**
 * Every host formatter a value could reach, replaced by a recording thrower for the duration of
 * `check`, and restored afterwards whether or not it passed.
 *
 * `check` may be asynchronous, and the poison lasts until it settles: a loader whose page arrives
 * in a later task, or a calendar that repaints once the page does, is inside the window rather
 * than after it. `Intl.DurationFormat` is included although the ES2023 floor does not define it: a
 * runtime that grew one must not be consulted through it either, so the property is replaced when
 * it exists.
 */
export async function withForbiddenIntl(
  check: (calls: readonly string[]) => void | Promise<void>,
): Promise<void> {
  const calls: string[] = [];
  const restore: (() => void)[] = [];

  const forbidden = (name: string): (() => never) => {
    // A function expression rather than an arrow: `new Intl.DateTimeFormat(...)` must enter the
    // body and record the call even where a library catches the throw and falls back.
    return function forbiddenHostFormatter(): never {
      calls.push(name);
      throw new Error(`${name} was called on a shipped path`);
    };
  };

  const replace = (holder: object, key: string, label: string): void => {
    const previous = Object.getOwnPropertyDescriptor(holder, key);
    if (previous === undefined) return;
    Object.defineProperty(holder, key, {
      configurable: true,
      writable: true,
      value: forbidden(label),
    });
    restore.push(() => {
      Object.defineProperty(holder, key, previous);
    });
  };

  for (const key of [
    'DateTimeFormat',
    'NumberFormat',
    'PluralRules',
    'RelativeTimeFormat',
    'ListFormat',
    'DisplayNames',
    'Collator',
    'Segmenter',
    'DurationFormat',
  ]) {
    replace(Intl, key, `Intl.${key}`);
  }
  replace(Date.prototype, 'toLocaleDateString', 'Date#toLocaleDateString');
  replace(Date.prototype, 'toLocaleTimeString', 'Date#toLocaleTimeString');
  replace(Date.prototype, 'toLocaleString', 'Date#toLocaleString');
  replace(Number.prototype, 'toLocaleString', 'Number#toLocaleString');
  replace(Array.prototype, 'toLocaleString', 'Array#toLocaleString');
  replace(String.prototype, 'localeCompare', 'String#localeCompare');

  try {
    await check(calls);
  } finally {
    for (const undo of restore.reverse()) undo();
    cleanup();
  }
}
