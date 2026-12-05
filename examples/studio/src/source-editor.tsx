import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import {
  bracketMatching,
  codeFolding,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  syntaxHighlighting,
} from '@codemirror/language';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { ReactElement, Ref } from 'react';
import { useEffect, useImperativeHandle, useRef } from 'react';
import type { StudioCopy } from './copy.js';
import type { SourceFormat } from './studio/source.js';

/**
 * The source text editor: CodeMirror 6 over the two authoring spellings.
 *
 * The editor owns its document while it is mounted, as a text input owns its value. The panel
 * reads the current text through `text()` and replaces it through `setText()`, so an action
 * always reads the bytes the author can see rather than the last render's copy of them: a paste
 * and a click can arrive in one task, and the paste is the one that counts.
 *
 * Everything the surface looks like is a token: the theme and the highlight style name `--ax-*`
 * colours only, so the light and dark schemes the shared stylesheet already defines reach the
 * code without a second palette. Tab is not bound to indentation, so a keyboard author leaves the
 * editor the way they leave every other control.
 *
 * The library's own words are translated. Its gutter titles, fold placeholder and folding or
 * deletion announcements are tooltips, accessible names and screen-reader speech, so an English
 * editor inside a Spanish page would be half a translation; the chrome catalogue in `copy.ts`
 * supplies them and a compartment swaps them when the page's locale does.
 */

/** What the panel reaches into the editor for. */
export interface SourceEditorHandle {
  /** The text the author sees now. */
  text(): string;
  /** Replace the whole document, as an applied or reloaded draft does. */
  setText(text: string): void;
  /** Select and reveal a one-based line, for a refusal that names one. */
  jumpToLine(line: number): void;
}

export interface SourceEditorProps {
  readonly ref?: Ref<SourceEditorHandle> | undefined;
  /** The id the field, the page and a browser journey reach the textbox by. */
  readonly id: string;
  /** The id of the label that names the textbox; contenteditable is not a labelable element. */
  readonly labelledBy: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
  readonly format: SourceFormat;
  readonly initialText: string;
  /** The editor library's own words, in the page's locale. */
  readonly chrome: StudioCopy['source']['chrome'];
  readonly onChange: (text: string) => void;
}

/** The content attributes re-derived when the field's relationships change. */
const CONTENT_ATTRIBUTES = new Compartment();

/** The language extension swapped when the author changes the format. */
const LANGUAGE = new Compartment();

/** The library's words, swapped when the page changes locale. */
const PHRASES = new Compartment();

/**
 * The chrome catalogue as the library reads it.
 *
 * `EditorState.phrase` takes the library's own English text as its key and returns the first
 * registered map that carries it, so the left-hand sides are the library's wording at these
 * versions and the right-hand sides are ours. The keys are the phrases the enabled extensions
 * emit (folding's gutter titles, the placeholder, the range announcement and the announcement a
 * deleted selection makes), because a guess at an unemitted phrase would be a translation nothing
 * reads.
 */
function phrasesExtension(chrome: StudioCopy['source']['chrome']): Extension {
  const phrases: Record<string, string> = {
    'Fold line': chrome.foldLine,
    'Unfold line': chrome.unfoldLine,
    'folded code': chrome.foldedCode,
    unfold: chrome.unfold,
    'Folded lines': chrome.foldedLines,
    'Unfolded lines': chrome.unfoldedLines,
    to: chrome.to,
    'Selection deleted': chrome.selectionDeleted,
  };
  return EditorState.phrases.of(phrases);
}

/** JSON and YAML share one palette: keys, text, literals and the punctuation between them. */
const HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: 'var(--ax-accent)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--ax-ok)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--ax-info)' },
  { tag: tags.keyword, color: 'var(--ax-accent)' },
  { tag: [tags.comment, tags.meta], color: 'var(--ax-fg-muted)', fontStyle: 'italic' },
  { tag: [tags.punctuation, tags.bracket, tags.separator], color: 'var(--ax-fg-muted)' },
  { tag: tags.invalid, color: 'var(--ax-danger)' },
]);

/**
 * The editor's own look, named in the shared contract's tokens rather than in colours.
 *
 * The frame, its border and its corner belong to the page (`studio.css`); this covers what
 * CodeMirror draws inside it.
 */
const THEME = EditorView.theme({
  '&': {
    color: 'var(--ax-fg)',
    backgroundColor: 'var(--ax-surface)',
    fontFamily: 'var(--ax-font-mono)',
    fontSize: 'var(--ax-text-sm)',
    // A fixed height keeps a long document scrolling inside the frame instead of stretching the
    // page the panels share.
    height: '22rem',
  },
  '&.cm-focused': {
    outline: 'var(--ax-focus-ring-width) solid var(--ax-focus-ring)',
    // The ring sits inside the frame the page draws around the editor.
    outlineOffset: 'calc(var(--ax-focus-ring-width) * -1)',
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.6',
    overflow: 'auto',
  },
  '.cm-content': {
    paddingBlock: 'var(--ax-space-2)',
    caretColor: 'var(--ax-accent)',
  },
  '.cm-line': { paddingInline: 'var(--ax-space-3)' },
  '.cm-gutters': {
    paddingBlock: 'var(--ax-space-2)',
    color: 'var(--ax-fg-subtle)',
    backgroundColor: 'var(--ax-surface-3)',
    border: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': { paddingInline: 'var(--ax-space-2)', minWidth: '3rem' },
  '.cm-foldGutter .cm-gutterElement': { color: 'var(--ax-fg-subtle)', cursor: 'pointer' },
  '.cm-activeLine': { backgroundColor: 'var(--ax-surface-2)' },
  '.cm-activeLineGutter': {
    color: 'var(--ax-fg-muted)',
    backgroundColor: 'var(--ax-surface-2)',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--ax-accent-soft)',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ax-accent)' },
  '.cm-matchingBracket': {
    color: 'var(--ax-fg)',
    backgroundColor: 'var(--ax-accent-soft)',
    outline: '1px solid var(--ax-accent)',
  },
  '.cm-nonmatchingBracket': { color: 'var(--ax-danger)' },
  '.cm-foldPlaceholder': {
    color: 'var(--ax-fg-muted)',
    backgroundColor: 'var(--ax-surface-3)',
    border: '1px solid var(--ax-border)',
  },
});

