// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormProvider, fieldDescriptionId, fieldDomId, fieldErrorId } from '@azx-pbc/axiom-react';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import {
  ACCESS,
  LAYOUT_ACCESS,
  LAYOUT_SCHEMA,
  LAYOUT_VALUES,
  SCHEMA,
  VALUES,
  act,
  cleanup,
  e,
  hydrateRoot,
  render,
  renderToString,
} from './support.js';
import { FieldRows, StructuralForm, TextField } from './host.js';

afterEach(cleanup);

/**
 * Element identity on one page.
 *
 * Every relation a control advertises is an IDREF (`htmlFor`, `aria-describedby`), so an id
 * that repeats is not a cosmetic duplicate: the browser and the accessibility tree resolve it
 * to the first element with that id, which may be another form's control or another binding's
 * error text. These cases pin uniqueness within a provider, across providers, across a server
 * render and its hydration, and for the user text a natural row key carries.
 */

function allIds(container: ParentNode): readonly string[] {
  return [...container.querySelectorAll('[id]')].map((element) => element.getAttribute('id') ?? '');
}

function duplicates(ids: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) repeated.push(id);
    seen.add(id);
  }
  return repeated;
}

/** Every IDREF the page states resolves to exactly one element, inside `container`. */
function unresolvedRelations(container: ParentNode): readonly string[] {
  const broken: string[] = [];
  for (const element of container.querySelectorAll(
    'label[for], [aria-describedby], [aria-labelledby], [aria-controls], [aria-errormessage]',
  )) {
    const refs = [
      element.getAttribute('for'),
      element.getAttribute('aria-describedby'),
      element.getAttribute('aria-labelledby'),
      element.getAttribute('aria-controls'),
      element.getAttribute('aria-errormessage'),
    ]
      .filter((value): value is string => value !== null)
      .flatMap((value) => value.split(/\s+/))
      .filter((value) => value !== '');
    for (const ref of refs) {
      const matches = container.querySelectorAll(`[id="${ref.replaceAll('"', '\\"')}"]`);
      if (matches.length !== 1) broken.push(ref);
    }
  }
  return broken;
}

function TwoProviders(props: { readonly idPrefix?: string }): ReturnType<typeof e> {
  return e(
    'main',
    null,
    e(
      FormProvider,
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        showErrors: 'touched',
        ...(props.idPrefix === undefined ? {} : { idPrefix: props.idPrefix }),
      },
      e('section', { 'aria-label': 'first' }, e(TextField, { fieldId: 'f_note' })),
    ),
    e(
      FormProvider,
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        showErrors: 'touched',
        ...(props.idPrefix === undefined ? {} : { idPrefix: props.idPrefix }),
      },
      e('section', { 'aria-label': 'second' }, e(TextField, { fieldId: 'f_note' })),
    ),
  );
}

