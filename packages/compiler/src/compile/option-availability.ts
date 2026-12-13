import { isRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSuggestion, ExprNode } from '@azx-pbc/axiom-runtime';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';
import { requireBooleanCondition } from './conditions.js';
import { crossCheckExpression, crossCheckMessageBinding } from './cross-checks.js';
import { isUnknownArray, listAt, textAt } from '../document-read.js';
import { fieldDeclarations } from '../schema/document.js';
import { compileExpressionSlot, compileParams } from './expression.js';
import { crossCheckOptionCodes } from './option-codes.js';
import { compileSuggestions } from './suggestions.js';

/**
 * The declared members of one option that decide when it may be chosen and what may replace it,
 * `RULES-7.1.1` and `RULES-7.1.4`.
 *
 * Availability is the same kind of slot a rule's condition is: Expr v1 authored in the scope of
 * the field that declares the option, compiled to the tree the runtime evaluates. The members are
 * one declaration, so a document that states none of them states no member at all and keeps the
 * artifact bytes it always had.
 */
interface CompiledOptionAvailability {
  readonly availableWhen?: ExprNode;
  readonly unavailableMessageKey?: string;
  readonly unavailableParams?: Readonly<Record<string, ExprNode>>;
  readonly unavailableWithheldMessageKey?: string;
  readonly suggests?: readonly CompiledSuggestion[];
}

/**
 * Every declared option's compiled members, keyed by the field that declares the option and then
 * by the option's position in that field's `options` list.
 *
 * A position a field does not fill is an option that declares no availability, so the artifact
 * carries no member for it rather than an empty declaration.
 */
export type CompiledOptionSlots = ReadonlyMap<
  string,
  readonly (CompiledOptionAvailability | undefined)[]
>;

/** One expression slot a compiled option carries, so the caller's cross-checks see it. */
interface OptionSlot {
  readonly path: string;
  readonly node: ExprNode;
}

/** How a refusal names the option: ``option `gold` of field `f_plan` ``. */
function describeOption(fieldId: string, code: string | number | undefined): string {
  return code === undefined
    ? `an option of field \`${fieldId}\``
    : `option \`${String(code)}\` of field \`${fieldId}\``;
}

/**
 * The compiled members one declared option states, or `undefined` when it states none.
 *
 * `itemFieldId` is the array the declaring field sits inside, so a condition on a row member's
 * option reads its own row through `$it` exactly as an item-scoped rule does. Every refusal names
 * the option, the member and the repair, because the expression slot is the only place the author
 * can fix the condition.
 *
 * `binding` says whether the runtime can key the answer to this declaration: an availability
 * answer belongs to one binding, and a binding is a field plus at most one row key. A field the
 * record holds once has no row; a member of a top-level array has that array's row. A row of a
 * nested array needs two keys and an array's own value is keyed by the array's row, so neither
 * can carry an answer v1 could state — the declaration is refused rather than compiled into a
 * condition no device evaluates.
 */
function compileOption(
  compilation: Compilation,
  fieldId: string,
  itemFieldId: string | undefined,
  binding: 'addressable' | 'nested' | 'array-in-row',
  option: Record<string, unknown>,
  at: string,
): CompiledOptionAvailability | undefined {
  const code = option['code'];
  const optionCode = typeof code === 'string' || typeof code === 'number' ? code : undefined;
  const subject = describeOption(fieldId, optionCode);
  const slots: OptionSlot[] = [];
  const availableWhenAt = `${at}.availableWhen`;
  if (option['availableWhen'] !== undefined && binding !== 'addressable') {
    refuse(
      compilation,
      'INVALID_RULE_SCOPE',
      availableWhenAt,
      binding === 'nested'
        ? `${subject} declares \`availableWhen\` on a member of array \`${String(itemFieldId)}\`, which sits inside a row of another array; v1 addresses no row of a nested array, so the device could not key this answer to a row; state the condition on a member of a top-level array, or on a field the record holds once`
        : `${subject} declares \`availableWhen\` on \`${fieldId}\`, an array whose rows each hold their own domain; v1 keys an availability answer by one row key, which that array's rows do not supply; state the condition on a member of a top-level array, or on a field the record holds once`,
      { repairStated: true },
    );
    return undefined;
  }
  const conditionSlot =
    option['availableWhen'] === undefined
      ? undefined
      : compileExpressionSlot(compilation, option['availableWhen'], availableWhenAt, itemFieldId);
  if (conditionSlot !== undefined) {
    requireBooleanCondition(
      compilation,
      conditionSlot,
      availableWhenAt,
      `\`availableWhen\` on ${subject}`,
    );
    slots.push({ path: availableWhenAt, node: conditionSlot.node });
  }
  const params = compileParams(
    compilation,
    option['unavailableParams'],
    at,
    itemFieldId,
    slots,
    'unavailableParams',
  );
  const messageKey = textAt(option, 'unavailableMessageKey');
  const withheldMessageKey = textAt(option, 'unavailableWithheldMessageKey');
  if (messageKey !== undefined) {
    crossCheckMessageBinding(compilation, {
      key: messageKey,
      path: `${at}.unavailableMessageKey`,
      owner: subject,
      binding: params,
      member: 'unavailableParams',
    });
  }
  const suggestions = compileSuggestions(compilation, option['suggests'], `${at}.suggests`, {
    description: subject,
    ...(itemFieldId === undefined ? {} : { itemFieldId }),
  });
  slots.push(...suggestions.slots);
  // An option's slots earn the checks a rule's slots earn: a condition is Expr v1 wherever it is
  // authored, so a `rule_ok` outside a gate, an undeclared step fold, a signature digest that
  // binds other targets and a code a closed option domain does not declare are refused here too.
  for (const slot of slots) {
    crossCheckExpression(compilation, slot.path, slot.node, undefined, compilation.layoutTargets);
    crossCheckOptionCodes(compilation, slot.path, slot.node, itemFieldId);
  }
  const states =
    conditionSlot !== undefined ||
    Object.keys(params.nodes).length > 0 ||
    suggestions.suggestions !== undefined ||
    messageKey !== undefined;
  if (!states) return undefined;
  return {
    ...(conditionSlot === undefined ? {} : { availableWhen: conditionSlot.node }),
    ...(messageKey === undefined ? {} : { unavailableMessageKey: messageKey }),
    ...(Object.keys(params.nodes).length === 0 ? {} : { unavailableParams: params.nodes }),
    // The alternate stands only beside the arguments it replaces; a document whose every
    // argument failed to compile already has that refusal and earns no second one.
    ...(withheldMessageKey === undefined || Object.keys(params.nodes).length === 0
      ? {}
      : { unavailableWithheldMessageKey: withheldMessageKey }),
    ...(suggestions.suggestions === undefined ? {} : { suggests: suggestions.suggestions }),
  };
}

