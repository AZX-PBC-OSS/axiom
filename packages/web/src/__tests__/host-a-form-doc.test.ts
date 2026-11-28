/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The guide's control snippet renders every id its `aria-describedby` can name.
 *
 * A host copies this function. The previous revision computed `descriptionId` and `errorId` but
 * painted neither the description nor a static branch's failure, so every field with help text —
 * and every read-only failure — shipped a dangling IDREF. The snippet is static text, so this
 * test asserts the shape that makes the relation resolve: both id expressions are rendered, and
 * each of the three branches paints the help and failure nodes.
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

describe('the guide’s TextField relations', () => {
  it('renders the description and failure ids it can put in aria-describedby', () => {
    const snippet = textFieldSnippet();
    expect(snippet).toContain(
      'const describedBy = field.showError ? field.a11y.errorId : field.a11y.descriptionId;',
    );
    expect(snippet).toContain('id={field.a11y.descriptionId}');
    expect(snippet).toContain('id={field.a11y.errorId}');

    // One help node and one failure node per branch: masked, non-writable, editable.
    expect(snippet.match(/\{help\}/g)).toHaveLength(3);
    expect(snippet.match(/\{failure\}/g)).toHaveLength(3);
  });

  it('names no id in aria-describedby that the snippet does not paint', () => {
    const snippet = textFieldSnippet();
    const referenced = new Set<string>();
    for (const match of snippet.matchAll(/aria-describedby=\{([^}]+)\}/g)) {
      const expression = match[1] ?? '';
      if (expression === 'describedBy') {
        referenced.add('field.a11y.errorId');
        referenced.add('field.a11y.descriptionId');
        continue;
      }
      for (const id of expression.matchAll(/(field\.a11y\.[A-Za-z]+)/g)) {
        if (id[1] !== undefined) referenced.add(id[1]);
      }
    }
    expect(referenced.size).toBeGreaterThan(0);
    for (const id of referenced) {
      expect(snippet, id).toContain(`id={${id}}`);
    }
  });
});
