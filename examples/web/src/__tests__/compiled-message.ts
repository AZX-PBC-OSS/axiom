import type { CompiledMessage } from '@azx-pbc/axiom-runtime';

/**
 * One English message a fixture document declares.
 *
 * The suites in this directory write their own small schemas, and every one of them needs the
 * same single-content-node message shape. It lives here once rather than in each file, so a
 * change to the compiled message shape is one edit. This root is a separate TypeScript project
 * from `packages/web/src/__tests__`, so it keeps its own copy of the seven-line builder rather
 * than importing across a composite project boundary.
 */
export function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}
