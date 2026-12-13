import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import {
  assertNever,
  AxiomError,
  canonicalHash,
  compareCodePoints,
  createEngine,
  describeFormState,
  evaluatePresentation,
  inspectDeps,
  resolveSchemaLocale,
  ruleTargets,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledRule,
  CompiledSchema,
  Engine,
  EngineCandidate,
  EngineOperation,
  EvaluationEnv,
  EvaluationInput,
  ExplainFieldOptions,
  FieldRef,
  FormState,
  LocaleCatalogue,
  ProposedCandidate,
  ReportFacts,
  SubmissionProjectionOptions,
  WireValue,
  WriteOrigin,
} from '@azx-pbc/axiom-runtime';
import { formatMessage as formatCompiledMessage } from '@azx-pbc/axiom-runtime/messages';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import type { AuthoringDocument } from '../schema/document.js';
import type { DatasetInput } from '../schema/dataset-input.js';
import { withDatasetDeclarations } from '../schema/dataset-input.js';
import { serializeDocument } from '../schema/document.js';
import { translationGaps } from '../i18n/gaps.js';
import { documentTextLocale } from '../i18n/text-locale.js';
import { notePreviewCompile } from './measurement.js';
import { heldPreviewArtifact, holdPreviewArtifact } from './held.js';
import type {
  PreviewCandidate,
  PreviewCandidateDelta,
  PreviewCompileResult,
  PreviewEngine,
  PreviewFormState,
  PreviewProposal,
  PreviewReportFacts,
  PreviewSuccess,
} from './handle.js';

/**
 * A live preview of a draft, compiled in a locale fallback that never leaves this module.
 *
 * The compile a build runs is strict: every declared locale is required for every message, and a
 * gap fails it. An author editing a four-locale form has gaps almost all the time, so a preview
 * that ran the strict compile would be blank exactly when it is useful. This module builds a
 * fallback copy of the document in closure scope: every entry keeps the requested locale's own
 * text when present, or borrows from the document's default locale (then the entry's first stated
 * locale) while keeping borrowed text filed under its authored source locale so ICU plural rules
 * are checked against the language the author wrote, with unwritten slots held by an internal
 * placeholder that never leaves closure scope. A text the requested locale cannot show is not
 * compiled at all: a broken plural in a language the author is not looking at is the strict
 * build's finding, not a reason to refuse the preview they are using. The document the author
 * holds is untouched; the gaps it still has travel beside the preview as `translationGaps`, and
 * the fallback document and its artifact are reachable from no member of the handle.
 *
 * Locale selection is the runtime's one selector, `resolveSchemaLocale`: the same exact-then-prefix
 * -then-default order a shipped artifact uses, so a preview of `pt-PT` against a catalogue carrying
 * `pt` renders the `pt` text under `pt` plural rules. The catalogue those requests resolve against
 * is the set of languages the fallback actually paints, which is what keeps the language the handle
 * announces the same one its form is written in.
 */

/** What a caller may state about the preview itself. */
export interface PreviewOptions {
  /** The record to evaluate for `state`; an empty record when the caller states none. */
  readonly input?: EvaluationInput | undefined;
  readonly env?: EvaluationEnv | undefined;
  /** The locale to show, as the host spells it; omitted means the document's default. */
  readonly locale?: string | undefined;
  /** Refuse a request the catalogue does not carry rather than showing the default language. */
  readonly strict?: boolean | undefined;
  /**
   * The compiled declarations of the tables the draft's rules read, from `compileDataset`.
   *
   * A `datasetRef` pins a table's id and version but carries neither its columns nor its kind, so
   * a rule that calls `lookup`, `decide` or `in_set` is only checkable with the compiled
   * declaration in hand. The preview compiles the draft's fallback copy exactly as a build
   * compiles the document, so it forwards these to that compile and reports the same
   * `DATASET_DECLARATION_MISSING` refusal when a table the draft pins has no declaration at the
   * pinned version. The array travels nowhere: the handle still exposes no artifact.
   */
  readonly datasets?: readonly CompiledDatasetDeclaration[] | undefined;
  /**
   * The authored tables the host holds, or the dataset stores editing them: the same input
   * `buildDocument` takes. Only the draft's pinned tables are compiled, and a table that does not
   * compile is reported as the build diagnostic naming it.
   */
  readonly tables?: readonly DatasetInput[] | undefined;
}

