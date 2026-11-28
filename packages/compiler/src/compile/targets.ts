import type { CompiledField, Primitive } from '@azx-pbc/axiom-runtime';
import type { StaticType } from '../expr/typecheck.js';
import { arrayElementType, staticTypeOf, typeName, unify } from '../expr/typecheck/types.js';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';

/**
 * Whether an expression's static type can be written to the target field without conversion.
 *
 * `null` is the empty value of every domain and an empty list is the empty
 * value of an array, so both fit any target. A container is accepted when every member the
 * expression may carry is a declared member of the target with the same primitive: a member
 * the target does not declare would be refused by the wire reader, and a target member the
 * expression omits is simply absent. Nothing else matches, because no conversion runs
 * between the produced value and the field it is written to.
 *
 * A measured primitive is one level deeper than its primitive: `money`, `quantity` and
 * `duration` each carry a domain the wire reader enforces, so the writer must produce a value
 * that domain admits. `unify` is the same algebra the operators use, and an `unknown` slot
 * unifies with anything — so a lookup output or a literal with no pinned spelling stays legal
 * and the runtime decides, while two pinned, disjoint domains are refused here.
 */
function matchesDeclaration(field: CompiledField, type: StaticType): boolean {
  if (type.kind === 'primitive') {
    return (
      type.primitive === 'null' ||
      (type.primitive === field.primitive && unify(staticTypeOf(field), type) !== undefined)
    );
  }
  if (type.kind === 'record') {
    return field.primitive === 'record' && !type.open && declaresMembers(field, type.fields);
  }
  // Only an empty list literal has no element domain while still guaranteeing the target's
  // item shape. An open context array also has no static element domain, but its runtime
  // members are unknown and cannot be written into a closed array without validation.
  if (type.element === undefined) return field.primitive === 'array' && !type.open;
  if (field.primitive !== 'array' || type.open) return false;
  if (type.element.kind === 'record') {
    return (
      field.items === undefined && !type.element.open && declaresMembers(field, type.element.fields)
    );
  }
  if (type.element.kind !== 'primitive') return false;
  // A scalar array writes its declared item domain without conversion. `null` is the empty
  // value of every item primitive; a record array cannot use this arm because its rows are
  // closed records rather than nullable scalar items.
  if (field.items === undefined) return false;
  if (type.element.primitive === 'null') return true;
  if (type.element.primitive !== field.items.primitive) return false;
  const targetElement = arrayElementType(field);
  return targetElement !== undefined && unify(targetElement, type.element) !== undefined;
}

/** Whether every member one type may carry is a declared member of the container. */
function declaresMembers(container: CompiledField, members: readonly CompiledField[]): boolean {
  const declared = container.fields ?? [];
  return members.every((member) => {
    const target = declared.find((candidate) => candidate.fieldId === member.fieldId);
    return target !== undefined && matchesDeclaration(target, staticTypeOf(member));
  });
}

/**
 * How a refusal names the target: its primitive, or the domain that decides the comparison when
 * the primitive is a measured one. A money, quantity or duration writer that names only the
 * primitive tells the author nothing they did not already know.
 *
 * `type` is passed rather than derived from the declaration so an array element can be described
 * by its own item domain. That type carries no source field id: the array is the field the
 * document declares, and naming it beside an element's quantity or duration domain would read as
 * though the array itself were the measured field.
 */
function targetDescription(type: StaticType, primitive: Primitive): string {
  return type.kind === 'primitive' &&
    (type.primitive === 'money' || type.primitive === 'quantity' || type.primitive === 'duration')
    ? `whose domain is ${typeName(type)}`
    : `whose primitive is ${primitive}`;
}

/**
 * Whether a ref addresses one element of a scalar array rather than the declaration itself.
 *
 * An array declared inside another array's row is itself the member that row key addresses; only
 * an array outside any enclosing row uses its own key to address an element.
 */
export function isArrayElementTarget(
  compilation: Compilation,
  declaration: CompiledField,
  rowKey: string | number | undefined,
): boolean {
  return (
    rowKey !== undefined &&
    declaration.primitive === 'array' &&
    declaration.items !== undefined &&
    compilation.rowContainers.get(declaration.fieldId) === undefined
  );
}

/**
 * A writer's target the expression cannot produce is refused here rather than at the host, which
 * would have to coerce it or fail on a value the artifact declared.
 *
 * `subject` names who writes, because the same check serves a rule's own writer and an alternative
 * that suggests a value: the refusal has to name the declaration the author can repair.
 *
 * @returns whether a refusal was reported, so a caller that must omit the whole construct it is
 * building knows the slot did not compile.
 */
export function rejectTargetMismatch(
  compilation: Compilation,
  fieldId: string,
  type: StaticType,
  path: string,
  subject: string,
  rowKey?: string | number,
): boolean {
  const declaration = compilation.fieldsById.get(fieldId);
  // An unknown target is already named by the declaration check, which runs before this.
  if (declaration === undefined) return false;
  // A row key on a scalar array outside any enclosing row addresses one element, whose domain is
  // `items`, not the list container. A nested scalar array is instead the outer row member itself.
  const item = isArrayElementTarget(compilation, declaration, rowKey)
    ? declaration.items
    : undefined;
  const target =
    item === undefined
      ? declaration
      : {
          fieldId: declaration.fieldId,
          primitive: item.primitive,
          ...(item.currency === undefined ? {} : { currency: item.currency }),
          ...(item.scale === undefined ? {} : { scale: item.scale }),
          ...(item.units === undefined ? {} : { units: item.units }),
          ...(item.unit === undefined ? {} : { unit: item.unit }),
        };
  if (matchesDeclaration(target, type)) return false;
  const describedType =
    item === undefined
      ? staticTypeOf(target)
      : (arrayElementType(declaration) ?? staticTypeOf(target));
  refuse(
    compilation,
    'TYPE_MISMATCH',
    path,
    `${subject} writes field \`${fieldId}\`, ${targetDescription(describedType, target.primitive)}, but the expression produces ${typeName(type)}; no conversion runs between the two, so the expression must produce the target's own type`,
    { expected: target.primitive },
  );
  return true;
}
