import {
  artifactBehaviour,
  AXIOM_VERSION,
  DEFAULT_EVIDENCE_TIER,
  inspectDeps,
  isRecord,
  isVersionText,
} from '@azx-pbc/axiom-runtime';
import type { CompiledMessageEntry, CompiledRule, CompositionReport } from '@azx-pbc/axiom-runtime';
import { compiledSchemaOf } from './compile/artifact.js';
import { validateCompiledArtifact } from './compile/artifact-members.js';
import type { Compilation } from './compile/compilation.js';
import { refuse } from './compile/compilation.js';
import { computedFieldIndex } from './compile/computed.js';
import {
  compileOptionAvailability,
  withCompiledOptions,
  withOptionSlots,
} from './compile/option-availability.js';
import { compileRowsFrom, withRowsFrom } from './compile/rows-from.js';
import { crossCheckParamslessMessages, crossCheckRule } from './compile/cross-checks.js';
import type { MessageUse } from './compile/cross-checks.js';
import { deadWeightWarnings } from './compile/dead-weight.js';
import {
  declarationsOf,
  declaredOptions,
  declaredSignatureCovers,
  dynamicOptionFields,
  fieldsById,
  fieldsByPath,
  rowContainers,
} from './compile/declarations.js';
import {
  artifactDatasetPins,
  declaredTablesOf,
  pinnedVersionsOf,
  suppliedDigestsOf,
  suppliedTablesOf,
  suppliedVersionsOf,
} from './compile/datasets.js';
import { listAt, textAt } from './document-read.js';
import { crossCheckItemTargets } from './compile/item-targets.js';
import { checkDeclaredMessages, declarationRules } from './compile/declaration-rules.js';
import { compileMessages } from './compile/messages.js';
import { declaredEvidenceOf } from './publish/readiness.js';
import type { CompiledRuleEntry } from './compile/rules.js';
import { clientStub, compileRule } from './compile/rules.js';
import type {
  CompileFailure,
  CompileOptions,
  CompileResult,
  CompileSuccess,
} from './compile/types.js';
import { nonTextSourceDetail } from './ingest/document.js';
import { compileLayout } from './layout/compile.js';
import { layoutShapeContext } from './layout/context.js';
import { declaredFoldTargets, readLayout } from './layout/read.js';
import { layoutShapeErrors } from './layout/shape.js';
import { DATASET_DECLARATION_CHANNELS } from './schema/dataset-declaration.js';
import { declarationWarnings } from './schema/declaration-warnings.js';
import { compiledDocumentOnHide, declaredFieldList } from './schema/document.js';
import { capabilityDiagnostics } from './schema/capabilities.js';
import { isAcceptedInspection } from './schema/diagnostic.js';
import type { Inspection } from './schema/diagnostic.js';
import { inspectSchemaDocument } from './schema/validate.js';

/**
 * Compiles a schema document into the artifact `@azx-pbc/axiom-runtime` evaluates.
 *
 * Compilation runs four stages over the authored document:
 *
 * 1. Ingestion and closed metaschema validation, plus the document checks no JSON Schema
 * keyword can express — declarations, row keys, message keys and every embedded vector's
 * values (`schema/validate.ts`). The document may be spelled in restricted JSON or in YAML;
 * both front doors produce one plain value and the same walk, so the artifact cannot depend on
 * which one the author used (`ingest/`).
 * 2. The language: every authored Expr v1 slot is parsed and statically typed against the
 * document's own fields, context roots and datasets, and every authored ICU MF1 message
 * is compiled to a data-only AST (`messages/compile.ts`). `rule_ok`/`no_blocking` are
 * admitted only inside a gate rule, and the rules and message branches they name must
 * exist. The layout's chrome expressions compile through the same path, after the
 * structural walk (`layout/`).
 * 3. The cross-checks that relate one declaration to another: a table an expression names
 * must have a compiled declaration, and a message argument must be bound by the rule — or
 * the layout node — that raises it.
 * 4. The artifact: computed cycles, an item rule that reads its own target and duplicate
 *    writers are refused, a client target replaces every server-tier rule with a `DEFERRED`
 *    stub, and the derived dependency graph is emitted beside the schema.
 *
 * This entry holds the stages together; the public result shape is `compile/types`, the
 * per-document state `compile/compilation`, rule compilation `compile/rules`, the layout
 * grammar, read, shape and expression stages `layout/`, and the cross-checks and artifact
 * narrowing their own modules under `compile/`. The branches this compile's vectors declare are
 * stated by `publish/readiness`, whose fold `publish/verify` also derives the publish verdict
 * from over evidence it executed: a compile states declared evidence, never readiness.
 */

