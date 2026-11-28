// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RuleBuilder, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type { EmittedRule } from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

/**
 * The host's message is what makes a template that raises a sentence ready.
 *
 * A host with its own message control (the Studio's "Message" row) has no reason to ask the
 * author for a catalogue key in a second control, and a draft with no key cannot build. The
 * `messageKey` prop is that host's statement: the key exists, do not render a second field for
 * it. An empty string is the host saying the author has not written the sentence yet, and the
 * commit button stays disabled until it does.
 */

afterEach(cleanup);

describe('a host-supplied message key', () => {
  it('hides the builder key field and gates the commit on the host message', () => {
    const emitted: EmittedRule[] = [];
    // A duplicate check needs a table with columns; the fixture's first array is a tag list.
    const draft = {
      ...defaultRuleTemplateDraft('no-duplicate', CONTEXT),
      tableFieldId: 'f_items',
      columnFieldId: 'f_code',
    };

    const view = render(
      <RuleBuilder
        value={draft}
        context={CONTEXT}
        messageKey=""
        onChange={() => {}}
        onCommit={(rule) => emitted.push(rule)}
      />,
    );

    // No message in the host yet: no second key control, and Add check is not available.
    expect(screen.queryByLabelText('Message key')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add check' })).toHaveProperty('disabled', true);

    view.rerender(
      <RuleBuilder
        value={draft}
        context={CONTEXT}
        messageKey="host.message"
        onChange={() => {}}
        onCommit={(rule) => emitted.push(rule)}
      />,
    );

    const add = screen.getByRole('button', { name: 'Add check' });
    expect(add).toHaveProperty('disabled', false);
    fireEvent.click(add);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.expr).toBe('is_unique(f_items, f_code)');
  });
});
