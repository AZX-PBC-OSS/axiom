import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { exportMissingTranslations } from '@azx-pbc/axiom-builder';

/** The locale set every locale-safety case uses: one default and three translations. */
export const FOUR_LOCALES: readonly string[] = ['en', 'es', 'pt', 'fr'];

/** A fresh four-locale document: the state an author starts from, with no fields yet. */
export function emptyFourLocale(): AuthoringDocument {
  return createEmptySchema({
    schemaId: 'measure_form',
    defaultLocale: 'en',
    locales: [...FOUR_LOCALES],
  });
}

/** Commits every outstanding translation as the translator would, in one dispatch. */
export function commitTranslations(store: AuthoringStore): void {
  const gaps = exportMissingTranslations(store.getState().document);
  if (gaps.length === 0) return;
  store.dispatch({
    kind: 'importTranslations',
    translations: gaps.map((gap) => ({
      messageKey: gap.messageKey,
      locale: gap.locale,
      text: `${gap.locale}:${gap.sourceText}`,
    })),
  });
}

/** A store whose one field is fully translated, so later diagnostics are not shadowed by gaps. */
export function cleanMeasureStore(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_measure',
      label: 'Measure',
      primitive: 'decimal',
      control: 'decimal',
    },
  });
  commitTranslations(store);
  return store;
}
