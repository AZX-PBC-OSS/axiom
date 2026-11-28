// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import authoringMeta, { RuleMessageEditorStory } from '../authoring/Authoring.stories';

/**
 * The Storybook reference host wires `RuleMessageEditor`'s key rename through
 * `@azx-pbc/axiom-form-builder`'s `renameMessageKey`, surfacing a collision refusal rather than
 * silently merging translations across two rules.
 */

afterEach(cleanup);

function renderMessageStory(): void {
  const Surface = authoringMeta.component;
  const args = RuleMessageEditorStory.args;
  if (Surface === undefined || args === undefined) {
    throw new Error('RuleMessageEditorStory is missing its component or args');
  }
  render(<Surface {...args} />);
}

describe('the Storybook RuleMessageEditor story', () => {
  it('refuses a key rename that collides with an existing catalogue key and preserves translations', () => {
    renderMessageStory();

    const keyInput = screen.getByLabelText('Message name');
    if (!(keyInput instanceof HTMLInputElement)) {
      throw new Error('expected Message name to be an editable input');
    }
    expect(keyInput.value).toBe('msg.required_name');

    const englishField = screen.getByLabelText('Text (en)');
    if (!(englishField instanceof HTMLTextAreaElement)) {
      throw new Error('expected English text field to be a textarea');
    }
    expect(englishField.value).toBe('Enter the surveyor’s full name.');

    fireEvent.change(keyInput, { target: { value: 'msg.total_area_positive' } });

    const refusal = screen.getByRole('alert');
    expect(refusal.textContent).toContain('msg.total_area_positive');
    expect(refusal.textContent).toContain('already exists');
    expect(keyInput.value).toBe('msg.required_name');
    expect(englishField.value).toBe('Enter the surveyor’s full name.');
  });

  it('refuses an empty key rename and accepts a fresh key without losing translations', () => {
    renderMessageStory();

    const keyInput = screen.getByLabelText('Message name');
    if (!(keyInput instanceof HTMLInputElement)) {
      throw new Error('expected Message name to be an editable input');
    }

    fireEvent.change(keyInput, { target: { value: '   ' } });
    expect(screen.getByRole('alert').textContent).toContain('cannot be empty');
    expect(keyInput.value).toBe('msg.required_name');

    fireEvent.change(keyInput, { target: { value: 'msg.surveyor_name' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(keyInput.value).toBe('msg.surveyor_name');

    const englishField = screen.getByLabelText('Text (en)');
    if (!(englishField instanceof HTMLTextAreaElement)) {
      throw new Error('expected English text field to be a textarea');
    }
    expect(englishField.value).toBe('Enter the surveyor’s full name.');
  });
});