describe('element ids on one page', () => {
  it('are unique across two providers over one artifact', () => {
    const { container } = render(e(TwoProviders, {}));
    const ids = allIds(container);
    // Each of the two forms paints its control and help-text ids, and nothing else while valid.
    expect(ids).toHaveLength(4);
    expect(duplicates(ids)).toEqual([]);
    expect(unresolvedRelations(container)).toEqual([]);
    // Each form's label names its own control, not the other form's.
    const labels = [...container.querySelectorAll('label')];
    expect(labels).toHaveLength(2);
    const targets = labels.map((label) => label.getAttribute('for'));
    expect(new Set(targets).size).toBe(2);
  });

  it('stays unique when the host supplies a readable prefix per provider', () => {
    const { container } = render(
      e(
        'main',
        null,
        e(
          FormProvider,
          { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'claim' },
          e(TextField, { fieldId: 'f_note' }),
        ),
        e(
          FormProvider,
          { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'invoice' },
          e(TextField, { fieldId: 'f_note' }),
        ),
      ),
    );
    const ids = allIds(container);
    expect(duplicates(ids)).toEqual([]);
    expect(ids.some((id) => id.startsWith('claim-'))).toBe(true);
    expect(ids.some((id) => id.startsWith('invoice-'))).toBe(true);
    expect(unresolvedRelations(container)).toEqual([]);
  });

  /**
   * A host obligation, not a library guarantee.
   *
   * `idPrefix` is the session identity: two providers handed the same string are two sessions a
   * page cannot tell apart, and the duplication that follows is the documented consequence. The
   * repair is one prefix per provider (or none, so React's `useId` mints one), which the cases
   * above pin. This is recorded as a limitation rather than asserted as behaviour: a test that
   * demanded the duplicate would fail the day the library started disambiguating, which would be
   * an improvement, not a regression.
   */

  it('are deterministic across a client re-render and a remount under one prefix', () => {
    const first = render(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'stable' },
        e(TextField, { fieldId: 'f_note' }),
      ),
    );
    const before = allIds(first.container);
    first.rerender(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'stable' },
        e(TextField, { fieldId: 'f_note' }),
      ),
    );
    expect(allIds(first.container)).toEqual(before);
    first.unmount();

    const second = render(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'stable' },
        e(TextField, { fieldId: 'f_note' }),
      ),
    );
    expect(allIds(second.container)).toEqual(before);
  });

  it('are byte-identical across a server render and its hydration', () => {
    const html = renderToString(e(TwoProviders, {}));
    const serverIds = [...html.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1]);
    // React renders a boolean aria attribute as `aria-invalid="false"`, whose tail is not
    // an id; the regex anchors on the leading whitespace and the member name.
    expect(serverIds).toHaveLength(4);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.append(container);
    // Hydration keeps the server markup and only *logs* a mismatch, so the id comparison alone
    // cannot see one: React's own complaint is the assertion that the render matched.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    act(() => {
      root = hydrateRoot(container, e(TwoProviders, {}));
    });
    expect(allIds(container)).toEqual(serverIds);
    expect(duplicates(allIds(container))).toEqual([]);
    expect(errorSpy.mock.calls).toEqual([]);
    act(() => {
      root?.unmount();
    });
    container.remove();
  });

  it('encode whitespace and two scripts into valid, distinct ids', () => {
    const unicode: Readonly<Record<string, WireValue>> = {
      ...VALUES,
      f_unicode_rows: [
        { f_unicode_id: 'مطبخ', f_unicode_value: 'arabic' },
        { f_unicode_id: '👩🏽‍🍳', f_unicode_value: 'emoji' },
        { f_unicode_id: 'kitchen island', f_unicode_value: 'spaces' },
      ],
    };
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: unicode,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'p',
        },
        e(FieldRows, {
          fieldId: 'f_unicode_rows',
          idMember: 'f_unicode_id',
          valueMember: 'f_unicode_value',
          newRow: () => ({ f_unicode_id: 'new', f_unicode_value: '' }),
        }),
      ),
    );
    const ids = allIds(container);
    expect(duplicates(ids)).toEqual([]);
    // An HTML id carries no whitespace; a CSS selector can name every one of them.
    for (const id of ids) {
      expect(id).not.toMatch(/\s/);
      expect(container.querySelectorAll(`[id="${id.replaceAll('"', '\\"')}"]`)).toHaveLength(1);
    }
    // The Arabic and emoji keys are not dropped or normalised away.
    const values = [...container.querySelectorAll('input')].map((input) => input.value);
    expect(values).toContain('arabic');
    expect(values).toContain('emoji');
  });

  it('keeps a row key from impersonating another binding’s relation id', () => {
    // A natural row key is user text, so it can spell the suffix the id scheme adds. A row
    // called `r1.error` must not own the id that carries row `r1`'s failure: two elements with
    // one id make `aria-describedby` resolve to the wrong element, or to both.
    const row = fieldDomId('p', 'f_unicode_value@string:r1');
    const forged = fieldDomId('p', 'f_unicode_value@string:r1.error');
    expect(forged).not.toBe(fieldErrorId('p', 'f_unicode_value@string:r1'));
    expect(forged).not.toBe(`${row}@error`);
    expect(fieldDomId('p', 'f_unicode_value@string:r1.description')).not.toBe(
      fieldDescriptionId('p', 'f_unicode_value@string:r1'),
    );
  });

  it('renders the red-team row pair without a duplicate id in the document', () => {
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'p',
        },
        e(FieldRows, {
          fieldId: 'f_unicode_rows',
          idMember: 'f_unicode_id',
          valueMember: 'f_unicode_value',
          newRow: () => ({ f_unicode_id: 'new', f_unicode_value: '' }),
        }),
      ),
    );
    expect(duplicates(allIds(container))).toEqual([]);
    // Each row's label and description resolve inside the row that owns them.
    for (const input of container.querySelectorAll('input')) {
      expect(document.getElementById(input.id)).toBe(input);
      const label = container.querySelector(`label[for="${input.id.replaceAll('"', '\\"')}"]`);
      expect(label?.getAttribute('for')).toBe(input.id);
    }
    const describedBy = [...container.querySelectorAll('[aria-describedby]')].map((element) =>
      element.getAttribute('aria-describedby'),
    );
    for (const ref of describedBy) {
      expect(document.getElementById(String(ref))).not.toBeNull();
    }
  });

  it('refuses a malformed record before an id is ever built', () => {
    // A JSON document may carry an unpaired UTF-16 escape (`"\ud800"`), and a natural row key
    // is user data. The restricted-JSON boundary refuses it before a binding exists, which is
    // the layer that keeps `fieldDomId`'s `encodeURIComponent` away from the malformed string.
    const lone = '\ud800';
    const values: Readonly<Record<string, WireValue>> = {
      ...VALUES,
      f_unicode_rows: [{ f_unicode_id: lone, f_unicode_value: 'lone' }],
    };
    expect(() =>
      render(
        e(
          FormProvider,
          {
            compiled: SCHEMA,
            initialValues: values,
            access: ACCESS,
            idPrefix: 'p',
          },
          e(TextField, { fieldId: 'f_unicode_value', rowKey: lone }),
        ),
      ),
    ).toThrow(/unpaired surrogate/);
  });

  it('does not abort in the exported id helper on a lone surrogate', () => {
    // The helper is public and documented as the id authority for a binding key. A host that
    // builds one from user text can hand it a lone surrogate, and `encodeURIComponent` throws
    // `URIError` on it. The helper should encode code units it can see, not assume well-formed
    // text: `toWellFormed()` alone would also fold two distinct surrogates into one id.
    const high = fieldDomId('p', `f@string:${'\ud800'}`);
    const low = fieldDomId('p', `f@string:${'\udfff'}`);
    expect(high).not.toBe(low);
    expect(high).not.toMatch(/\s/);
    expect(low).not.toMatch(/\s/);
  });
});

