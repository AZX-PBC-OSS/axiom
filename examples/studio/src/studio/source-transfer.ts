import type { SourceFormat } from './source.js';

/**
 * Getting the source text out of the studio: the bytes the browser copies or saves.
 *
 * Both actions hand the author the text in the editor, not the draft they last applied, because
 * that is what they are looking at. The spelling is the one the panel is reading, so a document
 * saved from the YAML editor is a YAML file.
 */

/** The extension each spelling is saved under. */
const EXTENSIONS: Readonly<Record<SourceFormat, string>> = { json: 'json', yaml: 'yaml' };

/** The media type each spelling is saved as. */
const MEDIA_TYPES: Readonly<Record<SourceFormat, string>> = {
  json: 'application/json',
  yaml: 'application/yaml',
};

/** The name a source document is saved under, taken from the identity the store validated. */
export function sourceFileName(schemaId: string, format: SourceFormat): string {
  return `${schemaId}.${EXTENSIONS[format]}`;
}

/**
 * The data URL a download hands the browser.
 *
 * A data URL has no lifetime to release, so the save is one deterministic step: no object URL to
 * revoke on a path an early return could skip.
 */
export function sourceDataHref(text: string, format: SourceFormat): string {
  return `data:${MEDIA_TYPES[format]};charset=utf-8,${encodeURIComponent(text)}`;
}

/** Hands the text to the browser's download path under `fileName`. */
export function saveSourceFile(fileName: string, href: string): void {
  const link = document.createElement('a');
  link.download = fileName;
  link.href = href;
  link.click();
}

/** Whether the browser let the text reach the clipboard. */
export async function copySourceText(text: string): Promise<boolean> {
  // `lib.dom` types this as always present; a non-secure context has no clipboard at all, which is
  // exactly the case the refusal sentence is for.
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (clipboard === undefined) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    // A refused clipboard is a permission the author can still work around by selecting the text;
    // the panel states that rather than leaving the copy action looking successful.
    return false;
  }
}
