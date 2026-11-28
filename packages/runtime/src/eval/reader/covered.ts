import { AxiomError } from '../../model/errors.js';
import type { CompiledField, FieldRef, WireValue } from '../../model/types.js';
import { isUndetermined } from '../../model/types.js';
import { isWireArray, wireMembers } from '../../model/values.js';
import { rowKeyToken } from '../../model/wire.js';
import { ABSENT, valueOf } from '../expr/value.js';
import type { Evaluated } from '../expr/value.js';
import { addressingOfItems } from '../addressing.js';
import { buildItemContainers } from './declarations.js';
import type { RecordIndex } from './declarations.js';

/**
 * The key list one declaration's element list answers, memoised per immutable list.
 */
type KeyCache = WeakMap<readonly WireValue[], readonly (string | number)[] | null>;

/**
 * Row identity for covered targets: the canonical keys of one array, and the read a
 * `(fieldId, rowKey)` reference names. A reference inside an array item is matched on its
 * identity, never on a position; a key no row carries, or one two rows share, is not a
 * reference this reader can satisfy.
 *
 * The keys are the row-addressing authority's answer for the list this reader resolved —
 * access and the computed overlay already applied — so the answer a covered target is matched
 * against is the one a rule is allowed to see, and never a second derivation of its own.
 */
export class CoveredTargets {
  private readonly index: RecordIndex;
  private readonly read: (path: string) => Evaluated;
  private readonly declarationPathOf: (fieldId: string) => string;
  /** Item member fieldId to the arrays declaring it, built when a row target is read. */
  private itemContainers: ReadonlyMap<string, readonly string[]> | undefined;
  /**
   * Derived keys of one declared array, kept per immutable element list. One reader resolves one
   * identity answer, so a list a read returned is named by the same keys for its lifetime.
   * `null` records a list the authority could not address, so the refusal is not re-derived.
   */
  private readonly derivedKeys = new WeakMap<CompiledField, KeyCache>();
  /** Row positions by wire-typed key, built once per array rather than scanned per target. */
  private readonly rowPositions = new Map<string, ReadonlyMap<string, number>>();

  constructor(
    index: RecordIndex,
    read: (path: string) => Evaluated,
    declarationPathOf: (fieldId: string) => string,
  ) {
    this.index = index;
    this.read = read;
    this.declarationPathOf = declarationPathOf;
  }

  /**
   * The canonical row keys of one declared array in array order. `undefined` means the rows
   * cannot be identified here — no identity is declared, a row has no key member, or two rows
   * share one — so a caller that needs identity fails closed instead of falling back to a
   * position. An assigned array answers from the manifest its owner committed.
   */
  rowKeysOf(arrayPath: string): readonly (string | number)[] | undefined {
    const field = this.arrayDeclaration(arrayPath);
    if (field === undefined) return undefined;
    const array = this.read(arrayPath);
    if (array.kind !== 'value' || !isWireArray(array.value)) return undefined;
    const cached = this.derivedKeys.get(field)?.get(array.value);
    if (cached !== undefined) return cached ?? undefined;
    const addressing = addressingOfItems(
      field,
      array.value,
      this.index.assignedRowKeys?.(field.fieldId),
    );
    const keys =
      addressing.outcome === 'addressed' ? addressing.rows.map((row) => row.rowKey) : null;
    const byList: KeyCache = this.derivedKeys.get(field) ?? new WeakMap();
    byList.set(array.value, keys);
    this.derivedKeys.set(field, byList);
    return keys ?? undefined;
  }

  /**
   * The canonical row key of one item of a declared array, or `undefined` when the row cannot
   * be identified here.
   */
  rowKeyOf(arrayPath: string, index: number): string | number | undefined {
    return this.rowKeysOf(arrayPath)?.[index];
  }

  /** Reads the value a covered target names. */
  readTarget(ref: FieldRef): Evaluated {
    if (ref.rowKey === undefined) return this.read(this.declarationPathOf(ref.fieldId));
    const arrayPath = this.arrayDeclaringItemField(ref.fieldId);
    if (arrayPath === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `no declared array has one item field ${ref.fieldId}`,
        ref.fieldId,
      );
    }
    const field = this.arrayDeclaration(arrayPath);
    if (field === undefined) {
      throw new AxiomError('ENGINE_ERROR', `no array is declared at ${arrayPath}`, arrayPath);
    }
    const array = this.read(arrayPath);
    if (array.kind === 'absent') return ABSENT;
    if (isUndetermined(array.value)) return array;
    if (!isWireArray(array.value)) {
      throw new AxiomError('ENGINE_ERROR', `${arrayPath} is not a list`, arrayPath);
    }
    const token = rowKeyToken(ref.rowKey);
    const keys = this.rowKeysOf(arrayPath);
    if (keys === undefined || keys.length !== array.value.length) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `the covered target names a rowKey, but ${arrayPath} has no reconcileable row identity`,
        arrayPath,
      );
    }
    const index = this.positionsOf(arrayPath, keys).get(token);
    if (index === undefined) return ABSENT;
    const item = array.value[index];
    if (item === undefined) return ABSENT;
    const members = wireMembers(item);
    const matched = members?.[ref.fieldId];
    if (matched === undefined) return ABSENT;
    const member = field.fields?.find((candidate) => candidate.fieldId === ref.fieldId);
    return valueOf(matched, member?.primitive);
  }

  /** Indexes one array's keys once, refusing a duplicate rather than choosing a row. */
  private positionsOf(
    arrayPath: string,
    keys: readonly (string | number)[],
  ): ReadonlyMap<string, number> {
    const cached = this.rowPositions.get(arrayPath);
    if (cached !== undefined) return cached;
    const positions = new Map<string, number>();
    for (const [index, key] of keys.entries()) {
      const token = rowKeyToken(key);
      if (positions.has(token)) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `more than one row of ${arrayPath} carries the covered rowKey`,
          arrayPath,
        );
      }
      positions.set(token, index);
    }
    this.rowPositions.set(arrayPath, positions);
    return positions;
  }

  /** The declared array at `path`, when one is declared there. */
  private arrayDeclaration(path: string): CompiledField | undefined {
    const field = this.index.fieldsByPath.get(path);
    return field !== undefined && field.primitive === 'array' ? field : undefined;
  }

  /**
   * The one array declaring `fieldId` as an item member. `undefined` when none does or when
   * more than one does, because a reference an artifact answers two ways is not a reference.
   */
  private arrayDeclaringItemField(fieldId: string): string | undefined {
    const containers = this.itemContainers ?? buildItemContainers(this.index.fieldsByPath);
    this.itemContainers = containers;
    const paths = containers.get(fieldId);
    if (paths === undefined || paths.length !== 1) return undefined;
    return paths[0];
  }
}
