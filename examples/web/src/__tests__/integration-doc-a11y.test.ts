import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The readability of the integration guide's control skeleton, pinned.
 *
 * The guide is executed by the docs gate, which proves the snippet compiles. That says nothing
 * about the branch structure a host copies, and the two static branches used to return before
 * the label: the copied control lost its visible and accessible name. The masked branch also
 * has to say that the placeholder is not the whole announcement. These assertions read the
 * guide's own `TextField`, so a later edit that drops the labelled wrapper fails here.
 */

const GUIDE = new URL('../../../../docs/integration/host-a-form.md', import.meta.url);

function textFieldSnippet(): string {
  const text = readFileSync(GUIDE, 'utf8');
  const start = text.indexOf('function TextField(');
  if (start === -1) throw new Error('the guide has no TextField');
  const end = text.indexOf('\n}\n', start);
  if (end === -1) throw new Error('the guide TextField is not closed');
  return text.slice(start, end);
}

describe('the integration guide’s TextField skeleton', () => {
  it('labels every static branch with the same wrapper an editable one uses', () => {
    const snippet = textFieldSnippet();
    const maskedStart = snippet.indexOf('if (field.maskedText !== undefined)');
    const readonlyStart = snippet.indexOf('if (!field.mayWrite)');
    const editableStart = snippet.indexOf('return (\n    <div>\n      {label}');
    expect(maskedStart).toBeGreaterThanOrEqual(0);
    expect(readonlyStart).toBeGreaterThan(maskedStart);
    expect(editableStart).toBeGreaterThan(readonlyStart);

    for (const [name, branch] of [
      ['masked', snippet.slice(maskedStart, readonlyStart)],
      ['not writable', snippet.slice(readonlyStart, editableStart)],
    ] as const) {
      // The same label element precedes the value, so the value keeps its accessible name.
      expect(branch, name).toContain('{label}');
      expect(branch, name).toContain('<output');
    }
    // The masked placeholder is visible text; the withholding is announced beside it.
    expect(snippet.slice(maskedStart, readonlyStart)).toContain('visually-hidden');
  });
});
