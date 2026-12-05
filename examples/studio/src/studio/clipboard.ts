/**
 * Putting text on the author's clipboard.
 *
 * A browser exposes the clipboard only in a secure context and refuses the write when the page is
 * not focused, so a refused copy is an ordinary answer rather than a failure: the caller states
 * that the text was not copied and leaves the author a way to select it themselves.
 */
export async function copyText(text: string): Promise<boolean> {
  // `lib.dom` types this as always present; a non-secure context has no clipboard at all.
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (clipboard === undefined) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