/** The catalogue locale selection reads: the declared set, the default and the keys. */
function catalogueOf(document: AuthoringDocument): LocaleCatalogue {
  return {
    ...(document.locales === undefined ? {} : { locales: document.locales }),
    ...(document.defaultLocale === undefined ? {} : { defaultLocale: document.defaultLocale }),
    messages: document.messages,
  };
}

/** The one refusal shape a preview's locale decision states, at the document's locale list. */
function localeDiagnostic(requested: string | undefined, detail: string): SchemaDiagnostic {
  return {
    code: 'MESSAGE_LOCALE',
    path: '$.locales',
    detail,
    ...(requested === undefined ? {} : { locale: requested }),
  };
}

/** The locale the preview shows, or the refusal that names why none does. */
type PreviewLocale =
  | { readonly ok: true; readonly locale: string }
  | { readonly ok: false; readonly diagnostic: SchemaDiagnostic };

function previewLocale(document: AuthoringDocument, options: PreviewOptions): PreviewLocale {
  const resolution = resolveSchemaLocale(
    catalogueOf(document),
    options.locale,
    options.strict === true && options.locale !== undefined ? { strict: true } : {},
  );
  if (resolution.ok) return { ok: true, locale: resolution.locale };
  switch (resolution.reason) {
    case 'invalid_tag':
      return {
        ok: false,
        diagnostic: localeDiagnostic(
          options.locale,
          `\`${options.locale ?? ''}\` is not a locale tag; write a language, an optional script and an optional region, as \`pt-BR\``,
        ),
      };
    case 'unsupported_tag':
      return {
        ok: false,
        diagnostic: localeDiagnostic(
          options.locale,
          `the document declares no catalogue entry for \`${options.locale ?? ''}\`, and a strict preview refuses to show another language's text`,
        ),
      };
    case 'no_catalogue':
      return {
        ok: false,
        diagnostic: localeDiagnostic(
          options.locale,
          'the document has no catalogue locale to preview; add a message in the locale you mean to show',
        ),
      };
    default:
      return assertNever(resolution.reason);
  }
}

/**
 * A non-empty, parameter-free, plural-free placeholder for a catalogue slot the author has not
 * written yet. It satisfies the compiler's completeness check on the closed-scope fallback
 * document without inventing words or triggering CLDR plural rules on an unwritten locale, and it
 * never leaves this closure.
 */
const UNWRITTEN_PREVIEW_SLOT = '-';

/** The own text an entry holds under `locale`, ignoring inherited object members. */
function ownText(entry: Readonly<Record<string, string>>, locale: string): string | undefined {
  return Object.hasOwn(entry, locale) ? entry[locale] : undefined;
}

/** The first stated locale and text of an entry, in code-point order, as the last fallback. */
function firstEntryOf(
  entry: Readonly<Record<string, string>>,
): readonly [string, string] | undefined {
  for (const key of Object.keys(entry).sort(compareCodePoints)) {
    const text = ownText(entry, key);
    if (text !== undefined) return [key, text];
  }
  return undefined;
}

/** One catalogue entry's authored text and the locale the preview paints it in. */
interface PreviewEntryText {
  /** The locale the text is filed under, and the one its plural rules are judged by. */
  readonly locale: string;
  /** The authored text, or `undefined` when the entry carries none in any locale. */
  readonly text: string | undefined;
}

/** One catalogue entry as the preview paints it: its key, its locale and the text it compiles. */
interface PreviewEntry extends PreviewEntryText {
  readonly key: string;
  /** The compiled text; a slot with no authored text holds the internal placeholder. */
  readonly text: string;
}

/**
 * One entry's text as the preview paints it, and the locale it is painted in.
 *
 * The request's own text wins, so a written translation is shown exactly as written. An unwritten
 * slot borrows the document's text locale (then the entry's first stated locale, in code-point
 * order) and keeps borrowed text filed under the locale it was written in, so ICU plural branches
 * are judged by the language the author wrote rather than an unwritten target locale. A slot with
 * no text in any locale is the one state that names no language at all, which is why `text` is
 * optional here and why the preview's announced language counts only entries that have one.
 */
