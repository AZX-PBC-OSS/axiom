import type { RenderErrorItem } from '@azx-pbc/axiom-react';

/**
 * Formats one error-summary line for both visible text and `accessibilityLabel`.
 *
 * Host-copy items carry no `label` because their sentence already names the field; artifact-authored
 * field-scoped rules carry `label` and prepend it, matching Web's `ErrorSummaryView`.
 */
export function errorSummaryItemText(item: Pick<RenderErrorItem, 'label' | 'message'>): string {
  return item.label === undefined ? item.message : `${item.label}: ${item.message}`;
}
