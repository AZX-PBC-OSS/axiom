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
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  Engine,
  EngineCandidate,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  FieldRef,
  FormState,
  LocaleCatalogue,
  ProposedCandidate,
  ReportFacts,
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
import { heldPreviewArtifact } from './held.js';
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
 * `pt` renders the `pt` text under `pt` plural rules.
 */

/** What a caller may state about the preview itself. */
export interface PreviewOptions {
  /** The record to evaluate for `state`; an empty record when the caller states none. */
  readonly input?: EvaluationInput;
  readonly env?: EvaluationEnv;
  /** The locale to show, as the host spells it; omitted means the document's default. */
  readonly locale?: string;
  /** Refuse a request the catalogue does not carry rather than showing the default language. */
  readonly strict?: boolean;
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
  readonly datasets?: readonly CompiledDatasetDeclaration[];
  /**
   * The authored tables the host holds, or the dataset stores editing them: the same input
   * `buildDocument` takes. Only the draft's pinned tables are compiled, and a table that does not
   * compile is reported as the build diagnostic naming it.
   */
  readonly tables?: readonly DatasetInput[];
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

/** One entry's text as the preview compiles it, and the locale the entry files it under. */
interface ResolvedPreviewEntry {
  readonly key: string;
  readonly sourceLocale: string;
  readonly text: string;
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
function previewDocument(document: AuthoringDocument, locale: string): AuthoringDocument {
  const resolved: ResolvedPreviewEntry[] = [];
  const localeSet = new Set<string>([locale]);
  const textLocale = documentTextLocale(document);
  for (const [key, entry] of Object.entries(document.messages)) {
    const direct = ownText(entry, locale);
    if (direct !== undefined) {
      resolved.push({ key, sourceLocale: locale, text: direct });
      continue;
    }
    const fromDefault = textLocale === undefined ? undefined : ownText(entry, textLocale);
    if (textLocale !== undefined && fromDefault !== undefined) {
      localeSet.add(textLocale);
      resolved.push({ key, sourceLocale: textLocale, text: fromDefault });
      continue;
    }
    const fallback = firstEntryOf(entry);
    // A message with no text in any locale is stated by the placeholder, so the compile still sees
    // the key the draft declares and the preview renders that key as itself; the strict build is
    // where missing text refuses.
    if (fallback === undefined) {
      resolved.push({ key, sourceLocale: locale, text: UNWRITTEN_PREVIEW_SLOT });
      continue;
    }
    localeSet.add(fallback[0]);
    resolved.push({ key, sourceLocale: fallback[0], text: fallback[1] });
  }
  const previewLocales = [...localeSet];
  const messages: [string, Readonly<Record<string, string>>][] =
    previewLocales.length === 1
      ? resolved.map(({ key, text }) => [key, { [locale]: text }])
      : resolved.map(({ key, sourceLocale, text }) => [
          key,
          Object.fromEntries(
            previewLocales.map((tag) => [
              tag,
              tag === sourceLocale ? text : UNWRITTEN_PREVIEW_SLOT,
            ]),
          ),
        ]);
  return {
    ...document,
    locales: previewLocales,
    defaultLocale: locale,
    // Preserve every own key for validation; assignment would treat `__proto__` as a setter.
    messages: Object.fromEntries(messages),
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

/** A sealed report narrowed to the same body, for the members that answer from one. */
function factsOf(report: EvaluationReport): PreviewReportFacts {
  const { reportHash: _reportHash, ...facts } = report;
  return previewFacts(facts);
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
 * The catalogue a preview's locale requests are resolved against.
 *
 * A handle renders one language: the one the preview was asked for. Exposing that single locale
 * is what keeps `resolveLocale` and `formatMessage` answering for the same catalogue: a caller
 * that asks for a locale the preview did not compile is answered with the one it shows rather
 * than with a key whose slot holds the internal placeholder.
 */
function previewCatalogue(locale: string): LocaleCatalogue {
  return { locales: [locale], defaultLocale: locale };
}

/**
 * The locale one message renders in: the requested locale's own text when the author wrote it,
 * otherwise the authored fallback under the locale it was written in.
 */
function renderLocaleOf(
  entry: Readonly<Record<string, string>>,
  requested: string,
  document: AuthoringDocument,
): string | undefined {
  if (ownText(entry, requested) !== undefined) return requested;
  const textLocale = documentTextLocale(document);
  if (textLocale !== undefined && ownText(entry, textLocale) !== undefined) return textLocale;
  return firstEntryOf(entry)?.[0];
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
  return {
    ...engine,
    getFormState: formState,
    report: () => factsOf(engine.report()),
    explainField: (fieldId, rowKey) => {
      const {
        reportHash: _reportHash,
        behaviorHash: _behaviorHash,
        ...explanation
      } = engine.explainField(fieldId, rowKey);
      return explanation;
    },
    preview: (operations) => {
      const candidate = engine.preview(operations);
      if (candidate.outcome !== 'candidate') return candidate;
      return narrowCandidate(candidate);
    },
    propose: (operations) => {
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
    commit: (candidate) => {
      const original = candidates.get(candidate);
      if (original === undefined) {
        return { outcome: 'refused', code: 'STALE_BASIS', basis: candidate.basis };
      }
      return engine.commit(original);
    },
  };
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
  // at most once: the held-artifact check needs its text, and a miss needs its text to compile.
  let narrowedSource: string | undefined;
  const previewSource = (): string =>
    (narrowedSource ??= serializeDocument(previewDocument(document, selected.locale)));
  // The only reusable artifact is the one a committed dispatch compiled from this exact document
  // object, and only while the draft still serialises to the exact source the preview would
  // compile (for example, on the single-locale fast path). A caller cannot supply one: a hash and
  // a locale are assertions beside a schema, not facts derived from it, so nothing cheaper than
  // the compile itself can prove a supplied artifact is this draft's.
  const held = heldPreviewArtifact(document);
  const reusable =
    held !== undefined && held.source === source && previewSource() === source
      ? held.schema
      : undefined;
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
    artifact = compiled.schema;
  }
  const evaluatePreview = (record: EvaluationInput, environment: EvaluationEnv = {}): FormState =>
    describeFormState(artifact, record, environment);
  const catalogue = previewCatalogue(selected.locale);
  // A key renders the text the preview compiled for it: the requested locale's own text when the
  // author wrote it there, otherwise the authored fallback under the locale it was written in.
  // Nothing else is read, so the placeholder that satisfied the compile cannot reach a caller and
  // an undeclared key is a state to paint rather than a crash.
  const formatMessage = (
    key: string,
    locale?: string,
    params: Readonly<Record<string, MessageParam>> = {},
  ): string => {
    if (!Object.hasOwn(document.messages, key)) return key;
    const authored = document.messages[key];
    if (authored === undefined) return key;
    const resolution = resolveSchemaLocale(catalogue, locale);
    if (!resolution.ok) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `no catalogue locale answers ${locale === undefined ? 'the document default' : JSON.stringify(locale)}: ${resolution.reason}`,
      );
    }
    const renderLocale = renderLocaleOf(authored, resolution.locale, document);
    if (renderLocale === undefined) return key;
    const entry = artifact.messages === undefined ? undefined : artifact.messages[key];
    const compiled = entry === undefined ? undefined : entry[renderLocale];
    if (compiled === undefined || typeof compiled === 'string') return key;
    return formatCompiledMessage(compiled, renderLocale, params);
  };
  const handle: PreviewSuccess = {
    ok: true,
    previewOnly: true,
    sourceHash,
    schemaId: artifact.schemaId,
    fields: artifact.fields,
    locales: [selected.locale],
    defaultLocale: selected.locale,
    ...(artifact.primaryGateId === undefined ? {} : { primaryGateId: artifact.primaryGateId }),
    ...(artifact.context === undefined ? {} : { contextRoots: artifact.context.roots }),
    ruleReads: ruleReadsOf(artifact),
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
