import { EditorView } from '@codemirror/view';
import userEvent from '@testing-library/user-event';

/**
 * Driving the source editor the way a person drives it.
 *
 * jsdom implements no layout, and CodeMirror measures the text it draws: without a range's
 * rectangles a mounted editor throws while measuring on the first input. The stubs below answer
 * with empty geometry, which is all jsdom can honestly say; every real measurement belongs to the
 * browser lane.
 *
 * Reading goes through `EditorView.findFromDOM`, the public way to reach the view a DOM node
 * belongs to, so a test reads the document the editor holds rather than a copy the panel keeps.
 * Writing goes through real keyboard events, so the panel's own change handling is what runs.
 */

let layoutInstalled = false;

function installLayout(): void {
  if (layoutInstalled) return;
  layoutInstalled = true;
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: (): null => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => undefined;
  }
}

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

/** Replaces the editor's whole text, as a select-all and a paste does. */
export async function replaceSourceEditorText(text: string): Promise<void> {
  installLayout();
  const element = sourceEditorElement();
  element.focus();
  const user = userEvent.setup();
  await user.keyboard('{Control>}a{/Control}');
  await user.paste(text);
}
