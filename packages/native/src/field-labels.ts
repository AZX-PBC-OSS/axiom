import type { CompiledField } from '@azx-pbc/axiom-runtime';

/**
 * The label key of every declared field that states one, a container's own members included.
 *
 * A binding is not always a top-level declaration: a record member and a repeating-row control are
 * declared by the container that holds them, so a shallow index over `fields` would leave such a
 * binding's raw `fieldId` in a sentence meant for a reader. The announced summary and the
 * configurator both name the binding a reason or an alternative targets, so one walk keeps them from
 * disagreeing about which declarations carry a label.
 */
export function labelKeysOf(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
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
