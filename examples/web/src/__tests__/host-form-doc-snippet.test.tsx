// @vitest-environment jsdom
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { message } from './compiled-message.js';
import { importSnippet } from './doc-snippet.js';

/**
 * The host guide's `TextField`, rendered rather than only typechecked.
 *
 * `docs/integration/host-a-form.md` hands an adopter one labelled wrapper per control state, and
 * the whole point of that shape is that a reader always has an accessible name for the control and
 * a `aria-describedby` that resolves to something painted. The block is imported from the guide's
 * own fenced source, so a dropped label, an id painted in one branch and named in another, or a
 * masked value rendered in an editable box fails here instead of in an adopter's form.
 */

const GUIDE = 'docs/integration/host-a-form.md';

const HINT = 'The note a reviewer reads.';

/** The host's catalogue, by message key. A key it does not carry is a fixture mistake, not text. */
const CATALOGUE: Readonly<Record<string, string>> = { 'l.note_hint': HINT };

function translate(key: string): string {
  const text = CATALOGUE[key];
  if (text === undefined) throw new Error(`the fixture catalogue has no ${key}`);
  return text;
}

const MESSAGES = {
  'l.note': { en: message('Note') },
  'l.note_hint': { en: message(HINT) },
};

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

const NOTE: CompiledField = {
  fieldId: 'f_note',
  primitive: 'string',
  control: 'text',
  labelKey: 'l.note',
  descriptionKey: 'l.note_hint',
};

const REQUIRED: CompiledRule = {
  ruleId: 'r_note_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_note',
  evaluateOn: 'client',
  expr: TRUE,
};

/** A rule that fails, so the binding is not fillable even though access would permit a write. */
const LOCKED: CompiledRule = {
  ruleId: 'r_note_enabled',
  kind: 'enabled',
  scope: 'field',
  fieldId: 'f_note',
  evaluateOn: 'client',
  expr: FALSE,
};

interface GuideModule {
  readonly TextField: (props: {
    readonly fieldId: string;
    readonly translate: (key: string) => string;
  }) => ReactNode;
}

let guide: GuideModule;

beforeAll(async () => {
  guide = await importSnippet<GuideModule>(GUIDE, 'TextField');
});

afterEach(cleanup);

interface MountOptions {
  readonly access?: 'read_write' | 'read_only' | 'masked' | 'write_only' | 'hidden';
  readonly initial?: WireValue;
  readonly rules?: readonly CompiledRule[];
  readonly showErrors?: 'always';
  readonly maskedDisplay?: Readonly<Record<string, string>>;
}

function mount({
  access = 'read_write',
  initial = null,
  rules = [],
  showErrors,
  maskedDisplay,
}: MountOptions = {}): void {
  const compiled: CompiledSchema = {
    schemaId: 'guide_text_field',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [NOTE],
    ...(rules.length === 0 ? {} : { rules }),
    layout: [
      {
        kind: 'section',
        titleKey: 'l.note',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
      },
    ],
    messages: MESSAGES,
    locales: ['en'],
    defaultLocale: 'en',
  };
  render(
    <FormProvider
      compiled={compiled}
      initialValues={{ f_note: initial }}
      access={[{ fieldId: 'f_note', access }]}
      idPrefix="guide"
      idFactory={seededIdFactory('guide')}
      {...(showErrors === undefined ? {} : { showErrors })}
      {...(maskedDisplay === undefined ? {} : { maskedDisplay })}
    >
      <guide.TextField fieldId="f_note" translate={translate} />
    </FormProvider>,
  );
}

/**
 * The elements a control's `aria-describedby` names, resolved in the document.
 *
 * A named id that nothing paints is the defect this relation exists to prevent, so the throw is
 * the assertion: an unresolvable reference fails the case naming the id it could not find.
 */
function described(control: HTMLElement): readonly HTMLElement[] {
  const ids = (control.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id !== '');
  return ids.map((id) => {
    const node = control.ownerDocument.getElementById(id);
    if (node === null) throw new Error(`aria-describedby names ${id}, which nothing paints`);
    return node;
  });
}

function describedText(control: HTMLElement): readonly (string | null)[] {
  return described(control).map((node) => node.textContent);
}

describe('the guide’s editable text field', () => {
  it('takes its name from the label and its description from the painted hint', async () => {
    mount({ initial: 'first draft' });
    const input = screen.getByRole('textbox', { name: 'Note' });
    expect(input).toHaveProperty('readOnly', false);
    expect(input).toHaveProperty('disabled', false);
    expect(describedText(input)).toEqual([HINT]);

    fireEvent.change(input, { target: { value: 'second draft' } });
    // The wrapper writes through the binding: the entry shows what the record now holds.
    expect(input).toHaveProperty('value', 'second draft');
  });

  it('describes a failing entry by the failure it painted, and still paints the hint', () => {
    mount({ rules: [REQUIRED], showErrors: 'always' });
    const input = screen.getByRole('textbox', { name: 'Note' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const [failure] = described(input);
    expect(failure?.getAttribute('aria-live')).toBe('polite');
    expect(failure?.textContent).toContain('Note:');
    // The branch that names the failure still paints the description the other branch names, so
    // neither state leaves an id painted-but-unused or named-but-absent.
    expect(screen.getByText(HINT)).toBeDefined();
  });
});

describe('the guide’s settled text field', () => {
  it('keeps a read-only value focusable under the same name', () => {
    mount({ initial: 'signed off', access: 'read_only' });
    const input = screen.getByRole('textbox', { name: 'Note' });
    expect(input).toHaveProperty('readOnly', true);
    expect(input).toHaveProperty('value', 'signed off');
    expect(describedText(input)).toEqual([HINT]);
  });

  it('paints a binding it may not write as static text under the same name', () => {
    mount({ initial: 'decided elsewhere', rules: [LOCKED] });
    expect(screen.queryByRole('textbox')).toBeNull();
    const value = screen.getByRole('status', { name: 'Note' });
    expect(value.textContent).toBe('decided elsewhere');
    expect(describedText(value)).toEqual([HINT]);
  });

  it('paints a masked value as the host stand-in and says the value is withheld', () => {
    mount({ initial: 'classified', access: 'masked', maskedDisplay: { f_note: '••••' } });
    expect(screen.queryByRole('textbox')).toBeNull();
    const value = screen.getByRole('status', { name: 'Note' });
    expect(value.textContent).toContain('••••');
    expect(value.textContent).toContain('The value is withheld.');
    expect(describedText(value)).toEqual([HINT]);
  });
});
