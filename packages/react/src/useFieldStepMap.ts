import { useMemo } from 'react';
import type { CompiledField } from '@azx-pbc/axiom-runtime';
import { useFormFields } from './render/schema.js';
import { fieldStepMap } from './store/layout.js';
import { useLayout } from './useLayout.js';

/**
 * Maps every declared field id (and nested record/array member id) placed in a wizard step to
 * that step's `stepId`.
 *
 * Works identically under `FormProvider` and `PreviewFormProvider`: reads `useLayout()` and
 * `useFormFields()` without touching `useSchema()`, and keeps its `ReadonlyMap` identity across
 * value edits that move no layout chrome.
 */
export function useFieldStepMap(fields?: readonly CompiledField[]): ReadonlyMap<string, string> {
  const layout = useLayout();
  const sessionFields = useFormFields();
  const declarations = fields ?? sessionFields;
  return useMemo(() => fieldStepMap(layout, declarations), [layout, declarations]);
}
