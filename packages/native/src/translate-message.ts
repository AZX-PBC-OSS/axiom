import type { RenderTranslate } from '@azx-pbc/axiom-react';
import type { WireValue } from '@azx-pbc/axiom-runtime';

/**
 * Translates one compiled message key while forwarding `paramsWithheld`.
 *
 * When a rule, gate, screen, or unavailable-option parameter was omitted because its expression
 * read a withheld binding (`RULES-1.1.8`), `translate` receives `{ paramsWithheld: true }` so a
 * host `onMissingMessageArgument` handler can substitute its own wording. If no custom handler
 * answered and the formatter returned the raw `key`, this falls back to the host's localized
 * `withheldMessage()` sentence rather than printing an internal key.
 */
export function translateMessage(
  translate: RenderTranslate,
  key: string,
  params: Readonly<Record<string, WireValue>> | undefined,
  paramsWithheld: true | undefined,
  withheldMessage: () => string,
): string {
  const rendered = translate(
    key,
    params,
    paramsWithheld === true ? { paramsWithheld: true } : undefined,
  );
  return paramsWithheld === true && rendered === key ? withheldMessage() : rendered;
}
