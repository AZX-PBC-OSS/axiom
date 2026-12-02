import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider, renderErrorDetail, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { CompiledSchema, FieldAccess } from '@azx-pbc/axiom-runtime';
import type { NativeThemeOverrides } from '@azx-pbc/axiom-native';
import {
  HostCopyContext,
  NativeThemeProvider,
  hostCopy,
  renderNativeFormError,
} from '@azx-pbc/axiom-native';

/**
 * The React Native fallback a host wires into `<FormProvider renderError={...}>`.
 *
 * `@azx-pbc/axiom-react` cannot paint React Native primitives, so its own default fallback paints
 * nothing on a device rather than crash. `renderNativeFormError` is the visible alternative this
 * renderer offers, and this suite holds it to what a device user needs from it: an alert the
 * screen reader announces, the copy of the active locale, the failure's own message whether the
 * throw was an `Error` or not, and a session that still holds what was typed.
 */

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

const SCHEMA: CompiledSchema = (() => {
  const result = compile(
    JSON.stringify({
      schemaId: 's_native_render_error',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
      ],
      messages: { 'l.section': { en: 'Note' }, 'l.note': { en: 'Note' } },
    }),
  );
  if (!result.ok) throw new Error(`compile failed: ${JSON.stringify(result.diagnostics)}`);
  return result.schema;
})();

const ACCESS: readonly { readonly fieldId: string; readonly access: FieldAccess }[] = [
  { fieldId: 'f_note', access: 'read_write' },
];

/** The value a subtree is told to throw, or nothing to paint the subtree normally. */
type Failure = { readonly thrown: unknown } | undefined;

function Capture({ capture }: { readonly capture: (handle: FormHandle) => void }): ReactElement {
  capture(useForm());
  return <></>;
}

function Boom({ failure }: { readonly failure: Failure }): ReactElement {
  if (failure !== undefined) throw failure.thrown;
  return <></>;
}

function screenTree(
  failure: Failure,
  locale: string,
  capture: (handle: FormHandle) => void,
  themeOverrides?: NativeThemeOverrides,
): ReactElement {
  return (
    <NativeThemeProvider {...(themeOverrides === undefined ? {} : { theme: themeOverrides })}>
      <HostCopyContext.Provider value={hostCopy(locale)}>
        <FormProvider
          compiled={SCHEMA}
          initialValues={{}}
          access={ACCESS}
          idPrefix="native-render-error"
          renderError={renderNativeFormError}
        >
          <Capture capture={capture} />
          <Boom failure={failure} />
        </FormProvider>
      </HostCopyContext.Provider>
    </NativeThemeProvider>
  );
}

/**
 * Mounts the form, types into it, then makes the subtree throw.
 *
 * The handle is captured before the throw because a failed paint replaces the subtree, not the
 * provider: reading the record afterwards is what proves the answers survived.
 */
function typeThenFail(
  failure: Failure,
  locale = 'en',
  themeOverrides?: NativeThemeOverrides,
): { readonly alert: HTMLElement; readonly handle: () => FormHandle | undefined } {
  let handle: FormHandle | undefined;
  const capture = (next: FormHandle): void => {
    handle = next;
  };
  const { rerender } = render(screenTree(undefined, locale, capture, themeOverrides));
  act(() => {
    handle?.setValue('f_note', 'typed');
  });
  expect(handle?.getValues()['f_note']).toBe('typed');

  rerender(screenTree(failure, locale, capture, themeOverrides));
  return { alert: screen.getByRole('alert'), handle: () => handle };
}

describe('renderNativeFormError', () => {
  it('paints an assertive alert with the English fallback and the error message', () => {
    const { alert, handle } = typeThenFail({ thrown: new Error('a control threw while painting') });

    // `accessibilityLiveRegion="assertive"` is the announcement hint the platform reads; the DOM
    // projection is the only part jsdom can check, so this pins the prop to its `aria-live` answer.
    expect(alert.getAttribute('aria-live')).toBe('assertive');
    expect(alert.textContent).toContain(hostCopy('en').formRenderError());
    expect(alert.textContent).toContain('a control threw while painting');
    expect(handle()?.getValues()['f_note']).toBe('typed');
  });

  it('paints a thrown non-Error value instead of an empty detail', () => {
    const { alert } = typeThenFail({ thrown: 'the host threw a plain string' });

    expect(alert.textContent).toContain(hostCopy('en').formRenderError());
    expect(alert.textContent).toContain('the host threw a plain string');
  });

  it('paints the shared detail conversion’s answer, the same one the Web fallback states', () => {
    const { alert } = typeThenFail({ thrown: new Error('a control threw while painting') });

    // Both renderers call `renderErrorDetail` from `@azx-pbc/axiom-react`, so this asserts the
    // paragraph against that function rather than against a copy of its output.
    expect(alert.textContent).toContain(
      renderErrorDetail(new Error('a control threw while painting')),
    );
  });

  it('keeps the alert and session when a thrown value cannot become a string', () => {
    const { alert, handle } = typeThenFail({ thrown: Object.create(null) });

    expect(alert.textContent).toContain(hostCopy('en').formRenderError());
    expect(handle()?.getValues()['f_note']).toBe('typed');
  });

  it('paints the copy of the active locale rather than English', () => {
    const { alert } = typeThenFail({ thrown: new Error('falló un control') }, 'es');

    expect(alert.textContent).toContain(hostCopy('es').formRenderError());
    expect(alert.textContent).not.toContain(hostCopy('en').formRenderError());
    expect(alert.textContent).toContain('falló un control');
  });

  it('paints the alert and message from the active theme', () => {
    const { alert } = typeThenFail({ thrown: new Error('themed failure') }, 'en', {
      color: { danger: 'rgb(1, 2, 3)', surface: 'rgb(4, 5, 6)' },
    });

    expect(getComputedStyle(alert).backgroundColor).toBe('rgb(4, 5, 6)');
    expect(getComputedStyle(screen.getByText(hostCopy('en').formRenderError())).color).toBe(
      'rgb(1, 2, 3)',
    );
  });

  it('leaves no fallback in the tree when no descendant throws', () => {
    let handle: FormHandle | undefined;
    render(
      screenTree(undefined, 'en', (next) => {
        handle = next;
      }),
    );

    expect(screen.queryByRole('alert')).toBeNull();
    expect(handle).toBeDefined();
  });
});
