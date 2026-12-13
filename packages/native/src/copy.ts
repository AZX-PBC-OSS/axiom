/**
 * `@azx-pbc/axiom-native/copy`: the nine-locale copy catalogue, for a host that resolves its
 * language at runtime.
 *
 * A host that already knows its language takes `@azx-pbc/axiom-native/copy/<locale>` instead, so
 * its Metro bundle carries one language's catalogue rather than nine. Both spellings state one
 * sentence per key: the per-locale doors *are* this door's catalogues, not copies of them, and
 * `hostCopy(locale, projectTimeslot)` returns the locale door's own singleton.
 *
 * The renderer's own modules import `useHostCopy` through this door, so the root that renders a
 * form reaches the nine-locale dispatcher: the aggregate is what auto-localizes an omitted
 * provider from `LocaleContext`. A host's Metro bundle is one language only when it takes a
 * per-locale door for the catalogue it reads itself; the root makes no such promise.
 */
export { HOST_COPY_LOCALES } from './locale.js';
export type { HostCopyLocale } from './locale.js';
export type { BufferParams, ExtraBufferReason, HostCopy } from './copy/core.js';
export { hostCopy } from './copy/catalogue.js';
export { HostCopyContext, LocaleContext, useHostCopy, useLocale } from './copy/context.js';
