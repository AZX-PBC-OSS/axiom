import { selectAll } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import userEvent from '@testing-library/user-event';

/**
 * Driving the source editor the way a person drives it.
 *
 * Reading goes through `EditorView.findFromDOM`, the public way to reach the view a DOM node
 * belongs to, so a test reads the document the editor holds rather than a copy the panel keeps.
 * Writing goes through the editor's own commands and a real paste event, so the panel's change
 * handling is what runs. jsdom's missing layout prototypes are installed for every suite by
 * `test/support/jsdom-layout.setup.ts`; nothing here patches the DOM.
 */

/** The contenteditable textbox the source panel mounts. */
export function sourceEditorElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>('#source-text');
  if (element === null) throw new Error('the source editor is not mounted');
  return element;
}

/** The CodeMirror view behind the mounted textbox. */
export function sourceEditorView(): EditorView {
  const view = EditorView.findFromDOM(sourceEditorElement());
  if (view === null) throw new Error('the source editor has no view');
  return view;
}

/** The text the mounted source editor holds. */
export function sourceEditorText(): string {
  return sourceEditorView().state.doc.toString();
}

/**
 * Replaces the editor's whole text, as a select-all and a paste does.
 *
 * The selection is set with the editor's own `selectAll` command rather than a synthesised
 * `Control+a`: which command that key reaches is decided by CodeMirror from `navigator.platform`
 * once, at module load, and that value belongs to the environment (jsdom 31 reports an empty
 * platform, so the key happens to bind to `selectAll`; a Mac platform binds it to
 * `cursorLineStart`). Selecting through the command depends on no environment-owned keymap, and
 * pasting with no inter-key delay keeps both steps in one turn, so a task queued in between cannot
 * collapse the DOM selection and turn the paste into an insert in front of the old document.
 */
export async function replaceSourceEditorText(text: string): Promise<void> {
  const view = sourceEditorView();
  view.focus();
  selectAll(view);
  await userEvent.setup({ delay: null }).paste(text);
}
