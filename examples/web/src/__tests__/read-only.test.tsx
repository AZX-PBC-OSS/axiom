// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { admitFixture } from '@azx-pbc/example-shared/fixtures';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A value the page may not offer as an editable control.
 *
 * A `masked` value is delivered as `undefined` on purpose, so a control bound to `field.value`
 * paints an empty box and the host's stand-in never appears. A `read_only` checkbox or select is
 * worse than empty: HTML has no read-only state for either, so the platform accepts the
 * interaction and the write the session must refuse escapes the handler. Both cases are painted
 * as the binding's own display text.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const MASKED: CompiledSchema = {
  schemaId: 's_masked',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'l.secret' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_secret', colSpan: 1 }],
    },
  ],
  messages: {
    'l.secret': { en: message('Account number') },
    'l.section': { en: message('Details') },
  },
};

describe('a masked value', () => {
  it('paints the host stand-in as static text and never the stored value', () => {
    render(
      <FormProvider
        compiled={MASKED}
        initialValues={{ f_secret: 's3cret-account' }}
        overlay={{ accessVersion: 1, defaultAccess: 'masked', rules: [] }}
        maskedDisplay={{ f_secret: '•••• 1234' }}
      >
        <RenderedForm fields={MASKED.fields} translate={(key) => key} />
      </FormProvider>,
    );

    const shown = document.querySelector('[data-binding="f_secret"] output');
    expect(shown?.textContent).toContain('•••• 1234');
    // The withholding is stated programmatically beside the placeholder, not only as bullets.
    expect(shown?.querySelector('[data-withheld]')?.textContent?.trim()).toBe(
      'The server did not send this value.',
    );
    expect(document.querySelector('[data-binding="f_secret"] input')).toBeNull();
    // Neither the stored value nor its prefix reaches the document.
    expect(document.body.textContent ?? '').not.toContain('s3cret');
  });
});

describe('a read-only interactive affordance', () => {
  function mountReadOnly(name: string): void {
    const source = FIXTURES.find((fixture) => fixture.name === name);
    if (source === undefined) throw new Error(`no ${name} fixture`);
    const fixture = admitFixture(source);
    if (fixture.kind !== 'ready') throw new Error(`${name} was refused`);
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{}}
        idFactory={seededIdFactory(name)}
        overlay={{ accessVersion: 1, defaultAccess: 'read_only', rules: [] }}
      >
        <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
      </FormProvider>,
    );
  }

  it('paints no select or checkbox, so the interaction that would be refused is not offered', () => {
    // `signup` declares a single select and a multiple select; `scheduling` a boolean switch.
    mountReadOnly('scheduling');

    for (const fieldId of ['f_service', 'f_acceptance']) {
      const control = document.querySelector(`[data-binding="${fieldId}"]`);
      if (control === null) throw new Error(`${fieldId} painted no control`);
      expect(control.querySelector('select'), fieldId).toBeNull();
      expect(control.querySelector('input'), fieldId).toBeNull();
      expect(control.querySelector('output'), fieldId).not.toBeNull();
    }

    // There is nothing interactive to refuse a write from: a change on the painted value is a
    // no-op rather than a `WriteRefusedError` escaping the handler.
    const shown = document.querySelector('[data-binding="f_service"] output');
    if (shown === null) throw new Error('no painted value');
    expect(() => fireEvent.change(shown)).not.toThrow();
  });

  it('keeps the native affordance while the binding is writable', () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const fixture = admitFixture(source);
    if (fixture.kind !== 'ready') throw new Error('scheduling was refused');
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{}}
        idFactory={seededIdFactory('scheduling')}
        access={fixture.artifact.fields.map((field) => ({
          fieldId: field.fieldId,
          access: 'read_write' as const,
        }))}
      >
        <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
      </FormProvider>,
    );

    expect(document.querySelector('[data-binding="f_service"] select')).not.toBeNull();
    expect(document.querySelector('[data-binding="f_acceptance"] input')).not.toBeNull();
  });
});
