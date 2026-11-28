import type {
  CompiledField,
  CompiledMessageEntry,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import type { ComputedWriterIndex } from './computed.js';
import type { SchemaDiagnostic } from '../schema/validate.js';
import type { CompileWarning } from './warning.js';

/** The compiler's per-document state: diagnostics, warnings, declarations and compiled messages. */
export interface Compilation {
  readonly diagnostics: SchemaDiagnostic[];
  /**
   * Findings that never refuse the document. Kept apart from `diagnostics` because `ok` is
   * decided by the diagnostics alone; a deprecation or an undecided fold is advice, not a defect.
   */
  readonly warnings: CompileWarning[];
  readonly declarations: ExpressionDeclarations;
  /** The table ids the document itself declares, `schema.v1.json` `datasetRef`. */
  readonly declaredTables: ReadonlySet<string>;
  /** The version the document pins each declared table to; one pin per table. */
  readonly pinnedVersions: ReadonlyMap<string, number>;
  /** The table ids the caller supplied a compiled declaration for. */
  readonly suppliedTables: ReadonlySet<string>;
  /** The versions the caller supplied for each table, so a pin can be matched. */
  readonly suppliedVersions: ReadonlyMap<string, ReadonlySet<number>>;
  readonly messages: Record<string, Record<string, CompiledMessageEntry>>;
  readonly options: ReadonlyMap<string, readonly string[]>;
  /** The fields whose domain is dynamic, so a branch check has nothing to compare against. */
  readonly dynamicOptions: ReadonlySet<string>;
  readonly declaredFieldPaths: ReadonlyMap<string, CompiledField>;
  /** The declared value path of every document-wide field id, including fields records hold. */
  readonly declaredPathsById: ReadonlyMap<string, string>;
  readonly fieldsById: ReadonlyMap<string, CompiledField>;
  /** The array each declared field sits inside, so a write to a row member can name its row. */
  readonly rowContainers: ReadonlyMap<string, string>;
  /** The target list each `signature_capture` field declares. */
  readonly signatureCovers: ReadonlyMap<string, readonly string[]>;
  readonly ruleIds: Set<string>;
  /** The pure computed fields a slot may inline, and the rule that owns each produced value. */
  readonly computed: ComputedWriterIndex;
  /**
   * Every layout `stepId` and layout `sectionId` the document declares, so a step fold named
   * anywhere (a rule, a declaration condition or a `rowsFrom`) resolves against one set.
   */
  readonly layoutTargets: ReadonlySet<string>;
  /** Whether this build admits `matches` (`CompileOptions.allowRegex`). */
  readonly allowRegex: boolean;
}

export function refuse(
  compilation: Compilation,
  code: SchemaDiagnostic['code'],
  path: string,
  detail: string,
  extra: Omit<SchemaDiagnostic, 'code' | 'path' | 'detail'> = {},
): void {
  compilation.diagnostics.push({ code, path, detail, ...extra });
}
