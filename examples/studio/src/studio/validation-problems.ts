import type { ExpressionProblem } from '@azx-pbc/axiom-form-builder';
import type { StudioChromeLocale } from './chrome-locales.js';

/**
 * What an author is told when one comparison could not be built, per language.
 *
 * The record is total over `ExpressionProblem['code']`, so a problem the engine adds fails
 * typecheck in every language rather than reaching a reader as an untranslated blank. The two
 * surfaces that show a problem (the rail's note and the rule builder's "not ready" list) read
 * this one table, so the same fault never reads two ways on one page.
 */
const VALIDATION_PROBLEMS: Readonly<
  Record<StudioChromeLocale, Readonly<Record<ExpressionProblem['code'], string>>>
> = {
  en: {
    'missing-field': 'That question is no longer in the form.',
    'missing-table': 'That table is not in this form.',
    'missing-operand': 'Give the check a value to compare against.',
    'empty-list': 'Give at least one value.',
    'invalid-literal': 'That value is not the kind of answer this question takes.',
    'unsupported-primitive': 'This kind of question cannot take that comparison.',
    unprintable: 'This comparison cannot be written for that question.',
  },
  es: {
    'missing-field': 'Esa pregunta ya no está en el formulario.',
    'missing-table': 'Esa tabla no está en este formulario.',
    'missing-operand': 'Indica un valor con el que comparar.',
    'empty-list': 'Indica al menos un valor.',
    'invalid-literal': 'Ese valor no es el tipo de respuesta que admite esta pregunta.',
    'unsupported-primitive': 'Este tipo de pregunta no admite esa comparación.',
    unprintable: 'Esa comparación no se puede escribir para esta pregunta.',
  },
  pt: {
    'missing-field': 'Essa pergunta já não está no formulário.',
    'missing-table': 'Essa tabela não está neste formulário.',
    'missing-operand': 'Indique um valor com que comparar.',
    'empty-list': 'Indique pelo menos um valor.',
    'invalid-literal': 'Esse valor não é o tipo de resposta que esta pergunta aceita.',
    'unsupported-primitive': 'Este tipo de pergunta não aceita essa comparação.',
    unprintable: 'Essa comparação não pode ser escrita para esta pergunta.',
  },
  fr: {
    'missing-field': 'Cette question ne figure plus dans le formulaire.',
    'missing-table': 'Ce tableau ne figure pas dans ce formulaire.',
    'missing-operand': 'Indiquez une valeur à comparer.',
    'empty-list': 'Indiquez au moins une valeur.',
    'invalid-literal': 'Cette valeur n’est pas le type de réponse attendu par cette question.',
    'unsupported-primitive': 'Ce type de question ne peut pas utiliser cette comparaison.',
    unprintable: 'Cette comparaison ne peut pas être écrite pour cette question.',
  },
};

/** One build problem as the sentence this language states for it. */
export function validationProblemSentence(
  locale: StudioChromeLocale,
  problem: ExpressionProblem,
): string {
  return VALIDATION_PROBLEMS[locale][problem.code];
}
