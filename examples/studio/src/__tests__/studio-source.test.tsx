// @vitest-environment jsdom
import { createEmptySchema, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { schemaDiagnosticRepair } from '@azx-pbc/axiom-compiler';
import { undo } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { StudioCopyContext, studioCopy } from '../copy.js';
import type { StudioCopy } from '../copy.js';
import { ALL_STUDIO_FIXTURES } from '../fixtures/index.js';
import { SourcePanel } from '../source-panel.js';
import { openDraft, useDraft } from '../studio/authoring.js';
import { buildDraft } from '../studio/publish.js';
import type { DraftSession } from '../studio/session.js';
import * as sourceDoor from '../studio/source.js';
import { readSource, sourceText } from '../studio/source.js';
import {
  replaceSourceEditorText,
  sourceEditorElement,
  sourceEditorText,
  sourceEditorView,
} from './support/source-editor.js';
import { restoreProperty } from '../../../../test/support/properties.js';

/**
 * The source door, in both directions.
 *
 * A document the compiler accepts replaces the draft in one history boundary; a document it
 * refuses leaves the draft byte for byte identical, with every reason's code, path and repair
 * painted, on the line it was read at. The byte comparison is `serializeDocument` on both sides,
 * so "unchanged" means the document the store would publish, not merely a field count.
 *
 * Presentation is asserted as what an author sees: the editor's text, the format control that
 * re-spells it, and the actions that hand it on. The editor is driven through its own commands and
 * paste events, so the panel's own change handling is what a case exercises.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A small complete document: one field, one layout placement, one complete catalogue. */
const VALID: AuthoringDocument = {
  schemaId: 'source_demo',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.f_note',
    },
  ],
  layout: [{ kind: 'field', fieldId: 'f_note' }],
  messages: { 'field.f_note': { en: 'Note' } },
};

/** The same document written as YAML, in the JSON-safe core subset the compiler reads. */
const VALID_YAML = `schemaId: source_yaml
schemaVersion: 1
exprVersion: 1
locales:
  - en
defaultLocale: en
fields:
  - fieldId: f_note
    primitive: string
    control: text
    labelKey: field.f_note
layout:
  - kind: field
    fieldId: f_note
messages:
  field.f_note:
    en: Note
`;

/** A document the closed metaschema refuses: the required members are missing. */
const INVALID = '{"schemaId":"broken"}';

/** JSON whose closing brace is on the fourth line, so a refusal has a line to name. */
const INVALID_LINES = `{
  "schemaId": "broken",
  "schemaVersion": 1,
}
`;

/** A draft whose expression does not parse, so the strict build refuses it. */
const UNBUILDABLE: AuthoringDocument = {
  ...VALID,
  rules: [
    {
      ruleId: 'r_note',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      severity: 'block',
      expr: 'present(f_note',
      messageKey: 'rule.r_note',
    },
  ],
  messages: { 'field.f_note': { en: 'Note' }, 'rule.r_note': { en: 'Note required' } },
};

/** The panel's parent: one subscription, so a reload reads the draft the store holds now. */
function Harness(props: { readonly session: DraftSession }): ReactElement {
  const state = useDraft(props.session);
  return (
    <SourcePanel
      document={state.document}
      session={props.session}
      build={buildDraft(state.document)}
    />
  );
}

/** The draft as the bytes the store holds. */
function bytes(document: AuthoringDocument): string {
  return serializeDocument(document);
}

/** The panel's own status paragraph. */
function status(): HTMLElement {
  return screen.getByRole('status');
}