export type {
  CompileCapabilities,
  CompileFailure,
  CompileOptions,
  CompileResult,
  CompileSuccess,
  CompileWarning,
  DeclaredEvidence,
  PublishGap,
} from './compile/types.js';

/**
 * Compiles a document that already passed ingestion and the metaschema.
 * Every stage reports into one diagnostic list, so one compile names every reason the
 * document cannot be published rather than the first.
 */
function compileInspectedDocument(
  document: Record<string, unknown>,
  options: CompileOptions,
  composition?: CompositionReport,
): CompileResult {
  // The producer stamp is the runtime's package-skew key, so a malformed one would produce an
  // artifact every runtime refuses after it has already been written. Refuse it at the compile,
  // where the caller can fix the value. `undefined` selects this build's release, and `null`
  // omits the member by design, so neither arm reaches the version check.
  const producerVersion =
    options.producerVersion === undefined ? AXIOM_VERSION : options.producerVersion;
  if (producerVersion !== null && !isVersionText(producerVersion)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SCHEMA_INVALID',
          path: '$',
          detail: `producerVersion must be a release version such as 1.2.3; received ${JSON.stringify(producerVersion)}`,
        },
      ],
      warnings: [],
    };
  }
  // A capability policy is a build configuration, so it refuses before any expression, message
  // or layout work runs: a document that cannot ship under this policy has no reason to pay for
  // language compilation, and the refusal names the declaration rather than a derived error.
  const capabilityRefusals = capabilityDiagnostics(document, options.capabilities);
  if (capabilityRefusals.length > 0) {
    return { ok: false, diagnostics: capabilityRefusals, warnings: [] };
  }
  const declarations = declarationsOf(document, options.datasets ?? []);
  const declaredFieldPaths = fieldsByPath(declarations.fields ?? []);
  const declaredPathsById = new Map<string, string>();
  for (const [path, field] of declaredFieldPaths) declaredPathsById.set(field.fieldId, path);
  // The layout is read once, before any expression compiles: a step fold names a step or a
  // section the layout declares (`RULES-1.1.12`), so the target ids are part of the state every
  // slot reads. The structural walk and the layout compile still run after the rules, so one
  // compile states the same diagnostics in the same order.
  const rawLayout = readLayout(document);
  const layoutTargetIds = declaredFoldTargets(rawLayout);
  const messages: Record<string, Record<string, CompiledMessageEntry>> = {};
  const compilation: Compilation = {
    diagnostics: [],
    warnings: [],
    declarations,
    declaredTables: declaredTablesOf(document),
    pinnedVersions: pinnedVersionsOf(document),
    suppliedTables: suppliedTablesOf(options.datasets ?? []),
    suppliedVersions: suppliedVersionsOf(options.datasets ?? []),
    messages,
    options: declaredOptions(document),
    dynamicOptions: dynamicOptionFields(document),
    declaredFieldPaths,
    declaredPathsById,
    fieldsById: fieldsById(declarations.fields ?? []),
    rowContainers: rowContainers(declarations.fields ?? []),
    signatureCovers: declaredSignatureCovers(document),
    ruleIds: new Set(
      listAt(document, 'rules').flatMap((rule) => {
        const ruleId = isRecord(rule) ? textAt(rule, 'ruleId') : undefined;
        return ruleId === undefined ? [] : [ruleId];
      }),
    ),
    computed: computedFieldIndex(document, declarations, options.allowRegex ?? true),
    layoutTargets: layoutTargetIds,
    allowRegex: options.allowRegex ?? true,
  };

  compileMessages(compilation, document);
  crossCheckParamslessMessages(compilation, document);

  const entries: CompiledRuleEntry[] = [];
  listAt(document, 'rules').forEach((rule, index) => {
    if (!isRecord(rule)) return;
    const entry = compileRule(compilation, rule, index);
    if (entry === undefined) return;
    entries.push(entry);
  });

  // The declarations that compile to a rule are generated here, after the authored rules are
  // compiled but before any cross-check reads the rule set: a gate may name a required rule
  // this document declared rather than wrote, and the id must resolve.
  const declared = declarationRules(compilation, document);
  compilation.warnings.push(...declarationWarnings(document));
  compilation.diagnostics.push(...declared.diagnostics);
  checkDeclaredMessages(compilation, document);
  for (const rule of declared.rules) compilation.ruleIds.add(rule.ruleId);

  for (const entry of entries) {
    const uses: MessageUse[] = [];
    if (entry.rule.messageKey !== undefined) {
      uses.push({
        key: entry.rule.messageKey,
        path: `$.rules[${String(entry.index)}].messageKey`,
        owner: `rule \`${entry.rule.ruleId}\``,
        binding: {
          nodes: entry.rule.params ?? {},
          paramFields: entry.paramFields,
          ...(entry.paramUnparsed.size === 0 ? {} : { unparsedParams: entry.paramUnparsed }),
        },
      });
    }
    for (const [itemIndex, item] of (entry.rule.gate?.items ?? []).entries()) {
      uses.push({
        key: item.messageKey,
        path: `$.rules[${String(entry.index)}].gate.items[${String(itemIndex)}].messageKey`,
        // A gate item's message is bound by that item, not by its rule.
        owner: `gate item \`${item.itemId}\``,
        binding: entry.gateItems.get(itemIndex) ?? { nodes: {}, paramFields: new Map() },
      });
    }
    const declaredReasons = entry.rule.kind === 'screen' ? (entry.rule.reasons ?? []) : [];
    for (const [reasonIndex, reason] of declaredReasons.entries()) {
      uses.push({
        key: reason.messageKey,
        path: `$.rules[${String(entry.index)}].reasons[${String(reasonIndex)}].messageKey`,
        // A reason's message is bound by that reason, not by its screen.
        owner: `screen reason \`${reason.code}\``,
        binding: entry.screenReasons.get(reasonIndex) ?? { nodes: {}, paramFields: new Map() },
      });
    }
    crossCheckRule(compilation, entry, uses, layoutTargetIds);
  }

  // An item-scoped rule's target is a row member, so a read of it is a self-reference rather
  // than an ordinary dependency; checked over every rule at once because one writer's read is
  // another rule's write (`RULES-5.1.3`).
  crossCheckItemTargets(compilation, entries);

  // The layout is read, structurally checked and compiled before the failure gate, so one
  // compile states every reason the document cannot publish. `LAYOUT_STRUCTURE` is a
  // diagnostic, never a throw: a presentation defect is an author's to repair, not a crash.
  compilation.diagnostics.push(...layoutShapeErrors(rawLayout, layoutShapeContext(document)));
  const layout = compileLayout(compilation, rawLayout);

  const target = options.target ?? DEFAULT_EVIDENCE_TIER;
  const rules: readonly CompiledRule[] = [
    ...entries.map((entry) =>
      target === 'client' && entry.rule.evaluateOn === 'server'
        ? clientStub(entry.rule)
        : entry.rule,
    ),
    // A declaration always compiles to a client rule, so no generated rule is stubbed.
    ...declared.rules,
  ];
  // The rows a field's count derives are an independent declaration, so they are checked even
  // when a rule or a layout node already failed: one compile states every reason the document
  // cannot publish, and the report is stable because each stage appends in declaration order.
  const rowsFrom = compileRowsFrom(compilation, document, rules);
  // A declared option's availability, reason and alternatives are expression slots too, so they
  // compile before the failure gate for the same reason: one compile states every reason the
  // document cannot publish. A dynamically sourced field declares no static option, so this walk
  // leaves the invalid pair alone and the member pass owns that refusal.
  const optionSlots = compileOptionAvailability(compilation, document);
  // The composed field tree states each compiled slot, and the artifact is the one narrowing of
  // it. The dataset pins read the narrowed declarations because a field's own expressions reach
  // tables too, so the narrowing happens before the pins rather than after them.
  const fieldsWithRowsFrom = withRowsFrom(document['fields'], rowsFrom);
  const composedFields = withOptionSlots(fieldsWithRowsFrom, optionSlots);
  const artifactFields = withCompiledOptions(
    [...declaredFieldList(composedFields, document['onHide']).values()],
    optionSlots,
  );
  // The pins the artifact ships, each bound to the table's canonical bytes. Only a table some
  // expression in the artifact can read is pinned: a pin nothing reaches asks a host to carry
  // bytes no evaluation can use. A client artifact narrows that to the tables its client-tier
  // rules read, because every server-tier rule became a deferred stub; a declared field's own
  // expressions are device-side either way. A kept pin with no supplied declaration is named
  // here rather than shipped unbound.
  const datasets = artifactDatasetPins(
    document,
    rules,
    artifactFields,
    target,
    suppliedDigestsOf(options.datasets ?? []),
  );
  for (const gap of datasets.gaps) {
    refuse(
      compilation,
      'DATASET_DECLARATION_MISSING',
      `$.datasets[${String(gap.index)}]`,
      `the document's \`datasets\` member pins table \`${gap.tableId}\` at version ${String(gap.tableVersion)}, but no compiled declaration binds its bytes; pass that declaration with ${DATASET_DECLARATION_CHANNELS}`,
    );
  }
  compilation.warnings.push(
    ...deadWeightWarnings(document, entries, declared.rules, layout, rawLayout, artifactFields),
  );
  if (compilation.diagnostics.length > 0) {
    return {
      ok: false,
      diagnostics: compilation.diagnostics,
      warnings: compilation.warnings,
    };
  }
  // The hiding policy decides what a submission carries, so it is behaviour and travels with
  // the artifact; `preserve` is the default the runtime applies when the member is absent, so
  // the artifact never spells it. One policy therefore has one spelling and one pin, whichever
  // way the author wrote the default (`schema/document`).
  const onHide = compiledDocumentOnHide(document['onHide']);
  const schema = {
    schemaId: document['schemaId'],
    schemaVersion: document['schemaVersion'],
    exprVersion: document['exprVersion'],
    fields: composedFields,
    ...(document['locales'] === undefined ? {} : { locales: document['locales'] }),
    ...(document['defaultLocale'] === undefined
      ? {}
      : { defaultLocale: document['defaultLocale'] }),
    // The designation is the author's, not a derived member: the artifact states which gate and
    // screen a caller acts on when it names none, so no consumer has to infer one from the
    // rule list.
    ...(document['primaryGateId'] === undefined
      ? {}
      : { primaryGateId: document['primaryGateId'] }),
    ...(document['primaryScreenId'] === undefined
      ? {}
      : { primaryScreenId: document['primaryScreenId'] }),
    ...(document['context'] === undefined ? {} : { context: document['context'] }),
    ...(layout.length === 0 ? {} : { layout }),
    ...(rules.length === 0 ? {} : { rules }),
    ...(Object.keys(messages).length === 0 ? {} : { messages }),
    ...(datasets.pins.length === 0 ? {} : { datasets: datasets.pins }),
    ...(document['titleKey'] === undefined ? {} : { titleKey: document['titleKey'] }),
    ...(onHide === undefined ? {} : { onHide }),
    // The composed artifact names its tier before the check runs, so the one member the closed
    // document contract cannot state is still validated by the contract that admits it. The
    // narrowing later elides `server`, the runtime's documented default (`compile/artifact`).
    target,
    // A layered compilation names its base edition and every overlay edition in the artifact
    // itself, because the report copies the member and `reportHash` must cover it. A single
    // document adds nothing, so its bytes and `behaviorHash` are what they were before overlays.
    ...(composition === undefined ? {} : { composition }),
  };

  // The compiler is the only producer of the compiled form, so the composed tree is checked
  // against the closed contract plus the artifact-only list before it leaves: a compiler bug
  // fails here instead of shipping an artifact the runtime's contract does not admit.
  const invalid = validateCompiledArtifact(schema);
  if (invalid.length > 0) {
    return { ok: false, diagnostics: invalid, warnings: compilation.warnings };
  }
  // The validated tree is then narrowed into the artifact contract member by member, so the
  // emitted type is produced by a parse rather than asserted over an erased value.
  const compiledSchema = compiledSchemaOf(schema, {
    fields: artifactFields,
    rules,
    messages,
    layout,
    ...(producerVersion === null ? {} : { producerVersion }),
    ...(composition === undefined ? {} : { composition }),
  });

  const inspection = inspectDeps(compiledSchema);
  if (!inspection.ok) {
    return {
      ok: false,
      diagnostics: inspection.problems.map((problem) => ({
        code: problem.code,
        // `RULES-5.1.3` reports a cycle at the expression that reads the target; a second
        // writer is reported at the member the author can move (`RULES-5.1.4`).
        path: `$.rules[${String(ruleIndex(entries, problem.ruleIds))}].${
          problem.code === 'CYCLE_DETECTED' ? 'expr' : 'fieldId'
        }`,
        detail:
          problem.code === 'CYCLE_DETECTED'
            ? `computed field \`${problem.fieldId}\` depends on itself through ${problem.ruleIds.map((ruleId) => `\`${ruleId}\``).join(', ')}`
            : `computed field \`${problem.fieldId}\` is written by more than one rule (${problem.ruleIds.map((ruleId) => `\`${ruleId}\``).join(', ')})`,
      })),
      warnings: compilation.warnings,
    };
  }
  return freezeCompileSuccess({
    ok: true,
    schema: compiledSchema,
    deps: inspection.report,
    warnings: compilation.warnings,
    // One derivation serves both folds of the declared evidence: the rule hashes it records
    // and the identity the verdict is bound to are the same walk. The origins name the
    // declaration behind each synthesized rule, so a gap points at the member the author wrote.
    declaredEvidence: declaredEvidenceOf(
      compiledSchema,
      artifactBehaviour(compiledSchema),
      declared.origins,
    ),
    declarationOrigins: declared.origins,
  });
}

/**
 * Freezes a successful compile wrapper and its mutable collections in place.
 *
 * `schema` and `deps` are already deeply frozen by `inspectDeps`. Freezing the wrapper and its
 * metadata collections keeps a shared `CompileSuccess` safe to return across callers without
 * defensive cloning or breaking reference identity.
 */
function freezeCompileSuccess(result: CompileSuccess): CompileSuccess {
  for (const warning of result.warnings) {
    Object.freeze(warning.suggestions);
    Object.freeze(warning);
  }
  Object.freeze(result.warnings);
  for (const gap of result.declaredEvidence.gaps) {
    Object.freeze(gap);
  }
  Object.freeze(result.declaredEvidence.gaps);
  Object.freeze(result.declaredEvidence);
  for (const origin of result.declarationOrigins) {
    Object.freeze(origin);
  }
  Object.freeze(result.declarationOrigins);
  return Object.freeze(result);
}

/** The declaration index of the first rule a dependency problem names. */
function ruleIndex(entries: readonly CompiledRuleEntry[], ruleIds: readonly string[]): number {
  for (const entry of entries) {
    if (ruleIds.includes(entry.rule.ruleId)) return entry.index;
  }
  return 0;
}

/**
 * Compiles `source` into a `CompiledSchema`. A document that is valid in the metaschema's
 * authored state is compiled into the artifact the runtime evaluates; a
 * document with any problem is a compile failure carrying every reason found, never a
 * pass-through, because the runtime never parses source text.
 *
 * `source` is declared as text, and a JavaScript caller can still hand over anything: a value
 * that is not text is refused at the ingest boundary like unreadable JSON, so a caller never
 * receives a `TypeError` from inside the reader.
 */
export function compile(source: string, options: CompileOptions = {}): CompileResult {
  const refusal = sourceTextRefusal(source, 'JSON_INGEST_ERROR');
  if (refusal !== undefined) return refusal;
  const inspection = inspectSchemaDocument(source);
  return compileInspected(inspection, options);
}

/**
 * Compiles a document `inspectSchemaDocument` has already parsed and validated: its refusal when
 * the inspection found one, otherwise the artifact.
 *
 * The inspection is the compile's own first stage — ingestion, the curated member checks and the
 * closed metaschema — so a caller that must read that stage's diagnostics before deciding what to
 * do with the draft (an authoring store's candidate gate runs the layout walk between them) hands
 * the result back here instead of paying for a second parse and validation. `Inspection` is the
 * compiler's own value: a tree a caller assembles by hand has not been through the boundary this
 * entry trusts it to have passed. The accepted arm is sealed and its parsed tree is frozen, so
 * a caller cannot forge that provenance or edit the tree after its checks.
 */
export function compileInspected(
  inspection: Inspection,
  options: CompileOptions = {},
): CompileResult {
  // The inspection's stage answers are the compiler's own; the verdict states the diagnostics a
  // caller reports and nothing else.
  if (!inspection.ok) {
    return { ok: false, diagnostics: inspection.diagnostics, warnings: [] };
  }
  if (!isAcceptedInspection(inspection)) {
    throw new Error('compileInspected requires an inspection inspectSchemaDocument accepted');
  }
  const document = inspection.document;
  if (!isRecord(document)) {
    throw new Error('the metaschema accepted a document that is not an object');
  }
  return compileInspectedDocument(document, options);
}

/**
 * Compiles an accepted inspection with the composition report a layered compile produced.
 *
 * Not part of the package entry: `compileOverlay` is the only caller, and a public door that
 * accepted a composition would let a caller mint a version report no overlay list produced.
 * The composition is placed in the composed tree before `validateCompiledArtifact` runs, so the
 * artifact-only member is refused by the same gate as every other member rather than attached
 * after the check.
 */
export function compileComposed(
  inspection: Inspection,
  options: CompileOptions,
  composition: CompositionReport,
): CompileResult {
  if (!inspection.ok) {
    return { ok: false, diagnostics: inspection.diagnostics, warnings: [] };
  }
  if (!isAcceptedInspection(inspection)) {
    throw new Error('compileComposed requires an inspection inspectSchemaDocument accepted');
  }
  const document = inspection.document;
  if (!isRecord(document)) {
    throw new Error('the metaschema accepted a document that is not an object');
  }
  if (composition.baseVersion !== document['schemaVersion']) {
    throw new Error('the composition names a base edition the compiled document does not state');
  }
  return compileInspectedDocument(document, options, composition);
}

/**
 * The refusal a non-text source earns before either reader sees it: a caller that hands over a
 * value instead of text is a misuse of this entry, and it is answered with the same structured
 * diagnostic a failed ingest produces rather than a `TypeError` from inside a reader.
 *
 * Exported for `compile-yaml.ts` only: the YAML front door lives in its own module so this one
 * never imports the parser, and both doors must answer a non-text source identically.
 */
export function sourceTextRefusal(
  source: unknown,
  code: 'JSON_INGEST_ERROR' | 'YAML_INGEST_ERROR',
): CompileFailure | undefined {
  const detail = nonTextSourceDetail(source, 'the document');
  if (detail === undefined) return undefined;
  return {
    ok: false,
    diagnostics: [{ code, path: '$', detail }],
    warnings: [],
  };
}
