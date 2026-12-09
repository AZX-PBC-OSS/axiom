import { DEFAULT_EVIDENCE_TIER, isRecord } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledMessageEntry,
  CompiledRule,
  CompiledSchema,
  CompositionReport,
  ContextRoot,
  DatasetRef,
  LayoutNode,
} from '@azx-pbc/axiom-runtime';
import { documentContextRoot } from '../schema/validate.js';
import { compiledTargetOf } from './artifact-members.js';
import { listAt, textAt } from '../document-read.js';

/** The declared context roots, in the form the artifact carries them. */
export function documentContextRoots(document: Record<string, unknown>): readonly ContextRoot[] {
  const context = document['context'];
  if (!isRecord(context)) return [];
  return listAt(context, 'roots').map((root) => {
    if (!isRecord(root))
      throw new Error('the compiled document carries a context root that is not an object');
    return documentContextRoot(root);
  });
}

/** The tables the artifact pins, each with the version and the canonical digest it binds. */
function compiledDatasets(document: Record<string, unknown>): readonly DatasetRef[] {
  return listAt(document, 'datasets')
    .filter(isRecord)
    .map((ref) => {
      const tableId = textAt(ref, 'tableId');
      const tableVersion = ref['tableVersion'];
      const sha256 = ref['sha256'];
      if (
        tableId === undefined ||
        typeof tableVersion !== 'number' ||
        !Number.isSafeInteger(tableVersion) ||
        typeof sha256 !== 'string'
      ) {
        throw new Error(
          'the compiled document carries a dataset reference without an identity or digest',
        );
      }
      return { tableId, tableVersion, sha256 };
    });
}

/**
 * The artifact the runtime consumes: the validated tree narrowed member by member.
 *
 * Every value here has just passed the artifact check (`validateCompiledArtifact`), so a member
 * that cannot be narrowed is a compiler defect and fails loudly instead of shipping a
 * half-artifact. The members the compile already typed — the declared fields with their compiled
 * slots, the rules, the message catalogue and the layout — are passed in rather than re-encoded.
 */
export function compiledSchemaOf(
  schema: Record<string, unknown>,
  compiled: {
    readonly fields: readonly CompiledField[];
    readonly rules: readonly CompiledRule[];
    readonly messages: Readonly<Record<string, Readonly<Record<string, CompiledMessageEntry>>>>;
    readonly layout: readonly LayoutNode[];
    readonly producerVersion?: string;
    readonly composition?: CompositionReport;
  },
): CompiledSchema {
  const schemaId = textAt(schema, 'schemaId');
  const schemaVersion = schema['schemaVersion'];
  if (typeof schemaId !== 'string' || typeof schemaVersion !== 'number') {
    throw new Error('the compiled document lost its schemaId or schemaVersion');
  }
  if (schema['exprVersion'] !== 1) {
    throw new Error('the compiled document is not Expr v1');
  }
  const target = compiledTargetOf(schema['target']);
  const roots = documentContextRoots(schema);
  const datasets = compiledDatasets(schema);
  const layout = compiled.layout;
  const titleKey = textAt(schema, 'titleKey');
  const onHide = textAt(schema, 'onHide');
  const locales = listAt(schema, 'locales').filter(
    (locale): locale is string => typeof locale === 'string',
  );
  const defaultLocale = textAt(schema, 'defaultLocale');
  const primaryGateId = textAt(schema, 'primaryGateId');
  const primaryScreenId = textAt(schema, 'primaryScreenId');
  return {
    schemaId,
    schemaVersion,
    exprVersion: 1,
    ...(compiled.producerVersion === undefined
      ? {}
      : { producerVersion: compiled.producerVersion }),
    // The default is never materialised: a server artifact states no target, and a device
    // artifact is the one a publisher must refuse, so the member is emitted only when a caller
    // asked for something other than the default. The composed tree carried it either way, so
    // the artifact check saw the tier before this narrowing applied the runtime's default.
    ...(target === DEFAULT_EVIDENCE_TIER ? {} : { target }),
    fields: compiled.fields,
    ...(locales.length === 0 ? {} : { locales }),
    ...(defaultLocale === undefined ? {} : { defaultLocale }),
    ...(primaryGateId === undefined ? {} : { primaryGateId }),
    ...(primaryScreenId === undefined ? {} : { primaryScreenId }),
    ...(titleKey === undefined ? {} : { titleKey }),
    ...(roots.length === 0 ? {} : { context: { roots } }),
    ...(layout.length === 0 ? {} : { layout }),
    ...(compiled.rules.length === 0 ? {} : { rules: compiled.rules }),
    ...(Object.keys(compiled.messages).length === 0 ? {} : { messages: compiled.messages }),
    ...(datasets.length === 0 ? {} : { datasets }),
    ...(onHide !== 'preserve' && onHide !== 'exclude' ? {} : { onHide }),
    ...(compiled.composition === undefined ? {} : { composition: compiled.composition }),
  };
}
