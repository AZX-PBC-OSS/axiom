import { isRecord } from '@azx-pbc/axiom-runtime';
import { declaredSectionIds, fieldsById } from '../compile/declarations.js';
import { listAt, textAt } from '../compile/document.js';
import { declaredFields } from '../schema/document.js';
import type { LayoutShapeContext } from './shape.js';

/**
 * The document facts the layout walk answers against, read from the document itself.
 *
 * `layoutShapeErrors` decides containment, C11, field placement, `colSpan` fit and anchor
 * resolution, but it can only do that if it knows which fields, section anchors and gates the
 * document declares. That reading is the same for every caller — the compile and an authoring
 * store that checks a draft before compiling it — so it lives here once instead of being spelled
 * again beside each walk.
 */
export function layoutShapeContext(document: Record<string, unknown>): LayoutShapeContext {
  return {
    fieldIds: new Set(fieldsById([...declaredFields(document).values()]).keys()),
    sectionIds: declaredSectionIds(document),
    gateIds: new Set(
      listAt(document, 'rules').flatMap((rule) => {
        if (!isRecord(rule) || textAt(rule, 'kind') !== 'gate') return [];
        const ruleId = textAt(rule, 'ruleId');
        return ruleId === undefined ? [] : [ruleId];
      }),
    ),
  };
}