/** The toolbar action named `name`, wherever the kit renders it. */
function action(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

describe('reading source', () => {
  it('re-exports the builder reader under its published name and the Studio alias', () => {
    expect(sourceDoor).toHaveProperty('readSourceDocument', sourceDoor.readSource);
  });

  it('reads the JSON spelling through the compiler and the builder', () => {
    const read = readSource(JSON.stringify(VALID), 'json');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.schemaId).toBe('source_demo');
    expect(read.document.fields[0]?.fieldId).toBe('f_note');
  });

  it('reads the YAML spelling through the compiler’s own front door', () => {
    const read = readSource(VALID_YAML, 'yaml');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.schemaId).toBe('source_yaml');
    expect(read.document.defaultLocale).toBe('en');
  });

  it('states the compiler’s own repair for the code it refused', () => {
    const read = readSource(INVALID, 'json');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems[0]?.path).toBe('$');
    expect(read.problems[0]?.code).toBe('SCHEMA_INVALID');
    // The repair is the compiler's row, so this panel and `axiom-cli check` cannot disagree.
    expect(read.problems[0]?.repair).toBe(schemaDiagnosticRepair('SCHEMA_INVALID').repair);
  });

  it('anchors a refusal to the line the text was read at', () => {
    const read = readSource(INVALID_LINES, 'json');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems[0]?.line).toBe(4);
  });

  it('anchors a YAML refusal to its own line', () => {
    const read = readSource('schemaId: source_yaml\nschemaId: source_duplicate\n', 'yaml');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems[0]?.code).toBe('YAML_INGEST_ERROR');
    expect(read.problems[0]?.line).toBe(2);
  });

  it('admits a draft whose declared locale has no text yet, in both spellings', () => {
    // The state the visual Languages panel leaves behind: the locale is declared and the
    // catalogue is complete in the language the author started in. The strict build refuses it,
    // so a door that refused it could never switch format or apply an edit to that draft.
    const incomplete: AuthoringDocument = { ...VALID, locales: ['en', 'es'] };
    for (const format of ['json', 'yaml'] as const) {
      const read = readSource(sourceText(incomplete, format), format);
      expect(read.ok, `as ${format}`).toBe(true);
      if (!read.ok) continue;
      expect(bytes(read.document)).toBe(bytes(incomplete));
    }
  });

  it('still refuses another shape defect beside an empty field list', () => {
    const blank = createEmptySchema({ schemaId: 'untitled_form', defaultLocale: 'en' });
    const text = sourceText(blank, 'json').replace('"schemaVersion": 1', '"schemaVersion": 0');
    const read = readSource(text, 'json');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems.map((problem) => problem.path)).toEqual(
      expect.arrayContaining(['$.schemaVersion', '$.fields']),
    );
  });

  it('still refuses an unresolved title message on a blank draft', () => {
    const blank = {
      ...createEmptySchema({ schemaId: 'untitled_form', defaultLocale: 'en' }),
      titleKey: 'form.title',
    };
    const read = readSource(sourceText(blank, 'json'), 'json');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems.map((problem) => [problem.code, problem.path])).toContainEqual([
      'UNRESOLVED_MESSAGE_KEY',
      '$.titleKey',
    ]);
  });

  it('still refuses a locale contract defect that is not a missing translation', () => {
    // The completeness note is not every `MESSAGE_LOCALE`: an entry filed under a locale the
    // document does not declare is a contract defect, and the classifier keeps that half
    // refusing even though the builder's reader admits the shape.
    const misdeclared: AuthoringDocument = {
      ...VALID,
      locales: ['en', 'es'],
      messages: { 'field.f_note': { en: 'Note', es: 'Nota', fr: 'Note' } },
    };
    const read = readSource(sourceText(misdeclared, 'json'), 'json');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems.map((problem) => problem.code)).toEqual(['MESSAGE_LOCALE']);
    expect(read.problems[0]?.path).toBe('$.messages["field.f_note"].fr');
  });

  it('states the reader refusal when the walk’s findings were all translator work', () => {
    // A tag in the wrong case is not a sentence waiting for a translator, and the walk reports
    // the gap beside it: the refusal must name the tag, not the sentence.
    const misTagged: AuthoringDocument = {
      ...VALID,
      locales: ['en', 'ES'],
      messages: { 'field.f_note': { en: 'Note' } },
    };
    const read = readSource(sourceText(misTagged, 'json'), 'json');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems).toHaveLength(1);
    expect(read.problems[0]?.path).toBe('$.locales[1]');
    expect(read.problems[0]?.detail).toContain('canonical');
  });
});

