// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, fieldErrorId, seededIdFactory } from '@azx-pbc/axiom-react';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import { messagesOf } from './compiled-message.js';
import { mountControl, schemaFor } from './control-harness.js';

afterEach(cleanup);

/**
 * The media collection states its error id only when the error is painted.
 *
 * A `media_ref[]` field is a `<fieldset>` whose blocker is a count or a per-file constraint. Its
 * error region stays mounted for live announcement, but the fieldset names it only once the
 * failure is shown. Stating the id while the failure is still hidden would announce a failure the
 * reveal policy deliberately withheld.
 *
 * The audit found this on the `site-evidence` fixture, where the field is `tags` over
 * `media_ref` items, `minItems: 1`, and nothing has been answered yet, so no error is painted.
 */

const message = (
  text: string,
): { source: string; nodes: { kind: 'content'; value: string }[]; locale: string } => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const SCHEMA: CompiledSchema = {
  schemaId: 'media_collection_idref',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_photos',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.photos',
      items: { primitive: 'media_ref' },
      minItems: 1,
    },
  ],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.photos',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_photos', colSpan: 1 }],
    },
  ],
  messages: { 'l.photos': { en: message('Photos') } },
  locales: ['en'],
  defaultLocale: 'en',
};

/** Every id an element inside `root` declares. */
function declaredIds(root: HTMLElement): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const element of root.querySelectorAll('[id]')) {
    const id = element.getAttribute('id');
    if (id !== null && id !== '') ids.add(id);
  }
  return ids;
}

describe('a media collection with nothing answered yet', () => {
  it('states no error id while the count failure is not painted', () => {
    const { container } = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_photos: [] }}
        access={[{ fieldId: 'f_photos', access: 'read_write' }]}
        showErrors="submit"
        idPrefix="idref"
        idFactory={seededIdFactory('idref')}
      >
        <RenderedForm fields={SCHEMA.fields} translate={(key) => key} />
      </FormProvider>,
    );
    const fieldset = container.querySelector('fieldset');
    expect(fieldset).not.toBeNull();
    const errorId = fieldErrorId('idref', 'f_photos');
    // The permanent region makes an early relation valid DOM, but still wrong announcement
    // policy: the unrevealed failure must not describe the group.
    expect(fieldset?.getAttribute('aria-describedby') ?? '').not.toContain(errorId);
    expect(document.getElementById(errorId)?.getAttribute('aria-live')).toBe('polite');
    const ids = declaredIds(container);
    const dangling: string[] = [];
    for (const element of container.querySelectorAll('*')) {
      const value = element.getAttribute('aria-describedby');
      if (value === null) continue;
      for (const idref of value.split(/\s+/u)) {
        if (idref !== '' && !ids.has(idref)) dangling.push(idref);
      }
    }
    expect(dangling).toEqual([]);
  });
});

describe('a single captured reference', () => {
  it('is described by its hint and by the failure the adapter states', () => {
    const schema = schemaFor(
      'media_capture',
      { primitive: 'media_ref' },
      { field: { descriptionKey: 'l.value' } },
    );
    const { container } = mountControl(
      'media_capture',
      { primitive: 'media_ref' },
      { schema, initialValues: { f_value: null } },
    );
    const hint = container.querySelector<HTMLElement>('[data-binding="f_value"] p.ax-hint');
    if (hint === null) throw new Error('the adapter painted no hint');
    const value = container.querySelector<HTMLElement>('[data-binding="f_value"] output');
    if (value === null) throw new Error('the control painted no value');
    // The reader who lands on the value hears the field's help text and its failure, both of
    // which are painted rather than merely named.
    const describedBy = (value.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toContain(hint.id);
    expect(describedBy).toContain(fieldErrorId('contract', 'f_value'));
    expect(value.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(fieldErrorId('contract', 'f_value'))).not.toBeNull();
  });

  it('omits aria-invalid on generic action wrappers in MediaEntry', () => {
    const schema: CompiledSchema = {
      schemaId: 'media_aria',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture', labelKey: 'l.p' },
      ],
      rules: [
        {
          ruleId: 'r_p',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_photo',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.p',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_photo', colSpan: 1 }],
        },
      ],
      messages: messagesOf({ 'l.p': 'Photo' }),
    };
    const { container } = render(
      <HostActionsContext.Provider value={{ captureMedia: async () => undefined }}>
        <FormCopyContext.Provider value={formCopy('en')}>
          <FormProvider
            compiled={schema}
            initialValues={{ f_photo: null }}
            access={[{ fieldId: 'f_photo', access: 'read_write' }]}
            showErrors="always"
            idPrefix="m"
            idFactory={seededIdFactory('m')}
          >
            <RenderedForm fields={schema.fields} translate={() => 'Photo'} />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>,
    );
    const actions = container.querySelector('[data-binding="f_photo"] .ax-actions');
    expect(actions).not.toBeNull();
    expect(actions?.hasAttribute('aria-invalid')).toBe(false);
    expect(
      container.querySelector('[data-binding="f_photo"] output')?.getAttribute('aria-invalid'),
    ).toBe('true');
  });
});