/** The language an author is writing in. */
function languageOf(format: SourceFormat): Extension {
  return format === 'yaml' ? yaml() : json();
}

/** The textbox attributes the field's label and description state. */
function contentAttributesOf(props: {
  readonly id: string;
  readonly labelledBy: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
}): Record<string, string> {
  return {
    id: props.id,
    'aria-labelledby': props.labelledBy,
    ...(props.describedBy === undefined ? {} : { 'aria-describedby': props.describedBy }),
    ...(props.invalid ? { 'aria-invalid': 'true' } : {}),
  };
}

/** Everything every editor shares; language, phrases and content attributes stay per view. */
const EXTENSIONS: readonly Extension[] = [
  lineNumbers(),
  codeFolding(),
  foldGutter(),
  bracketMatching(),
  history(),
  drawSelection(),
  highlightActiveLine(),
  highlightActiveLineGutter(),
  syntaxHighlighting(HIGHLIGHT),
  keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap]),
  THEME,
];

export function SourceEditor(props: SourceEditorProps): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const report = useRef(props.onChange);
  // The first render's values, read once when the view is created.
  const initial = useRef({
    text: props.initialText,
    format: props.format,
    attributes: contentAttributesOf(props),
    chrome: props.chrome,
  });
  // A return to the opening value is still a transition after another value has been active.
  const configured = useRef({ format: props.format, chrome: props.chrome });
  const { id, labelledBy, describedBy, invalid, format, chrome } = props;

  // The handle is only reachable while the panel is mounted, so a missing view is a caller that
  // reached in after unmount, not a state to paper over with a silent no-op.
  const mounted = (): EditorView => {
    const instance = view.current;
    if (instance === null) throw new Error('the source editor is not mounted');
    return instance;
  };

  useEffect(() => {
    report.current = props.onChange;
  }, [props.onChange]);

  useEffect(() => {
    const parent = host.current;
    if (parent === null) return undefined;
    // A keystroke, a paste and a composition each arrive as a transaction carrying the event
    // that caused it; a document the panel replaces carries none, so it is not reported back.
    const listener = EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      const typed = update.transactions.some(
        (transaction) => transaction.annotation(Transaction.userEvent) !== undefined,
      );
      if (typed) report.current(update.state.doc.toString());
    });
    const instance = new EditorView({
      state: EditorState.create({
        doc: initial.current.text,
        extensions: [
          ...EXTENSIONS,
          listener,
          LANGUAGE.of(languageOf(initial.current.format)),
          PHRASES.of(phrasesExtension(initial.current.chrome)),
          CONTENT_ATTRIBUTES.of(EditorView.contentAttributes.of(initial.current.attributes)),
        ],
      }),
      parent,
    });
    view.current = instance;
    return () => {
      view.current = null;
      instance.destroy();
    };
  }, []);

  useEffect(() => {
    if (format === configured.current.format) return;
    view.current?.dispatch({ effects: LANGUAGE.reconfigure(languageOf(format)) });
    configured.current.format = format;
  }, [format]);

  useEffect(() => {
    if (chrome === configured.current.chrome) return;
    view.current?.dispatch({ effects: PHRASES.reconfigure(phrasesExtension(chrome)) });
    configured.current.chrome = chrome;
  }, [chrome]);

  useEffect(() => {
    view.current?.dispatch({
      effects: CONTENT_ATTRIBUTES.reconfigure(
        EditorView.contentAttributes.of(
          contentAttributesOf({ id, labelledBy, describedBy, invalid }),
        ),
      ),
    });
  }, [id, labelledBy, describedBy, invalid]);

  useImperativeHandle(
    props.ref,
    () => ({
      text: () => mounted().state.doc.toString(),
      setText: (next) => {
        const instance = mounted();
        if (instance.state.doc.toString() === next) return;
        instance.dispatch({ changes: { from: 0, to: instance.state.doc.length, insert: next } });
      },
      jumpToLine: (line) => {
        const instance = mounted();
        const target = instance.state.doc.line(
          Math.min(Math.max(line, 1), instance.state.doc.lines),
        );
        instance.dispatch({
          selection: { anchor: target.from, head: target.to },
          effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
        });
        instance.focus();
      },
    }),
    [],
  );

  return <div className="ax-code-editor" ref={host} />;
}
