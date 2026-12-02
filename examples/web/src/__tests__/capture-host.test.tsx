// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LocaleContext } from '@azx-pbc/axiom-web';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { BARCODE_PRESETS, useCaptureHost } from '../capture-host';

/**
 * The demo's barcode dialog, where a reader answers the scan the host asked for.
 *
 * The dialog is host UI, so these cases drive it as a reader would: the codes an equipment label
 * carries, a code typed by hand, and the cancel that leaves the code the reader already had. The
 * promise is the contract with the renderer, so every case reads the answer it settles with.
 */

afterEach(cleanup);

/** One page with a scan trigger, the answer it settled with, and the mounted dialog. */
function ScanProbe({ locale }: { readonly locale?: string }): ReactElement {
  const host = useCaptureHost();
  const [answer, setAnswer] = useState<string>('none');
  return (
    <LocaleContext.Provider value={locale}>
      <button
        type="button"
        onClick={() => {
          void host.barcode('f_asset_code', { label: 'Asset barcode' }).then((code) => {
            setAnswer(code ?? 'none');
          });
        }}
      >
        Scan
      </button>
      <output data-testid="answer">{answer}</output>
      {host.dialog}
    </LocaleContext.Provider>
  );
}

function openDialog(locale?: string): HTMLElement {
  render(<ScanProbe {...(locale === undefined ? {} : { locale })} />);
  fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
  return screen.getByRole('dialog');
}

describe('the barcode dialog', () => {
  it('names the field it reads for, in the renderer’s own sentence', () => {
    const dialog = openDialog();
    expect(within(dialog).getByRole('heading', { name: 'Scan barcode for Asset barcode' })).toBe(
      screen.getByRole('heading', { level: 2 }),
    );
    // The heading is the dialog's name, so a second `aria-label` would be a competing sentence.
    expect(dialog.getAttribute('aria-labelledby')).toBe('capture-dialog-title');
    expect(dialog.getAttribute('aria-label')).toBeNull();
    // The preset codes are a labelled group, so a reader hears what the choices are before them.
    expect(within(dialog).getByRole('group', { name: 'Equipment labels' })).toBeDefined();
    for (const code of BARCODE_PRESETS) {
      expect(within(dialog).getByRole('radio', { name: code })).toBeDefined();
    }
  });

  it('answers with the preset the reader chooses', async () => {
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'FRN-4471-A' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));

    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('FRN-4471-A');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('answers with a code the reader types, without clearing the choice first', async () => {
    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Code from the label'), {
      target: { value: 'CUSTOM-777' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));

    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('CUSTOM-777');
    });
  });

  it('answers with a preset chosen after typing a custom code', async () => {
    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Code from the label'), {
      target: { value: 'CUSTOM-777' },
    });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'FRN-4471-A' }));

    expect(within(dialog).getByRole('radio', { name: 'FRN-4471-A' })).toHaveProperty(
      'checked',
      true,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));
    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('FRN-4471-A');
    });
  });

  it('cancels with no code, which the renderer reads as the reader keeping theirs', () => {
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('answer').textContent).toBe('none');
  });

  it('speaks the page’s language, from the trigger sentence to the cancel', () => {
    const dialog = openDialog('es');
    expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(
      'Escanear el código de barras de Asset barcode',
    );
    expect(within(dialog).getByLabelText('Código de la etiqueta')).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDefined();
  });

  it('whitespace in the custom entry is not a code', async () => {
    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Code from the label'), {
      target: { value: '   ' },
    });
    // The preset still stands: a blank entry does not erase the choice the reader made.
    expect(within(dialog).getByRole('radio', { name: 'TRF-2026-0142' })).toHaveProperty(
      'checked',
      true,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));
    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('TRF-2026-0142');
    });
  });
});
