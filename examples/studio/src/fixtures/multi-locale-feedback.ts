import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

/**
 * A feedback survey that offers four- and five-point scales, shows its comment only for a low
 * score, and asks the respondent to rank two short lists.
 *
 * This is the studio's multi-locale demo: every message key carries genuine English, Spanish,
 * Portuguese and French text, so opening it produces a strict artifact in all four declared
 * languages without a translator. The visible rule is the branching the studio edits as a visual
 * When/Then, and the two ranking arrays are option-bearing: their domain is the declared list,
 * not a row key a host invents.
 */

/** One catalogue entry, spelled in every locale this document declares. */
function text(en: string, es: string, pt: string, fr: string): Record<string, string> {
  return { en, es, pt, fr };
}

/** A four-point scale's option copy: the number and its range, inflected per locale. */
function ofFour(point: number): Record<string, string> {
  return text(
    `${String(point)} of 4`,
    `${String(point)} de 4`,
    `${String(point)} de 4`,
    `${String(point)} sur 4`,
  );
}

/** A five-point scale's option copy: the number and its range, inflected per locale. */
function ofFive(point: number): Record<string, string> {
  return text(
    `${String(point)} of 5`,
    `${String(point)} de 5`,
    `${String(point)} de 5`,
    `${String(point)} sur 5`,
  );
}

/** A star rating's option copy, with the singular form where the locale has one. */
function stars(point: number): Record<string, string> {
  return {
    en: `${String(point)} star`,
    es: point === 1 ? '1 estrella' : `${String(point)} estrellas`,
    pt: point === 1 ? '1 estrela' : `${String(point)} estrelas`,
    fr: point === 1 ? '1 étoile' : `${String(point)} étoiles`,
  };
}