describe('presenting source', () => {
  it('pretty-prints JSON in canonical order with a closing newline, and identity keeps canonical bytes', () => {
    const shown = sourceText(VALID, 'json');
    expect(shown).toBe(`${JSON.stringify(JSON.parse(bytes(VALID)), null, 2)}\n`);
    expect(shown).not.toBe(bytes(VALID));
    expect(shown.split('\n').length).toBeGreaterThan(8);
    expect(JSON.parse(shown)).toEqual(JSON.parse(bytes(VALID)));
  });

  it('writes YAML the compiler reads back into the identical document', () => {
    for (const fixture of ALL_STUDIO_FIXTURES) {
      for (const format of ['json', 'yaml'] as const) {
        const text = sourceText(fixture.document, format);
        const read = readSource(text, format);
        expect(read.ok, `${fixture.id} as ${format}`).toBe(true);
        if (!read.ok) continue;
        expect(bytes(read.document), `${fixture.id} as ${format}`).toBe(bytes(fixture.document));
      }
    }
  });

  it('quotes the YAML scalars a reader would otherwise retype', () => {
    // A message that reads `null` or `~` is text about a form, not YAML's empty value: the
    // emitter has to quote it, and the compiler has to read the quoted scalar back as the same
    // string. A round trip over prose alone would not say so.
    const tricky: AuthoringDocument = {
      ...VALID,
      schemaId: 'source_tricky',
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
        { fieldId: 'f_tilde', primitive: 'string', control: 'text', labelKey: 'field.f_tilde' },
      ],
      layout: [
        { kind: 'field', fieldId: 'f_note' },
        { kind: 'field', fieldId: 'f_tilde' },
      ],
      messages: {
        'field.f_note': { en: 'null' },
        'field.f_tilde': { en: '~' },
      },
    };
    const yaml = sourceText(tricky, 'yaml');
    expect(yaml).toContain('"null"');
    const read = readSource(yaml, 'yaml');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(bytes(read.document)).toBe(bytes(tricky));
  });
});

