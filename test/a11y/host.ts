/**
 * A minimal host adapter: the markup the integration guide tells a host to write.
 *
 * Nothing here is library code. Each component reads the binding and paints the semantic
 * element the binding describes, so a failing assertion is a fact about what the library
 * handed the host and not about a test-only invention.
 */
import type { ReactElement } from 'react';
import type { FieldError, RenderNode } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import {
  renderErrorSummary,
  renderLayout,
  useField,
  useFieldArray,
  useFields,
  useFormState,
  useIdPrefix,
  useLayout,
  useMessage,
  useWizard,
} from '@azx-pbc/axiom-react';
import { e, translate } from './support.js';

/** Formats a wire value without default `[object Object]` coercion on structured values. */
function wireText(value: WireValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return canonicalizeRestricted(value);
}

/** The human text a failure states; the fixture's messages are keys, so the kind is enough. */
function errorText(error: FieldError): string {
  switch (error.kind) {
    case 'required':
      return `required:${error.missing}`;
    case 'invalid-value':
      return `invalid-value:${error.code}`;
    case 'access':
      return `access:${error.access}`;
    case 'gate':
      return `gate:${error.messageKey}`;
    case 'screen':
      return `screen:${error.screenId}`;
    case 'validate':
    case 'deferred':
      return `${error.kind}:${error.messageKey}`;
    case 'row-key':
      return `row-key:${String(error.rowKey)}`;
    case 'cardinality':
      return `cardinality:${error.bound}:${String(error.count)}/${String(error.limit)}`;
  }
}

/** One field control, bound exactly as `docs/integration/host-a-form.md` binds one. */
export function TextField(props: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly renderName?: string;
}): ReactElement | null {
  const field = useField(props.fieldId, props.rowKey);
  if (!field.visible) return null;
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  // A description id is only named when a description element is painted: `aria-describedby`
  // must resolve, never point at a ghost.
  const describedBy = field.showError
    ? field.a11y.errorId
    : field.descriptor.descriptionKey === undefined
      ? undefined
      : field.a11y.descriptionId;
  return e(
    'div',
    { 'data-binding': field.bindingKey },
    e('label', { htmlFor: field.a11y.controlId }, label),
    e('input', {
      id: field.a11y.controlId,
      type: field.hints.web.type,
      value: field.text,
      disabled: field.disabled,
      readOnly: field.readOnly,
      'aria-required': field.a11y.required,
      'aria-invalid': field.a11y.invalid,
      'aria-busy': field.a11y.busy,
      ...(describedBy === undefined ? {} : { 'aria-describedby': describedBy }),
      onChange: (event: { readonly target: { readonly value: string } }) => {
        field.setValue(event.target.value);
      },
      onBlur: field.onBlur,
    }),
    field.descriptor.descriptionKey !== undefined && !field.showError
      ? e('p', { id: field.a11y.descriptionId }, translate(field.descriptor.descriptionKey))
      : null,
    field.showError
      ? e(
          'p',
          { id: field.a11y.errorId, 'aria-live': 'polite' },
          field.errors.map((error) => errorText(error)).join('; '),
        )
      : null,
  );
}

/** A natural-key array's rows, each bound by the row key the engine holds. */
export function FieldRows(props: {
  readonly fieldId: string;
  readonly idMember: string;
  readonly valueMember: string;
  readonly newRow: () => Record<string, string>;
}): ReactElement {
  const array = useFieldArray(props.fieldId);
  return e(
    'div',
    null,
    e(
      'ul',
      { 'aria-label': props.fieldId },
      array.rows.map((row) =>
        e(
          'li',
          { key: row.bindingKey, 'data-row': String(row.rowKey) },
          e(TextField, {
            fieldId: props.valueMember,
            rowKey: row.rowKey,
          }),
          array.mutations.remove
            ? e(
                'button',
                {
                  type: 'button',
                  'data-remove': String(row.rowKey),
                  onClick: () => {
                    array.remove(row.rowKey);
                  },
                },
                `Remove ${String(row.rowKey)}`,
              )
            : null,
        ),
      ),
    ),
    array.mutations.append
      ? e(
          'button',
          {
            type: 'button',
            'data-append': '',
            onClick: () => {
              array.append(props.newRow());
            },
          },
          'Add row',
        )
      : null,
    array.rows.length === 0 ? e('p', { 'data-empty': '' }, 'No rows yet') : null,
  );
}