export const multiLocaleFeedback: AuthoringDocument = {
  schemaId: 'multi_locale_feedback',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es', 'pt', 'fr'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_ease',
      primitive: 'integer',
      control: 'likert',
      labelKey: 'field.f_ease',
      options: [1, 2, 3, 4].map((point) => ({
        code: point,
        labelKey: `option.f_ease.p${String(point)}`,
      })),
    },
    {
      fieldId: 'f_score',
      primitive: 'integer',
      control: 'likert',
      labelKey: 'field.f_score',
      options: [1, 2, 3, 4, 5].map((point) => ({
        code: point,
        labelKey: `option.f_score.p${String(point)}`,
      })),
    },
    {
      fieldId: 'f_recommend',
      primitive: 'integer',
      control: 'rating',
      labelKey: 'field.f_recommend',
      options: [1, 2, 3, 4, 5].map((point) => ({
        code: point,
        labelKey: `option.f_recommend.p${String(point)}`,
      })),
    },
    { fieldId: 'f_comment', primitive: 'string', control: 'textarea', labelKey: 'field.f_comment' },
    {
      fieldId: 'f_priorities',
      primitive: 'array',
      control: 'rank',
      labelKey: 'field.f_priorities',
      items: { primitive: 'string' },
      options: ['speed', 'clarity', 'cost'].map((code) => ({
        code,
        labelKey: `option.f_priorities.${code}`,
      })),
    },
    {
      fieldId: 'f_next_steps',
      primitive: 'array',
      control: 'rank',
      labelKey: 'field.f_next_steps',
      items: { primitive: 'string' },
      options: ['contact', 'retry', 'close'].map((code) => ({
        code,
        labelKey: `option.f_next_steps.${code}`,
      })),
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section.score',
      columns: 2,
      children: [
        {
          kind: 'group',
          columns: 2,
          titleKey: 'layout.group.score',
          children: [
            { kind: 'field', fieldId: 'f_ease', colSpan: 1 },
            { kind: 'field', fieldId: 'f_score', colSpan: 1 },
            { kind: 'field', fieldId: 'f_recommend', colSpan: 1 },
          ],
        },
        { kind: 'field', fieldId: 'f_comment', colSpan: 2 },
      ],
    },
    {
      kind: 'section',
      titleKey: 'layout.section.rank',
      columns: 2,
      children: [
        {
          kind: 'group',
          columns: 2,
          titleKey: 'layout.group.rank',
          children: [
            { kind: 'field', fieldId: 'f_priorities', colSpan: 1 },
            { kind: 'field', fieldId: 'f_next_steps', colSpan: 1 },
          ],
        },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_score_in_range',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_score',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_score_in_range',
      expr: 'f_score >= 1 and f_score <= 5',
    },
    {
      ruleId: 'r_comment_when_low',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_comment',
      evaluateOn: 'client',
      expr: 'f_score < 3',
    },
  ],
  messages: {
    'field.f_ease': text(
      'How easy was it to complete your goal?',
      '¿Qué tan fácil fue completar su objetivo?',
      'Quão fácil foi concluir seu objetivo?',
      'Dans quelle mesure était-il facile d’atteindre votre objectif ?',
    ),
    'field.f_score': text(
      'How was your experience?',
      '¿Cómo fue su experiencia?',
      'Como foi sua experiência?',
      'Comment s’est passée votre expérience ?',
    ),
    'field.f_recommend': text(
      'How likely are you to recommend us?',
      '¿Qué probabilidad hay de que nos recomiende?',
      'Qual a probabilidade de você nos recomendar?',
      'Quelle est la probabilité que vous nous recommandiez ?',
    ),
    'field.f_comment': text(
      'What went wrong?',
      '¿Qué salió mal?',
      'O que deu errado?',
      'Qu’est-ce qui n’a pas fonctionné ?',
    ),
    'field.f_priorities': text(
      'Rank what matters most',
      'Ordene lo que más le importa',
      'Ordene o que mais importa',
      'Classez ce qui compte le plus',
    ),
    'field.f_next_steps': text(
      'Rank the next steps',
      'Ordene los próximos pasos',
      'Ordene as próximas etapas',
      'Classez les prochaines étapes',
    ),
    'layout.section.score': text('Your score', 'Su puntuación', 'Sua pontuação', 'Votre score'),
    'layout.section.rank': text(
      'What comes next',
      'Lo que sigue',
      'O que vem a seguir',
      'La suite',
    ),
    'layout.group.score': text('Two scales', 'Dos escalas', 'Duas escalas', 'Deux échelles'),
    'layout.group.rank': text(
      'Two rankings',
      'Dos clasificaciones',
      'Duas classificações',
      'Deux classements',
    ),
    'rule.r_score_in_range': text(
      'The score must be between one and five.',
      'La puntuación debe estar entre uno y cinco.',
      'A pontuação deve estar entre um e cinco.',
      'Le score doit être compris entre un et cinq.',
    ),
    ...Object.fromEntries(
      [1, 2, 3, 4].map((point) => [`option.f_ease.p${String(point)}`, ofFour(point)]),
    ),
    ...Object.fromEntries(
      [1, 2, 3, 4, 5].flatMap((point) => [
        [`option.f_score.p${String(point)}`, ofFive(point)],
        [`option.f_recommend.p${String(point)}`, stars(point)],
      ]),
    ),
    'option.f_priorities.speed': text('Speed', 'Velocidad', 'Velocidade', 'Vitesse'),
    'option.f_priorities.clarity': text('Clarity', 'Claridad', 'Clareza', 'Clarté'),
    'option.f_priorities.cost': text('Cost', 'Costo', 'Custo', 'Coût'),
    'option.f_next_steps.contact': text(
      'Contact me',
      'Contáctenme',
      'Fale comigo',
      'Contactez-moi',
    ),
    'option.f_next_steps.retry': text(
      'Try again',
      'Intentar de nuevo',
      'Tentar novamente',
      'Réessayer',
    ),
    'option.f_next_steps.close': text(
      'Close the case',
      'Cerrar el caso',
      'Encerrar o caso',
      'Clore le dossier',
    ),
  },
};
