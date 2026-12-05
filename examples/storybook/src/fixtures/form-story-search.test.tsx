// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormStory } from './FormStory.js';
import { schemaFor } from './control-fixtures.js';

/**
 * A searched host domain reaches the review shell with the timer it needs.
 *
 * A combobox whose options come from the host debounces its search through `FormProvider`'s
 * `defer` port. The shell is the shortest composition a host copies, so a story mounted without
 * that collaborator fails on the reader's first keystroke rather than loading a page.
 */

afterEach(cleanup);

const OPTION_SOURCES: Readonly<Record<string, OptionLoader>> = {
  story_states: async () => ({
    items: [
      { value: 'AK', labelKey: 'story.value' },
      { value: 'AZ', labelKey: 'story.value' },
    ],
    nextCursor: null,
  }),
};

describe('the story shell and a host-sourced combobox', () => {
  it('settles a typed search into the story without throwing', async () => {
    const schema = schemaFor(
      'combobox',
      { primitive: 'string' },
      {
        field: { optionSource: { kind: 'host', sourceId: 'story_states' } },
        rules: [],
      },
    );

    render(
      <FormStory
        schema={schema}
        locale="en"
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        optionSources={OPTION_SOURCES}
      />,
    );
    const input = screen.getByRole('combobox', { name: 'Value' });
    fireEvent.change(input, { target: { value: 'a' } });

    expect(input).toHaveProperty('value', 'a');
    await waitFor(
      () => {
        expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
      },
      { timeout: 2000 },
    );
  });
});
