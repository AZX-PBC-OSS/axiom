import type { CompiledMessage } from '@azx-pbc/axiom-runtime';

/**
 * One English message a fixture document declares.
 *
 * A schema's `messages` table is a map of locale to compiled message, and nearly every suite in
 * this directory needs the same single-content-node shape for its labels. The builder lives here
 * once so a change to the compiled message shape is one edit rather than one per suite.
 */
export function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

/** A `messages` table from a map of message key to English text. */
export function messagesOf(
  texts: Readonly<Record<string, string>>,
): Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> {
  const messages: Record<string, Readonly<Record<string, CompiledMessage>>> = {};
  for (const [key, text] of Object.entries(texts)) messages[key] = { en: message(text) };
  return messages;
}
