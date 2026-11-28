import { isRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledMessage } from '@azx-pbc/axiom-runtime';
import { compileMessage } from '../messages/compile.js';
import { catalogueLocation } from '../schema/catalogue.js';
import type { Compilation } from './compilation.js';

/**
 * Whether a catalogue entry is already the compiled form.
 *
 * A document is valid in either state, so compiling a compiled artifact must carry its
 * message ASTs through unchanged; this is the narrowing that tells the two states apart
 * without re-parsing text the runtime would never read.
 */
function isCompiledMessage(value: unknown): value is CompiledMessage {
  if (!isRecord(value)) return false;
  return typeof value['source'] === 'string' && Array.isArray(value['nodes']);
}

/**
 * Compiles the messages catalogue, returning the entries and the arguments each one takes.
 * An authored entry is compiled; an already-compiled entry travels unchanged, so re-compiling
 * an artifact is a no-op rather than a catalogue deletion.
 */
export function compileMessages(compilation: Compilation, document: Record<string, unknown>): void {
  const catalogue = document['messages'];
  if (!isRecord(catalogue)) return;
  for (const [key, locales] of Object.entries(catalogue)) {
    if (!isRecord(locales)) continue;
    for (const [locale, entry] of Object.entries(locales)) {
      const existing = Object.hasOwn(compilation.messages, key)
        ? compilation.messages[key]
        : undefined;
      const entryFor = existing ?? {};
      if (isCompiledMessage(entry)) {
        entryFor[locale] = entry;
        compilation.messages[key] = entryFor;
        continue;
      }
      if (typeof entry !== 'string') continue;
      // The entry's own location, rendered the way every other diagnostic renders a member: a
      // key such as `option.a` is one member, not two, so it is quoted rather than dotted. The
      // message-internal location (a token path) follows as the relative steps it is.
      const at = catalogueLocation(document, key, locale);
      const compiled = compileMessage(entry, locale, Object.keys(locales));
      if (!compiled.ok) {
        for (const diagnostic of compiled.diagnostics) {
          compilation.diagnostics.push({
            code: 'MESSAGE_COMPILE_ERROR',
            path: diagnostic.path === '' ? at : `${at}.${diagnostic.path}`,
            detail: diagnostic.detail,
            messageKey: key,
            locale,
          });
        }
        continue;
      }
      entryFor[locale] = compiled.message;
      compilation.messages[key] = entryFor;
    }
  }
}
