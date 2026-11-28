/**
 * The identity of one gallery template.
 *
 * It lives apart from `templates.ts` because the copy catalogue names these ids and must not pull
 * the gallery's fixtures, corpus globs and builder reads into a program that only compares words.
 * The gallery imports it back; the union has one owner either way.
 */
export type TemplateId =
  | 'intake_request'
  | 'site_visit'
  | 'quote_lines'
  | 'feedback_survey'
  | 'time_window_booking'
  | 'branching_questionnaire';
