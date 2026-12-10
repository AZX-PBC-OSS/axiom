import { AxiomError } from '../../model/errors.js';
import type {
  CompiledField,
  ComputedValue,
  ContextRoot,
  DiagnosticCode,
  FieldItem,
  LiteralDomain,
  Primitive,
  Undetermined,
  UndeterminedRows,
  WireValue,
} from '../../model/types.js';
import {
  isReservedContextRoot,
  RESERVED_CONTEXT_ROOTS,
  toContextRootKey,
} from '../../model/types.js';

/** A declared context root with its nullability resolved. */
export interface ContextRootDeclaration {
  readonly primitive: Primitive;
  readonly nullability: 'required' | 'optional';
  /** The money domain a `money` root declares; absent on every other primitive. */
  readonly currency?: string;
  readonly scale?: number;
  /** The unit domain a `quantity` root declares; required on a quantity root. */
  readonly units?: readonly string[];
  /** The unit a `duration` root declares; absent means `minutes`. */
  readonly unit?: string;
  /** The item domain a scalar or attachment array root declares. */
  readonly items?: FieldItem;
}

/** The declared shape a reader resolves paths against. */
export interface RecordIndex {
  readonly fieldsByPath: ReadonlyMap<string, CompiledField>;
  readonly contextRoots: ReadonlyMap<string, ContextRootDeclaration>;
  /**
   * The values the environment contributes to the reserved context roots.
   * A reserved root with no value reads as undetermined, so a rule that needs the record
   * date fails closed rather than reading an invented one.
   */
  readonly reservedRoots?: ReadonlyMap<string, WireValue>;
  /**
   * The committed ids of one host-assigned array, in array order, `[IDENT-2.1.4]`.
   *
   * An assigned array's identity is the manifest the session owns, not a member of the row,
   * so a reader that must name a row asks the owner rather than deriving one. A natural or
   * value-identified array has no entry and derives its keys from the rows themselves.
   */
  readonly assignedRowKeys?: (fieldId: string) => readonly (string | number)[] | undefined;
}

/**
 * The fields whose value a report may not quote when a rule reads them: a field hidden by a
 * `visible` rule whose policy is `exclude`.
 *
 * `candidates` is the static superset the caller can decide needs a question at all, so a read
 * of any other field costs nothing. `isWithheld` answers the current state for one candidate.
 */
export interface WithheldFields {
  readonly candidates: ReadonlySet<string>;
  readonly isWithheld: (fieldId: string) => boolean;
}

/**
 * The computed-value overlay an evaluation reads through.
 *
 * The reader asks the overlay only after it has resolved access, redaction and container
 * membership, so a masked or hidden computed field is refused by the same policy as any other
 * value and never becomes an oracle for a value the device may not read. `writers` is the
 * static set the artifact declares, so a path that crosses one skips the read cache: an entry
 * appears while the overlay is being built in dependency order, and a cached base value would
 * outlive the writer that replaced it.
 */
export interface ComputedValues {
  /** The writer's result for a declared field, or `undefined` when no entry applies. */
  get(fieldId: string): ComputedValue | undefined;
  /** The writer's result for one row's member, or `undefined` when that row has no entry. */
  getRow(fieldId: string, rowKey: string | number): ComputedValue | undefined;
  /** Every field a writer owns, whether or not it has produced a value yet. */
  readonly writers: ReadonlySet<string>;
}

/**
 * What one path resolved to, before absence, refusal and undetermined state are folded into
 * a value.
 *
 * A `value` here is a canonical wire value: the record reader validates a submitted value
 * against the declaration the path reaches, once for the pass, so every consumer of this
 * union works with a value the wire boundary would have admitted. `UNKNOWN` and `DEFERRED`
 * ride in the same member because a missing required context root is undetermined rather
 * than absent, and that sentinel is not a value of any declared primitive.
 */