function previewTextOf(
  entry: Readonly<Record<string, string>>,
  requested: string,
  textLocale: string | undefined,
): PreviewEntryText {
  const own = ownText(entry, requested);
  if (own !== undefined) return { locale: requested, text: own };
  if (textLocale !== undefined) {
    const fromTextLocale = ownText(entry, textLocale);
    if (fromTextLocale !== undefined) return { locale: textLocale, text: fromTextLocale };
  }
  const first = firstEntryOf(entry);
  return first === undefined
    ? { locale: requested, text: undefined }
    : { locale: first[0], text: first[1] };
}

/**
 * The document narrowed for preview, and the language each written slot is compiled in.
 *
 * `entryLocales` is the compile's own answer, handed to the renderer so the words it paints are the
 * ones the artifact holds: a slot the fallback compiled in a second language holds the internal
 * placeholder there, which is why the message door reads this map rather than re-deciding a locale
 * from a caller's request.
 */
interface PreviewCopy {
  readonly document: AuthoringDocument;
  /**
   * The locale each catalogue key with authored text is compiled under, and nothing for a key the
   * draft declares but has written in no locale: that slot renders as itself.
   */
  readonly entryLocales: ReadonlyMap<string, string>;
}

/**
 * The document narrowed for preview: every entry carries the requested locale's own text when
 * present, or borrows from the document's default locale (then the entry's first stated locale)
 * while keeping borrowed text filed under the locale it was written in.
 *
 * Filing borrowed text under its source locale lets the compiler judge any ICU plural branches
 * against the CLDR rules of the language the author wrote rather than an unwritten target locale,
 * while unwritten slots in the fallback copy hold a plain placeholder so completeness passes and
 * honest `translationGaps` travel beside the preview handle. Only the requested locale and the
 * locales its text borrows from are compiled: a text that request cannot show is not a reason to
 * refuse the preview, so a broken plural in a language the author is not looking at is left to
 * the strict build that will rank it. When every entry already states `locale`, the result is a
 * single-locale document with `locales: [locale]`.
 *
 * The copy is built here, used once, and stays in this closure: nothing returns it.
 */
function previewCopy(document: AuthoringDocument, locale: string): PreviewCopy {
  const resolved: PreviewEntry[] = [];
  const localeSet = new Set<string>([locale]);
  const entryLocales = new Map<string, string>();
  const textLocale = documentTextLocale(document);
  for (const [key, entry] of Object.entries(document.messages)) {
    const painted = previewTextOf(entry, locale, textLocale);
    localeSet.add(painted.locale);
    if (painted.text !== undefined) entryLocales.set(key, painted.locale);
    // A message with no text in any locale is stated by the placeholder, so the compile still sees
    // the key the draft declares and the preview renders that key as itself; the strict build is
    // where missing text refuses.
    resolved.push({ key, locale: painted.locale, text: painted.text ?? UNWRITTEN_PREVIEW_SLOT });
  }
  const previewLocales = [...localeSet];
  const messages: [string, Readonly<Record<string, string>>][] =
    previewLocales.length === 1
      ? resolved.map(({ key, text }) => [key, { [locale]: text }])
      : resolved.map(({ key, locale: sourceLocale, text }) => [
          key,
          Object.fromEntries(
            previewLocales.map((tag) => [
              tag,
              tag === sourceLocale ? text : UNWRITTEN_PREVIEW_SLOT,
            ]),
          ),
        ]);
  return {
    document: {
      ...document,
      locales: previewLocales,
      defaultLocale: locale,
      // Preserve every own key for validation; assignment would treat `__proto__` as a setter.
      messages: Object.fromEntries(messages),
    },
    entryLocales,
  };
}

/**
 * The report body without either digest: the one shape the preview states.
 *
 * `ReportFacts` is `Omit<EvaluationReport, 'reportHash'>`, and it still carries `behaviorHash` —
 * the artifact's behaviour commitment, which the publish gate compares evidence against. Dropping
 * both members is the whole conversion: a preview states no digest of a report it would never let
 * anyone deploy, and no identity of the artifact it compiled in a locale fallback.
 */
function previewFacts(report: ReportFacts): PreviewReportFacts {
  const { behaviorHash: _behaviorHash, ...facts } = report;
  return facts;
}