/**
 * Compiles every declared option's availability condition, reason message and alternatives.
 *
 * A field whose domain comes from `optionSource` declares no option, so there is no declaration
 * to evaluate: the author's mistake is the pair itself, which the member pass refuses and names.
 * Compiling here would report the same cause twice.
 */
export function compileOptionAvailability(
  compilation: Compilation,
  document: Record<string, unknown>,
): CompiledOptionSlots {
  const compiled = new Map<string, readonly (CompiledOptionAvailability | undefined)[]>();
  for (const [fieldId, declaration] of fieldDeclarations(document)) {
    const options = listAt(declaration.field, 'options');
    if (options.length === 0) continue;
    if (declaration.field['optionSource'] !== undefined) continue;
    const itemFieldId = declaration.rowArray;
    const binding: 'addressable' | 'nested' | 'array-in-row' =
      declaration.arrays.length === 0
        ? 'addressable'
        : declaration.arrays.length > 1
          ? 'nested'
          : textAt(declaration.field, 'primitive') === 'array'
            ? 'array-in-row'
            : 'addressable';
    compiled.set(
      fieldId,
      options.map((option, index) =>
        isRecord(option)
          ? compileOption(
              compilation,
              fieldId,
              itemFieldId,
              binding,
              option,
              `${declaration.path}.options[${String(index)}]`,
            )
          : undefined,
      ),
    );
  }
  return compiled;
}

/**
 * The declared field tree with each option's compiled slots attached.
 *
 * The artifact is narrowed from this tree, so the members travel in the shape the runtime reads
 * while an option that declares none keeps the bytes it had before availability existed.
 */
export function withOptionSlots(fields: unknown, compiled: CompiledOptionSlots): unknown {
  if (!isUnknownArray(fields)) return fields;
  return fields.map((field) => {
    if (!isRecord(field)) return field;
    const fieldId = typeof field['fieldId'] === 'string' ? field['fieldId'] : undefined;
    const slots = fieldId === undefined ? undefined : compiled.get(fieldId);
    const options = field['options'];
    const patched =
      slots === undefined || !isUnknownArray(options)
        ? field
        : {
            ...field,
            options: options.map((option, index) => {
              const slot = slots[index];
              return slot === undefined || !isRecord(option) ? option : { ...option, ...slot };
            }),
          };
    return isUnknownArray(patched['fields'])
      ? { ...patched, fields: withOptionSlots(patched['fields'], compiled) }
      : patched;
  });
}

/**
 * The narrowed field tree with each option's compiled members attached.
 *
 * The document tree states these members in the authored spelling the metaschema admits, so the
 * narrowing from that tree leaves them out. The compiled slots are already the typed values the
 * runtime reads, produced by this compiler, so they are attached here rather than parsed back out
 * of a tree the compile just wrote.
 */
export function withCompiledOptions(
  fields: readonly CompiledField[],
  compiled: CompiledOptionSlots,
): readonly CompiledField[] {
  return fields.map((field) => {
    const slots = compiled.get(field.fieldId);
    const options = field.options;
    return {
      ...field,
      ...(slots === undefined || options === undefined
        ? {}
        : {
            options: options.map((option, index) => {
              const slot = slots[index];
              return slot === undefined ? option : { ...option, ...slot };
            }),
          }),
      ...(field.fields === undefined
        ? {}
        : { fields: withCompiledOptions(field.fields, compiled) }),
    };
  });
}