/** The form-level announcement a failed submit paints. */
export function AnnouncedSummary(): ReactElement {
  const summary = useFormState();
  return e(
    'section',
    { role: 'alert', 'data-summary': '' },
    summary.missingRequiredFields.length === 0
      ? null
      : e('p', { 'data-missing': '' }, `Missing: ${summary.missingRequiredFields.join(', ')}`),
    summary.blockers.flatMap((blocker) => {
      // A missing required value is already announced from the binding keys above; adding it
      // here would state the same failure twice.
      if (blocker.kind === 'required') return [];
      return [
        e(
          'p',
          {
            key:
              blocker.kind === 'gate'
                ? `${blocker.gateId}/${blocker.itemId}`
                : blocker.kind === 'cardinality'
                  ? `${blocker.fieldId}#${blocker.bound}#${String(blocker.count)}/${String(blocker.limit)}`
                  : blocker.kind === 'media'
                    ? `${blocker.fieldId}#${blocker.member}#${String(blocker.value)}/${String(blocker.limit)}`
                    : blocker.kind === 'rowCount'
                      ? `${blocker.fieldId}#rowCount#${String(blocker.expected)}/${String(blocker.actual)}#${blocker.source}`
                      : blocker.kind === 'invalidOption'
                        ? `${blocker.fieldId}#invalid#${wireText(blocker.value)}`
                        : blocker.kind === 'unavailableOption'
                          ? `${blocker.fieldId}#unavailable#${String(blocker.code)}#${String(blocker.rowKey ?? '')}`
                          : blocker.kind === 'screen'
                            ? `${blocker.screenId}#${blocker.outcome}`
                            : blocker.kind === 'scale'
                              ? `${blocker.fieldId}#scale#${String(blocker.scale)}/${String(blocker.limit)}`
                              : `${String(blocker.fieldId ?? 'record')}#${String(blocker.rowKey ?? '')}#${blocker.ruleId}`,
            'data-blocker': '',
          },
          blocker.kind === 'cardinality'
            ? `${blocker.fieldId} ${blocker.bound} ${String(blocker.count)} of ${String(blocker.limit)}`
            : blocker.kind === 'media'
              ? `${blocker.fieldId} ${blocker.member} ${String(blocker.value)} against ${String(blocker.limit)}`
              : blocker.kind === 'rowCount'
                ? `${blocker.fieldId} expected ${String(blocker.expected)} rows from ${blocker.source}, actual ${String(blocker.actual)}`
                : blocker.kind === 'invalidOption'
                  ? `${blocker.fieldId} no longer offers the held value`
                  : blocker.kind === 'unavailableOption'
                    ? `${blocker.fieldId} offers ${String(blocker.code)} and this record may not hold it`
                    : blocker.kind === 'screen'
                      ? (blocker.messageKey ?? blocker.screenId)
                      : blocker.kind === 'scale'
                        ? (blocker.messageKey ?? blocker.fieldId)
                        : blocker.messageKey,
        ),
      ];
    }),
    summary.errors.map((error, index) =>
      e('p', { key: `${error.kind}-${String(index)}`, 'data-error': '' }, errorText(error)),
    ),
  );
}

/** A wizard host: the step is the library's cursor, the announcement is the host's. */
export function WizardHost(): ReactElement {
  const wizard = useWizard();
  const views = useLayout();
  const title = useMessage(stepTitleKey(views, wizard.stepId) ?? 'step.none');
  return e(
    'div',
    null,
    e('p', { role: 'status', 'data-step': '' }, title),
    e(TextField, { fieldId: 'f_name' }),
    e('button', { type: 'button', 'data-next': '', onClick: () => wizard.next() }, 'Next'),
    e('button', { type: 'button', 'data-previous': '', onClick: () => wizard.previous() }, 'Back'),
    e('span', { 'data-cursor': '' }, wizard.stepId ?? ''),
  );
}

function stepTitleKey(
  views: ReturnType<typeof useLayout>,
  stepId: string | undefined,
): string | undefined {
  for (const node of views) {
    if (node.kind !== 'wizard') continue;
    for (const step of node.children) {
      if (step.stepId === stepId) return step.titleKey;
    }
  }
  return undefined;
}

/**
 * The element id one structural element carries, namespaced by the form session.
 *
 * The session prefix is the identity of the form: two providers over one artifact declare the
 * same `nodeId` for every section, step, heading and summary card, so an id derived from the
 * node alone is a duplicate on the page and an `aria-labelledby` that resolves to the other
 * form. A host that paints the layout must prefix every structural id it emits, exactly as
 * `field.a11y.controlId` already does for a control.
 */
function structuralId(idPrefix: string, nodeId: string, suffix = ''): string {
  return `${idPrefix}-${nodeId}${suffix}`;
}

/**
 * One render tree painted by a host that prefixes every structural id.
 *
 * It is deliberately small: a section is a named region with a heading and a collapsible body,
 * a step is a named region with a heading, and every other titled node is a heading at the level
 * the tree states. The markup is the integration guide's, so the test proves what a host that
 * follows the contract emits, not what a library could have hidden.
 */