/** The runtime's derived state with its report narrowed, for every member that answers with one. */
function formStateOf(state: FormState): PreviewFormState {
  return { ...state, report: previewFacts(state.report) };
}

/**
 * Every rule's declared reads, from the preview artifact's own dependency inspection.
 *
 * An artifact the inspection refuses has no order to derive reads from; the empty map then makes
 * every rule's operands complete, which can only paint a failure, never hide one the engine
 * decided.
 */
function ruleReadsOf(artifact: CompiledSchema): ReadonlyMap<string, readonly FieldRef[]> {
  const inspection = inspectDeps(artifact);
  if (!inspection.ok) return new Map();
  return new Map(inspection.report.rules.map((rule) => [rule.ruleId, rule.reads] as const));
}

/**
 * Every rule that decides exactly one binding, by rule id.
 *
 * The runtime's own `ruleTargets` states the one field a scoped rule names, or the list a
 * `visible`/`enabled` rule names; a rule that names several bindings has no single control a
 * `ruleId` could link to, so it states no entry. An item-scoped rule names its array container in
 * `fieldId` and its row member in `targetFieldId`, so when `targetFieldId` is present it is the
 * binding the rule decides.
 */
function ruleTargetMapOf(rules: readonly CompiledRule[]): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  for (const rule of rules) {
    if (rule.scope === 'item' && rule.targetFieldId !== undefined) {
      targets.set(rule.ruleId, rule.targetFieldId);
      continue;
    }
    const [only, ...rest] = ruleTargets(rule);
    if (only === undefined || rest.length > 0) continue;
    targets.set(rule.ruleId, only);
  }
  return targets;
}

/**
 * The compilation identity of the tables a preview compiled against.
 *
 * A declaration's columns, kind and hit policy are all derived from the document digest the
 * compiler sealed, so the table, its version and that digest are the whole identity. The list is
 * sorted because a host that reorders its table library has not changed a rule, and a reorder must
 * not read as a behaviour change to a session holding values.
 */
function datasetHashOf(declarations: readonly CompiledDatasetDeclaration[]): string {
  const pinned = declarations
    .map(({ tableId, tableVersion, sha256 }) => ({ tableId, tableVersion, sha256 }))
    .sort(
      (left, right) =>
        compareCodePoints(left.tableId, right.tableId) || left.tableVersion - right.tableVersion,
    );
  return canonicalHash(pinned);
}

/** The locales a preview's form paints, and the one it paints by default. */
interface PreviewCatalogue {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
}

/**
 * The catalogue a preview's locale requests are resolved against: the locales its form paints,
 * and the one it paints by default.
 *
 * `entryLocales` is the fallback's own answer for each written slot, so the set stated here is what
 * the form is written in rather than the draft's declared set: `lang` and `dir`, and a host's
 * language switcher, name a language on screen, and a request for a language the form holds no text
 * in resolves to the default rather than to a language nobody wrote.
 *
 * The default answers such a request: the locale the author asked to see when the form paints text
 * in it, otherwise the document's own text locale, otherwise the first painted locale in code-point
 * order. Only a draft with no text in any locale states the requested locale on its own, because an
 * empty catalogue would refuse the requests the preview still answers by painting each key as
 * itself.
 */
function previewCatalogue(
  entryLocales: ReadonlyMap<string, string>,
  requested: string,
  textLocale: string | undefined,
): PreviewCatalogue {
  const painted = new Set(entryLocales.values());
  const locales = [...painted].sort(compareCodePoints);
  const sole = locales[0];
  if (sole === undefined) return { locales: [requested], defaultLocale: requested };
  if (painted.has(requested)) return { locales, defaultLocale: requested };
  if (textLocale !== undefined && painted.has(textLocale)) {
    return { locales, defaultLocale: textLocale };
  }
  return { locales, defaultLocale: sole };
}

