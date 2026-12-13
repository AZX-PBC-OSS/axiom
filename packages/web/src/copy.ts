/**
 * `@azx-pbc/axiom-web/copy`: the nine-locale copy door, for a page that resolves its language at
 * runtime.
 *
 * A page that already knows its language takes `@azx-pbc/axiom-web/copy/<locale>` instead, and a
 * form with no address field composes its own catalogue with that door's `createFormCopy()` so
 * the region table stays out of the bundle. Both spellings state one sentence per key: the
 * per-locale doors *are* this door's catalogues, not copies of them.
 *
 * The renderer itself never imports this module: it reads `FormCopyContext` from
 * `./copy/context.js` and composes values through `./copy/core.js`, so importing `RenderedForm`
 * carries one `FormCopy` catalogue rather than nine.
 */
export { FORM_COPY_LOCALES } from './copy/core.js';
export type { FormCopy, FormCopyLocale, HostCopy } from './copy/core.js';
export { FormCopyContext, useFormCopy, useHostCopy } from './copy/context.js';
export { formCopy } from './copy/catalogue.js';