describe('structural ids in a rendered layout', () => {
  it('are unique across two providers over one artifact, and every relation resolves inside its form', () => {
    const { container } = render(
      e(
        'main',
        null,
        e(
          'div',
          { 'data-provider': 'first' },
          e(
            FormProvider,
            { compiled: LAYOUT_SCHEMA, initialValues: LAYOUT_VALUES, access: LAYOUT_ACCESS },
            e(StructuralForm),
          ),
        ),
        e(
          'div',
          { 'data-provider': 'second' },
          e(
            FormProvider,
            { compiled: LAYOUT_SCHEMA, initialValues: LAYOUT_VALUES, access: LAYOUT_ACCESS },
            e(StructuralForm),
          ),
        ),
      ),
    );

    // The page holds two forms over one artifact, and the ids they emit are one document's.
    expect(duplicates(allIds(container))).toEqual([]);
    const forms = [...container.querySelectorAll('[data-form]')];
    expect(forms).toHaveLength(2);
    // The layout actually painted the structural elements: without them the uniqueness check
    // would pass by measuring two empty forms.
    for (const form of forms) {
      expect(form.querySelectorAll('[data-node]').length).toBeGreaterThan(0);
      // A heading id, a section's `aria-labelledby`, a body's `aria-controls` and the announced
      // summary's links all resolve to an element inside this form, never the other one.
      expect(unresolvedRelations(form)).toEqual([]);
      const anchors = [...form.querySelectorAll('a[href^="#"]')].map((anchor) =>
        (anchor.getAttribute('href') ?? '').slice(1),
      );
      expect(anchors.length).toBeGreaterThan(0);
      for (const target of anchors) {
        expect(
          form.querySelectorAll(`[id="${target.replaceAll('"', '\\"')}"]`),
          `the summary link #${target} does not resolve inside its own form`,
        ).toHaveLength(1);
      }
    }

    // The two forms' structural ids are distinct, and each names its own node.
    const sectionIds = forms.map((form) =>
      form.querySelector('[data-node]')?.getAttribute('aria-labelledby'),
    );
    expect(sectionIds.filter((id): id is string => id !== null)).toHaveLength(2);
    expect(new Set(sectionIds).size).toBe(2);
  });
});

describe('a zero-row array', () => {
  it('emits no phantom id and no phantom row control', () => {
    const { container } = render(
      e(
        FormProvider,
        { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, idPrefix: 'p' },
        e(FieldRows, {
          fieldId: 'f_empty_rows',
          idMember: 'f_empty_id',
          valueMember: 'f_empty_value',
          newRow: () => ({ f_empty_id: 'new', f_empty_value: '' }),
        }),
      ),
    );
    expect(container.querySelectorAll('input')).toHaveLength(0);
    expect(duplicates(allIds(container))).toEqual([]);
    expect(container.querySelector('[data-empty]')?.textContent).toBe('No rows yet');
  });
});
