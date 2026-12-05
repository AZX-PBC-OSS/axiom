// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { canonicalizeRestricted, sha256Hex } from '@azx-pbc/axiom-runtime';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The demo shell mounts a host-sourced combobox with the timer its search needs.
 *
 * The corpus declares host option domains as `select` controls today. The first artifact that
 * declares a searchable combobox reaches the same `FormProvider`, and the shortest adoption
 * example must already supply the collaborator that search depends on. This case doctors one
 * committed fixture's control to a combobox, re-pins it, and drives the real workspace.
 */
vi.resetModules();
vi.doMock('@azx-pbc/example-shared/fixtures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@azx-pbc/example-shared/fixtures')>();
  const laptop = actual.FIXTURES.find((fixture) => fixture.name === 'laptop');
  if (laptop === undefined) throw new Error('no laptop fixture');
  const artifact = actual.readArtifact(laptop.artifact, 'laptop/artifact.json');
  const fields = artifact.fields.map((field) =>
    field.fieldId === 'f_state' ? { ...field, control: 'combobox' as const } : field,
  );
  const doctored = { ...artifact, fields };
  return {
    ...actual,
    FIXTURES: [
      {
        ...laptop,
        artifact: doctored,
        pin: { artifactCanonicalSha256: sha256Hex(canonicalizeRestricted(doctored)) },
      },
    ],
  };
});

const { App } = await import('../App');
const { clearHostState, openFixture } = await import('./open-fixture');

// The mock registry is shared by a worker that runs files without isolation. Removing this
// file's mock hands the real corpus to whatever runs next.
afterAll(() => {
  vi.doUnmock('@azx-pbc/example-shared/fixtures');
  vi.resetModules();
});

afterEach(() => {
  cleanup();
  clearHostState();
});

describe('the workspace composition and a host-sourced combobox', () => {
  it('settles a typed search into the host domain without throwing', async () => {
    render(<App />);
    openFixture('laptop');

    // The state picker sits on the delivery page of the laptop wizard.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (document.querySelector('[data-binding="f_state"] input') !== null) break;
      const next = document.querySelector<HTMLElement>('[data-wizard-next]');
      if (next === null) break;
      fireEvent.click(next);
    }
    const input = document.querySelector('[data-binding="f_state"] input');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('the workspace painted no host combobox');
    }

    fireEvent.change(input, { target: { value: 'Ala' } });

    expect(input).toHaveProperty('value', 'Ala');
    await waitFor(
      () => {
        expect(screen.getByRole('option', { name: 'Alaska' })).toBeDefined();
      },
      { timeout: 2000 },
    );
  });
});