/** A session over the preview artifact, narrowed so no member states a digest. */
function previewEngine(engine: Engine): PreviewEngine {
  // A narrowed proposal is a view of the engine's own candidate, not a new candidate: session
  // ownership and the basis stay with the original, which commit reads without restoring a digest
  // into the value the caller holds.
  const candidates = new WeakMap<PreviewCandidate, EngineCandidate>();
  // A preview session's layout, summary and row indexes are keyed by the object `getFormState`
  // answers, so the narrowed wrapper is memoised against the engine's own state: allocating a
  // fresh object per read would make `useSyncExternalStore` see a change on every poll.
  let current: { readonly source: FormState; readonly narrowed: PreviewFormState } | undefined;
  const formState = (): PreviewFormState => {
    const source = engine.getFormState();
    if (current !== undefined && current.source === source) return current.narrowed;
    const narrowed = formStateOf(source);
    current = { source, narrowed };
    return narrowed;
  };
  const narrowCandidate = (candidate: EngineCandidate): PreviewCandidate => {
    // Reading `candidate.report` seals the candidate report. `candidate.form.report` carries the
    // same unsealed report facts, so narrowing from `form` keeps preview staging zero-seal.
    const form = formStateOf(candidate.form);
    const narrowed: PreviewCandidate = {
      outcome: candidate.outcome,
      basis: candidate.basis,
      report: form.report,
      form,
      operations: candidate.operations,
    };
    candidates.set(narrowed, candidate);
    return Object.freeze(narrowed);
  };
  // Every member is forwarded by an explicit arrow rather than spread from the engine: a spread
  // would forward whatever the runtime grew, which is the open seam the type allow-list closes,
  // and an arrow keeps the receiver the session's own so a detached method cannot answer from
  // nowhere (`typescript/unbound-method` is the static half of that same rule).
  return {
    getField: (fieldId: string, rowKey?: string | number) => engine.getField(fieldId, rowKey),
    getFieldOrAbsent: (fieldId: string, rowKey?: string | number) =>
      engine.getFieldOrAbsent(fieldId, rowKey),
    getFormState: formState,
    report: () => formState().report,
    lastPass: () => engine.lastPass(),
    explainField: (fieldId: string, rowKey?: string | number, options?: ExplainFieldOptions) => {
      const {
        reportHash: _reportHash,
        behaviorHash: _behaviorHash,
        ...explanation
      } = engine.explainField(fieldId, rowKey, options);
      return explanation;
    },
    inspectFieldDeps: (fieldId: string) => engine.inspectFieldDeps(fieldId),
    exportSubmission: (options?: SubmissionProjectionOptions) => engine.exportSubmission(options),
    tryExportSubmission: (options?: SubmissionProjectionOptions) =>
      engine.tryExportSubmission(options),
    values: () => engine.values(),
    rowManifest: (options?: { readonly writableOnly?: boolean | undefined }) =>
      engine.rowManifest(options),
    rowIdentity: (options?: SubmissionProjectionOptions) => engine.rowIdentity(options),
    sessionWrites: () => engine.sessionWrites(),
    setValue: (ref: FieldRef, value: WireValue, origin: WriteOrigin) =>
      engine.setValue(ref, value, origin),
    setNull: (ref: FieldRef, origin: WriteOrigin) => engine.setNull(ref, origin),
    removeValue: (ref: FieldRef, origin: WriteOrigin) => engine.removeValue(ref, origin),
    setContext: (root: string, value: WireValue) => engine.setContext(root, value),
    setEnv: (env: EvaluationEnv) => engine.setEnv(env),
    setAccess: (overlay: AccessOverlay) => engine.setAccess(overlay),
    append: (fieldId: string, value: WireValue, origin: WriteOrigin) =>
      engine.append(fieldId, value, origin),
    insert: (fieldId: string, index: number, value: WireValue, origin: WriteOrigin) =>
      engine.insert(fieldId, index, value, origin),
    remove: (fieldId: string, rowKey: string | number, origin: WriteOrigin) =>
      engine.remove(fieldId, rowKey, origin),
    move: (fieldId: string, fromIndex: number, toIndex: number, origin: WriteOrigin) =>
      engine.move(fieldId, fromIndex, toIndex, origin),
    moveRow: (fieldId: string, rowKey: string | number, toIndex: number, origin: WriteOrigin) =>
      engine.moveRow(fieldId, rowKey, toIndex, origin),
    batch: (operations: readonly EngineOperation[]) => engine.batch(operations),
    hydrate: (values: unknown, manifest?: Readonly<Record<string, readonly string[]>>) =>
      engine.hydrate(values, manifest),
    subscribe: (fieldId: string, rowKey: string | number | undefined, listener: () => void) =>
      engine.subscribe(fieldId, rowKey, listener),
    subscribeForm: (listener: () => void) => engine.subscribeForm(listener),
    subscriptionCount: (fieldId: string, rowKey?: string | number) =>
      engine.subscriptionCount(fieldId, rowKey),
    preview: (operations: readonly EngineOperation[]) => {
      const candidate = engine.preview(operations);
      if (candidate.outcome !== 'candidate') return candidate;
      return narrowCandidate(candidate);
    },
    propose: (operations: readonly EngineOperation[]) => {
      const proposal = engine.propose(operations);
      if (proposal.outcome !== 'proposed') return proposal;
      const candidate = narrowCandidate(proposal.candidate);
      let pending: ProposedCandidate | undefined = proposal;
      let delta: PreviewCandidateDelta | undefined;
      const deltaOf = (): PreviewCandidateDelta => {
        if (delta !== undefined) return delta;
        if (pending === undefined) {
          throw new Error('preview proposal delta source was released before delta was built');
        }
        // The delta names the reports before and after the change set. Both are digests a build
        // is read from, so the preview states the same delta without them.
        const {
          baseReportHash: _base,
          candidateReportHash: _candidate,
          ...narrowed
        } = pending.delta;
        pending = undefined;
        delta = Object.freeze(narrowed);
        return delta;
      };
      const narrowed: PreviewProposal = {
        outcome: 'proposed',
        candidate,
        addedBlockers: proposal.addedBlockers,
        get delta(): PreviewCandidateDelta {
          return deltaOf();
        },
      };
      return Object.freeze(narrowed);
    },
    commit: (candidate: PreviewCandidate) => {
      const original = candidates.get(candidate);
      if (original === undefined) {
        return { outcome: 'refused', code: 'STALE_BASIS', basis: candidate.basis };
      }
      return engine.commit(original);
    },
  } satisfies PreviewEngine & Record<Exclude<keyof Engine, keyof PreviewEngine>, never>;
}