export type Resolved =
  | {
      readonly kind: 'value';
      readonly value: WireValue | Undetermined;
      readonly primitive: Primitive;
      /** Access sideband a computed value carries beside its stripped wire tree. */
      readonly withheldMembers?: readonly string[];
      readonly withheldRows?: readonly (readonly string[])[];
      /** The members a writer could not produce, per row, with the sentinel each read states. */
      readonly undeterminedRows?: UndeterminedRows;
      /**
       * The key of each element of a record list, in array order, when the read removed the key
       * from the rows it delivered.
       *
       * A row-exact read removes a member its access withholds, and a natural key is one: the
       * record still names the row through it, so the identity travels beside the delivered rows
       * rather than being re-derived from a list that no longer carries it. A read that left the
       * keys in place states nothing here, and its caller re-derives the identity it holds.
       */
      readonly rowKeys?: readonly (string | number)[];
    }
  | { readonly kind: 'absent'; readonly primitive: Primitive }
  | { readonly kind: 'unreadable'; readonly primitive: Primitive }
  | { readonly kind: 'redacted'; readonly primitive: Primitive };

/**
 * The submission's answer for one path, before any computed overlay is applied.
 *
 * The submission cannot change while an evaluation runs, so this is the part of a read worth
 * remembering: it is validated once per path, and each read that crosses a computed writer
 * re-applies the overlay over it instead of copying and checking the whole tree again.
 *
 * `absent` and `missing` are different facts. A field holding nothing may still have a
 * computed member — a writer produces the container from nothing — while a member below an
 * absent parent cannot be reached by a writer at all, and must not be merged into existence.
 */
export type Submitted =
  | { readonly kind: 'value'; readonly value: WireValue; readonly primitive: Primitive }
  | { readonly kind: 'absent'; readonly primitive: Primitive }
  | { readonly kind: 'missing'; readonly primitive: Primitive };

/**
 * The values the environment supplies to the reserved context roots.
 *
 * They come from the call rather than the record: the record date is the host's
 * and the schema version is the artifact's own.
 */
export function reservedContextValues(
  recordDate: string | undefined,
  schemaVersion: number | undefined,
): ReadonlyMap<string, WireValue> {
  const values = new Map<string, WireValue>();
  if (recordDate !== undefined) values.set('record_date', recordDate);
  if (schemaVersion !== undefined) values.set('schema_version', schemaVersion);
  return values;
}

/** Indexes every declared field by its dotted path, containers included. */
export function indexFields(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const fieldsByPath = new Map<string, CompiledField>();
  const visit = (members: readonly CompiledField[], prefix: string): void => {
    for (const field of members) {
      const path = prefix === '' ? field.fieldId : `${prefix}.${field.fieldId}`;
      fieldsByPath.set(path, field);
      visit(field.fields ?? [], path);
    }
  };
  visit(fields, '');
  return fieldsByPath;
}
/**
 * Indexes the declared context roots by the path an expression reads, defaulting nullability
 * to required. A document may spell a root with or without its leading `context.` segment —
 * both are legal under and the compiler resolves `context.<path>` against the
 * bare path — so the reader keys every root the same way and the two spellings describe one
 * root rather than a declaration the runtime cannot find.
 */
export function indexContextRoots(
  roots: readonly ContextRoot[] | undefined,
): ReadonlyMap<string, ContextRootDeclaration> {
  const declarations = new Map<string, ContextRootDeclaration>();
  // The reserved roots are readable without declaration, and the compiler
  // refuses a schema that declares one, so a declaration reaching here is an artifact the
  // compiler never emitted: the reserved entry wins rather than letting it state a different
  // primitive for a value the environment supplies.
  for (const root of RESERVED_CONTEXT_ROOTS) {
    declarations.set(root.path, { primitive: root.primitive, nullability: 'required' });
  }
  for (const root of roots ?? []) {
    const path = toContextRootKey(root.path);
    if (isReservedContextRoot(path)) continue;
    declarations.set(path, {
      primitive: root.primitive,
      nullability: root.nullability ?? 'required',
      ...(root.currency === undefined ? {} : { currency: root.currency }),
      ...(root.scale === undefined ? {} : { scale: root.scale }),
      ...(root.units === undefined ? {} : { units: root.units }),
      ...(root.unit === undefined ? {} : { unit: root.unit }),
      ...(root.items === undefined ? {} : { items: root.items }),
    });
  }
  return declarations;
}