export function StructuralForm(): ReactElement {
  const views = useLayout();
  const fields = useFields();
  const idPrefix = useIdPrefix();
  const tree = renderLayout({ layout: views, fields, translate });
  const summary = renderErrorSummary({
    // One reason, so the announcement is painted and every link it states can be resolved.
    errors: [{ fieldId: 'f_note', message: 'field.note.required' }],
    fields,
    translate,
    idPrefix,
    summaryId: structuralId(idPrefix, 'error_summary'),
  });
  return e(
    'div',
    { 'data-form': idPrefix },
    summary === undefined
      ? null
      : e(
          'section',
          {
            id: structuralId(idPrefix, 'error_summary'),
            role: 'alert',
            'data-summary': '',
            'aria-labelledby': structuralId(idPrefix, 'error_summary', '.title'),
          },
          e('h2', { id: structuralId(idPrefix, 'error_summary', '.title') }, 'Check the form'),
          e(
            'ul',
            null,
            summary.items.map((item) =>
              e('li', { key: item.targetId }, e('a', { href: `#${item.targetId}` }, item.message)),
            ),
          ),
        ),
    tree.map((node) => e(StructuralNode, { key: node.nodeId, node, idPrefix })),
  );
}

/** One render node, painted with the structural ids its kind emits. */
function StructuralNode({
  node,
  idPrefix,
}: {
  readonly node: RenderNode;
  readonly idPrefix: string;
}): ReactElement {
  const titleId = structuralId(idPrefix, node.nodeId, '.title');
  switch (node.kind) {
    case 'section':
    case 'group': {
      const bodyId = structuralId(idPrefix, node.nodeId, '.children');
      const title = node.title === undefined || node.title.trim() === '' ? undefined : node.title;
      return e(
        'section',
        {
          'data-node': node.nodeId,
          ...(title === undefined ? {} : { 'aria-labelledby': titleId }),
        },
        title === undefined ? null : e(`h${String(node.level)}`, { id: titleId }, title),
        node.collapsible
          ? e(
              'button',
              { type: 'button', 'aria-expanded': false, 'aria-controls': bodyId },
              'Toggle',
            )
          : null,
        e(
          'div',
          { id: bodyId, hidden: node.collapsible },
          node.children.map((child) =>
            e(StructuralNode, { key: child.nodeId, node: child, idPrefix }),
          ),
        ),
      );
    }
    case 'wizard':
      return e(
        'div',
        null,
        e(
          'nav',
          { 'aria-label': 'Steps' },
          node.children.map((step) =>
            e(
              'button',
              {
                key: step.stepId,
                type: 'button',
                'aria-current': step.stepId === node.currentStepId ? 'step' : undefined,
              },
              step.title,
            ),
          ),
        ),
        node.children.map((step) => e(StructuralNode, { key: step.stepId, node: step, idPrefix })),
      );
    case 'step':
      return e(
        'section',
        { 'aria-labelledby': titleId, 'data-node': node.nodeId },
        e(`h${String(node.level)}`, { id: titleId, tabIndex: -1 }, node.title),
        node.children.map((child) =>
          e(StructuralNode, { key: child.nodeId, node: child, idPrefix }),
        ),
      );
    case 'heading':
      return e(
        'header',
        null,
        e(`h${String(node.level)}`, { id: titleId }, node.title),
        node.body === undefined ? null : e('p', null, node.body),
      );
    case 'sop_block':
      return e(
        'section',
        { 'aria-labelledby': titleId, 'data-node': node.nodeId },
        e(`h${String(node.level)}`, { id: titleId }, node.title),
        node.body === undefined ? null : e('p', null, node.body),
      );
    case 'summary_card':
      return e(
        'section',
        { 'aria-labelledby': titleId, 'data-node': node.nodeId },
        e(`h${String(node.level)}`, { id: titleId }, node.title),
        node.body === undefined ? null : e('p', null, node.body),
        e(
          'dl',
          null,
          node.readouts.flatMap((readout) => [
            e('dt', { key: `${readout.label}:dt` }, readout.label),
            e(
              'dd',
              { key: `${readout.label}:dd` },
              readout.value === null ? '' : wireText(readout.value),
            ),
          ]),
          node.fields.flatMap((field) => [
            e('dt', { key: `${field.fieldId}:dt` }, field.label),
            e('dd', { key: `${field.fieldId}:dd` }, e(SummaryValue, { fieldId: field.fieldId })),
          ]),
        ),
      );
    case 'callout':
      return e(
        'aside',
        {
          role: 'note',
          ...(node.title === undefined ? {} : { 'aria-label': node.title }),
        },
        node.body,
      );
    case 'divider':
      return e('hr', null);
    case 'field':
      return e(TextField, { fieldId: node.fieldId });
    case 'error_summary':
      // The walk never reaches this arm: the announcement is painted above the tree from
      // `renderErrorSummary`, so a host can re-render it without re-rendering the form.
      return e('div', null);
    case 'records':
    case 'record':
      throw new Error(`the structural host fixture places no ${node.kind}`);
  }
}

/** A summary card's live value, read without placing a second control for the same binding. */
function SummaryValue({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return e('span', null, field.text);
}