/**
 * Compiles a preview of the document and returns an opaque handle over it.
 *
 * The artifact is the one a committed dispatch already compiled for this exact document, and only
 * when that draft serialises identically to the preview copy (which holds when every entry
 * already declares the requested locale and the draft declares that locale as its default).
 * Everything else compiles the multi-locale fallback copy in closure scope.
 *
 * The ok arm states the whole surface a form session binds and paints from: the preview marker,
 * the draft identity, the declarations, the catalogue's locales, the rule reads, the layout, the
 * messages, the derived state, the outstanding gaps and the two ways to evaluate more records.
 * None of it reaches the compiled schema or either deployment digest. The failure arm states the
 * compiler's diagnostics, including an unsupported locale under a strict request, and nothing
 * else.
 */
export function compilePreview(
  document: AuthoringDocument,
  options: PreviewOptions = {},
): PreviewCompileResult {
  const selected = previewLocale(document, options);
  if (!selected.ok) {
    return { ok: false, previewOnly: true, diagnostics: [selected.diagnostic] };
  }
  const resolved = withDatasetDeclarations(document, options.datasets, options.tables);
  if (!resolved.ok) {
    return { ok: false, previewOnly: true, diagnostics: [resolved.diagnostic] };
  }
  const input = options.input ?? { values: {} };
  const env = options.env ?? {};
  const sourceHash = canonicalHash(document);
  const source = serializeDocument(document);
  // The preview copy (multi-locale fallback, or single-locale fast path when complete) is built
  // at most once: the held-artifact check needs its text, the compile needs both halves, and the
  // message door needs the language each slot was compiled in.
  let copy: PreviewCopy | undefined;
  let narrowedSource: string | undefined;
  const previewCopyOf = (): PreviewCopy => (copy ??= previewCopy(document, selected.locale));
  const previewSource = (): string =>
    (narrowedSource ??= serializeDocument(previewCopyOf().document));
  // The only reusable artifact is the one a committed dispatch compiled from this exact document
  // object, and only while the draft still serialises to the exact source the preview would
  // compile (for example, on the single-locale fast path). A caller cannot supply one: a hash and
  // a locale are assertions beside a schema, not facts derived from it, so nothing cheaper than
  // the compile itself can prove a supplied artifact is this draft's.
  //
  // A compile that reads table declarations is not the compile the held artifact came from, and
  // nothing in the hold proves the two artifacts agree, so it compiles its own.
  const sameSource = resolved.declarations.length === 0 && previewSource() === source;
  const held = heldPreviewArtifact(document);
  const reusable =
    sameSource && held !== undefined && held.source === source ? held.schema : undefined;
  let artifact: CompiledSchema;
  if (reusable !== undefined) {
    artifact = reusable;
  } else {
    notePreviewCompile();
    const compiled = compile(
      previewSource(),
      resolved.declarations.length === 0 ? {} : { datasets: resolved.declarations },
    );
    if (!compiled.ok) {
      return { ok: false, previewOnly: true, diagnostics: compiled.diagnostics };
    }
    if (sameSource) {
      holdPreviewArtifact(document, { source, schema: compiled.schema, result: compiled });
    }
    artifact = compiled.schema;
  }
  const evaluatePreview = (record: EvaluationInput, environment: EvaluationEnv = {}): FormState =>
    describeFormState(artifact, record, environment);
  const catalogue = previewCatalogue(
    previewCopyOf().entryLocales,
    selected.locale,
    documentTextLocale(document),
  );
  // A key renders the text the preview compiled for it. The fallback compiles each written slot in
  // exactly one language, so the compile's own map is the only language that slot has words in;
  // reading the artifact at any other catalogued language would paint the placeholder that
  // satisfied the compile. The request still resolves, which is what keeps a malformed tag refused.
  const formatMessage = (
    key: string,
    locale?: string,
    params: Readonly<Record<string, MessageParam>> = {},
  ): string => {
    const resolution = resolveSchemaLocale(catalogue, locale);
    if (!resolution.ok) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `no catalogue locale answers ${locale === undefined ? 'the document default' : JSON.stringify(locale)}: ${resolution.reason}`,
      );
    }
    // A key the draft does not declare, or declares but has written in no locale, is a state to
    // paint rather than a crash, once the request's locale has been validated.
    const compiledLocale = previewCopyOf().entryLocales.get(key);
    if (compiledLocale === undefined) return key;
    const compiled = artifact.messages?.[key]?.[compiledLocale];
    if (compiled === undefined) return key;
    // A `string` entry is authored source text, and no runtime parses message text. The preview
    // compiles its own copy, so this is an inconsistent artifact rather than a slot to paint, and
    // refusing it keeps the key from standing in for a sentence the author wrote.
    if (typeof compiled === 'string') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `message ${JSON.stringify(key)} entry \`${compiledLocale}\` is authored source text, not a compiled message; a runtime never parses message text`,
      );
    }
    return formatCompiledMessage(compiled, compiledLocale, params);
  };
  const handle: PreviewSuccess = {
    ok: true,
    previewOnly: true,
    sourceHash,
    datasetHash: datasetHashOf(resolved.declarations),
    schemaId: artifact.schemaId,
    fields: artifact.fields,
    locales: catalogue.locales,
    defaultLocale: catalogue.defaultLocale,
    ...(artifact.primaryGateId === undefined ? {} : { primaryGateId: artifact.primaryGateId }),
    ...(artifact.context === undefined ? {} : { contextRoots: artifact.context.roots }),
    ruleReads: ruleReadsOf(artifact),
    ruleTargets: ruleTargetMapOf(artifact.rules ?? []),
    formatMessage,
    hasMessage: (key) => Object.hasOwn(document.messages, key),
    resolveLocale: (requested) => resolveSchemaLocale(catalogue, requested),
    evaluateLayout: (record, environment) => evaluatePresentation(artifact, record, environment),
    state: formStateOf(evaluatePreview(input, env)),
    translationGaps: translationGaps(document),
    evaluatePreview: (record, environment) => formStateOf(evaluatePreview(record, environment)),
    createPreviewEngine: (config = {}) =>
      previewEngine(
        createEngine(artifact, {
          input: config.input ?? { values: {} },
          ...(config.env === undefined ? {} : { env: config.env }),
          ...(config.identity === undefined ? {} : { identity: config.identity }),
          ports: config.ports ?? {},
        }),
      ),
  };
  return handle;
}