describe('the source panel', () => {
  it('opens on pretty-printed JSON with line numbers beside the text', () => {
    const session = openDraft(VALID);
    const { container } = render(<Harness session={session} />);
    expect(sourceEditorText()).toBe(sourceText(VALID, 'json'));
    expect(sourceEditorText().split('\n').length).toBeGreaterThan(1);
    // The gutter CodeMirror draws is one column of numbers for the same lines.
    const numbers = container.querySelectorAll('.cm-lineNumbers .cm-gutterElement');
    expect(numbers.length).toBeGreaterThan(1);
    expect([...numbers].map((element) => element.textContent)).toContain('2');
    expect(screen.getByRole('textbox', { name: 'Form text' })).toBe(sourceEditorElement());
  });

  it('speaks the editor’s own words in the page’s locale, and swaps them with it', async () => {
    const session = openDraft(VALID);
    const es = studioCopy('es');
    const fr = studioCopy('fr');
    const panel = (copy: StudioCopy): ReactElement => (
      <StudioCopyContext.Provider value={copy}>
        <Harness session={session} />
      </StudioCopyContext.Provider>
    );
    const { rerender } = render(panel(es));
    // The fold gutter is the library control that carries a visible name; an editor that kept the
    // library's English here would be the one surface the page's locale never reaches. CodeMirror
    // parses and decorates the gutter on its own update cycle, so the first control is awaited
    // rather than read synchronously; under loaded workers that commit can land a tick late.
    const [fold] = await screen.findAllByTitle(es.source.chrome.foldLine);
    if (fold === undefined) throw new Error('the editor draws no fold control');

    // Folding a block exercises the other words the same catalogue supplies: the control that now
    // unfolds, and the placeholder the folded range collapses to. Because the folded block is
    // still folded after the switch below, the second half also proves the locale change
    // reconfigures the live view rather than recreating it.
    fireEvent.click(fold);
    // CodeMirror applies the fold on its own update cycle, so the placeholder is awaited rather
    // than read synchronously; under loaded workers the click's commit lands after the tick.
    const placeholder = await waitFor(() => {
      const element = document.querySelector('.cm-foldPlaceholder');
      expect(element).not.toBeNull();
      return element;
    });
    expect(placeholder?.getAttribute('aria-label')).toBe(es.source.chrome.foldedCode);
    expect(placeholder?.getAttribute('title')).toBe(es.source.chrome.unfold);

    rerender(panel(fr));
    expect((await screen.findAllByTitle(fr.source.chrome.unfoldLine)).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(document.querySelector('.cm-foldPlaceholder')?.getAttribute('title')).toBe(
        fr.source.chrome.unfold,
      );
    });
    expect(screen.queryAllByTitle(es.source.chrome.foldLine)).toHaveLength(0);
    expect(screen.queryAllByTitle(es.source.chrome.unfoldLine)).toHaveLength(0);

    rerender(panel(es));
    expect((await screen.findAllByTitle(es.source.chrome.unfoldLine)).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(document.querySelector('.cm-foldPlaceholder')?.getAttribute('title')).toBe(
        es.source.chrome.unfold,
      );
    });
    expect(screen.queryAllByTitle(fr.source.chrome.unfoldLine)).toHaveLength(0);
  });

  it('restores the JSON grammar after a round trip through YAML', () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    const grammar = (): string => syntaxTree(sourceEditorView().state).topNode.name;
    const control = screen.getByLabelText('Read the text as');
    expect(grammar()).toBe('JsonText');

    fireEvent.change(control, { target: { value: 'yaml' } });
    expect(grammar()).toBe('Stream');
    fireEvent.change(control, { target: { value: 'json' } });

    expect(grammar()).toBe('JsonText');
  });

  it('re-spells the editor when the format control changes, and applies in the format being read', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'yaml' } });

    expect(sourceEditorText()).toBe(sourceText(VALID, 'yaml'));
    expect(sourceEditorText()).toContain('schemaId: source_demo');

    const edited = sourceText(VALID, 'yaml').replace('en: Note', 'en: Note for the reviewer');
    await replaceSourceEditorText(edited);
    fireEvent.click(action('Apply changes'));

    expect(session.getState().document.messages?.['field.f_note']?.['en']).toBe(
      'Note for the reviewer',
    );
    // The draft stays in the spelling being read rather than snapping back to canonical JSON.
    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'yaml'));
    expect(sourceEditorText()).toContain('en: Note for the reviewer');
    expect(status().getAttribute('data-source-status')).toBe('applied');
  });

  it('keeps a language added elsewhere editable in both spellings', async () => {
    const session = openDraft(VALID);
    const { container } = render(<Harness session={session} />);
    // The visual language control declares a second locale and files no text under it yet.
    act(() => {
      session.dispatch({ kind: 'setLocales', locales: ['en', 'es'], defaultLocale: 'en' });
    });
    expect(session.getState().document.locales).toEqual(['en', 'es']);
    // The draft is genuinely incomplete, so the strict build refuses it; the refusal is
    // translation work rather than a form problem, so no notice paints it beside the text.
    expect(buildDraft(session.getState().document).ok).toBe(false);
    expect(container.querySelector('[data-source-build-problems]')).toBeNull();

    // The format control re-spells the text instead of leaving JSON under a YAML selector.
    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'yaml' } });
    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'yaml'));

    // An unrelated edit applies, and the declaration the author made elsewhere survives it.
    await replaceSourceEditorText(sourceEditorText().replace('en: Note', 'en: Renamed in YAML'));
    fireEvent.click(action('Apply changes'));
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Renamed in YAML');
    expect(session.getState().document.locales).toEqual(['en', 'es']);
    expect(status().getAttribute('data-source-status')).toBe('applied');

    // And back to JSON, which reads the YAML the editor holds rather than what was applied.
    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'json' } });
    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'json'));
    await replaceSourceEditorText(sourceEditorText().replace('Renamed in YAML', 'Renamed in JSON'));
    fireEvent.click(action('Apply changes'));
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Renamed in JSON');
    expect(session.getState().document.locales).toEqual(['en', 'es']);
  });

  it('keeps the blank draft editable in both source spellings', async () => {
    const session = openDraft(
      createEmptySchema({ schemaId: 'untitled_form', defaultLocale: 'en' }),
    );
    render(<Harness session={session} />);
    const control = screen.getByLabelText('Read the text as');

    fireEvent.change(control, { target: { value: 'yaml' } });
    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'yaml'));
    fireEvent.click(action('Apply changes'));
    expect(status().getAttribute('data-source-status')).toBe('applied');

    fireEvent.change(control, { target: { value: 'json' } });
    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'json'));
    fireEvent.click(action('Apply changes'));
    expect(status().getAttribute('data-source-status')).toBe('applied');
    expect(session.getState().document.fields).toEqual([]);
  });

  it('converts valid unapplied YAML back to JSON without applying it', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    const control = screen.getByLabelText('Read the text as');
    fireEvent.change(control, { target: { value: 'yaml' } });
    await replaceSourceEditorText(sourceText(VALID, 'yaml').replace('en: Note', 'en: Edited note'));
    fireEvent.change(control, { target: { value: 'json' } });

    expect(sourceEditorText()).toContain('"en": "Edited note"');
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Note');
    expect(status().getAttribute('data-source-status')).toBe('edited');
  });

  it('preserves unreadable text when only the format control changes', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    await replaceSourceEditorText(INVALID_LINES);

    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'yaml' } });

    expect(sourceEditorText()).toBe(INVALID_LINES);
    expect(status().getAttribute('data-source-status')).toBe('edited');
  });

  it('re-spells messy valid text on Format, and refuses text it cannot read without changing it', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);

    await replaceSourceEditorText(JSON.stringify(VALID));
    fireEvent.click(action('Format'));
    expect(sourceEditorText()).toBe(sourceText(VALID, 'json'));

    await replaceSourceEditorText(INVALID_LINES);
    const before = sourceEditorText();
    fireEvent.click(action('Format'));
    expect(sourceEditorText()).toBe(before);
    const problems = document.querySelector('[data-source-problems]')?.textContent ?? '';
    // The repair is the compiler's own row and the line is the one the text was read at.
    expect(problems).toContain('Correct the JSON text');
    expect(problems).toContain('Line 4');
  });

  it('copies the editor’s text and says whether the clipboard took it', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      const session = openDraft(VALID);
      render(<Harness session={session} />);
      const edited = sourceText(VALID, 'json').replace('"Note"', '"Copied note"');
      await replaceSourceEditorText(edited);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      fireEvent.click(action('Copy'));
      await waitFor(() => {
        expect(status().getAttribute('data-source-status')).toBe('copied');
      });
      expect(writeText).toHaveBeenCalledWith(edited);
      expect(status().textContent).toContain('clipboard');

      writeText.mockRejectedValue(new Error('the document is not focused'));
      fireEvent.click(action('Copy'));
      await waitFor(() => {
        expect(status().getAttribute('data-source-status')).toBe('copyRefused');
      });
    } finally {
      restoreProperty(navigator, 'clipboard', clipboard);
    }
  });

  it('keeps a newer refusal when an earlier clipboard write settles', async () => {
    let resolveCopy: (() => void) | undefined;
    const pendingCopy = new Promise<void>((resolve) => {
      resolveCopy = resolve;
    });
    const writeText = vi.fn<(text: string) => Promise<void>>().mockReturnValue(pendingCopy);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    try {
      const session = openDraft(VALID);
      render(<Harness session={session} />);
      fireEvent.click(action('Copy'));

      await replaceSourceEditorText(INVALID_LINES);
      fireEvent.click(action('Apply changes'));
      expect(screen.getByRole('alert').textContent).toContain('Nothing was applied.');

      await act(async () => {
        resolveCopy?.();
        await pendingCopy;
      });

      expect(screen.getByRole('alert').textContent).toContain('Nothing was applied.');
      expect(status().getAttribute('data-source-status')).toBe('refused');
    } finally {
      restoreProperty(navigator, 'clipboard', clipboard);
    }
  });

  it('downloads the editor’s text under the draft identity and the active spelling', async () => {
    const anchors: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ): void {
      anchors.push(this);
    });
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    const edited = sourceText(VALID, 'json').replace('"Note"', '"Downloaded note"');
    await replaceSourceEditorText(edited);
    fireEvent.click(action('Download'));

    const anchor = anchors[0];
    expect(anchor?.download).toBe('source_demo.json');
    expect(decodeURIComponent(anchor?.href.split(',')[1] ?? '')).toBe(edited);
    expect(status().getAttribute('data-source-status')).toBe('downloaded');
    expect(status().textContent).toContain('source_demo.json');

    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'yaml' } });
    const yaml = sourceEditorText();
    fireEvent.click(action('Download'));
    const yamlAnchor = anchors[1];
    expect(yamlAnchor?.download).toBe('source_demo.yaml');
    expect(yamlAnchor?.href.startsWith('data:application/yaml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(yamlAnchor?.href.split(',')[1] ?? '')).toBe(yaml);
  });

  it('puts the caret on the line a refusal names', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    await replaceSourceEditorText(INVALID_LINES);
    fireEvent.click(action('Apply changes'));

    const jump = within(screen.getByRole('alert')).getByRole('button', { name: /^Go to line/u });
    fireEvent.click(jump);

    const view = sourceEditorView();
    const line = view.state.doc.line(4);
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe(
      line.text,
    );
    expect(document.activeElement).toBe(sourceEditorElement());
  });

  it('states a refusal once, in the alert, and clears it when the author edits', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    await replaceSourceEditorText(INVALID_LINES);
    fireEvent.click(action('Apply changes'));

    const alert = screen.getByRole('alert');
    const sentence = 'Nothing was applied.';
    expect(alert.textContent?.split(sentence).length).toBe(2);
    expect(status().getAttribute('data-source-status')).toBe('refused');
    expect(status().textContent).toBe('');

    await replaceSourceEditorText(INVALID_LINES.replace('broken', 'still_broken'));
    expect(document.querySelector('[data-source-problems]')).toBeNull();
    expect(status().getAttribute('data-source-status')).toBe('edited');
  });

  it('leaves the draft byte-identical when the text is refused, and types no history', async () => {
    const session = openDraft(VALID);
    const before = bytes(session.getState().document);
    render(<Harness session={session} />);

    await replaceSourceEditorText(INVALID);
    expect(bytes(session.getState().document)).toBe(before);
    expect(session.canUndo()).toBe(false);

    fireEvent.click(action('Apply changes'));
    expect(bytes(session.getState().document)).toBe(before);
    expect(session.canUndo()).toBe(false);
    expect(document.querySelector('[data-source-problems]')?.textContent).toContain(
      'SCHEMA_INVALID',
    );
  });

  it('replaces the draft in one undo boundary when the text is valid', async () => {
    const session = openDraft(VALID);
    session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    const before = bytes(session.getState().document);
    render(<Harness session={session} />);

    const replaced = { ...VALID, schemaId: 'replaced', schemaVersion: 2 };
    await replaceSourceEditorText(sourceText(replaced, 'json'));
    fireEvent.click(action('Apply changes'));

    expect(session.getState().document.schemaId).toBe('replaced');
    expect(session.undo()).toMatchObject({ ok: true });
    expect(bytes(session.getState().document)).toBe(before);
  });

  it('refuses a document older than the edition the host published, without opening it', async () => {
    const session = openDraft(
      { ...VALID, schemaVersion: 2 },
      { published: { schemaVersion: 2, fields: ['f_note'] } },
    );
    session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 });
    const before = bytes(session.getState().document);

    render(<Harness session={session} />);
    await replaceSourceEditorText(sourceText(VALID, 'json'));
    fireEvent.click(action('Apply changes'));

    expect(bytes(session.getState().document)).toBe(before);
    expect(screen.getByRole('alert').textContent).toContain('STALE_EDITION');
    expect(screen.getByRole('alert').textContent).toContain('$.schemaVersion');
  });

  it('follows a visual edit while the clean buffer is in YAML', () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'yaml' } });

    act(() => {
      session.dispatch({ kind: 'setDocumentTitle', text: 'Renamed' });
    });

    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'yaml'));
    expect(sourceEditorText()).toContain('Renamed');
    expect(status().getAttribute('data-source-status')).toBe('idle');
  });

  it('reloads the editor from the draft after a visual edit', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    await replaceSourceEditorText('stale');

    act(() => {
      session.dispatch({ kind: 'setDocumentTitle', text: 'Renamed' });
    });
    expect(sourceEditorText()).toBe('stale');
    fireEvent.click(action('Discard my edits'));

    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'json'));
  });

  it('keeps the applied status while the format re-spells the draft it applied', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    await replaceSourceEditorText(
      sourceText(VALID, 'json').replace('"en": "Note"', '"en": "Applied note"'),
    );
    fireEvent.click(action('Apply changes'));
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Applied note');
    expect(status().getAttribute('data-source-status')).toBe('applied');

    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'yaml' } });

    // The switch re-spells what was just applied rather than turning it into unsaved work.
    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'yaml'));
    expect(status().getAttribute('data-source-status')).toBe('applied');
  });

  it('reloads the draft in the spelling the editor is reading', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    fireEvent.change(screen.getByLabelText('Read the text as'), { target: { value: 'yaml' } });
    await replaceSourceEditorText('not: the draft\n');
    fireEvent.click(action('Discard my edits'));

    // The reload writes the draft as the active format spells it, from the one clean
    // serialization the panel already holds rather than a second pass over the document.
    expect(sourceEditorText()).toBe(sourceText(session.getState().document, 'yaml'));
  });

  it('applies an unfinished expression and states the strict build’s verdict', async () => {
    const session = openDraft(VALID);
    const { container } = render(<Harness session={session} />);
    await replaceSourceEditorText(sourceText(UNBUILDABLE, 'json'));

    fireEvent.click(action('Apply changes'));

    expect(session.getState().document.rules?.[0]?.expr).toBe('present(f_note');
    expect(status().getAttribute('data-source-status')).toBe('applied');
    expect(container.querySelector('[data-source-build-problems]')?.textContent).toContain(
      '1 problem',
    );
  });

  it('states the strict build’s verdict beside a draft that does not build', () => {
    const session = openDraft(UNBUILDABLE);
    const { container } = render(<Harness session={session} />);
    const notice = container.querySelector('[data-source-build-problems]');
    expect(notice?.textContent).toContain('does not build yet');
    expect(notice?.textContent).toContain('1 problem');
  });

  it('keeps a draft that builds free of a build notice', () => {
    const session = openDraft(VALID);
    const { container } = render(<Harness session={session} />);
    expect(container.querySelector('[data-source-build-problems]')).toBeNull();
  });

  it('replaces the whole document when the pasted text is empty', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    expect(sourceEditorText()).not.toBe('');

    await replaceSourceEditorText('');

    expect(sourceEditorText()).toBe('');
    expect(document.activeElement).toBe(sourceEditorElement());
    expect(status().getAttribute('data-source-status')).toBe('edited');
  });

  it('undoes a full-document paste back to the clean buffer', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    const original = sourceEditorText();
    await replaceSourceEditorText(INVALID);
    expect(status().getAttribute('data-source-status')).toBe('edited');

    act(() => {
      expect(undo(sourceEditorView())).toBe(true);
    });

    expect(sourceEditorText()).toBe(original);
    expect(status().getAttribute('data-source-status')).toBe('idle');
  });

  it('destroys the editor and removes its DOM when the panel unmounts', () => {
    const session = openDraft(VALID);
    const rendered = render(<Harness session={session} />);
    const view = sourceEditorView();
    const destroy = vi.spyOn(view, 'destroy');
    const editorDom = view.dom;
    expect(editorDom.isConnected).toBe(true);
    rendered.unmount();
    expect(destroy).toHaveBeenCalledOnce();
    expect(editorDom.isConnected).toBe(false);
    expect(rendered.container.querySelector('.cm-editor')).toBeNull();
  });

  it('measures a mounted source editor without errors before any text replacement runs', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const session = openDraft(VALID);
    render(<Harness session={session} />);

    await new Promise<void>((resolve) => {
      globalThis.requestAnimationFrame(() => {
        globalThis.requestAnimationFrame(() => resolve());
      });
    });

    expect(errors).not.toHaveBeenCalled();
  });

  it('replaces the whole editor document without concatenating stale text when selection shifts in a queued task', async () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    const replacement = JSON.stringify({ ...VALID, schemaId: 'atomic_replace' });
    const timers: ReturnType<typeof globalThis.setTimeout>[] = [];

    // The former keyboard path yielded through several macrotasks before pasting. This chain
    // collapses the DOM selection in that window, as a deferred focus or observer callback does;
    // an atomic replacement completes before the chain can run.
    try {
      timers.push(
        globalThis.setTimeout(() => {
          timers.push(
            globalThis.setTimeout(() => {
              timers.push(
                globalThis.setTimeout(() => {
                  globalThis.getSelection()?.collapse(sourceEditorElement(), 0);
                }, 0),
              );
            }, 0),
          );
        }, 0),
      );

      await replaceSourceEditorText(replacement);
    } finally {
      for (const timer of timers) globalThis.clearTimeout(timer);
    }

    expect(sourceEditorText()).toBe(replacement);
    expect(JSON.parse(sourceEditorText())).toMatchObject({ schemaId: 'atomic_replace' });
    expect(status().getAttribute('data-source-status')).toBe('edited');
  });
});
