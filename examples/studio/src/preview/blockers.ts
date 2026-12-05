import { fieldDomId } from '@azx-pbc/axiom-react';
import type { RenderErrorInput, RenderTranslate } from '@azx-pbc/axiom-react';
import { assertNever, fieldKey } from '@azx-pbc/axiom-runtime';
import type { CompiledField, FormBlocker } from '@azx-pbc/axiom-runtime';
import type { StudioCopy } from '../copy.js';

/**
 * Every reason a preview's record cannot be submitted, as one list of linked sentences.
 *
 * The readiness fold already states the complete answer in `summary.blockers`, so this module
 * reads that list alone rather than merging a second list of binding errors: a screen, a gate, a
 * decided rule, a missing requirement, a count and a refused value each appear once, with the
 * field they name. The announced summary (`renderErrorSummary`) then resolves the field labels
 * and the element ids, so the alert and the painted form cannot disagree about which control a
 * reason is about.
 *
 * The sentences that name a field themselves — a requirement, a count, a media bound, a stale
 * option — are the reference renderer's catalogue, so the preview and the published form say the
 * same thing in the same language. A reason the artifact states a message for uses the artifact's
 * words, and names the field separately for the announcement to link.
 */

/** One declared field's label key, including a nested record's members. */
function labelKeysOf(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  const visit = (declarations: readonly CompiledField[]): void => {
    for (const field of declarations) {
      if (field.labelKey !== undefined) labels.set(field.fieldId, field.labelKey);
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return labels;
}

/** The element id of the control a blocker names, row-scoped when it names a row. */
function targetOf(idPrefix: string, fieldId: string, rowKey: string | number | undefined): string {
  return fieldDomId(
    idPrefix,
    rowKey === undefined ? fieldKey({ fieldId }) : fieldKey({ fieldId, rowKey }),
  );
}

/** Everything one projection of the blocker list reads. */
export interface BlockerErrorsInput {
  readonly blockers: readonly FormBlocker[];
  readonly fields: readonly CompiledField[];
  readonly translate: RenderTranslate;
  readonly copy: StudioCopy;
  /** The form session's element-id prefix, from `useIdPrefix()`. */
  readonly idPrefix: string;
}

/** Every blocker as the sentence and the control a reader is owed. */
export function blockerErrorsOf(input: BlockerErrorsInput): readonly RenderErrorInput[] {
  const labels = labelKeysOf(input.fields);
  const labelOf = (fieldId: string): string => {
    const key = labels.get(fieldId);
    return key === undefined ? fieldId : input.translate(key);
  };
  const target = (fieldId: string, rowKey?: string | number): string =>
    targetOf(input.idPrefix, fieldId, rowKey);
  const items: RenderErrorInput[] = [];
  for (const blocker of input.blockers) {
    switch (blocker.kind) {
      case 'required': {
        // Every requirement names the field separately so the announcement can link its label;
        // the host's fallback sentence also names the field and the row.
        if (blocker.messageKey !== undefined) {
          items.push({
            fieldId: blocker.fieldId,
            targetId: target(blocker.fieldId, blocker.rowKey),
            message: input.translate(blocker.messageKey, blocker.params),
          });
          break;
        }
        items.push({
          fieldId: blocker.fieldId,
          targetId: target(blocker.fieldId, blocker.rowKey),
          message: input.copy.form.required(labelOf(blocker.fieldId), blocker.rowName),
        });
        break;
      }
      case 'cardinality': {
        const message = input.copy.form.cardinality(
          labelOf(blocker.fieldId),
          blocker.bound,
          blocker.count,
          blocker.limit,
        );
        if (message === undefined) break;
        items.push({ fieldId: blocker.fieldId, targetId: target(blocker.fieldId), message });
        break;
      }
      case 'scale':
        items.push({
          fieldId: blocker.fieldId,
          targetId: target(blocker.fieldId, blocker.rowKey),
          message:
            blocker.messageKey === undefined
              ? labelOf(blocker.fieldId)
              : input.translate(blocker.messageKey),
        });
        break;
      case 'media':
        items.push({
          fieldId: blocker.fieldId,
          targetId: target(blocker.fieldId, blocker.rowKey),
          message: input.copy.form.mediaConstraint(
            labelOf(blocker.fieldId),
            blocker.member,
            blocker.limit,
            blocker.value,
          ),
        });
        break;
      case 'rowCount':
        items.push({
          fieldId: blocker.fieldId,
          targetId: target(blocker.fieldId),
          message: input.copy.form.rowCount(
            labelOf(blocker.fieldId),
            blocker.expected,
            blocker.actual,
            blocker.source,
            blocker.reason,
            blocker.ceiling,
          ),
        });
        break;
      case 'invalidOption':
        items.push({
          fieldId: blocker.fieldId,
          targetId: target(blocker.fieldId, blocker.rowKey),
          message: input.copy.form.invalidValue(labelOf(blocker.fieldId)),
        });
        break;
      case 'unavailableOption':
        items.push(
          blocker.messageKey === undefined
            ? {
                fieldId: blocker.fieldId,
                targetId: target(blocker.fieldId, blocker.rowKey),
                message: input.copy.form.unavailableOption(labelOf(blocker.fieldId)),
              }
            : {
                fieldId: blocker.fieldId,
                targetId: target(blocker.fieldId, blocker.rowKey),
                message: input.translate(blocker.messageKey, blocker.params),
              },
        );
        break;
      case 'rule':
        items.push(
          blocker.fieldId === undefined
            ? { message: input.translate(blocker.messageKey, blocker.params) }
            : {
                fieldId: blocker.fieldId,
                targetId: target(blocker.fieldId, blocker.rowKey),
                message: input.translate(blocker.messageKey, blocker.params),
              },
        );
        break;
      case 'gate':
        items.push({ message: input.translate(blocker.messageKey, blocker.params) });
        break;
      case 'screen':
        items.push({
          message:
            blocker.messageKey === undefined
              ? input.copy.errors.screenUnavailable(blocker.screenId)
              : input.translate(blocker.messageKey),
        });
        for (const reason of blocker.reasons) {
          items.push({ message: input.translate(reason.messageKey, reason.params) });
        }
        break;
      default:
        return assertNever(blocker);
    }
  }
  return items;
}
