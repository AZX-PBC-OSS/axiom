import { rowKeyToken } from '@azx-pbc/axiom-runtime';
import type {
  FormFieldState,
  FormGateState,
  FormRowState,
  FormScreenState,
  ReportFacts,
} from '@azx-pbc/axiom-runtime';

/**
 * The derived-state slices warning projection reads.
 *
 * A compiled session, a preview session and the runtime's own `FormState` all satisfy it, so a
 * headless caller can hand `deriveFormWarnings` one of any of them without narrowing or casts.
 */
export interface WarningFormState {
  readonly report: Pick<ReportFacts, 'rules'>;
  readonly fields: readonly FormFieldState[];
  readonly gates: readonly FormGateState[];
  readonly screens: readonly FormScreenState[];
}

/**
 * The declaration list indexed by field.
 *
 * A slice, a warning or a write that resolves five hundred fields would otherwise scan the array
 * once per field; one pass over the declarations answers them all.
 */
export function fieldsByIdOf(form: WarningFormState): ReadonlyMap<string, FormFieldState> {
  return new Map(form.fields.map((entry) => [entry.fieldId, entry] as const));
}

/**
 * The row count above which a built lookup repays its allocation.
 *
 * Below it a scan answers in fewer steps than building a table of eight entries, and building
 * one per read would cost more than the writes it serves. The bound is compared against the
 * array a read actually holds, so a form whose arrays are small allocates nothing here.
 */
const LINEAR_ROW_THRESHOLD = 8;

/**
 * One snapshot's field and row lookups, built as they are first needed.
 *
 * The index captures one immutable derived form snapshot: it holds no entry outside that snapshot,
 * so a value derived from one form can never be answered out of another. A caller that reads
 * several entries of one form builds one index for the whole snapshot; a lone lookup pays one
 * scan, never one per call. Its tables are keyed by the `FormFieldState` object the caller already
 * holds, so a lookup names the exact entry the declaration list would have found, and a form that
 * states no rows allocates no table at all.
 */
export interface FormStateIndex {
  /** The declaration one field id names, or `undefined` when the snapshot declares none. */
  field(fieldId: string): FormFieldState | undefined;
  /** One row of a declaration, by the wire identity the declaration addresses it with. */
  row(field: FormFieldState, rowKey: string | number): FormRowState | undefined;
  /** Whether an array addresses one row key, so a member of it has a binding there. */
  hasAddressableRow(container: FormFieldState, rowKey: string | number): boolean;
}

/**
 * Builds one form snapshot's index, optionally over a declaration table the caller already has.
 *
 * `existingById` lets a caller that already paid for `fieldsByIdOf(form)` hand its map in rather
 * than have this index build a second one. When it is omitted the table is built on the first
 * `field()` call, so a caller that only asks row questions never builds it.
 */
export function createFormStateIndex(
  form: WarningFormState,
  existingById?: ReadonlyMap<string, FormFieldState>,
): FormStateIndex {
  let byId = existingById;
  /** The row table of each declaration, built on its first lookup past the linear bound. */
  const rowMaps = new Map<FormFieldState, ReadonlyMap<string, FormRowState>>();
  /** The addressed keys of each array, built on the same terms. */
  const addressableSets = new Map<FormFieldState, ReadonlySet<string>>();

  return {
    field(fieldId: string): FormFieldState | undefined {
      byId ??= fieldsByIdOf(form);
      return byId.get(fieldId);
    },

    row(field: FormFieldState, rowKey: string | number): FormRowState | undefined {
      const rows = field.rows;
      if (rows === undefined || rows.length === 0) return undefined;
      const token = rowKeyToken(rowKey);
      if (rows.length <= LINEAR_ROW_THRESHOLD) {
        return rows.find((entry) => rowKeyToken(entry.rowKey) === token);
      }
      let table = rowMaps.get(field);
      if (table === undefined) {
        const built = new Map<string, FormRowState>();
        // First match wins, exactly as `.find` answers: a duplicated key names one row, and
        // that row is the first the declaration lists.
        for (const entry of rows) {
          const entryToken = rowKeyToken(entry.rowKey);
          if (!built.has(entryToken)) built.set(entryToken, entry);
        }
        rowMaps.set(field, built);
        table = built;
      }
      return table.get(token);
    },

    hasAddressableRow(container: FormFieldState, rowKey: string | number): boolean {
      const keys = container.addressableRows;
      if (keys === undefined || keys.length === 0) return false;
      const token = rowKeyToken(rowKey);
      if (keys.length <= LINEAR_ROW_THRESHOLD) {
        return keys.some((key) => rowKeyToken(key) === token);
      }
      let addresses = addressableSets.get(container);
      if (addresses === undefined) {
        const built = new Set<string>();
        for (const key of keys) built.add(rowKeyToken(key));
        addressableSets.set(container, built);
        addresses = built;
      }
      return addresses.has(token);
    },
  };
}
