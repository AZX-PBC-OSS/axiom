import type { AuthoringDocument, AuthoringField } from '@azx-pbc/axiom-builder';

/**
 * A twenty-question site audit, flat at the root and then one signed-off section.
 *
 * It exists for the layout proof: twenty rows are 800px at the shell's 40px row, so a 1440×900
 * window shows all twenty without moving the canvas. Its declarations also exercise every shape
 * the tray adds — text, long text, numbers, money, a date, an instant, a time window, a rating, a
 * choice, a multi-choice, a photo and two free lists — and it declares one locale, so a strict
 * build has no translation gap to report.
 */

/** The fields, in the order the layout places them. */
interface Shape {
  readonly primitive: AuthoringField['primitive'];
  readonly control?: AuthoringField['control'];
  readonly items?: AuthoringField['items'];
  readonly currency?: string;
  readonly scale?: number;
  readonly rowKey?: AuthoringField['rowKey'];
  readonly required?: boolean;
  readonly optionLabels?: readonly { readonly code: string | number; readonly label: string }[];
}

const fields: AuthoringField[] = [];
const messages: Record<string, Record<string, string>> = {};

/** Declares one field and every literal its label and option domain need. */
function declare(fieldId: string, label: string, shape: Shape): void {
  const labelKey = `field.${fieldId}`;
  messages[labelKey] = { en: label };
  const options =
    shape.optionLabels === undefined
      ? undefined
      : shape.optionLabels.map((option, index) => {
          // The key is a message identifier, not the option code: a code may be the integer 1,
          // and a key segment may not begin with a digit. The position is unique and stable.
          const key = `${labelKey}.option_${String(index + 1)}`;
          messages[key] = { en: option.label };
          return { code: option.code, labelKey: key };
        });
  if (shape.required === true) {
    messages[`${labelKey}.required`] = { en: `${label} is required.` };
  }
  fields.push({
    fieldId,
    labelKey,
    primitive: shape.primitive,
    ...(shape.required === true
      ? { required: true, requiredMessageKey: `${labelKey}.required` }
      : {}),
    ...(shape.control === undefined ? {} : { control: shape.control }),
    ...(shape.items === undefined ? {} : { items: shape.items }),
    ...(shape.currency === undefined ? {} : { currency: shape.currency }),
    ...(shape.scale === undefined ? {} : { scale: shape.scale }),
    ...(shape.rowKey === undefined ? {} : { rowKey: shape.rowKey }),
    ...(options === undefined ? {} : { options }),
  });
}

declare('f_site_name', 'Site name', { primitive: 'string', control: 'text', required: true });
declare('f_scope', 'Scope of work', { primitive: 'string', control: 'textarea' });
declare('f_visit_date', 'Visit date', { primitive: 'date', control: 'date' });
declare('f_access_granted', 'Access granted', { primitive: 'boolean', control: 'switch' });
declare('f_site_area', 'Site area', { primitive: 'decimal', control: 'decimal' });
declare('f_staff_on_site', 'Staff on site', { primitive: 'integer', control: 'integer' });
declare('f_completion', 'Completion', { primitive: 'decimal', control: 'percentage' });
declare('f_estimated_cost', 'Estimated cost', {
  primitive: 'money',
  control: 'money',
  currency: 'AUD',
  scale: 2,
});
declare('f_started_at', 'Started at', { primitive: 'instant', control: 'datetime' });
declare('f_safety_rating', 'Safety rating', {
  primitive: 'integer',
  control: 'rating',
  optionLabels: [
    { code: 1, label: '1' },
    { code: 2, label: '2' },
    { code: 3, label: '3' },
    { code: 4, label: '4' },
    { code: 5, label: '5' },
  ],
});
declare('f_risk_level', 'Risk level', {
  primitive: 'string',
  control: 'select',
  optionLabels: [
    { code: 'low', label: 'Low' },
    { code: 'medium', label: 'Medium' },
    { code: 'high', label: 'High' },
  ],
});
declare('f_hazards', 'Hazards', {
  primitive: 'array',
  items: { primitive: 'string' },
  control: 'multiselect',
  optionLabels: [
    { code: 'slips', label: 'Slips and trips' },
    { code: 'heights', label: 'Work at height' },
    { code: 'power', label: 'Live power' },
    { code: 'dust', label: 'Dust' },
  ],
});
declare('f_site_photo', 'Site photo', { primitive: 'media_ref', control: 'media_capture' });
declare('f_evidence', 'Evidence photos', {
  primitive: 'array',
  items: { primitive: 'media_ref' },
  control: 'tags',
  rowKey: { mode: 'assigned' },
});
declare('f_notes', 'Walk-through notes', {
  primitive: 'array',
  items: { primitive: 'string' },
  control: 'tags',
  rowKey: { mode: 'assigned' },
});
declare('f_access_window', 'Access window', { primitive: 'timeslot', control: 'timeslot' });
declare('f_supervisor', 'Supervisor', { primitive: 'string', control: 'text' });
declare('f_findings', 'Findings', { primitive: 'string', control: 'textarea' });
declare('f_follow_up', 'Follow-up needed', { primitive: 'boolean', control: 'switch' });
declare('f_follow_up_date', 'Follow-up date', { primitive: 'date', control: 'date' });
declare('f_signed_by', 'Signed by', { primitive: 'string', control: 'text' });
declare('f_signed_at', 'Signed at', { primitive: 'instant', control: 'datetime' });
declare('f_signature_note', 'Signature note', { primitive: 'string', control: 'textarea' });

messages['schema.title'] = { en: 'Site audit' };
messages['layout.sign_off.title'] = { en: 'Sign-off' };

/** The twenty root questions, then the sign-off section. */
export const siteAudit: AuthoringDocument = {
  schemaId: 'site_audit',
  schemaVersion: 1,
  exprVersion: 1,
  titleKey: 'schema.title',
  defaultLocale: 'en',
  locales: ['en'],
  fields,
  layout: [
    { kind: 'field', fieldId: 'f_site_name' },
    { kind: 'field', fieldId: 'f_scope' },
    { kind: 'field', fieldId: 'f_visit_date' },
    { kind: 'field', fieldId: 'f_access_granted' },
    { kind: 'field', fieldId: 'f_site_area' },
    { kind: 'field', fieldId: 'f_staff_on_site' },
    { kind: 'field', fieldId: 'f_completion' },
    { kind: 'field', fieldId: 'f_estimated_cost' },
    { kind: 'field', fieldId: 'f_started_at' },
    { kind: 'field', fieldId: 'f_safety_rating' },
    { kind: 'field', fieldId: 'f_risk_level' },
    { kind: 'field', fieldId: 'f_hazards' },
    { kind: 'field', fieldId: 'f_site_photo' },
    { kind: 'field', fieldId: 'f_evidence' },
    { kind: 'field', fieldId: 'f_notes' },
    { kind: 'field', fieldId: 'f_access_window' },
    { kind: 'field', fieldId: 'f_supervisor' },
    { kind: 'field', fieldId: 'f_findings' },
    { kind: 'field', fieldId: 'f_follow_up' },
    { kind: 'field', fieldId: 'f_follow_up_date' },
    {
      kind: 'section',
      titleKey: 'layout.sign_off.title',
      children: [
        { kind: 'field', fieldId: 'f_signed_by' },
        { kind: 'field', fieldId: 'f_signed_at' },
        { kind: 'field', fieldId: 'f_signature_note' },
      ],
    },
  ],
  messages,
};