/** The item members of every declared array, so a row target can find its container once. */
export function buildItemContainers(
  fieldsByPath: ReadonlyMap<string, CompiledField>,
): ReadonlyMap<string, readonly string[]> {
  const containers = new Map<string, string[]>();
  for (const [path, field] of fieldsByPath) {
    if (field.primitive !== 'array') continue;
    for (const member of field.fields ?? []) {
      const paths = containers.get(member.fieldId);
      if (paths === undefined) containers.set(member.fieldId, [path]);
      else paths.push(path);
    }
  }
  return containers;
}

/**
 * The declaration path of every leaf `fieldId`. A rule and a `FieldRef` name a
 * field by its identifier, which is a member of a record or item declaration rather than a path;
 * the document's identifiers are unique across every nesting level, so one identifier names one
 * declaration. A hand-built artifact that declares two is recorded as two, so a reference it
 * cannot resolve fails closed instead of taking whichever declaration the walk reached first.
 */
export function buildDeclarationPaths(
  fieldsByPath: ReadonlyMap<string, CompiledField>,
): ReadonlyMap<string, readonly string[]> {
  const paths = new Map<string, string[]>();
  for (const [path, field] of fieldsByPath) {
    const declared = paths.get(field.fieldId);
    if (declared === undefined) paths.set(field.fieldId, [path]);
    else declared.push(path);
  }
  return paths;
}

/** The declared natural-key member of an array, if it has one. */
export function naturalKeyMember(field: CompiledField): string | undefined {
  const declaration = field.rowKey;
  if (declaration?.mode !== 'natural' || declaration.fieldId === undefined) return undefined;
  return declaration.fieldId;
}

/**
 * One container's undetermined state from its members: `UNKNOWN` beats `DEFERRED`, because a
 * missing local reading is a stronger refusal than a value computed elsewhere.
 */
export function foldUndetermined(
  pending: Undetermined | undefined,
  next: Undetermined,
): Undetermined {
  if (pending === undefined) return next;
  return pending.undetermined === 'UNKNOWN' ? pending : next;
}

/**
 * Whether a path reads a context root rather than a declared record field. The declared roots
 * own the `context.` prefix wherever they claim a path, but `context` is not a reserved word
 * and makes every declared field a read root, so a path no root
 * declares reads the record field of that name instead. The compiler resolves the same way, so
 * a guard that type-checks against a field called `context` is readable here; and every
 * consumer that classifies a path — the reader and the derived read set alike — asks this one
 * function rather than testing the prefix itself.
 */
export function isContextRootPath(path: string, index: RecordIndex): boolean {
  const segments = path.split('.');
  if (segments[0] !== 'context') return false;
  if (index.contextRoots.has(segments.slice(1).join('.'))) return true;
  return !index.fieldsByPath.has('context');
}

/** The declared array path's item domain, when the declaration states one. */
export function elementDomainOfField(field: CompiledField | undefined): LiteralDomain | undefined {
  return field?.primitive === 'array' ? field.items?.primitive : undefined;
}

/**
 * The declared path a leaf `fieldId` names: a rule and a `FieldRef` name a
 * field by its identifier, so the path a record, item or nested declaration gives it has to be
 * resolved before it can be read. No declaration, or two sharing one identifier, is refused
 * rather than read as a path that happens to spell the identifier.
 */
export function declarationPathOf(
  declarationPaths: ReadonlyMap<string, readonly string[]>,
  fieldId: string,
): string {
  const paths = declarationPaths.get(fieldId) ?? [];
  const [only] = paths;
  if (paths.length !== 1 || only === undefined) {
    throw new AxiomError('ENGINE_ERROR', `no single declared field is named ${fieldId}`, fieldId);
  }
  return only;
}

/** Where the reader reports a refused access, so the caller's report carries it. */
export type AccessDeniedSink = (code: DiagnosticCode, fieldId: string) => void;

/**
 * Whether a field's `visible` rules leave it visible. The reader answers
 * relevance but does not own rules, so the schema that declares them supplies the answer.
 * The seam is total: every field it is asked about gets a decided visible or hidden.
 */
export type FieldVisibility = (fieldId: string) => boolean;

/**
 * The visibility answer for a reader that holds no rules: standalone guard evaluation and
 * signature verification read an expression outside any schema's rules, so no `visible`
 * rule can hide a field from them.
 */
export const NO_VISIBLE_RULES: FieldVisibility = () => true;
