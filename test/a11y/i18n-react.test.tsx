// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import {
  FormProvider,
  renderValueText,
  useBufferedInput,
  useDirection,
  useField,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import {
  ACCESS,
  LOCALE_SCHEMA,
  SCHEMA,
  VALUES,
  act,
  cleanup,
  e,
  fireEvent,
  render,
  screen,
  useState,
} from './support.js';

afterEach(cleanup);

/**
 * Switching a locale over a live session, and the text the layer itself authors.
 *
 * The React layer renders no words of its own except the errors a buffered control reports: a
 * field's label, help, options and messages all come from the artifact's catalogue. If the layer
 * writes an English sentence, that sentence cannot be translated by any host; these cases hold
 * the boundary to that rule and check a switch does not restart the session.
 */

function Localized(props: { readonly locale: string }): ReactElement {
  const format = useFormatMessage(props.locale);
  const direction = useDirection(props.locale);
  const field = useField('f_note');
  return e(
    'div',
    { dir: direction, 'data-dir': direction },
    e('label', { htmlFor: field.a11y.controlId, 'data-label': '' }, format('field.note')),
    e('input', {
      id: field.a11y.controlId,
      value: field.text,
      onChange: (event: { readonly target: { readonly value: string } }) => {
        field.setValue(event.target.value);
      },
    }),
    e('p', { 'data-count': '' }, format('rule.count', { count: 3 })),
  );
}

function Switchable(): ReactElement {
  const [locale, setLocale] = useState('en');
  return e(
    'div',
    null,
    e('button', { type: 'button', 'data-locale': 'es', onClick: () => setLocale('es') }, 'es'),
    e('button', { type: 'button', 'data-locale': 'ar', onClick: () => setLocale('ar') }, 'ar'),
    e(Localized, { locale }),
  );
}

describe('a locale switch', () => {
  it('re-translates the chrome without remounting the session or losing the entry', () => {
    render(
      e(
        FormProvider,
        {
          compiled: LOCALE_SCHEMA,
          initialValues: { f_note: '' },
          access: [{ fieldId: 'f_note', access: 'read_write' }],
          idPrefix: 'p',
        },
        e(Switchable, null),
      ),
    );
    const input = screen.getByRole('textbox') as HTMLInputElement;
    const label = document.querySelector('[data-label]') as HTMLElement;
    expect(label.textContent).toBe('Note');
    expect(document.querySelector('[data-dir]')?.getAttribute('data-dir')).toBe('ltr');
    expect(document.documentElement.getAttribute('dir')).toBeNull();

    act(() => {
      fireEvent.change(input, { target: { value: 'kept through the switch' } });
    });
    expect(input.value).toBe('kept through the switch');

    act(() => {
      (document.querySelector('[data-locale="es"]') as HTMLButtonElement).click();
    });
    // The same element is still in the document: the session was not restarted to change text.
    expect(screen.getByRole('textbox')).toBe(input);
    expect(input.value).toBe('kept through the switch');
    expect(document.querySelector('[data-label]')?.textContent).toBe('Nota');
    expect(document.querySelector('[data-count]')?.textContent).toBe('3 notas');
    expect(document.querySelector('[data-dir]')?.getAttribute('data-dir')).toBe('ltr');

    act(() => {
      (document.querySelector('[data-locale="ar"]') as HTMLButtonElement).click();
    });
    expect(screen.getByRole('textbox')).toBe(input);
    expect(input.value).toBe('kept through the switch');
    expect(document.querySelector('[data-label]')?.textContent).toBe('ملاحظة');
    expect(document.querySelector('[data-dir]')?.getAttribute('data-dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('dir')).toBeNull();
    // Three items is `few` in Arabic; the branch is chosen by the artifact's own CLDR rules.
    expect(document.querySelector('[data-count]')?.textContent).toBe('3 ملاحظات');
    expect(input.id).toBe('p-f_note');
  });

  it('keeps the control id, and therefore its label relation, across every switch', () => {
    render(
      e(
        FormProvider,
        {
          compiled: LOCALE_SCHEMA,
          initialValues: { f_note: 'x' },
          access: [{ fieldId: 'f_note', access: 'read_write' }],
          idPrefix: 'stable',
        },
        e(Switchable, null),
      ),
    );
    const input = screen.getByRole('textbox') as HTMLInputElement;
    const labelFor = (): string | null =>
      document.querySelector('[data-label]')?.getAttribute('for') ?? null;
    expect(labelFor()).toBe('stable-f_note');
    expect(labelFor()).toBe(input.id);
    act(() => {
      (document.querySelector('[data-locale="es"]') as HTMLButtonElement).click();
    });
    expect(labelFor()).toBe(input.id);
  });
});

/** A buffered integer, the one control whose failure text the layer itself writes. */
function BufferedInteger(): ReactElement {
  const buffered = useBufferedInput('f_qty', { kind: 'integer' });
  return e(
    'div',
    null,
    e('label', { htmlFor: 'qty' }, 'Quantity'),
    e('input', {
      id: 'qty',
      value: buffered.text,
      onChange: (event: { readonly target: { readonly value: string } }) => {
        buffered.setText(event.target.value);
      },
      'aria-invalid': buffered.parseKind === 'invalid',
      'aria-describedby': buffered.parseError === undefined ? undefined : 'qty.parse',
    }),
    buffered.parseError === undefined
      ? null
      : e('p', { id: 'qty.parse', role: 'alert' }, buffered.parseError),
  );
}

/** A read-only boolean, whose text is a locale decision the host owns. */
function FlagReadout(): ReactElement {
  const field = useField('f_flag');
  return e('span', { 'data-flag': '' }, field.text === '' ? '<empty>' : field.text);
}

describe('a read-only boolean', () => {
  it('renders no English word by default, and the host’s word when a display port is supplied', () => {
    const first = render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          idPrefix: 'p',
        },
        e(FlagReadout, null),
      ),
    );
    expect(document.querySelector('[data-flag]')?.textContent).toBe('<empty>');
    first.unmount();

    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          idPrefix: 'p',
          valueDisplay: (value: unknown) => (value === true ? 'Yes' : undefined),
        },
        e(FlagReadout, null),
      ),
    );
    expect(document.querySelector('[data-flag]')?.textContent).toBe('Yes');
  });
});

describe('text the React layer authors itself', () => {
  it('reports a refused entry as a message key, not an English sentence', () => {
    const { container } = render(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'p' },
        e(BufferedInteger, null),
      ),
    );
    const input = container.querySelector('#qty') as HTMLInputElement;
    act(() => {
      fireEvent.change(input, { target: { value: 'abc' } });
    });
    const error = container.querySelector('[id="qty.parse"]')?.textContent ?? '';
    expect(error).not.toBe('');
    // A message key is host-translatable; an English sentence is not. The layer must not ship
    // prose a locale catalogue cannot reach.
    expect(error).toMatch(/^[a-z][a-z0-9_.-]*$/);
    expect(error).not.toMatch(/\s/);
  });

  it('renders a boolean value as text only through the host’s catalogue', () => {
    // `true`/`false` are English words. A host that shows a boolean in a read-only control has
    // no locale port on this path, so the layer must not choose those words for it.
    expect(renderValueText(true)).not.toBe('true');
    expect(renderValueText(false)).not.toBe('false');
  });

  it('does not join a list with a punctuation rule the host cannot change', () => {
    // A list separator is a locale fact (`、`, `،`, `، `, `, `). The plain renderer's comma is
    // an English convention exposed as display text.
    expect(renderValueText(['a', 'b'])).not.toBe('a, b');
  });
});
