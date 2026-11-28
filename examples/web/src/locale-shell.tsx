import { useDirection } from '@azx-pbc/axiom-react';
import type { ReactElement, ReactNode } from 'react';
import { useEffect } from 'react';

/**
 * The page's locale shell: the `lang` a screen reader voices the subtree in, and the `dir` its
 * text and inline layout run in.
 *
 * Both are page facts, not artifact facts. The library resolves the direction of the locale the
 * form actually renders (`useDirection`) and deliberately never writes the document element, so
 * two forms in different directions can share a page; the host paints the answer on its own
 * container. `dir` is what makes a logical CSS layout (grid columns, flex rows, `*-inline-*`
 * spacing) mirror, and `lang` is what makes a Spanish or Arabic form voiced as itself rather than
 * as the shell's language.
 */
export function LocaleShell({
  locale,
  children,
}: {
  readonly locale: string | undefined;
  readonly children: ReactNode;
}): ReactElement {
  // `useDirection` reads the session's artifact, so this must be mounted under the provider whose
  // locale it states.
  const direction = useDirection(locale);
  // This page carries one form in one locale at a time, so the document itself can take the
  // direction and the language: the scrollbar, the host's own chrome and every logical property
  // in the sheet then agree with the form, and an Arabic document is not declared English at the
  // root. The English application chrome marks itself `lang="en"` so a screen reader still
  // voices the host's own words as English. A host that paints two forms in different directions
  // must leave the root alone and rely on the container's `dir`, which is what the library
  // guarantees.
  useEffect(() => {
    const root = document.documentElement;
    const previousDir = root.getAttribute('dir');
    const previousLang = root.getAttribute('lang');
    root.setAttribute('dir', direction);
    if (locale !== undefined) root.setAttribute('lang', locale);
    return () => {
      if (previousDir === null) root.removeAttribute('dir');
      else root.setAttribute('dir', previousDir);
      if (previousLang === null) root.removeAttribute('lang');
      else root.setAttribute('lang', previousLang);
    };
  }, [direction, locale]);
  return (
    <div className="axiom-locale" lang={locale} dir={direction} data-locale={locale ?? ''}>
      {children}
    </div>
  );
}
