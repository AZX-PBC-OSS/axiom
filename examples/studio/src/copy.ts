import { createContext, useContext } from 'react';
import type { AuthoringRefusalCode } from '@azx-pbc/axiom-builder';
import type { SchemaDiagnosticCode } from '@azx-pbc/axiom-compiler';
import { formCopy } from '@azx-pbc/axiom-web';
import type { FormCopy } from '@azx-pbc/axiom-web';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type {
  ExpressionProblem,
  GeneratedDeclarationMessages,
  InspectorCommandNotes,
  RuleTemplateId,
} from '@azx-pbc/axiom-form-builder';
import type { TemplateId } from './template-id.js';

/**
 * What an author does about each reason the store refuses a change, keyed by the closed code set.
 *
 * The store states its reason, its detail and its repair in English, because those travel to logs,
 * issue trackers and a host's own reporting unchanged. An administrator reading a Spanish page is
 * owed the action in their own language instead, so this host owns one sentence per code. The
 * record is total over `AuthoringRefusalCode`, so a reason added to the store fails typecheck here
 * rather than reaching a reader as an untranslated blank.
 */
export type RefusalGuidance = Readonly<Record<AuthoringRefusalCode, string>>;

/**
 * What an author does about each problem a build or a publish attempt reports.
 *
 * The same contract as `RefusalGuidance`, over the compiler's own closed code set: the sentence an
 * administrator reads is this host's, and the compiler's code, path and detail stay behind the
 * disclosure a developer opens.
 */
export type DiagnosticGuidance = Readonly<Record<SchemaDiagnosticCode, string>>;
/**
 * The declaration editor's vocabulary.
 *
 * These lived with the editor that used them. The editor is the package's inspector now, and the
 * studio's words for its rows are the last thing that names them, so the two aliases live beside
 * the copy rather than keeping a module alive for their sake.
 */
export type DeclarationValueMember =
  | 'required'
  | 'requiredWhen'
  | 'visibleWhen'
  | 'minLength'
  | 'maxLength'
  | 'minItems'
  | 'maxItems'
  | 'minimum'
  | 'maximum';

export type DeclarationEffect =
  | 'required'
  | 'requiredWhen'
  | 'visibleWhen'
  | 'stringLength'
  | 'arrayCount'
  | 'valueBound';

/**
 * The studio's own words, per locale.
 *
 * The artifact's labels and messages come from the document and the compiled catalogue; the
 * studio's chrome — its title, its panels, its actions and the reasons a text entry is refused —
 * is the host's, and a host that lets an author switch the preview to `es` must not leave the
 * page around it in English. This module is that host: one catalogue for the four locales the
 * fixtures declare, an English default for a locale it does not carry, and plural-aware counts
 * because "1 entries outstanding" is not a sentence.
 *
 * It follows the same shape as the Web example's copy boundary: a typed interface, a table keyed
 * by locale, and a context the rendered panels read.
 */

/** Every word the studio page and its panels render. */
export interface StudioCopy {
  readonly title: string;
  readonly intro: string;
  /** The one-line subtitle under the wordmark. */
  readonly tagline: string;
  readonly fixturesNav: string;
  readonly languageNav: string;
  readonly noFixtures: string;
  /**
   * The rendered-form words, shared with the reference renderer.
   *
   * The preview paints the same rows, the same buffer refusals and the same boolean/list
   * spellings the published renderer does, so those sentences are *its* contract: this host
   * reads them from `@azx-pbc/axiom-web` rather than restating them per locale. A sentence the
   * studio alone says (its own status line) stays below.
   */
  readonly form: FormCopy;
  /** The label of one fixture, named by the capability it states. */
  readonly fixture: (id: string) => string;
  /**
   * The documents a first open offers, and the words around the gallery.
   *
   * Each card names a form shape rather than a client's workflow: an intake, a site visit, a
   * quote, a survey, a booking and a branching questionnaire. The count sentences are plural-aware
   * because "1 rules" is not a sentence either.
   */
  readonly templates: Readonly<{
    start: string;
    intro: string;
    back: string;
    /** The gallery action that starts an empty document. */
    startBlank: string;
    /** The title an empty document opens under until the author names it. */
    untitled: string;
    /** The gallery state when no template survived loading. */
    empty: string;
    /** The gallery heading above the templates this build could not load. */
    refusedTitle: string;
    /** One unloadable template, naming the fixture, the refusal code and the path. */
    refusedDetail: (fixture: string, code: string, path: string) => string;
    /** The capability control's own failure: a page with nothing to restrict. */
    pageNoQuestions: string;
    ruleCount: (count: number) => string;
    fieldCount: (count: number) => string;
    card: Readonly<Record<TemplateId, { readonly title: string; readonly description: string }>>;
  }>;
  /**
   * The words that make a restored session unambiguous, and the ones a refused write needs.
   *
   * A restored draft is stated in one line with the hour it was written, because "your work is
   * here" without "from when" is a claim an author cannot check. The discard control is the way
   * back to the gallery, and the write failure says the page is still usable rather than leaving
   * an author to discover a full quota at reload.
   */
  readonly persistence: Readonly<{
    /** A restored draft that still differs from its clean baseline. */
    restoredWork: (at: string) => string;
    /** A restored draft that was already clean when it was written. */
    restoredForm: (at: string) => string;
    discard: string;
    /** A saved entry this build could not open, kept until the author decides. */
    recoveryKept: string;
    recover: string;
    forgetRecovery: string;
    saveFailedTitle: string;
    saveFailed: string;
    /** A refused recovery write; unlike autosave failure, the original bytes remain kept. */
    recoverySaveFailed: string;
    /** Another session saved this form while it was open here. */
    conflictTitle: string;
    conflictBody: string;
    conflictLoad: string;
    conflictKeep: string;
    leaveTitle: string;
    leaveBody: string;
    stay: string;
    leave: string;
  }>;
  readonly section: Readonly<{
    fields: string;
    rules: string;
    source: string;
    preview: string;
    translations: string;
    scenarios: string;
    publish: string;
  }>;
  readonly history: Readonly<{
    /** The accessible name of the undo/redo group. */
    group: string;
    undo: string;
    redo: string;
    /** The heading of the retained trail the outline shows. */
    recent: string;
  }>;
  /** The host switch that opens the fixture as a draft continuing a published revision. */
  readonly publishedMode: Readonly<{
    toggle: string;
    note: string;
  }>;
  readonly fields: Readonly<{
    newField: string;
    newFieldShape: string;
    addField: string;
    addGroup: string;
    /** The accessible name of one field's control selector. */
    controlFor: (fieldId: string) => string;
    layoutGroups: string;
    /** The accessible name of one layout group's column selector. */
    columnsFor: (path: string) => string;
    groupLabel: (path: string) => string;
    placedFields: string;
    /** The accessible name of one placed field's span selector. */
    spanFor: (fieldId: string) => string;
    /** The accessible name of one field's primitive selector. */
    primitiveFor: (fieldId: string) => string;
    /** The accessible name of one field's removal control. */
    remove: (fieldId: string) => string;
    /** The accessible name of one field's retirement control. */
    deprecate: (fieldId: string) => string;
    moveUp: (fieldId: string) => string;
    moveDown: (fieldId: string) => string;
    retired: string;
    /** The visible verb on the retire action; `retired` is its result. */
    retire: string;
    /** The option-domain editor a select/radio/combobox add needs. */
    options: string;
    optionsHint: string;
    optionsProblem: (detail: string) => string;
    booleanYes: string;
    booleanNo: string;
  }>;
  readonly rules: Readonly<{
    newRule: string;
    whatMustBeTrue: string;
    cannotShowCheck: string;
    restrictPageHeading: string;
    restrictPage: string;
    restrictPermission: string;
    /** The inline repair shown when the permission is left empty. */
    restrictPermissionRequired: string;
    applyPermission: string;
    /**
     * The rule builder's own words.
     *
     * The builder renders every one of these; a host that carries more than one language states
     * them here rather than letting the package's English defaults leak into a translated page.
     * `guidance` covers the templates whose draft carries a nested condition tree.
     */
    builder: Readonly<{
      template: string;
      ruleId: string;
      ruleIdHelp: string;
      ruleIdPlaceholder: string;
      message: string;
      messagePlaceholder: string;
      messageHelp: string;
      messageRequiredError: string;
      messagePreview: string;
      noMessageYet: string;
      visibility: string;
      hard: string;
      hardHelp: string;
      problemsLabel: string;
      diagnosticsLabel: string;
      noOutputColumn: string;
      commit: string;
      ready: string;
      notReady: string;
      condition: string;
      nested: string;
      mode: string;
      predicateMode: string;
      andMode: string;
      orMode: string;
      notMode: string;
      first: string;
      second: string;
      templates: Readonly<Record<RuleTemplateId, string>>;
      descriptions: Readonly<Record<RuleTemplateId, string>>;
      guidance: Readonly<Partial<Record<RuleTemplateId, string>>>;
    }>;
  }>;
  /** The field-declaration editor: nine members, each with the rule it compiles into. */
  readonly declarations: Readonly<{
    pick: string;
    published: string;
    publishedWhy: string;
    none: string;
    current: string;
    value: string;
    messageKey: string;
    set: string;
    clear: string;
    compiles: string;
    noEffects: string;
    member: Readonly<Record<DeclarationValueMember, string>>;
    effect: Readonly<Record<DeclarationEffect, string>>;
  }>;
  /** The document-level structure: primary, pins, roots, hiding, coverage, locales, title. */
  readonly structure: Readonly<{
    primary: string;
    primaryGate: string;
    primaryScreen: string;
    none: string;
    datasets: string;
    table: string;
    version: string;
    pin: string;
    unpin: string;
    digest: string;
    digestMissing: string;
    noDatasets: string;
    contextRoots: string;
    path: string;
    primitive: string;
    itemPrimitive: string;
    nullability: string;
    requiredRoot: string;
    optionalRoot: string;
    addRoot: string;
    removeRoot: string;
    noRoots: string;
    onHide: string;
    preserve: string;
    exclude: string;
    noPolicy: string;
    savePolicy: string;
    title: string;
    saveTitle: string;
    signature: string;
    signatureFor: (fieldId: string) => string;
    saveCovers: string;
    noSignatures: string;
    locales: string;
    defaultLocale: string;
    saveLocales: string;
    localesNote: string;
    translations: string;
    batch: string;
    importBatch: string;
    batchHint: string;
  }>;
  /** The raw JSON or YAML editor beside the visual panels. */
  readonly source: Readonly<{
    intro: string;
    format: string;
    json: string;
    yaml: string;
    text: string;
    apply: string;
    reload: string;
    /** The action that re-spells the editor's own text in the format it is read as. */
    formatText: string;
    copy: string;
    download: string;
    applied: string;
    /** The buffer holds text the draft does not, so nothing applied it. */
    edited: string;
    copied: string;
    copyRefused: string;
    /** The announcement after the text is handed to the browser's download path. */
    downloaded: (fileName: string) => string;
    /** The strict build of the draft refused it, stated beside the text being edited. */
    notBuilding: (count: number) => string;
    idle: string;
    invalid: (count: number) => string;
    problemCode: string;
    problemPath: string;
    problemRepair: string;
    problemDetail: string;
    expected: (value: string) => string;
    suggestions: (value: string) => string;
    line: (line: number) => string;
    jumpToLine: (line: number) => string;
    /**
     * The editor library's own words: the fold gutter's titles, the placeholder a folded block
     * collapses to, the announcement folding and a deleted selection make. Keyed by meaning here,
     * mapped to the library's English phrase in `source-editor.tsx`, because that English text is
     * the lookup key its `phrase` facet uses.
     */
    chrome: Readonly<{
      foldLine: string;
      unfoldLine: string;
      foldedCode: string;
      unfold: string;
      foldedLines: string;
      unfoldedLines: string;
      to: string;
      selectionDeleted: string;
    }>;
  }>;
  /** The words around any store refusal the panels paint beside their controls. */
  readonly refusal: Readonly<{
    code: string;
    path: string;
    detail: string;
    repair: string;
    /** The disclosure that holds the engine's own code and document path. */
    technical: string;
    /** The action that removes each refusal, in this locale, keyed by the store's own code. */
    guidance: RefusalGuidance;
  }>;
  /** The words around the problems a build or a publish attempt reports. */
  readonly diagnostics: Readonly<{
    /** The action that removes each problem, in this locale, keyed by the compiler's own code. */
    guidance: DiagnosticGuidance;
  }>;
  /**
   * The recovery page a failed render shows: what happened, and the three ways out.
   *
   * It is worded for the person using the studio rather than for the developer reading the
   * console: the failure itself is an English engine message, and it sits behind the disclosure
   * this catalogue marks out of the plain-language gate.
   */
  readonly errorBoundary: Readonly<{
    title: string;
    body: string;
    reload: string;
    reset: string;
    resetHint: string;
    copy: string;
    copied: string;
    copyRefused: string;
    details: string;
  }>;
  readonly preview: Readonly<{
    ready: string;
    notReady: string;
    blockers: (count: number) => string;
    /** What the pane says while the draft has no strict build. */
    draftIncomplete: (translations: number, diagnostics: number) => string;
    /** The stale strict form names itself so an author does not mistake it for current. */
    staleNotice: string;
    /** The opaque pane states it lists questions rather than showing the form. */
    opaqueIntro: string;
    noState: string;
    previewedFields: string;
    /** The principal whose access the strict preview demonstrates. */
    principal: string;
    principalAuthor: string;
    principalMasked: string;
    principalReadOnly: string;
    principalWithheld: string;
    /** The suffix on a control whose text is a UTC instant. */
    utc: string;
    /** How many rows a repeating record holds. */
    rowCount: (count: number) => string;
    /** The visible name of a host-assigned row. */
    rowNumber: (position: number) => string;
    /** The polite announcement after this studio's table gains a row. */
    rowAdded: (position: number, total: number) => string;
  }>;
  readonly translations: Readonly<{
    /**
     * The one sentence for translation completeness.
     *
     * Missing text and copied text are two states of the same work, so both counts are inputs.
     * The panel and the publish checklist read it from the same facts; no surface states a
     * completeness it did not derive.
     */
    summary: (missing: number, copied: number) => string;
    /** Completeness over the whole catalogue, the one count the work list and the gate share. */
    completeness: (translated: number, total: number) => string;
    /** The name a work row wears when no question owns the sentence. */
    wholeForm: string;
    /** The language list this work belongs to. */
    languages: string;
    /** The control that declares one more language for the draft. */
    addLanguage: string;
    add: string;
    /**
     * Why a first language cannot be added yet.
     *
     * A form the metaschema admits holds at least one question, so a language declaration is
     * refused on an empty form. This is the prerequisite in the panel that states it, rather than
     * the generic structural refusal an author cannot act on.
     */
    needsQuestion: string;
    /** Why the store refused the declaration the author typed. */
    notAdded: string;
    translate: string;
    /** What the copy-from-English action writes, and why it is not a translation. */
    machineNote: string;
    /** The accessible label of one translation entry input. */
    entryLabel: (question: string, locale: string) => string;
  }>;
  /**
   * The machine-text debt the publish evidence states.
   *
   * A copy control writes the default locale's text under another tag; these are the words that
   * say what was written, who decided to publish over it, and when. A waiver is never silent.
   */
  readonly machineText: Readonly<{
    title: string;
    intro: string;
    none: string;
    unwaived: (count: number) => string;
    waived: (count: number) => string;
    recorded: (by: string, at: string) => string;
    /** What the panel says when the host's record covers a row. */
    hostAccepted: string;
    /** What the panel says before then: the waiver is the host's decision, not this surface's. */
    hostDecision: string;
    replaceHint: string;
    blocks: (count: number) => string;
  }>;
  readonly scenarios: Readonly<{
    /** What a saved set of answers is, in a person's words. */
    intro: string;
    capture: string;
    format: string;
    csv: string;
    json: string;
    suite: string;
    /** The disclosure that holds the raw test-file import. */
    importLabel: string;
    run: string;
    idle: string;
    cannotCapture: string;
    cannotReplay: string;
    captureRefused: (codes: string) => string;
    suiteRefused: (codes: string) => string;
    captured: (scenarioId: string) => string;
    suiteStatus: (status: 'passed' | 'failed', count: number) => string;
  }>;
  readonly publish: Readonly<{
    ready: string;
    notReady: string;
    doesNotBuild: (diagnostics: number) => string;
    evidenceReadyButBlocked: (reason: string) => string;
    noRevision: string;
    revision: (verdict: string) => string;
    revisionRefused: (kind: string) => string;
    revisionNeedsMigration: string;
    /** The one action that carries a reviewed draft into a published edition. */
    action: string;
    /** The published edition and the behaviour identity, stated after the action succeeds. */
    publishedEdition: (edition: number) => string;
    behaviorHash: string;
    /** The repair a `version_not_advanced` refusal offers. */
    bumpAndPublish: (version: number) => string;
    /** Starts a new edition; the publish stays a separate decision. */
    advanceEdition: (version: number) => string;
    versionAdvanced: (published: number, draft: number) => string;
    versionRepair: (version: number) => string;
    migrationRepair: string;
    /** The generic repair for a revision refusal that is not an edition bump. */
    revisionRepair: string;
    diagnosticsTitle: string;
    /** Why a draft whose compiler and evidence are green still cannot publish. */
    machineTextBlocks: (count: number) => string;
    /** The action that embeds the cases an evidence gap names. */
    addCases: string;
    /** One action that writes every suggested case, so a new rule set is not N clicks. */
    addAllCases: string;
    /** The accessible name of the evidence repairs region. */
    evidenceRepairs: string;
  }>;
  /**
   * The one failure the shared catalogue has no sentence for.
   *
   * A rule and a gate item state a `messageKey`, and `required`, `invalid-value`, `access`, a
   * refused row entry and a count all read from `form` (the reference renderer's catalogue), so
   * the preview and the published form say the same thing in the same locale. A failed screen is
   * the exception: `FormCopy` states no screen sentence because the Web renderer resolves the
   * screen's declared message key. This preview carries no artifact catalogue, and its reader is
   * an administrator rather than a developer, so it states a plain form-level sentence and never
   * the machine id (the studio's plain-language gate refuses `s_…` ids). The native example owns
   * its own screen sentence for the same reason with different words. The parity gate asserts
   * this is the only key under `errors` and that it is absent from `FormCopy`.
   */
  readonly errors: Readonly<{
    screenUnavailable: (screenId: string) => string;
  }>;
  /** The authoring workspace's chrome: outline, document bar, editing modes and jumps. */
  readonly workspace: Readonly<{
    /** The accessible name of the document outline navigation. */
    outline: string;
    document: string;
    /** The schema edition, as the document bar states it. */
    schemaVersion: (version: number) => string;
    dirty: string;
    clean: string;
    reviewReadiness: string;
    visualMode: string;
    sourceMode: string;
    /** The accessible name of the visual/source tab list. */
    editingMode: string;
    openOutline: string;
    closeOutline: string;
    /** The short visible word on the drawer button; its accessible name stays the full sentence. */
    outlineShort: string;
    /** The accessible name of the preview and readiness pane. */
    previewAndReadiness: string;
    hidePane: string;
    showPane: string;
    jump: string;
    noTarget: string;
    jumpTo: (name: string) => string;
    /** The one action a refusal or diagnostic offers, in words that name no wire value. */
    jumpToRepair: string;
    editApplied: string;
    themeLight: string;
    themeDark: string;
    densityCompact: string;
    densityComfortable: string;
    /** The disclosure that holds the host's view and draft controls. */
    settings: string;
    /** The two switches inside it. */
    darkThemeSwitch: string;
    compactDensitySwitch: string;
    /** The label of the three-way scheme choice: follow the system, or force one. */
    schemeChoice: string;
    themeAuto: string;
    /** The accessible name of one row's overflow menu in the outline. */
    fieldActions: (fieldId: string) => string;
    /** The disclosure that holds raw identifiers. */
    advanced: string;
  }>;
  /**
   * The alternatives one declaration offers, in the rail and in the live region.
   *
   * A count sentence is the edit's own outcome, so it is stated once here rather than by the
   * editor beside a generic "saved" line. The names are numbered because every alternative and
   * every write carries the same verbs: focus and a screen reader need the number to tell two
   * controls apart.
   */
  readonly suggestions: Readonly<{
    /** The name of the region that holds the alternatives. */
    region: string;
    /** One alternative's own name, used by its legend and by its remove control. */
    name: (index: number) => string;
    remove: (index: number) => string;
    added: (index: number) => string;
    removed: (index: number, remaining: number) => string;
    writeRemoved: (index: number, remaining: number) => string;
  }>;
  /** The publish checklist: one question per row, with its answer and its repair. */
  readonly readiness: Readonly<{
    title: string;
    pass: string;
    fail: string;
    blockedBy: string;
    diagnostics: string;
    /** A not-ready evidence verdict that named no branch: absence of proof, not zero work. */
    evidenceUnproven: string;
    /** What one missing or failing test needs, in words rather than a code. */
    gap: (kind: string) => string;
    item: Readonly<
      Record<
        'compiler' | 'messages' | 'machine' | 'gates' | 'datasets' | 'evidence' | 'revision',
        string
      >
    >;
    detail: Readonly<{
      compiler: (ok: boolean, diagnostics: number) => string;
      messages: (outstanding: number) => string;
      machine: (unwaived: number, waived: number) => string;
      gates: (gates: number, primary: boolean, items: number, hard: boolean | undefined) => string;
      datasets: (pins: number, unbound: number) => string;
      evidence: (ok: boolean, gaps: number) => string;
      revision: (
        status: 'none' | 'additive' | 'requires-migration' | 'refused' | 'uncompared',
      ) => string;
    }>;
  }>;
  /** The readable change list the publish pane shows against a published revision. */
  readonly changes: Readonly<{
    title: string;
    none: string;
    fieldAdded: (fieldId: string) => string;
    fieldRemoved: (fieldId: string) => string;
    fieldChanged: (fieldId: string) => string;
    ruleAdded: (ruleId: string) => string;
    ruleRemoved: (ruleId: string) => string;
    ruleChanged: (ruleId: string) => string;
    labelChanged: (key: string, locales: number) => string;
    localeAdded: (locale: string) => string;
    localeRemoved: (locale: string) => string;
    versionChanged: (from: string, to: string) => string;
    from: (text: string) => string;
    to: (text: string) => string;
    /** Fallback noun when a question has no label text. */
    fallbackQuestion: string;
  }>;
  /** Default labels for modal confirmation dialogs. */
  readonly dialog: Readonly<{
    confirm: string;
    cancel: string;
    close: string;
  }>;
  /** Editor canvas and Questions page chrome. */
  readonly editor: Readonly<{
    addQuestionBeforePage: string;
    addQuestionBeforeContainer: string;
    addPageBeforeQuestion: string;
    changeNotSupported: string;
    addStructure: string;
    addQuestionTo: (container: string) => string;
    emptyCanvasTitle: string;
    emptyCanvasDescription: string;
    trayTitle: string;
  }>;
  /** The selected question and container details rail. */
  readonly rail: Readonly<{
    selectedQuestion: string;
    selectedContainer: string;
    closeDetails: string;
    questionDetails: string;
    tabField: string;
    type: string;
    question: string;
    required: string;
    helpText: string;
    placeholder: string;
    currency: string;
    decimalPlaces: string;
    minEntries: string;
    maxEntries: string;
    rowsUnit: string;
    minLength: string;
    maxLength: string;
    charactersUnit: string;
    minValue: string;
    maxValue: string;
    minValueHelp: string;
    maxValueHelp: string;
    noMinimum: string;
    noMaximum: string;
    step: string;
    stepHelp: string;
    anyAmount: string;
    choiceOrder: string;
    moveChoiceUp: (label: string) => string;
    moveChoiceDown: (label: string) => string;
    availabilityLegend: string;
    availabilityHint: string;
    availabilityWriteSummary: string;
    pickedOnlyWhen: string;
    pickedOnlyWhenHelp: string;
    whyUnavailable: string;
    whyUnavailableDisabledHelp: string;
    whyUnavailableHelp: string;
    availabilityAlternativesHint: string;
    columns: string;
    columnSummary: (count: number) => string;
    columnName: (index: number) => string;
    columnType: (index: number) => string;
    removeColumn: (index: number) => string;
    addColumn: string;
    missingTextTitle: string;
    missingLabel: (locales: string) => string;
    noLabelKey: string;
    labelIn: (locale: string) => string;
    noChecks: string;
    checkNoMessage: string;
    removeCheck: (sentence: string) => string;
    openChecksTab: string;
    name: string;
    itemsInside: (count: number) => string;
    removeContainer: (label: string) => string;
    removeContainerTitle: (label: string) => string;
    removeContainerDescription: string;
    removeConfirm: string;
    removeContainerBody: string;
    notHereTitle: string;
    notHereBody: string;
  }>;
  /**
   * The sentence a rail edit mints into the draft when it declares a constraint.
   *
   * This is document content, not chrome: the editor resolves it from the language it writes the
   * declaration in, so an author working in Spanish gets a Spanish sentence in the Spanish
   * catalogue even while the page around it speaks another language.
   */
  readonly generatedMessages: GeneratedDeclarationMessages;
  /** The sentences the inspector reports when a rail edit maps to no command. */
  readonly inspectorNotes: InspectorCommandNotes;
}

/** Whether the vendored CLDR rule selects this catalogue's singular form. */
function plural(locale: string, count: number): 'one' | 'other' {
  return cardinalCategory(locale, count) === 'one' ? 'one' : 'other';
}

/** One count in one locale, from the two forms the catalogue states. */
function counted(locale: string, count: number, one: string, other: string): string {
  return (plural(locale, count) === 'one' ? one : other).replace('{count}', String(count));
}

/** The four fixtures, named by the capability each states. */
type FixtureNames = Readonly<Record<string, string>>;

interface LocaleWords {
  readonly title: string;
  readonly intro: string;
  readonly tagline: string;
  readonly fixturesNav: string;
  readonly languageNav: string;
  readonly noFixtures: string;
  readonly fixtures: FixtureNames;
  readonly templates: StudioCopy['templates'];
  readonly persistence: StudioCopy['persistence'];
  readonly section: StudioCopy['section'];
  readonly history: StudioCopy['history'];
  readonly publishedMode: StudioCopy['publishedMode'];
  readonly fields: StudioCopy['fields'];
  readonly rules: StudioCopy['rules'];
  readonly declarations: StudioCopy['declarations'];
  readonly structure: StudioCopy['structure'];
  readonly source: StudioCopy['source'];
  readonly refusal: StudioCopy['refusal'];
  readonly diagnostics: StudioCopy['diagnostics'];
  readonly errorBoundary: StudioCopy['errorBoundary'];
  readonly preview: {
    readonly ready: string;
    readonly notReady: string;
    readonly blockers: (count: number) => string;
    readonly draftIncomplete: (translations: number, diagnostics: number) => string;
    readonly staleNotice: string;
    readonly opaqueIntro: string;
    readonly noState: string;
    readonly previewedFields: string;
    readonly principal: string;
    readonly principalAuthor: string;
    readonly principalMasked: string;
    readonly principalReadOnly: string;
    readonly principalWithheld: string;
    readonly utc: string;
    readonly rowCount: (count: number) => string;
    readonly rowNumber: (position: number) => string;
    readonly rowAdded: (position: number, total: number) => string;
  };
  readonly translations: StudioCopy['translations'];
  readonly machineText: StudioCopy['machineText'];
  readonly scenarios: StudioCopy['scenarios'];
  readonly publish: StudioCopy['publish'];
  readonly errors: StudioCopy['errors'];
  readonly workspace: StudioCopy['workspace'];
  readonly suggestions: StudioCopy['suggestions'];
  readonly readiness: StudioCopy['readiness'];
  readonly changes: StudioCopy['changes'];
  readonly dialog: StudioCopy['dialog'];
  readonly editor: StudioCopy['editor'];
  readonly rail: StudioCopy['rail'];
  readonly generatedMessages: StudioCopy['generatedMessages'];
  readonly inspectorNotes: StudioCopy['inspectorNotes'];
}

/** The action that removes each reason the store refuses a change, in English. */
const EN_REFUSAL_GUIDANCE: RefusalGuidance = {
  MALFORMED_COMMAND: 'Try the change again from the panel. If it keeps failing, reload the page.',
  UNKNOWN_FIELD: 'Add the question first, then choose it here.',
  UNKNOWN_OPTION: 'Choose an answer this question offers, or add that answer first.',
  MISSING_OPTION_DOMAIN: 'Give this question at least one answer to choose from.',
  UNKNOWN_MESSAGE: 'Add the question, answer or check that owns this text first.',
  UNDECLARED_LOCALE: 'Add this language under Languages before you write its text.',
  INVALID_LOCALE:
    'Write a language as a short tag such as es or pt-BR. A language name such as Spanish is not one.',
  UNKNOWN_RULE: 'Add the check first, then mention it here.',
  UNKNOWN_GATE:
    'Add the check first, then make it the one that decides whether the form can be sent.',
  UNKNOWN_SCREEN: 'Add the screen first, then name it here.',
  UNKNOWN_DATASET: 'Add the table first, then choose it here.',
  UNKNOWN_CONTEXT_ROOT: 'Add the value this form starts from, then use it here.',
  UNREPRESENTABLE_EXPRESSION:
    'Write the check as text, or build it from questions this form already has.',
  DUPLICATE_ID: 'Choose a name nothing else uses, or retire the old one instead of replacing it.',
  PUBLISHED_FIELD:
    'This question is already published: retire it and add a new one instead of changing it.',
  ALREADY_DEPRECATED: 'Nothing to do: this question is already retired.',
  UNKNOWN_LAYOUT: 'Choose a part of the page this form actually has.',
  INVALID_STRUCTURE: 'Change the value the message names so it fits this form.',
  UNKNOWN_PROPERTY: 'Remove the setting this form does not have, or use the one it does.',
  C11_VIOLATION:
    'Only a section, a note or a page can be shown just sometimes; move the check there.',
  INVALID_LAYOUT:
    'Put this part where the page can hold it: a page inside the form, a question inside a page or a group.',
  COLUMN_OVERFLOW: 'Widen the group, or make this question narrower.',
  UNKNOWN_TABLE: 'Open the table this change belongs to first.',
  UNKNOWN_ROW: 'Add the row first, then change it here.',
  UNKNOWN_COLUMN: 'Add the column first, then fill it in here.',
  INVALID_CELL: 'Write the value the way its column asks: text, a number, a date or a choice.',
  DUPLICATE_KEY: 'Choose a key no other row uses, or change how repeated keys are matched.',
  INVALID_ROW: 'Fill the row in the way this table asks.',
  INVALID_COLUMNS:
    'Keep at least one key column, and remove the rows before you change what they are addressed by.',
  INVALID_TABLE: 'Use the action this table supports.',
  DATASET_PIN_MISMATCH:
    'Publish the form against the version the rows now state, or start a new version of the table.',
  STALE_EDITION: 'Choose the version that was published or a later one: a form never moves back.',
};

/** The action that removes each problem a build reports, in English. */
const EN_DIAGNOSTIC_GUIDANCE: DiagnosticGuidance = {
  JSON_INGEST_ERROR:
    'Fix the text at the position given: each name once, every quote closed, and no decimal written as a bare number.',
  YAML_INGEST_ERROR:
    'Fix the text at the position given, and use only the plain YAML that JSON also understands.',
  SCHEMA_INVALID: 'Change the value the message names to the shape this form expects.',
  DUPLICATE_IDENTIFIER: 'Choose a name no other part of the form uses.',
  DUPLICATE_WRITER: 'Keep one place that works out this answer.',
  CYCLE_DETECTED: 'Break the loop: work the value out once and read the saved answer elsewhere.',
  INVALID_ROW_KEY: 'Choose a text or whole-number answer inside the row as its key.',
  INVALID_CONTROL: 'Choose a way to answer that this kind of question offers, or remove it.',
  INVALID_RULE_SCOPE: 'Change what the check applies to, or the part it names.',
  SIGNATURE_COVERAGE:
    'List what the signature covers, and make the compared digest use the same list.',
  INVALID_TEST_VALUE:
    'Change the answers or the expected result of the test case to what this form declares.',
  UNRESOLVED_MESSAGE_KEY:
    'Write this text under Translations, or point the question or check at text this form has.',
  MESSAGE_LOCALE: 'Write this text for every language the form declares.',
  DATASET_DECLARATION_MISSING:
    'This form uses a table that was not supplied: open the table it names and try again.',
  MESSAGE_COMPILE_ERROR:
    'Rewrite this text so every placeholder is balanced and has the right kind of value.',
  MESSAGE_BINDING:
    'Give the check the value its message mentions, or remove the placeholder from the message.',
  RULE_REFERENCE: 'Move the check into the part that decides, or name a check this form has.',
  UNKNOWN_OPTION: 'Use an answer this question offers.',
  PRIMARY_SELECTION: 'Choose one check as the one that decides, or remove that choice.',
  LAYOUT_STRUCTURE: 'Move or rename the part the message names so the page can hold it.',
  OVERLAY_REFUSED:
    'Change the named extra layer so it adds to the published form instead of removing or renaming anything.',
  EXPR_PARSE_ERROR: 'Fix the check at the position given.',
  TYPE_MISMATCH: 'Compare or convert the value first so both sides are the same kind.',
  UNKNOWN_IDENTIFIER: 'Use a name this form declares.',
  MONEY_ARITHMETIC: 'Add or subtract amounts, or convert them with the amount helpers.',
  PATTERN_UNSUPPORTED: 'Rewrite the pattern without look-ahead, back-references or nested repeats.',
  COST_BUDGET_EXCEEDED: 'Split the check into smaller named checks.',
  TABLE_NOT_DECLARED: 'Add the table this form uses, or correct its name.',
  INVALID_CONSTANT_EXPRESSION:
    'Change the numbers or the bounds so the calculation can produce a value.',
};

/**
 * The sentence one failed validation states, per language.
 *
 * Total over the problem codes the package reports, so a code added there fails typecheck here
 * rather than reaching an author as an untranslated blank.
 */
const VALIDATION_PROBLEMS: Readonly<
  Record<StudioChromeLocale, Readonly<Record<ExpressionProblem['code'], string>>>
> = {
  en: {
    'missing-field': 'That question is no longer in the form.',
    'missing-table': 'That table is not in this form.',
    'missing-operand': 'Give the check a value to compare against.',
    'empty-list': 'Give at least one value.',
    'invalid-literal': 'That value is not the kind of answer this question takes.',
    'unsupported-primitive': 'This kind of question cannot take that comparison.',
    unprintable: 'This comparison cannot be written for that question.',
  },
  es: {
    'missing-field': 'Esa pregunta ya no está en el formulario.',
    'missing-table': 'Esa tabla no está en este formulario.',
    'missing-operand': 'Indica un valor con el que comparar.',
    'empty-list': 'Indica al menos un valor.',
    'invalid-literal': 'Ese valor no es el tipo de respuesta que admite esta pregunta.',
    'unsupported-primitive': 'Este tipo de pregunta no admite esa comparación.',
    unprintable: 'Esa comparación no se puede escribir para esta pregunta.',
  },
  pt: {
    'missing-field': 'Essa pergunta já não está no formulário.',
    'missing-table': 'Essa tabela não está neste formulário.',
    'missing-operand': 'Indique um valor com que comparar.',
    'empty-list': 'Indique pelo menos um valor.',
    'invalid-literal': 'Esse valor não é o tipo de resposta que esta pergunta aceita.',
    'unsupported-primitive': 'Este tipo de pergunta não aceita essa comparação.',
    unprintable: 'Essa comparação não pode ser escrita para esta pergunta.',
  },
  fr: {
    'missing-field': 'Cette question ne figure plus dans le formulaire.',
    'missing-table': 'Ce tableau ne figure pas dans ce formulaire.',
    'missing-operand': 'Indiquez une valeur à comparer.',
    'empty-list': 'Indiquez au moins une valeur.',
    'invalid-literal': 'Cette valeur n’est pas le type de réponse attendu par cette question.',
    'unsupported-primitive': 'Ce type de question ne peut pas utiliser cette comparaison.',
    unprintable: 'Cette comparaison ne peut pas être écrite pour cette question.',
  },
};

const EN: LocaleWords = {
  title: 'Admin Studio',
  intro:
    'Build a form, check it and publish it. Nothing here is sent to anyone: the forms below are working copies you can change.',
  tagline: 'Build a form, check it, publish it.',
  fixturesNav: 'Examples',
  languageNav: 'Language',
  noFixtures: 'No examples are included.',
  fixtures: {
    time_window_booking: 'Time-window booking',
    multi_column_request: 'Multi-column request',
    offline_assessment: 'Offline assessment',
    multi_locale_feedback: 'Feedback survey (4 languages)',
    lookup_rates: 'Regional rate lookup',
    site_audit: 'Site audit',
  },
  templates: {
    start: 'Start from a template',
    intro:
      'Each template is a ready-made form. Pick one to start, then change any question or check.',
    back: 'Back to templates',
    startBlank: 'Start blank',
    untitled: 'Untitled form',
    empty: 'No templates are in this build. Start blank to begin a new form.',
    refusedTitle: 'Some templates could not be loaded.',
    refusedDetail: (fixture, _code, _path) => `${fixture} could not be loaded.`,
    pageNoQuestions: 'This page has no questions to restrict yet.',
    ruleCount: (count) => counted('en', count, '{count} check', '{count} checks'),
    fieldCount: (count) => counted('en', count, '{count} question', '{count} questions'),
    card: {
      intake_request: {
        title: 'Intake request',
        description: 'Name, contact details, consent and the notes a triage team reads.',
      },
      site_visit: {
        title: 'Site visit',
        description: 'A site code, photos and a signature captured offline.',
      },
      quote_lines: {
        title: 'Quote with line items',
        description: 'Line items with quantities, unit prices and a total.',
      },
      feedback_survey: {
        title: 'Feedback survey',
        description: 'A score that asks for a comment when it is low, in four languages.',
      },
      time_window_booking: {
        title: 'Time-window booking',
        description: 'A time window, how many people it is for and a note.',
      },
      branching_questionnaire: {
        title: 'Branching questionnaire',
        description: 'One answer reveals a follow-up question and hides the first page.',
      },
    },
  },
  persistence: {
    restoredWork: (at) => `Restored your unsaved work from ${at}.`,
    restoredForm: (at) => `Restored this form from ${at}.`,
    discard: 'Discard and start from templates',
    recoveryKept:
      'Your saved work comes from another release of this studio. It is kept on this device.',
    recover: 'Start from my saved work',
    forgetRecovery: 'Discard saved work',
    saveFailedTitle: 'Changes not saved',
    saveFailed:
      'Your browser could not save this draft. You can keep working, but a reload will lose your changes.',
    recoverySaveFailed:
      'Your browser could not save the recovered draft. The original is still kept on this device, so you can retry or discard it.',
    conflictTitle: 'Another tab saved this form',
    conflictBody:
      'This form was saved from another tab after you opened it. Your changes are still here, but they are not saved to this browser until you choose.',
    conflictLoad: 'Load the other draft',
    conflictKeep: 'Keep my changes',
    leaveTitle: 'Leave for the templates',
    leaveBody:
      'Your unsaved work stays in this browser, and reloading opens this form with those changes.',
    stay: 'Keep editing',
    leave: 'Go to the templates',
  },
  section: {
    fields: 'Questions',
    rules: 'Checks',
    source: 'Source',
    preview: 'Preview',
    translations: 'Translations',
    scenarios: 'Tests',
    publish: 'Publish',
  },
  history: {
    group: 'History',
    undo: 'Undo',
    redo: 'Redo',
    recent: 'Recent changes',
  },
  publishedMode: {
    toggle: 'Open this form as unsaved changes on top of the published version',
    note: 'Published questions stay as they are. Edit a copy, retire and replace one, or turn this off.',
  },
  fields: {
    newField: 'New question',
    newFieldShape: 'Kind of question',
    addField: 'Add question',
    addGroup: 'Add a two-column group',
    controlFor: () => 'Answer control',
    layoutGroups: 'Layout groups',
    columnsFor: () => 'Columns for this group',
    groupLabel: (path) => `Group ${path}`,
    placedFields: 'Questions in the form',
    spanFor: () => 'Columns for this question',
    primitiveFor: () => 'Kind of answer',
    remove: () => 'Remove this question',
    deprecate: () => 'Retire this question',
    moveUp: () => 'Move up',
    moveDown: () => 'Move down',
    retired: 'Retired',
    retire: 'Retire',
    options: 'Choices, one per line',
    optionsHint:
      'Write one choice per line: the code saved with the answer, and the text the person sees.',
    optionsProblem: (detail) => `A choice is not complete: ${detail}`,
    booleanYes: 'Yes',
    booleanNo: 'No',
  },
  rules: {
    newRule: 'New check',
    whatMustBeTrue: 'What must be true',
    cannotShowCheck: 'A check this editor cannot show',
    restrictPageHeading: 'Show a page only to a permission',
    restrictPage: 'Page',
    restrictPermission: 'Permission',
    restrictPermissionRequired: 'Enter a permission.',
    applyPermission: 'Apply the permission',
    builder: {
      template: 'What it does',
      ruleId: 'Check name (optional)',
      ruleIdHelp: 'A short name you can use to find this check again.',
      ruleIdPlaceholder: 'ambient_co_limit',
      message: 'Message',
      messagePlaceholder: 'Enter the message people will see.',
      messageHelp: 'The words people will see when this check applies.',
      messageRequiredError: 'Enter the message people will see.',
      messagePreview: 'Message people will see',
      noMessageYet: 'No message yet',
      visibility: 'Action',
      hard: 'A hard blocker cannot be overridden',
      hardHelp: 'People cannot submit while this is false.',
      problemsLabel: 'Why this check is not ready',
      diagnosticsLabel: 'Problems with this check',
      noOutputColumn: 'No output column',
      commit: 'Add check',
      ready: 'Ready to add.',
      notReady: 'Not ready yet.',
      condition: 'What must be true',
      nested: 'Another check',
      mode: 'Match',
      predicateMode: 'One rule',
      andMode: 'All of these',
      orMode: 'Any of these',
      notMode: 'Not this one',
      first: 'First rule',
      second: 'Second rule',
      templates: {
        require: 'Make a question required',
        'show-hide': 'Show or hide a question',
        'calculate-total': 'Add up a column',
        'calculate-count': 'Count matching rows',
        'calculate-any': 'At least one row matches',
        'calculate-all': 'Every row matches',
        'calculate-formula': 'Calculate from a formula',
        check: 'Check a value',
        'no-duplicate': 'No duplicate values',
        'block-submission': 'Allow submission only when',
        'choose-from-table': 'Choose a value from a table',
      },
      descriptions: {
        require: 'Always, or only while another answer allows it.',
        'show-hide': 'A question or a section, while another answer allows it.',
        'calculate-total': 'The total of a column across a table.',
        'calculate-count': 'How many rows match.',
        'calculate-any': 'Whether any row matches.',
        'calculate-all': 'Whether all rows match.',
        'calculate-formula': 'A calculation you write as a formula.',
        check: 'A check and the message it shows.',
        'no-duplicate': 'A column in a table must be unique.',
        'block-submission': 'Submission is blocked unless this is true.',
        'choose-from-table': 'Look up a table and require a row.',
      },
      guidance: {
        require: 'The question is required only while this is true.',
        'show-hide': 'The question is shown or hidden while this is true.',
        'calculate-count': 'Only rows that match this are counted.',
        'calculate-any': 'At least one row must match this.',
        'calculate-all': 'Every row must match this.',
        'block-submission':
          'Submission is allowed only while this is true. Submission is blocked while it is false.',
      },
    },
  },
  declarations: {
    pick: 'Question settings',
    published: 'published',
    publishedWhy:
      'This question is published. Its requirement, visibility and limits are already in use, so it is retired and replaced rather than rewritten.',
    none: 'This form has no questions yet.',
    current: 'Current settings',
    value: 'Value',
    messageKey: 'Message name',
    set: 'Set',
    clear: 'Clear',
    compiles: 'Adds',
    noEffects: 'These settings add no check.',
    member: {
      required: 'Required',
      requiredWhen: 'Required when',
      visibleWhen: 'Visible when',
      minLength: 'Shortest length',
      maxLength: 'Longest length',
      minItems: 'Fewest entries',
      maxItems: 'Most entries',
      minimum: 'Smallest value',
      maximum: 'Largest value',
    },
    effect: {
      required: 'a check that the answer is required',
      requiredWhen: 'a required answer, with this condition',
      visibleWhen: 'a visibility check, with this condition',
      stringLength: 'a check on the text length',
      arrayCount: 'a check on the number of entries',
      valueBound: 'a check on the value',
    },
  },
  structure: {
    primary: 'Main blocker',
    primaryGate: 'Main submit blocker',
    primaryScreen: 'Main warning',
    none: 'None',
    datasets: 'Tables',
    table: 'Table name',
    version: 'Table version',
    pin: 'Use this table version',
    unpin: 'Stop using it',
    digest: 'Checksum',
    digestMissing:
      'No checksum yet. It is calculated from the table’s exact contents once the form checker has a copy of the table.',
    noDatasets: 'This form uses no tables.',
    contextRoots: 'Shared values',
    path: 'Path',
    primitive: 'Kind of value',
    itemPrimitive: 'Kind of item',
    nullability: 'Can be empty',
    requiredRoot: 'Required',
    optionalRoot: 'Optional',
    addRoot: 'Add the value',
    removeRoot: 'Remove',
    noRoots: 'This form has no shared values.',
    onHide: 'When hidden',
    preserve: 'keep the answer',
    exclude: 'leave the answer out',
    noPolicy: 'Use the usual setting',
    savePolicy: 'Save',
    title: 'Form title',
    saveTitle: 'Save the title',
    signature: 'What the signature covers',
    signatureFor: () => 'Questions this signature covers',
    saveCovers: 'Save',
    noSignatures: 'This form has no signature question.',
    locales: 'Languages (comma separated)',
    defaultLocale: 'Main language',
    saveLocales: 'Save languages',
    localesNote: 'Removing a language also removes its texts, in the same undo step.',
    translations: 'Import translations',
    batch: 'Translation batch (JSON)',
    importBatch: 'Import',
    batchHint:
      'A JSON list of entries with a message key, a locale and the text. One undo step applies the batch.',
  },
  source: {
    intro:
      'Edit the whole form as text. Paste or write JSON or YAML, then choose Apply changes. If something is wrong, it tells you what to fix and nothing changes.',
    format: 'Read the text as',
    json: 'JSON',
    yaml: 'YAML',
    text: 'Form text',
    apply: 'Apply changes',
    reload: 'Discard my edits',
    formatText: 'Format',
    copy: 'Copy',
    download: 'Download',
    applied: 'Your changes were applied. Undo returns to the previous version.',
    edited: 'Your text has changes that are not applied yet.',
    copied: 'The text is on your clipboard.',
    copyRefused:
      'This browser did not allow the text to be copied. Select it and copy it yourself.',
    downloaded: (fileName) => `Saving ${fileName}.`,
    notBuilding: (count) =>
      `This draft does not build yet: ${counted('en', count, '{count} problem', '{count} problems')} to fix.`,
    idle: 'No changes have been applied yet.',
    invalid: (count) =>
      `Nothing was applied. ${counted('en', count, '{count} problem', '{count} problems')} to fix:`,
    problemCode: 'Problem',
    problemPath: 'Where',
    problemRepair: 'How to fix it',
    problemDetail: 'What went wrong',
    expected: (value) => `Expected ${value}.`,
    suggestions: (value) => `Did you mean ${value}?`,
    line: (line) => `Line ${String(line)}`,
    jumpToLine: (line) => `Go to line ${String(line)}`,
    chrome: {
      foldLine: 'Fold line',
      unfoldLine: 'Unfold line',
      foldedCode: 'folded code',
      unfold: 'unfold',
      foldedLines: 'Folded lines',
      unfoldedLines: 'Unfolded lines',
      to: 'to',
      selectionDeleted: 'Selection deleted',
    },
  },
  refusal: {
    code: 'Problem',
    path: 'Where',
    detail: 'What went wrong',
    repair: 'How to fix it',
    technical: 'Technical details',
    guidance: EN_REFUSAL_GUIDANCE,
  },
  diagnostics: { guidance: EN_DIAGNOSTIC_GUIDANCE },
  errorBoundary: {
    title: 'This screen stopped working',
    body: 'Something went wrong while showing this page. Reload to try again, or reset the work saved on this device to start over.',
    reload: 'Reload the page',
    reset: 'Reset the saved work',
    resetHint: 'This deletes the work saved in this browser.',
    copy: 'Copy the error details',
    copied: 'The details are on your clipboard.',
    copyRefused:
      'This browser did not allow the details to be copied. Select them below and copy them yourself.',
    details: 'Technical details',
  },
  preview: {
    ready: 'Ready to fill in. Nothing is published yet.',
    notReady: 'Not ready to fill in',
    blockers: (count) => counted('en', count, '{count} problem', '{count} problems'),
    draftIncomplete: (translations, diagnostics) => {
      if (translations === 0 && diagnostics === 0) return 'This form is not finished.';
      const translationText = counted(
        'en',
        translations,
        '{count} text needs',
        '{count} texts need',
      );
      const diagnosticText = counted(
        'en',
        diagnostics,
        '{count} problem needs',
        '{count} problems need',
      );
      if (diagnostics === 0) return `This form is not finished. ${translationText} a translation.`;
      if (translations === 0) return `This form is not finished. ${diagnosticText} fixing.`;
      return `This form is not finished. ${translationText} a translation and ${diagnosticText} fixing.`;
    },
    noState: 'There is nothing to preview yet.',
    staleNotice: 'Showing the last version that built. Your latest edits are not in this preview.',
    opaqueIntro: 'The form cannot be shown yet. What follows is a list of its questions.',
    previewedFields: 'Questions in this form',
    principal: 'Preview as',
    principalAuthor: 'Author (editable)',
    principalMasked: 'Masked reader',
    principalReadOnly: 'Read-only reader',
    principalWithheld: 'Withheld reader',
    utc: '(UTC)',
    rowCount: (count) => counted('en', count, '{count} row', '{count} rows'),
    rowNumber: (position) => `Row ${String(position)}`,
    rowAdded: (_position, total) =>
      `${counted('en', total, '{count} row', '{count} rows')} in the table.`,
  },
  translations: {
    summary: (missing, copied) => {
      if (missing === 0 && copied === 0) return 'Every sentence has a translator’s text.';
      if (missing === 0)
        return `${counted('en', copied, '{count} copied sentence still needs', '{count} copied sentences still need')} a translator.`;
      if (copied === 0)
        return `${counted('en', missing, '{count} sentence needs', '{count} sentences need')} a translator.`;
      return `${counted('en', missing + copied, '{count} sentence still needs', '{count} sentences still need')} a translator.`;
    },
    completeness: (translated, total) => `Translated: ${String(translated)} of ${String(total)}`,
    wholeForm: 'The form itself',
    languages: 'Languages',
    addLanguage: 'Add a language',
    add: 'Add',
    needsQuestion: 'Add a question first: a form needs one before it can hold another language.',
    notAdded: 'This language was not added. Try a different tag.',
    translate: 'Copy the English text (needs a translator)',
    machineNote:
      'This copies the English text into each language that is missing it. A translator still has to replace it, and you cannot publish until they do. The host can waive the copied text instead.',
    entryLabel: (question, locale) => `${question} in ${locale}`,
  },
  machineText: {
    title: 'Copied from English. Needs a translator',
    intro:
      'These rows were copied from English. Each one needs a translator, and only the host can waive it. You cannot publish while any row is still copied.',
    none: 'No text was copied from English.',
    unwaived: (count) =>
      `${counted('en', count, '{count} copied row still blocks', '{count} copied rows still block')} publishing.`,
    waived: (count) =>
      `${counted('en', count, '{count} copied row was', '{count} copied rows were')} waived by the host.`,
    recorded: (by, at) => `${by} copied this on ${at}.`,
    hostAccepted: 'The host recorded a waiver for this row.',
    hostDecision:
      "Publishing over copied text is the host's decision; this studio does not record it.",
    replaceHint: 'Replace it in Translations, or ask the host to waive it.',
    blocks: (count) =>
      `${counted('en', count, '{count} copied row still blocks', '{count} copied rows still block')} publishing.`,
  },
  scenarios: {
    intro:
      'A test case is a saved set of answers. Save one to prove a check passes or fails; the publish step uses these as proof.',
    capture: 'Save these answers as a test',
    format: 'Format',
    csv: 'CSV',
    json: 'JSON',
    suite: 'Test file',
    importLabel: 'Import a test file',
    run: 'Run the tests',
    idle: 'No tests have been run.',
    cannotCapture: 'the form is not finished, so there is nothing to save',
    cannotReplay: 'the form is not finished, so there are no tests to run',
    captureRefused: () => 'The test was not saved. The form is not finished.',
    suiteRefused: (codes) => `could not read the test file: ${codes}`,
    captured: () => 'Test saved.',
    suiteStatus: (status, count) =>
      `${status === 'passed' ? 'All tests passed' : 'Some tests failed'}: ${counted('en', count, '{count} test case', '{count} test cases')}.`,
  },
  publish: {
    ready: 'Checked. Publishing will make this version live.',
    notReady: 'Not ready yet.',
    doesNotBuild: (diagnostics) =>
      `The form has ${counted('en', diagnostics, '{count} problem that stops it', '{count} problems that stop it')}.`,
    evidenceReadyButBlocked: (reason) =>
      `The proof is ready, but the form cannot be published yet: ${reason}`,
    noRevision: 'There is no published version to compare with.',
    revision: (verdict) => {
      switch (verdict) {
        case 'none':
          return 'Only the layout and text changed.';
        case 'additive':
          return 'The form changed, and the version moved forward.';
        case 'requires-migration':
          return 'Saved answers need a migration first.';
        default:
          return 'The form changed.';
      }
    },
    revisionRefused: () => 'The change could not be checked. Fix the problem shown below.',
    revisionNeedsMigration: 'Saved answers need a migration before this version can publish.',
    action: 'Publish',
    publishedEdition: (edition) => `Published version ${String(edition)}`,
    behaviorHash: 'Behaviour hash',
    bumpAndPublish: (version) => `Move to version ${String(version)} and publish`,
    advanceEdition: (version) => `Start version ${String(version)} without publishing`,
    versionAdvanced: (published, draft) =>
      draft === published
        ? `The form changed, and it still says version ${String(draft)}, the version already published. A version only moves forward.`
        : `The form changed, but it still says version ${String(draft)} while the published version is ${String(published)}. A version only moves forward.`,
    versionRepair: (version) =>
      `Move to version ${String(version)} and publish: the version moves forward and the same proof carries it.`,
    migrationRepair:
      'Saved answers need a migration this form does not describe. Publish the migration first.',
    revisionRepair: 'Fix the problem shown here before publishing.',
    diagnosticsTitle: 'Problems to fix',
    addCases: 'Add these cases',
    addAllCases: 'Add all suggested cases',
    evidenceRepairs: 'Evidence repairs',
    machineTextBlocks: (count) =>
      `${counted('en', count, '{count} copied row still blocks', '{count} copied rows still block')} publishing.`,
  },
  errors: {
    screenUnavailable: () => 'This form cannot be sent yet.',
  },
  workspace: {
    outline: 'Form outline',
    document: 'Form',
    schemaVersion: (version) => `Version ${String(version)}`,
    dirty: 'Unsaved changes',
    clean: 'No unsaved changes',
    reviewReadiness: 'Check before publishing',
    visualMode: 'Editor',
    sourceMode: 'Source',
    editingMode: 'Editing mode',
    openOutline: 'Open the form outline',
    closeOutline: 'Close the form outline',
    outlineShort: 'Outline',
    previewAndReadiness: 'Preview and publish check',
    hidePane: 'Hide the preview',
    showPane: 'Show the preview',
    jump: 'Go to',
    noTarget: 'There is nothing to open here.',
    jumpTo: (name) => `Go to ${name}`,
    jumpToRepair: 'Go to the part that needs fixing',
    editApplied: 'Change saved.',
    themeLight: 'Use the light theme',
    themeDark: 'Use the dark theme',
    densityCompact: 'Use the compact spacing',
    densityComfortable: 'Use the comfortable spacing',
    settings: 'Settings',
    darkThemeSwitch: 'Dark theme',
    compactDensitySwitch: 'Compact spacing',
    schemeChoice: 'Colour scheme',
    themeAuto: 'Follow the system theme',
    fieldActions: () => 'Actions for this question',
    advanced: 'Advanced',
  },
  suggestions: {
    region: 'Alternatives',
    name: (index) => `Alternative ${String(index)}`,
    remove: (index) => `Remove alternative ${String(index)}`,
    added: (index) => `Alternative ${String(index)} added.`,
    removed: (index, remaining) =>
      remaining === 0
        ? `Alternative ${String(index)} removed.`
        : `Alternative ${String(index)} removed. ${counted('en', remaining, '{count} alternative remains', '{count} alternatives remain')}.`,
    writeRemoved: (index, remaining) =>
      remaining === 0
        ? `Write ${String(index)} removed.`
        : `Write ${String(index)} removed. ${counted('en', remaining, '{count} write remains', '{count} writes remain')}.`,
  },
  readiness: {
    title: 'Publish checklist',
    pass: 'Pass',
    fail: 'Fail',
    blockedBy: 'Not ready: needs',
    evidenceUnproven: 'The gate has not been proved by executed evidence yet.',
    diagnostics: 'Problems',
    gap: (kind) => {
      switch (kind) {
        case 'no_evidence':
          return 'No test covers this check yet.';
        case 'no_firing':
          return 'No test shows this check failing.';
        case 'no_non_firing':
          return 'No test shows this check passing.';
        case 'unreadable_expectation':
          return 'A test does not say what this check should do.';
        case 'failed_vector':
          return 'A built-in test failed.';
        case 'failed_scenario':
          return 'A test failed.';
        case 'invalid_suite':
          return 'The test file could not be read.';
        case 'stale_behavior':
          return 'The tests were run against a different version of the form.';
        case 'stale_dataset':
          return 'A table could not answer at the version this form uses.';
        case 'client_artifact':
          return 'This version cannot be tested here.';
        case 'conflicting_environment':
          return 'The tests and the form disagree about the conditions they run under.';
        default:
          return 'This test needs attention.';
      }
    },
    item: {
      compiler: 'Form checker',
      messages: 'Text',
      machine: 'Copied text',
      gates: 'Submit blockers',
      datasets: 'Tables',
      evidence: 'Proof',
      revision: 'Version',
    },
    detail: {
      compiler: (ok, diagnostics) =>
        ok
          ? 'The form checker finds no problems.'
          : `${counted('en', diagnostics, '{count} problem stops', '{count} problems stop')} the form from being published.`,
      messages: (outstanding) =>
        outstanding === 0
          ? 'No sentence is missing a translation.'
          : `${counted('en', outstanding, '{count} sentence needs', '{count} sentences need')} a translator.`,
      machine: (unwaived, waived) =>
        unwaived > 0
          ? `${counted('en', unwaived, '{count} copied row still needs', '{count} copied rows still need')} a translator.`
          : waived > 0
            ? `${counted('en', waived, '{count} copied row was', '{count} copied rows were')} waived by the host.`
            : 'No text was copied from English.',
      gates: (gates, primary, items, hard) =>
        gates === 0
          ? 'This form has no submit blocker.'
          : primary
            ? hard === false
              ? 'The main blocker is not hard, so a failing row does not stop this form.'
              : `The main blocker has ${counted('en', items, '{count} row', '{count} rows')}.`
            : 'A blocker is set, but none is the main one.',
      datasets: (pins, unbound) =>
        pins === 0
          ? 'This form uses no tables.'
          : unbound === 0
            ? `${counted('en', pins, '{count} table is', '{count} tables are')} pinned to a version.`
            : `${counted('en', unbound, '{count} table is', '{count} tables are')} not pinned to a version.`,
      evidence: (ok, gaps) =>
        ok
          ? 'The tests cover every path through the checks.'
          : `${counted('en', gaps, '{count} path still needs', '{count} paths still need')} a test.`,
      revision: (status) => {
        switch (status) {
          case 'none':
            return 'Only the layout and text changed, so the version can stay.';
          case 'additive':
            return 'The form changed and the version moved forward.';
          case 'requires-migration':
            return 'Saved answers need a migration before this version publishes.';
          case 'refused':
            return 'The change could not be compared with the published version.';
          case 'uncompared':
            return 'There is no published version to compare with.';
        }
      },
    },
  },
  changes: {
    title: 'Changes since the published version',
    none: 'No changes from the published version.',
    fieldAdded: (label) => `Question added: ${label}`,
    fieldRemoved: (label) => `Question removed: ${label}`,
    fieldChanged: (label) => `Question changed: ${label}`,
    ruleAdded: () => 'Check added',
    ruleRemoved: () => 'Check removed',
    ruleChanged: () => 'Check changed',
    labelChanged: (_key, locales) =>
      `Text changed in ${counted('en', locales, '{count} language', '{count} languages')}`,
    localeAdded: (locale) => `Language added: ${locale}`,
    localeRemoved: (locale) => `Language removed: ${locale}`,
    versionChanged: (from, to) => `Version: ${from} → ${to}`,
    from: (text) => `from “${text}”`,
    to: (text) => `to “${text}”`,
    fallbackQuestion: 'a question',
  },
  dialog: {
    confirm: 'Confirm',
    cancel: 'Cancel',
    close: 'Close dialog',
  },
  editor: {
    addQuestionBeforePage:
      'Add a question first: a form with no questions cannot be built, so a page has nothing to hold yet.',
    addQuestionBeforeContainer:
      'Add a question first: a form with no questions cannot be built, so a container has nothing to hold yet.',
    addPageBeforeQuestion:
      'Add a page first: a wizard holds only pages, so there is nowhere to put a question yet.',
    changeNotSupported: 'That change is not one this page can make.',
    addStructure: 'Add structure',
    addQuestionTo: (container) => `Add question to ${container}`,
    emptyCanvasTitle: 'No questions yet',
    emptyCanvasDescription:
      'Add a question from the tray, or drop a section here to start a group.',
    trayTitle: 'Add a question',
  },
  rail: {
    selectedQuestion: 'Selected question',
    selectedContainer: 'Selected container',
    closeDetails: 'Close the details',
    questionDetails: 'Question details',
    tabField: 'Field',
    type: 'Type',
    question: 'Question',
    required: 'Required',
    helpText: 'Help text',
    placeholder: 'Placeholder',
    currency: 'Currency',
    decimalPlaces: 'Decimal places',
    minEntries: 'Minimum entries',
    maxEntries: 'Maximum entries',
    rowsUnit: 'Rows',
    minLength: 'Minimum length',
    maxLength: 'Maximum length',
    charactersUnit: 'Characters',
    minValue: 'Minimum value',
    maxValue: 'Maximum value',
    minValueHelp: 'The answer must be at least this number.',
    maxValueHelp: 'The answer must be at most this number.',
    noMinimum: 'No minimum',
    noMaximum: 'No maximum',
    step: 'Step',
    stepHelp: 'The amount the answer moves by.',
    anyAmount: 'Any amount',
    choiceOrder: 'Choice order',
    moveChoiceUp: (label) => `Move ${label} up`,
    moveChoiceDown: (label) => `Move ${label} down`,
    availabilityLegend: 'When a choice can be picked',
    availabilityHint:
      'A choice with no rule is always offered, so it needs no reason and no alternative. A choice that cannot be picked keeps the answer already given; nothing is cleared for the person filling the form.',
    availabilityWriteSummary: 'Write when this choice can be picked',
    pickedOnlyWhen: 'Picked only when',
    pickedOnlyWhenHelp:
      'The comparison that decides this. Leave it empty and the choice is always offered, with no reason and no alternatives.',
    whyUnavailable: 'Why it cannot be picked',
    whyUnavailableDisabledHelp:
      'First say when this choice can be picked. Then write the sentence a person reads when they cannot keep it.',
    whyUnavailableHelp: 'The words a person reads when they pick this choice and cannot keep it.',
    availabilityAlternativesHint:
      'Say when this choice can be picked, and the answers a person may accept instead appear here.',
    columns: 'Columns',
    columnSummary: (count) =>
      `${counted('en', count, '{count} column', '{count} columns')}; one row holds one value for each.`,
    columnName: (index) => `Column ${String(index)} name`,
    columnType: (index) => `Column ${String(index)} type`,
    removeColumn: (index) => `Remove column ${String(index)}`,
    addColumn: 'Add column',
    missingTextTitle: 'Missing text',
    missingLabel: (locales) => `${locales} still needs a label.`,
    noLabelKey: 'This question has no label key to translate.',
    labelIn: (locale) => `Label in ${locale}`,
    noChecks: 'No check names this question yet.',
    checkNoMessage: 'This check has no message yet.',
    removeCheck: (sentence) => `Remove the check: ${sentence}`,
    openChecksTab: 'Open the Checks tab',
    name: 'Name',
    itemsInside: (count) => `${counted('en', count, '{count} item', '{count} items')} inside.`,
    removeContainer: (label) => `Remove ${label}`,
    removeContainerTitle: (label) => `Remove ${label}?`,
    removeContainerDescription: 'Everything inside it goes too. Undo brings it back.',
    removeConfirm: 'Remove',
    removeContainerBody: 'The questions inside this container leave the form with it.',
    notHereTitle: 'Not here',
    notHereBody: 'That row is no longer part of the form.',
  },
  generatedMessages: {
    required: 'This field is required.',
    minLength: 'This value is too short.',
    maxLength: 'This value is too long.',
    minimum: 'This value is too small.',
    maximum: 'This value is too large.',
  },
  inspectorNotes: {
    missingField: 'That question is no longer in the form.',
    missingChoice: 'That choice is no longer in this list.',
    choiceAtBoundary: 'That choice is already at the end of the list.',
    choiceRemovalRefused:
      'A choice a record may already hold cannot be removed here. Retire it instead.',
    choiceLabelKeyMissing: 'This choice has no label key to write, so it cannot be renamed here.',
    choicesUnchanged: 'Nothing in this list changed.',
    unsupportedBound: 'This question cannot use that limit.',
    columnsReadOnly: 'You set a table’s columns when you add it. Add a new table to change them.',
    missingValidationMessage: 'Write the message a respondent sees.',
    validationProblem: (problem) => VALIDATION_PROBLEMS.en[problem.code],
  },
};

/** The action that removes each reason the store refuses a change, in Spanish. */
const ES_REFUSAL_GUIDANCE: RefusalGuidance = {
  MALFORMED_COMMAND:
    'Vuelve a intentar el cambio desde el panel. Si sigue fallando, recarga la página.',
  UNKNOWN_FIELD: 'Añade primero la pregunta y luego elígela aquí.',
  UNKNOWN_OPTION: 'Elige una respuesta que ofrezca esta pregunta, o añádela primero.',
  MISSING_OPTION_DOMAIN: 'Da a esta pregunta al menos una respuesta entre la que elegir.',
  UNKNOWN_MESSAGE:
    'Añade primero la pregunta, la respuesta o la comprobación a la que pertenece este texto.',
  UNDECLARED_LOCALE: 'Añade este idioma en Idiomas antes de escribir su texto.',
  INVALID_LOCALE:
    'Escribe el idioma como una etiqueta corta, por ejemplo es o pt-BR. Un nombre como Spanish no lo es.',
  UNKNOWN_RULE: 'Añade primero la comprobación, y luego menciónala aquí.',
  UNKNOWN_GATE:
    'Añade primero la comprobación, y luego haz que sea la que decide si el formulario se puede enviar.',
  UNKNOWN_SCREEN: 'Añade primero la pantalla, y luego nómbrala aquí.',
  UNKNOWN_DATASET: 'Añade primero la tabla, y luego elígela aquí.',
  UNKNOWN_CONTEXT_ROOT:
    'Añade primero el valor con el que empieza este formulario, y luego úsalo aquí.',
  UNREPRESENTABLE_EXPRESSION:
    'Escribe la comprobación como texto, o constrúyela con preguntas que este formulario ya tiene.',
  DUPLICATE_ID:
    'Elige un nombre que no use nada más, o retira el anterior en lugar de sustituirlo.',
  PUBLISHED_FIELD:
    'Esta pregunta ya está publicada: retírala y añade una nueva en lugar de cambiarla.',
  ALREADY_DEPRECATED: 'No hay nada que hacer: esta pregunta ya está retirada.',
  UNKNOWN_LAYOUT: 'Elige una parte de la página que este formulario tenga de verdad.',
  INVALID_STRUCTURE: 'Cambia el valor que indica el mensaje para que encaje en este formulario.',
  UNKNOWN_PROPERTY: 'Quita el ajuste que este formulario no tiene, o usa el que sí tiene.',
  C11_VIOLATION:
    'Solo una sección, una nota o una página pueden mostrarse únicamente a veces; mueve allí la comprobación.',
  INVALID_LAYOUT:
    'Coloca esta parte donde la página pueda contenerla: una página dentro del formulario, una pregunta dentro de una página o un grupo.',
  COLUMN_OVERFLOW: 'Amplía el grupo, o haz esta pregunta más estrecha.',
  UNKNOWN_TABLE: 'Abre primero la tabla a la que pertenece este cambio.',
  UNKNOWN_ROW: 'Añade primero la fila, y luego cámbiala aquí.',
  UNKNOWN_COLUMN: 'Añade primero la columna, y luego rellénala aquí.',
  INVALID_CELL: 'Escribe el valor como pide su columna: texto, un número, una fecha o una opción.',
  DUPLICATE_KEY:
    'Elige una clave que no use otra fila, o cambia cómo se emparejan las claves repetidas.',
  INVALID_ROW: 'Rellena la fila como pide esta tabla.',
  INVALID_COLUMNS:
    'Mantén al menos una columna clave y quita las filas antes de cambiar aquello por lo que se identifican.',
  INVALID_TABLE: 'Usa la acción que admite esta tabla.',
  DATASET_PIN_MISMATCH:
    'Publica el formulario con la versión que ahora indican las filas, o empieza una versión nueva de la tabla.',
  STALE_EDITION: 'Elige la versión que se publicó o una posterior: un formulario nunca retrocede.',
};

/** The action that removes each problem a build reports, in Spanish. */
const ES_DIAGNOSTIC_GUIDANCE: DiagnosticGuidance = {
  JSON_INGEST_ERROR:
    'Corrige el texto en la posición indicada: cada nombre una vez, todas las comillas cerradas y ningún decimal escrito como número suelto.',
  YAML_INGEST_ERROR:
    'Corrige el texto en la posición indicada y usa solo el YAML sencillo que JSON también entiende.',
  SCHEMA_INVALID: 'Cambia el valor que indica el mensaje a la forma que espera este formulario.',
  DUPLICATE_IDENTIFIER: 'Elige un nombre que no use ninguna otra parte del formulario.',
  DUPLICATE_WRITER: 'Deja un solo lugar que calcule esta respuesta.',
  CYCLE_DETECTED:
    'Rompe el bucle: calcula el valor una vez y lee la respuesta guardada en otro lugar.',
  INVALID_ROW_KEY: 'Elige como clave una respuesta de texto o de número entero dentro de la fila.',
  INVALID_CONTROL: 'Elige una forma de responder que ofrezca este tipo de pregunta, o quítala.',
  INVALID_RULE_SCOPE: 'Cambia a qué se aplica la comprobación, o la parte que nombra.',
  SIGNATURE_COVERAGE:
    'Enumera lo que cubre la firma y haz que el resumen comparado use la misma lista.',
  INVALID_TEST_VALUE:
    'Cambia las respuestas o el resultado esperado del caso de prueba por lo que declara el formulario.',
  UNRESOLVED_MESSAGE_KEY:
    'Escribe este texto en Traducciones, o apunta la pregunta o la comprobación a un texto que el formulario tenga.',
  MESSAGE_LOCALE: 'Escribe este texto para todos los idiomas que declara el formulario.',
  DATASET_DECLARATION_MISSING:
    'Este formulario usa una tabla que no se ha facilitado: abre la tabla que nombra y vuelve a intentarlo.',
  MESSAGE_COMPILE_ERROR:
    'Reescribe este texto para que cada marcador esté equilibrado y tenga el tipo de valor correcto.',
  MESSAGE_BINDING:
    'Da a la comprobación el valor que menciona su mensaje, o quita el marcador del mensaje.',
  RULE_REFERENCE:
    'Mueve la comprobación a la parte que decide, o nombra una comprobación que el formulario tenga.',
  UNKNOWN_OPTION: 'Usa una respuesta que ofrezca esta pregunta.',
  PRIMARY_SELECTION: 'Elige una comprobación como la que decide, o quita esa elección.',
  LAYOUT_STRUCTURE:
    'Mueve o cambia de nombre la parte que indica el mensaje para que la página pueda contenerla.',
  OVERLAY_REFUSED:
    'Cambia la capa adicional nombrada para que añada algo al formulario publicado en lugar de quitar o renombrar nada.',
  EXPR_PARSE_ERROR: 'Corrige la comprobación en la posición indicada.',
  TYPE_MISMATCH: 'Compara o convierte antes el valor para que ambos lados sean del mismo tipo.',
  UNKNOWN_IDENTIFIER: 'Usa un nombre que declare este formulario.',
  MONEY_ARITHMETIC: 'Suma o resta importes, o conviértelos con las funciones de importes.',
  PATTERN_UNSUPPORTED:
    'Reescribe el patrón sin búsquedas hacia delante, referencias anteriores ni repeticiones anidadas.',
  COST_BUDGET_EXCEEDED: 'Divide la comprobación en comprobaciones más pequeñas con nombre.',
  TABLE_NOT_DECLARED: 'Añade la tabla que usa este formulario, o corrige su nombre.',
  INVALID_CONSTANT_EXPRESSION:
    'Cambia los números o los límites para que el cálculo pueda dar un valor.',
};

const ES: LocaleWords = {
  title: 'Estudio de administración',
  intro:
    'Crea un formulario, compruébalo y publícalo. Nada de esto se envía a nadie: los formularios de abajo son copias de trabajo que puedes cambiar.',
  tagline: 'Crea un formulario, compruébalo y publícalo.',
  fixturesNav: 'Ejemplos',
  languageNav: 'Idioma',
  noFixtures: 'No hay ejemplos incluidos.',
  fixtures: {
    time_window_booking: 'Reserva por franja horaria',
    multi_column_request: 'Solicitud en varias columnas',
    offline_assessment: 'Evaluación sin conexión',
    multi_locale_feedback: 'Encuesta de opinión (4 idiomas)',
    lookup_rates: 'Consulta de tarifas regionales',
    site_audit: 'Auditoría del sitio',
  },
  templates: {
    start: 'Empezar con una plantilla',
    intro:
      'Cada plantilla es un formulario ya hecho. Elige una para empezar y cambia cualquier pregunta o comprobación.',
    back: 'Volver a las plantillas',
    startBlank: 'Empezar en blanco',
    untitled: 'Formulario sin título',
    empty: 'Esta edición no trae plantillas. Empieza en blanco para crear un formulario.',
    refusedTitle: 'Algunas plantillas no se pudieron cargar.',
    refusedDetail: (fixture, code, path) => `${fixture} no se pudo cargar: ${code} en ${path}`,
    pageNoQuestions: 'Esta página aún no tiene preguntas que restringir.',
    ruleCount: (count) => counted('es', count, '{count} comprobación', '{count} comprobaciones'),
    fieldCount: (count) => counted('es', count, '{count} pregunta', '{count} preguntas'),
    card: {
      intake_request: {
        title: 'Solicitud de admisión',
        description:
          'Nombre, datos de contacto, consentimiento y las notas que lee el equipo de triaje.',
      },
      site_visit: {
        title: 'Visita al sitio',
        description: 'Un código de sitio, fotos y una firma capturados sin conexión.',
      },
      quote_lines: {
        title: 'Presupuesto con líneas',
        description: 'Líneas con cantidades, precios unitarios y un total.',
      },
      feedback_survey: {
        title: 'Encuesta de opinión',
        description:
          'Una puntuación que pide un comentario cuando es baja, escrita en cuatro idiomas.',
      },
      time_window_booking: {
        title: 'Reserva por franja horaria',
        description: 'Una franja horaria, para cuántas personas es y una nota.',
      },
      branching_questionnaire: {
        title: 'Cuestionario con ramificaciones',
        description: 'Una respuesta revela una pregunta de seguimiento y oculta la primera página.',
      },
    },
  },
  persistence: {
    restoredWork: (at) => `Se ha restaurado tu trabajo sin guardar de las ${at}.`,
    restoredForm: (at) => `Se ha restaurado este formulario de las ${at}.`,
    discard: 'Descartar y empezar con las plantillas',
    recoveryKept:
      'Tu trabajo guardado proviene de otra edición de este estudio. Se conserva en este dispositivo.',
    recover: 'Empezar con mi trabajo guardado',
    forgetRecovery: 'Descartar el trabajo guardado',
    saveFailedTitle: 'Cambios no guardados',
    saveFailed:
      'Tu navegador no pudo guardar este borrador. Puedes seguir trabajando, pero al recargar perderás los cambios.',
    recoverySaveFailed:
      'Tu navegador no pudo guardar el borrador recuperado. El original sigue conservado en este dispositivo, así que puedes reintentarlo o descartarlo.',
    conflictTitle: 'Otra pestaña ha guardado este formulario',
    conflictBody:
      'Este formulario se ha guardado desde otra pestaña después de abrirlo. Tus cambios siguen aquí, pero no se guardan en este navegador hasta que elijas.',
    conflictLoad: 'Cargar el otro borrador',
    conflictKeep: 'Mantener mis cambios',
    leaveTitle: '¿Salir de este formulario?',
    leaveBody:
      'Tu trabajo sin guardar se queda en este navegador. Si sales se conserva, pero al recargar se abrirá este formulario otra vez.',
    stay: 'Seguir editando',
    leave: 'Ir a las plantillas',
  },
  section: {
    fields: 'Preguntas',
    rules: 'Comprobaciones',
    source: 'Código',
    preview: 'Vista previa',
    translations: 'Traducciones',
    scenarios: 'Pruebas',
    publish: 'Publicar',
  },
  history: {
    group: 'Historial',
    undo: 'Deshacer',
    redo: 'Rehacer',
    recent: 'Cambios recientes',
  },
  publishedMode: {
    toggle: 'Abrir este formulario como cambios sin guardar sobre la versión publicada',
    note: 'Las preguntas publicadas se quedan como están. Edita una copia, retira y sustituye una, o desactiva esta opción.',
  },
  fields: {
    newField: 'Pregunta nueva',
    newFieldShape: 'Tipo de pregunta',
    addField: 'Añadir pregunta',
    addGroup: 'Añadir un grupo de dos columnas',
    controlFor: () => 'Control de respuesta',
    layoutGroups: 'Grupos de diseño',
    columnsFor: () => 'Columnas de este grupo',
    groupLabel: (path) => `Grupo ${path}`,
    placedFields: 'Preguntas del formulario',
    spanFor: () => 'Columnas de esta pregunta',
    primitiveFor: () => 'Tipo de respuesta',
    remove: () => 'Eliminar esta pregunta',
    deprecate: () => 'Retirar esta pregunta',
    moveUp: () => 'Mover hacia arriba',
    moveDown: () => 'Mover hacia abajo',
    retired: 'Retirada',
    retire: 'Retirar',
    options: 'Opciones, una por línea',
    optionsHint:
      'Escribe una opción por línea: el código que se guarda con la respuesta y el texto que ve la persona.',
    optionsProblem: (detail) => `Falta completar una opción: ${detail}`,
    booleanYes: 'Sí',
    booleanNo: 'No',
  },
  rules: {
    newRule: 'Comprobación nueva',
    whatMustBeTrue: 'Qué debe cumplirse',
    cannotShowCheck: 'Una comprobación que este editor no puede mostrar',
    restrictPageHeading: 'Mostrar una página solo con un permiso',
    restrictPage: 'Página',
    restrictPermission: 'Permiso',
    restrictPermissionRequired: 'Escribe un permiso.',
    applyPermission: 'Aplicar el permiso',
    builder: {
      template: 'Qué hace',
      ruleId: 'Nombre de la comprobación (opcional)',
      ruleIdHelp: 'Un nombre corto para volver a encontrar esta comprobación.',
      ruleIdPlaceholder: 'ambient_co_limit',
      message: 'Mensaje',
      messagePlaceholder: 'Escribe el mensaje que verá la persona.',
      messageHelp: 'Las palabras que verá la persona cuando se aplique esta comprobación.',
      messageRequiredError: 'Escribe el mensaje que verá la persona.',
      messagePreview: 'Mensaje que verá la persona',
      noMessageYet: 'Aún no hay mensaje',
      visibility: 'Acción',
      hard: 'Un bloqueo estricto no se puede omitir',
      hardHelp: 'La persona no puede enviar mientras esto sea falso.',
      problemsLabel: 'Por qué esta comprobación aún no está lista',
      diagnosticsLabel: 'Problemas de esta comprobación',
      noOutputColumn: 'Sin columna de salida',
      commit: 'Añadir la comprobación',
      ready: 'Lista para añadir.',
      notReady: 'Aún no está lista.',
      condition: 'Qué debe cumplirse',
      nested: 'Otra comprobación',
      mode: 'Coincidencia',
      predicateMode: 'Una regla',
      andMode: 'Todas estas',
      orMode: 'Alguna de estas',
      notMode: 'No esta',
      first: 'Primera regla',
      second: 'Segunda regla',
      templates: {
        require: 'Hacer obligatoria una pregunta',
        'show-hide': 'Mostrar u ocultar una pregunta',
        'calculate-total': 'Sumar una columna',
        'calculate-count': 'Contar las filas que coinciden',
        'calculate-any': 'Al menos una fila coincide',
        'calculate-all': 'Todas las filas coinciden',
        'calculate-formula': 'Calcular con una fórmula',
        check: 'Comprobar un valor',
        'no-duplicate': 'Sin valores duplicados',
        'block-submission': 'Permitir el envío solo cuando',
        'choose-from-table': 'Elegir un valor de una tabla',
      },
      descriptions: {
        require: 'Siempre, o solo mientras otra respuesta lo permita.',
        'show-hide': 'Una pregunta o una sección, mientras otra respuesta lo permita.',
        'calculate-total': 'El total de una columna de una tabla.',
        'calculate-count': 'Cuántas filas coinciden.',
        'calculate-any': 'Si alguna fila coincide.',
        'calculate-all': 'Si todas las filas coinciden.',
        'calculate-formula': 'Un cálculo que escribes como fórmula.',
        check: 'Una comprobación y el mensaje que muestra.',
        'no-duplicate': 'Una columna de una tabla debe ser única.',
        'block-submission': 'El envío se bloquea salvo que esto sea cierto.',
        'choose-from-table': 'Buscar en una tabla y exigir una fila.',
      },
      guidance: {
        require: 'La pregunta es obligatoria solo mientras esto sea cierto.',
        'show-hide': 'La pregunta se muestra u oculta mientras esto sea cierto.',
        'calculate-count': 'Solo se cuentan las filas que coinciden con esto.',
        'calculate-any': 'Al menos una fila debe coincidir con esto.',
        'calculate-all': 'Todas las filas deben coincidir con esto.',
        'block-submission':
          'El envío se permite solo mientras esto sea cierto. Se bloquea mientras sea falso.',
      },
    },
  },
  declarations: {
    pick: 'Ajustes de la pregunta',
    published: 'publicada',
    publishedWhy:
      'Esta pregunta está publicada. Su obligatoriedad, visibilidad y límites ya se usan, así que se retira y se sustituye en lugar de reescribirse.',
    none: 'Este formulario aún no tiene preguntas.',
    current: 'Ajustes actuales',
    value: 'Valor',
    messageKey: 'Nombre del mensaje',
    set: 'Definir',
    clear: 'Borrar',
    compiles: 'Añade',
    noEffects: 'Estos ajustes no añaden ninguna comprobación.',
    member: {
      required: 'Obligatoria',
      requiredWhen: 'Obligatoria cuando',
      visibleWhen: 'Visible cuando',
      minLength: 'Longitud mínima',
      maxLength: 'Longitud máxima',
      minItems: 'Entradas mínimas',
      maxItems: 'Entradas máximas',
      minimum: 'Valor mínimo',
      maximum: 'Valor máximo',
    },
    effect: {
      required: 'una comprobación de que la respuesta es obligatoria',
      requiredWhen: 'una respuesta obligatoria, con esta condición',
      visibleWhen: 'una comprobación de visibilidad, con esta condición',
      stringLength: 'una comprobación de la longitud del texto',
      arrayCount: 'una comprobación del número de entradas',
      valueBound: 'una comprobación del valor',
    },
  },
  structure: {
    primary: 'Bloqueo principal',
    primaryGate: 'Bloqueo de envío principal',
    primaryScreen: 'Aviso principal',
    none: 'Ninguno',
    datasets: 'Tablas',
    table: 'Nombre de la tabla',
    version: 'Versión de la tabla',
    pin: 'Usar esta versión de la tabla',
    unpin: 'Dejar de usarla',
    digest: 'Suma de comprobación',
    digestMissing:
      'Aún no hay suma de comprobación. Se calcula a partir del contenido exacto de la tabla cuando el comprobador tiene una copia.',
    noDatasets: 'Este formulario no usa tablas.',
    contextRoots: 'Valores compartidos',
    path: 'Ruta',
    primitive: 'Tipo de valor',
    itemPrimitive: 'Tipo de elemento',
    nullability: 'Puede estar vacío',
    requiredRoot: 'obligatorio',
    optionalRoot: 'opcional',
    addRoot: 'Añadir el valor',
    removeRoot: 'Quitar',
    noRoots: 'Este formulario no tiene valores compartidos.',
    onHide: 'Cuando se oculta',
    preserve: 'conservar la respuesta',
    exclude: 'dejar la respuesta fuera',
    noPolicy: 'Usar el ajuste habitual',
    savePolicy: 'Guardar',
    title: 'Título del formulario',
    saveTitle: 'Guardar el título',
    signature: 'Qué cubre la firma',
    signatureFor: () => 'Preguntas que cubre esta firma',
    saveCovers: 'Guardar',
    noSignatures: 'Este formulario no tiene ninguna pregunta de firma.',
    locales: 'Idiomas (separados por comas)',
    defaultLocale: 'Idioma principal',
    saveLocales: 'Guardar idiomas',
    localesNote: 'Quitar un idioma también quita sus textos, en el mismo paso de deshacer.',
    translations: 'Importar traducciones',
    batch: 'Lote de traducciones (JSON)',
    importBatch: 'Importar',
    batchHint:
      'Una lista JSON de entradas {"messageKey", "locale", "text"}, aplicada en un solo paso de deshacer.',
  },
  source: {
    intro:
      'Edita todo el formulario como texto. Pega o escribe JSON o YAML y elige Aplicar cambios. Si algo está mal, te dice qué corregir y no cambia nada.',
    format: 'Leer el texto como',
    json: 'JSON',
    yaml: 'YAML',
    text: 'Texto del formulario',
    apply: 'Aplicar cambios',
    reload: 'Descartar mis cambios',
    formatText: 'Formatear',
    copy: 'Copiar',
    download: 'Descargar',
    applied: 'Tus cambios se aplicaron. Deshacer vuelve a la versión anterior.',
    edited: 'Tu texto tiene cambios que aún no se han aplicado.',
    copied: 'El texto está en el portapapeles.',
    copyRefused: 'Este navegador no permitió copiar el texto. Selecciónalo y cópialo tú mismo.',
    downloaded: (fileName) => `Guardando ${fileName}.`,
    notBuilding: (count) =>
      `Este borrador aún no se puede generar: hay ${counted('es', count, '{count} problema', '{count} problemas')} que corregir.`,
    idle: 'Aún no se ha aplicado ningún cambio.',
    invalid: (count) =>
      `No se aplicó nada. Hay ${counted('es', count, '{count} problema', '{count} problemas')} que corregir:`,
    problemCode: 'Problema',
    problemPath: 'Dónde',
    problemRepair: 'Cómo corregirlo',
    problemDetail: 'Qué ha fallado',
    expected: (value) => `Se esperaba ${value}.`,
    suggestions: (value) => `¿Querías decir ${value}?`,
    line: (line) => `Línea ${String(line)}`,
    jumpToLine: (line) => `Ir a la línea ${String(line)}`,
    chrome: {
      foldLine: 'Plegar la línea',
      unfoldLine: 'Desplegar la línea',
      foldedCode: 'código plegado',
      unfold: 'desplegar',
      foldedLines: 'Líneas plegadas',
      unfoldedLines: 'Líneas desplegadas',
      to: 'a',
      selectionDeleted: 'Selección eliminada',
    },
  },
  refusal: {
    code: 'Problema',
    path: 'Dónde',
    detail: 'Qué ha fallado',
    repair: 'Cómo corregirlo',
    technical: 'Detalles técnicos',
    guidance: ES_REFUSAL_GUIDANCE,
  },
  diagnostics: { guidance: ES_DIAGNOSTIC_GUIDANCE },
  errorBoundary: {
    title: 'Esta pantalla ha dejado de funcionar',
    body: 'Algo ha fallado al mostrar esta página. Recarga para volver a intentarlo o restablece el trabajo guardado en este dispositivo para empezar de nuevo.',
    reload: 'Recargar la página',
    reset: 'Restablecer el trabajo guardado',
    resetHint: 'Esto borra el trabajo guardado en este navegador.',
    copy: 'Copiar los detalles del error',
    copied: 'Los detalles están en el portapapeles.',
    copyRefused:
      'Este navegador no ha permitido copiar los detalles. Selecciónalos abajo y cópialos tú.',
    details: 'Detalles técnicos',
  },
  preview: {
    ready: 'Listo para rellenar. Todavía no se ha publicado nada.',
    notReady: 'Aún no se puede rellenar',
    blockers: (count) => counted('es', count, '{count} problema', '{count} problemas'),
    draftIncomplete: (translations, diagnostics) => {
      const translationText = counted(
        'es',
        translations,
        'falta {count} texto por traducir',
        'faltan {count} textos por traducir',
      );
      const diagnosticText = counted(
        'es',
        diagnostics,
        'hay {count} problema que corregir',
        'hay {count} problemas que corregir',
      );
      if (diagnostics === 0) return `Este formulario no está terminado: ${translationText}.`;
      if (translations === 0) return `Este formulario no está terminado: ${diagnosticText}.`;
      return `Este formulario no está terminado: ${translationText} y ${diagnosticText}.`;
    },
    noState: 'Aún no hay nada que previsualizar.',
    staleNotice:
      'Se muestra la última versión que se pudo crear. Tus últimos cambios no están en esta vista.',
    opaqueIntro:
      'El formulario aún no se puede mostrar. Lo que sigue es una lista de sus preguntas.',
    previewedFields: 'Preguntas de este formulario',
    principal: 'Vista previa como',
    principalAuthor: 'Autor (editable)',
    principalMasked: 'Lector con valores enmascarados',
    principalReadOnly: 'Lector de solo lectura',
    principalWithheld: 'Lector con valores retenidos',
    utc: '(UTC)',
    rowCount: (count) => counted('es', count, '{count} fila', '{count} filas'),
    rowNumber: (position) => `Fila ${String(position)}`,
    rowAdded: (_position, total) =>
      `${counted('es', total, '{count} fila', '{count} filas')} en la tabla.`,
  },
  translations: {
    summary: (missing, copied) => {
      if (missing === 0 && copied === 0) return 'Cada frase tiene el texto de un traductor.';
      if (missing === 0)
        return `${counted('es', copied, '{count} frase copiada todavía necesita', '{count} frases copiadas todavía necesitan')} un traductor.`;
      if (copied === 0)
        return `${counted('es', missing, '{count} frase necesita', '{count} frases necesitan')} un traductor.`;
      return `${counted('es', missing + copied, '{count} frase todavía necesita', '{count} frases todavía necesitan')} un traductor.`;
    },
    completeness: (translated, total) => `${String(translated)} de ${String(total)} traducidas`,
    wholeForm: 'El formulario en sí',
    languages: 'Idiomas',
    addLanguage: 'Añadir un idioma',
    add: 'Añadir',
    needsQuestion:
      'Añade primero una pregunta: un formulario necesita una antes de poder tener otro idioma.',
    notAdded: 'No se ha añadido el idioma. Prueba con otra etiqueta.',
    translate: 'Copiar el texto en inglés (necesita un traductor)',
    machineNote:
      'Esto copia el texto en inglés a cada idioma al que le falta. Un traductor todavía tiene que sustituirlo, y no se puede publicar hasta que lo haga, o hasta que el host exima el texto copiado.',
    entryLabel: (question, locale) => `${question} en ${locale}`,
  },
  machineText: {
    title: 'Copiado del inglés. Necesita un traductor',
    intro:
      'Estas filas se copiaron del inglés. Cada una necesita un traductor, y solo el host puede eximirla. No se puede publicar mientras quede alguna fila copiada.',
    none: 'No se copió ningún texto del inglés.',
    unwaived: (count) =>
      `${counted('es', count, '{count} fila copiada todavía bloquea', '{count} filas copiadas todavía bloquean')} la publicación.`,
    waived: (count) =>
      `${counted('es', count, '{count} fila copiada fue', '{count} filas copiadas fueron')} eximida por el host.`,
    recorded: (by, at) => `Copiado por ${by} el ${at}.`,
    hostAccepted: 'El host registró una exención para esta fila.',
    hostDecision: 'Publicar texto copiado es decisión del host; este estudio no la registra.',
    replaceHint: 'Sustitúyelo en Traducciones o pide al host que lo exima.',
    blocks: (count) =>
      `${counted('es', count, '{count} fila copiada todavía bloquea', '{count} filas copiadas todavía bloquean')} la publicación.`,
  },
  scenarios: {
    intro:
      'Un caso de prueba es un conjunto de respuestas guardado. Guarda uno para demostrar que una comprobación pasa o falla; el paso de publicación los usa como prueba.',
    capture: 'Guardar estas respuestas como prueba',
    format: 'Formato',
    csv: 'CSV',
    json: 'JSON',
    suite: 'Archivo de pruebas',
    importLabel: 'Importar un archivo de pruebas',
    run: 'Ejecutar las pruebas',
    idle: 'No se ha ejecutado ninguna prueba.',
    cannotCapture: 'el formulario no está terminado, así que no hay nada que guardar',
    cannotReplay: 'el formulario no está terminado, así que no hay pruebas que ejecutar',
    captureRefused: (codes) => `no se pudo guardar la prueba: ${codes}`,
    suiteRefused: (codes) => `no se pudo leer el archivo de pruebas: ${codes}`,
    captured: () => 'Prueba guardada.',
    suiteStatus: (status, count) =>
      `${status === 'passed' ? 'Todas las pruebas pasaron' : 'Algunas pruebas fallaron'}: ${counted('es', count, '{count} caso de prueba', '{count} casos de prueba')}.`,
  },
  publish: {
    ready: 'Revisado. Publicar hará que esta versión esté disponible.',
    notReady: 'Aún no está listo:',
    doesNotBuild: (diagnostics) =>
      `El formulario tiene ${counted('es', diagnostics, '{count} problema que lo impide', '{count} problemas que lo impiden')}.`,
    evidenceReadyButBlocked: (reason) =>
      `La prueba está lista, pero el formulario todavía no se puede publicar: ${reason}`,
    noRevision: 'No hay ninguna versión publicada con la que comparar.',
    revision: (verdict) => {
      switch (verdict) {
        case 'none':
          return 'Solo cambiaron el diseño y el texto.';
        case 'additive':
          return 'El formulario cambió y la versión avanzó.';
        case 'requires-migration':
          return 'Las respuestas guardadas necesitan una migración primero.';
        default:
          return 'El formulario cambió.';
      }
    },
    revisionRefused: () =>
      'No se pudo comprobar el cambio. Corrige el problema que se muestra abajo.',
    revisionNeedsMigration:
      'Las respuestas guardadas necesitan una migración antes de publicar esta versión.',
    action: 'Publicar',
    publishedEdition: (edition) => `Versión ${String(edition)} publicada`,
    behaviorHash: 'Huella de comportamiento',
    bumpAndPublish: (version) => `Pasar a la versión ${String(version)} y publicar`,
    advanceEdition: (version) => `Empezar la versión ${String(version)} sin publicar`,
    versionAdvanced: (published, draft) =>
      `El formulario cambió, pero sigue diciendo versión ${String(draft)} y la versión publicada es ${String(published)}. Una versión solo avanza.`,
    versionRepair: (version) =>
      `Pasa a la versión ${String(version)} y publica: la versión avanza y la misma prueba la sostiene.`,
    migrationRepair:
      'Las respuestas guardadas necesitan una migración que este formulario no describe. Publica la migración primero.',
    revisionRepair: 'Corrige el problema que se muestra aquí antes de publicar.',
    diagnosticsTitle: 'Problemas que corregir',
    addCases: 'Añadir estos casos',
    addAllCases: 'Añadir todos los casos sugeridos',
    evidenceRepairs: 'Correcciones de pruebas',
    machineTextBlocks: (count) =>
      `${counted('es', count, '{count} fila copiada todavía bloquea', '{count} filas copiadas todavía bloquean')} la publicación.`,
  },
  errors: {
    screenUnavailable: () => 'Este formulario todavía no se puede enviar.',
  },
  workspace: {
    outline: 'Esquema del formulario',
    document: 'Formulario',
    schemaVersion: (version) => `Versión ${String(version)}`,
    dirty: 'Cambios sin guardar',
    clean: 'Sin cambios pendientes',
    reviewReadiness: 'Comprobar antes de publicar',
    visualMode: 'Editor',
    sourceMode: 'Código',
    editingMode: 'Modo de edición',
    openOutline: 'Abrir el esquema del formulario',
    closeOutline: 'Cerrar el esquema del formulario',
    outlineShort: 'Esquema',
    previewAndReadiness: 'Vista previa y comprobación',
    hidePane: 'Ocultar la vista previa',
    showPane: 'Mostrar la vista previa',
    jump: 'Ir',
    noTarget: 'Aquí no hay nada que abrir.',
    jumpTo: (name) => `Ir a ${name}`,
    jumpToRepair: 'Ir a la parte que hay que corregir',
    editApplied: 'Cambio guardado.',
    themeLight: 'Usar el tema claro',
    themeDark: 'Usar el tema oscuro',
    densityCompact: 'Usar el espaciado compacto',
    densityComfortable: 'Usar el espaciado cómodo',
    settings: 'Ajustes',
    darkThemeSwitch: 'Tema oscuro',
    compactDensitySwitch: 'Espaciado compacto',
    schemeChoice: 'Esquema de color',
    themeAuto: 'Seguir el tema del sistema',
    fieldActions: () => 'Acciones de esta pregunta',
    advanced: 'Avanzado',
  },
  suggestions: {
    region: 'Alternativas',
    name: (index) => `Alternativa ${String(index)}`,
    remove: (index) => `Quitar la alternativa ${String(index)}`,
    added: (index) => `Se añadió la alternativa ${String(index)}.`,
    removed: (index, remaining) =>
      `Se quitó la alternativa ${String(index)}. ${counted('es', remaining, 'queda {count} alternativa', 'quedan {count} alternativas')}.`,
    writeRemoved: (index, remaining) =>
      `Se quitó la escritura ${String(index)}. ${counted('es', remaining, 'queda {count} escritura', 'quedan {count} escrituras')}.`,
  },
  readiness: {
    title: 'Lista de comprobación',
    pass: 'Correcto',
    fail: 'Falta',
    blockedBy: 'No está listo: falta',
    evidenceUnproven: 'La puerta aún no se ha demostrado con evidencia ejecutada.',
    diagnostics: 'Problemas',
    gap: (kind) => {
      switch (kind) {
        case 'no_evidence':
          return 'Ninguna prueba cubre todavía esta comprobación.';
        case 'no_firing':
          return 'Ninguna prueba muestra esta comprobación fallando.';
        case 'no_non_firing':
          return 'Ninguna prueba muestra esta comprobación pasando.';
        case 'unreadable_expectation':
          return 'Una prueba no dice qué debe hacer esta comprobación.';
        case 'failed_vector':
          return 'Una prueba integrada falló.';
        case 'failed_scenario':
          return 'Una prueba falló.';
        case 'invalid_suite':
          return 'No se pudo leer el archivo de pruebas.';
        case 'stale_behavior':
          return 'Las pruebas se ejecutaron sobre otra versión del formulario.';
        case 'stale_dataset':
          return 'Una tabla no pudo responder en la versión que usa este formulario.';
        case 'client_artifact':
          return 'Esta versión no se puede probar aquí.';
        case 'conflicting_environment':
          return 'Las pruebas y el formulario no coinciden en las condiciones de ejecución.';
        default:
          return 'Esta prueba necesita atención.';
      }
    },
    item: {
      compiler: 'Comprobador',
      messages: 'Texto',
      machine: 'Texto copiado',
      gates: 'Bloqueos de envío',
      datasets: 'Tablas',
      evidence: 'Prueba',
      revision: 'Versión',
    },
    detail: {
      compiler: (ok, diagnostics) =>
        ok
          ? 'El comprobador no encuentra problemas.'
          : `${counted('es', diagnostics, '{count} problema impide', '{count} problemas impiden')} publicar el formulario.`,
      messages: (outstanding) =>
        outstanding === 0
          ? 'Ninguna frase carece de traducción.'
          : `${counted('es', outstanding, '{count} frase necesita', '{count} frases necesitan')} un traductor.`,
      machine: (unwaived, waived) =>
        unwaived > 0
          ? `${counted('es', unwaived, '{count} fila copiada todavía necesita', '{count} filas copiadas todavía necesitan')} un traductor.`
          : waived > 0
            ? `${counted('es', waived, '{count} fila copiada fue', '{count} filas copiadas fueron')} eximida por el host.`
            : 'No se copió ningún texto del inglés.',
      gates: (gates, primary, items, hard) =>
        gates === 0
          ? 'Este formulario no tiene ningún bloqueo de envío.'
          : primary
            ? hard === false
              ? 'El bloqueo principal no es estricto, así que una fila que falla no detiene el formulario.'
              : `El bloqueo principal tiene ${counted('es', items, '{count} fila', '{count} filas')}.`
            : 'Hay un bloqueo, pero ninguno es el principal.',
      datasets: (pins, unbound) =>
        pins === 0
          ? 'Este formulario no usa tablas.'
          : unbound === 0
            ? `${counted('es', pins, '{count} tabla está', '{count} tablas están')} fijada a una versión.`
            : `${counted('es', unbound, '{count} tabla no está', '{count} tablas no están')} fijada a una versión.`,
      evidence: (ok, gaps) =>
        ok
          ? 'Las pruebas cubren todos los caminos de las comprobaciones.'
          : `${counted('es', gaps, 'Falta {count} camino por probar', 'Faltan {count} caminos por probar')}.`,
      revision: (status) => {
        switch (status) {
          case 'none':
            return 'Solo cambiaron el diseño y el texto, así que la versión puede quedarse.';
          case 'additive':
            return 'El formulario cambió y la versión avanzó.';
          case 'requires-migration':
            return 'Las respuestas guardadas necesitan una migración antes de publicar esta versión.';
          case 'refused':
            return 'No se pudo comparar el cambio con la versión publicada.';
          case 'uncompared':
            return 'No hay ninguna versión publicada con la que comparar.';
        }
      },
    },
  },
  changes: {
    title: 'Cambios desde la versión publicada',
    none: 'No hay cambios respecto a la versión publicada.',
    fieldAdded: (label) => `Pregunta añadida: ${label}`,
    fieldRemoved: (label) => `Pregunta eliminada: ${label}`,
    fieldChanged: (label) => `Pregunta modificada: ${label}`,
    ruleAdded: () => 'Comprobación añadida',
    ruleRemoved: () => 'Comprobación eliminada',
    ruleChanged: () => 'Comprobación modificada',
    labelChanged: (_key, locales) =>
      `Texto modificado en ${counted('es', locales, '{count} idioma', '{count} idiomas')}`,
    localeAdded: (locale) => `Idioma añadido: ${locale}`,
    localeRemoved: (locale) => `Idioma eliminado: ${locale}`,
    versionChanged: (from, to) => `Versión: ${from} → ${to}`,
    from: (text) => `de «${text}»`,
    to: (text) => `a «${text}»`,
    fallbackQuestion: 'una pregunta',
  },
  dialog: {
    confirm: 'Confirmar',
    cancel: 'Cancelar',
    close: 'Cerrar ventana',
  },
  editor: {
    addQuestionBeforePage:
      'Añade primero una pregunta: un formulario sin preguntas no se puede construir, así que una página aún no tendría nada que mostrar.',
    addQuestionBeforeContainer:
      'Añade primero una pregunta: un formulario sin preguntas no se puede construir, así que un contenedor aún no tendría nada que guardar.',
    addPageBeforeQuestion:
      'Añade primero una página: un asistente solo contiene páginas, así que todavía no hay dónde poner una pregunta.',
    changeNotSupported: 'Ese cambio no se puede hacer desde esta página.',
    addStructure: 'Añadir estructura',
    addQuestionTo: (container) => `Añadir pregunta a ${container}`,
    emptyCanvasTitle: 'Aún no hay preguntas',
    emptyCanvasDescription:
      'Añade una pregunta desde la bandeja o suelta una sección aquí para iniciar un grupo.',
    trayTitle: 'Añadir una pregunta',
  },
  rail: {
    selectedQuestion: 'Pregunta seleccionada',
    selectedContainer: 'Contenedor seleccionado',
    closeDetails: 'Cerrar los detalles',
    questionDetails: 'Detalles de la pregunta',
    tabField: 'Campo',
    type: 'Tipo',
    question: 'Pregunta',
    required: 'Obligatoria',
    helpText: 'Texto de ayuda',
    placeholder: 'Texto de ejemplo',
    currency: 'Moneda',
    decimalPlaces: 'Decimales',
    minEntries: 'Entradas mínimas',
    maxEntries: 'Entradas máximas',
    rowsUnit: 'Filas',
    minLength: 'Longitud mínima',
    maxLength: 'Longitud máxima',
    charactersUnit: 'Caracteres',
    minValue: 'Valor mínimo',
    maxValue: 'Valor máximo',
    minValueHelp: 'La respuesta debe ser como mínimo este número.',
    maxValueHelp: 'La respuesta debe ser como máximo este número.',
    noMinimum: 'Sin mínimo',
    noMaximum: 'Sin máximo',
    step: 'Incremento',
    stepHelp: 'La cantidad en que cambia la respuesta.',
    anyAmount: 'Cualquier valor',
    choiceOrder: 'Orden de las opciones',
    moveChoiceUp: (label) => `Subir ${label}`,
    moveChoiceDown: (label) => `Bajar ${label}`,
    availabilityLegend: 'Cuándo se puede elegir una opción',
    availabilityHint:
      'Una opción sin regla se ofrece siempre, así que no necesita motivo ni alternativa. Una opción que no se puede elegir conserva la respuesta ya dada; no se borra nada para la persona que rellena el formulario.',
    availabilityWriteSummary: 'Indicar cuándo se puede elegir esta opción',
    pickedOnlyWhen: 'Disponible solo cuando',
    pickedOnlyWhenHelp:
      'La comparación que decide esto. Si se deja vacía, la opción se ofrece siempre, sin motivo ni alternativas.',
    whyUnavailable: 'Por qué no se puede elegir',
    whyUnavailableDisabledHelp:
      'Indica primero cuándo se puede elegir esta opción. Después escribe la frase que lee la persona cuando no puede mantenerla.',
    whyUnavailableHelp:
      'Las palabras que lee la persona cuando elige esta opción y no puede mantenerla.',
    availabilityAlternativesHint:
      'Indica cuándo se puede elegir esta opción y aquí aparecerán las respuestas que la persona puede aceptar en su lugar.',
    columns: 'Columnas',
    columnSummary: (count) =>
      `${counted('es', count, '{count} columna', '{count} columnas')}; cada fila guarda un valor para cada una.`,
    columnName: (index) => `Nombre de la columna ${String(index)}`,
    columnType: (index) => `Tipo de la columna ${String(index)}`,
    removeColumn: (index) => `Eliminar columna ${String(index)}`,
    addColumn: 'Añadir columna',
    missingTextTitle: 'Falta texto',
    missingLabel: (locales) => `Todavía falta una etiqueta para ${locales}.`,
    noLabelKey: 'Esta pregunta no tiene ninguna etiqueta para traducir.',
    labelIn: (locale) => `Etiqueta en ${locale}`,
    noChecks: 'Ninguna comprobación menciona esta pregunta todavía.',
    checkNoMessage: 'Esta comprobación aún no tiene mensaje.',
    removeCheck: (sentence) => `Eliminar la comprobación: ${sentence}`,
    openChecksTab: 'Abrir la pestaña Comprobaciones',
    name: 'Nombre',
    itemsInside: (count) =>
      `${counted('es', count, '{count} elemento', '{count} elementos')} dentro.`,
    removeContainer: (label) => `Eliminar ${label}`,
    removeContainerTitle: (label) => `¿Eliminar ${label}?`,
    removeContainerDescription: 'Todo lo que está dentro también se elimina. Deshacer lo devuelve.',
    removeConfirm: 'Eliminar',
    removeContainerBody:
      'Las preguntas que están dentro de este contenedor salen del formulario con él.',
    notHereTitle: 'No está aquí',
    notHereBody: 'Esa fila ya no forma parte del formulario.',
  },
  generatedMessages: {
    required: 'Este campo es obligatorio.',
    minLength: 'Este valor es demasiado corto.',
    maxLength: 'Este valor es demasiado largo.',
    minimum: 'Este valor es demasiado pequeño.',
    maximum: 'Este valor es demasiado grande.',
  },
  inspectorNotes: {
    missingField: 'Esa pregunta ya no está en el formulario.',
    missingChoice: 'Esa opción ya no está en esta lista.',
    choiceAtBoundary: 'Esa opción ya está al final de la lista.',
    choiceRemovalRefused:
      'Una opción que un registro ya puede guardar no se puede quitar aquí. Retírala en su lugar.',
    choiceLabelKeyMissing:
      'Esta opción no tiene clave de texto que escribir, así que no se puede renombrar aquí.',
    choicesUnchanged: 'Nada ha cambiado en esta lista.',
    unsupportedBound: 'Esta pregunta no admite ese límite.',
    columnsReadOnly:
      'Las columnas de una tabla se definen al añadirla. Añade otra tabla para cambiarlas.',
    missingValidationMessage: 'Escribe el mensaje que verá quien responda.',
    validationProblem: (problem) => VALIDATION_PROBLEMS.es[problem.code],
  },
};

/** The action that removes each reason the store refuses a change, in Portuguese. */
const PT_REFUSAL_GUIDANCE: RefusalGuidance = {
  MALFORMED_COMMAND:
    'Tente a alteração novamente no painel. Se continuar a falhar, recarregue a página.',
  UNKNOWN_FIELD: 'Adicione primeiro a pergunta e depois escolha-a aqui.',
  UNKNOWN_OPTION: 'Escolha uma resposta que esta pergunta ofereça, ou adicione-a primeiro.',
  MISSING_OPTION_DOMAIN: 'Dê a esta pergunta pelo menos uma resposta para escolher.',
  UNKNOWN_MESSAGE:
    'Adicione primeiro a pergunta, a resposta ou a verificação a que este texto pertence.',
  UNDECLARED_LOCALE: 'Adicione este idioma em Idiomas antes de escrever o respetivo texto.',
  INVALID_LOCALE:
    'Escreva o idioma como uma etiqueta curta, por exemplo es ou pt-BR. Um nome como Spanish não o é.',
  UNKNOWN_RULE: 'Adicione primeiro a verificação e depois mencione-a aqui.',
  UNKNOWN_GATE:
    'Adicione primeiro a verificação e faça dela a que decide se o formulário pode ser enviado.',
  UNKNOWN_SCREEN: 'Adicione primeiro o ecrã e depois nomeie-o aqui.',
  UNKNOWN_DATASET: 'Adicione primeiro a tabela e depois escolha-a aqui.',
  UNKNOWN_CONTEXT_ROOT: 'Adicione primeiro o valor com que este formulário começa e use-o aqui.',
  UNREPRESENTABLE_EXPRESSION:
    'Escreva a verificação como texto, ou construa-a com perguntas que este formulário já tem.',
  DUPLICATE_ID: 'Escolha um nome que nada mais use, ou retire o anterior em vez de o substituir.',
  PUBLISHED_FIELD:
    'Esta pergunta já está publicada: retire-a e adicione uma nova em vez de a alterar.',
  ALREADY_DEPRECATED: 'Não há nada a fazer: esta pergunta já está retirada.',
  UNKNOWN_LAYOUT: 'Escolha uma parte da página que este formulário tenha de facto.',
  INVALID_STRUCTURE: 'Altere o valor que a mensagem indica para que encaixe neste formulário.',
  UNKNOWN_PROPERTY: 'Retire a definição que este formulário não tem, ou use a que tem.',
  C11_VIOLATION:
    'Apenas uma secção, uma nota ou uma página podem ser mostradas só às vezes; mova a verificação para lá.',
  INVALID_LAYOUT:
    'Coloque esta parte onde a página a possa conter: uma página dentro do formulário, uma pergunta dentro de uma página ou de um grupo.',
  COLUMN_OVERFLOW: 'Alargue o grupo, ou torne esta pergunta mais estreita.',
  UNKNOWN_TABLE: 'Abra primeiro a tabela a que esta alteração pertence.',
  UNKNOWN_ROW: 'Adicione primeiro a linha e depois altere-a aqui.',
  UNKNOWN_COLUMN: 'Adicione primeiro a coluna e depois preencha-a aqui.',
  INVALID_CELL: 'Escreva o valor como a coluna pede: texto, um número, uma data ou uma opção.',
  DUPLICATE_KEY:
    'Escolha uma chave que nenhuma outra linha use, ou altere a forma como as chaves repetidas são emparelhadas.',
  INVALID_ROW: 'Preencha a linha como esta tabela pede.',
  INVALID_COLUMNS:
    'Mantenha pelo menos uma coluna chave e remova as linhas antes de alterar aquilo por que são identificadas.',
  INVALID_TABLE: 'Use a ação que esta tabela admite.',
  DATASET_PIN_MISMATCH:
    'Publique o formulário com a versão que as linhas agora indicam, ou comece uma nova versão da tabela.',
  STALE_EDITION: 'Escolha a versão que foi publicada ou uma posterior: um formulário nunca recua.',
};

/** The action that removes each problem a build reports, in Portuguese. */
const PT_DIAGNOSTIC_GUIDANCE: DiagnosticGuidance = {
  JSON_INGEST_ERROR:
    'Corrija o texto na posição indicada: cada nome uma vez, todas as aspas fechadas e nenhum decimal escrito como número solto.',
  YAML_INGEST_ERROR:
    'Corrija o texto na posição indicada e use apenas o YAML simples que o JSON também entende.',
  SCHEMA_INVALID: 'Altere o valor que a mensagem indica para a forma que este formulário espera.',
  DUPLICATE_IDENTIFIER: 'Escolha um nome que nenhuma outra parte do formulário use.',
  DUPLICATE_WRITER: 'Deixe um único lugar que calcule esta resposta.',
  CYCLE_DETECTED:
    'Quebre o ciclo: calcule o valor uma vez e leia a resposta guardada noutro lugar.',
  INVALID_ROW_KEY: 'Escolha como chave uma resposta de texto ou de número inteiro dentro da linha.',
  INVALID_CONTROL: 'Escolha uma forma de responder que este tipo de pergunta ofereça, ou remova-a.',
  INVALID_RULE_SCOPE: 'Altere a que se aplica a verificação, ou a parte que nomeia.',
  SIGNATURE_COVERAGE:
    'Enumere o que a assinatura cobre e faça o resumo comparado usar a mesma lista.',
  INVALID_TEST_VALUE:
    'Altere as respostas ou o resultado esperado do caso de teste para o que o formulário declara.',
  UNRESOLVED_MESSAGE_KEY:
    'Escreva este texto em Traduções, ou aponte a pergunta ou a verificação para um texto que o formulário tenha.',
  MESSAGE_LOCALE: 'Escreva este texto para todos os idiomas que o formulário declara.',
  DATASET_DECLARATION_MISSING:
    'Este formulário usa uma tabela que não foi fornecida: abra a tabela que nomeia e tente novamente.',
  MESSAGE_COMPILE_ERROR:
    'Reescreva este texto para que cada marcador esteja equilibrado e tenha o tipo de valor correto.',
  MESSAGE_BINDING:
    'Dê à verificação o valor que a sua mensagem menciona, ou remova o marcador da mensagem.',
  RULE_REFERENCE:
    'Mova a verificação para a parte que decide, ou nomeie uma verificação que o formulário tenha.',
  UNKNOWN_OPTION: 'Use uma resposta que esta pergunta ofereça.',
  PRIMARY_SELECTION: 'Escolha uma verificação como a que decide, ou remova essa escolha.',
  LAYOUT_STRUCTURE:
    'Mova ou renomeie a parte que a mensagem indica para que a página a possa conter.',
  OVERLAY_REFUSED:
    'Altere a camada adicional nomeada para que acrescente algo ao formulário publicado em vez de remover ou renomear o que quer que seja.',
  EXPR_PARSE_ERROR: 'Corrija a verificação na posição indicada.',
  TYPE_MISMATCH:
    'Compare ou converta primeiro o valor para que ambos os lados sejam do mesmo tipo.',
  UNKNOWN_IDENTIFIER: 'Use um nome que este formulário declare.',
  MONEY_ARITHMETIC: 'Some ou subtraia montantes, ou converta-os com as funções de montantes.',
  PATTERN_UNSUPPORTED:
    'Reescreva o padrão sem procuras em frente, referências anteriores nem repetições aninhadas.',
  COST_BUDGET_EXCEEDED: 'Divida a verificação em verificações mais pequenas com nome.',
  TABLE_NOT_DECLARED: 'Adicione a tabela que este formulário usa, ou corrija o seu nome.',
  INVALID_CONSTANT_EXPRESSION:
    'Altere os números ou os limites para que o cálculo possa dar um valor.',
};

const PT: LocaleWords = {
  title: 'Estúdio de administração',
  intro:
    'Cria um formulário, verifica-o e publica-o. Nada disto é enviado a ninguém: os formulários abaixo são cópias de trabalho que podes alterar.',
  tagline: 'Cria um formulário, verifica-o e publica-o.',
  fixturesNav: 'Exemplos',
  languageNav: 'Idioma',
  noFixtures: 'Não há exemplos incluídos.',
  fixtures: {
    time_window_booking: 'Reserva por intervalo de tempo',
    multi_column_request: 'Pedido em várias colunas',
    offline_assessment: 'Avaliação offline',
    multi_locale_feedback: 'Inquérito de opinião (4 idiomas)',
    lookup_rates: 'Consulta de tarifas regionais',
    site_audit: 'Auditoria do local',
  },
  templates: {
    start: 'Começar com um modelo',
    intro:
      'Cada modelo é um formulário já feito. Escolhe um para começar e altera qualquer pergunta ou verificação.',
    back: 'Voltar aos modelos',
    startBlank: 'Começar em branco',
    untitled: 'Formulário sem título',
    empty: 'Esta edição não traz modelos. Começa em branco para criar um formulário.',
    refusedTitle: 'Alguns modelos não puderam ser carregados.',
    refusedDetail: (fixture, code, path) => `${fixture} não pôde ser carregado: ${code} em ${path}`,
    pageNoQuestions: 'Esta página ainda não tem perguntas para restringir.',
    ruleCount: (count) => counted('pt', count, '{count} verificação', '{count} verificações'),
    fieldCount: (count) => counted('pt', count, '{count} pergunta', '{count} perguntas'),
    card: {
      intake_request: {
        title: 'Pedido de admissão',
        description: 'Nome, contactos, consentimento e as notas que a equipa de triagem lê.',
      },
      site_visit: {
        title: 'Visita ao local',
        description: 'Um código de local, fotografias e uma assinatura capturados offline.',
      },
      quote_lines: {
        title: 'Orçamento com linhas',
        description: 'Linhas com quantidades, preços unitários e um total.',
      },
      feedback_survey: {
        title: 'Inquérito de opinião',
        description:
          'Uma pontuação que pede um comentário quando é baixa, escrita em quatro idiomas.',
      },
      time_window_booking: {
        title: 'Reserva por intervalo de tempo',
        description: 'Um intervalo, para quantas pessoas é e uma nota.',
      },
      branching_questionnaire: {
        title: 'Questionário com ramificações',
        description: 'Uma resposta revela uma pergunta de seguimento e oculta a primeira página.',
      },
    },
  },
  persistence: {
    restoredWork: (at) => `O teu trabalho não guardado foi restaurado das ${at}.`,
    restoredForm: (at) => `Este formulário foi restaurado das ${at}.`,
    discard: 'Descartar e começar com os modelos',
    recoveryKept:
      'O teu trabalho guardado vem de outra edição deste estúdio. Fica guardado neste dispositivo.',
    recover: 'Começar com o meu trabalho guardado',
    forgetRecovery: 'Descartar o trabalho guardado',
    saveFailedTitle: 'Alterações não guardadas',
    saveFailed:
      'O teu navegador não conseguiu guardar este rascunho. Podes continuar a trabalhar, mas ao recarregar perdes as alterações.',
    recoverySaveFailed:
      'O teu navegador não conseguiu guardar o rascunho recuperado. O original continua guardado neste dispositivo, por isso podes tentar novamente ou descartá-lo.',
    conflictTitle: 'Outro separador guardou este formulário',
    conflictBody:
      'Este formulário foi guardado a partir de outro separador depois de o teres aberto. As tuas alterações continuam aqui, mas não ficam guardadas neste navegador até escolheres.',
    conflictLoad: 'Carregar o outro rascunho',
    conflictKeep: 'Manter as minhas alterações',
    leaveTitle: 'Sair deste formulário?',
    leaveBody:
      'O teu trabalho não guardado fica neste navegador. Se saíres, mantém-se, mas ao recarregar este formulário abre outra vez.',
    stay: 'Continuar a editar',
    leave: 'Ir para os modelos',
  },
  section: {
    fields: 'Perguntas',
    rules: 'Verificações',
    source: 'Código',
    preview: 'Pré-visualização',
    translations: 'Traduções',
    scenarios: 'Testes',
    publish: 'Publicar',
  },
  history: {
    group: 'Histórico',
    undo: 'Anular',
    redo: 'Refazer',
    recent: 'Alterações recentes',
  },
  publishedMode: {
    toggle: 'Abrir este formulário como alterações por guardar sobre a versão publicada',
    note: 'As perguntas publicadas ficam como estão. Edita uma cópia, retira e substitui uma, ou desliga esta opção.',
  },
  fields: {
    newField: 'Pergunta nova',
    newFieldShape: 'Tipo de pergunta',
    addField: 'Adicionar pergunta',
    addGroup: 'Adicionar um grupo de duas colunas',
    controlFor: () => 'Controlo de resposta',
    layoutGroups: 'Grupos de disposição',
    columnsFor: () => 'Colunas deste grupo',
    groupLabel: (path) => `Grupo ${path}`,
    placedFields: 'Perguntas do formulário',
    spanFor: () => 'Colunas desta pergunta',
    primitiveFor: () => 'Tipo de resposta',
    remove: () => 'Remover esta pergunta',
    deprecate: () => 'Retirar esta pergunta',
    moveUp: () => 'Mover para cima',
    moveDown: () => 'Mover para baixo',
    retired: 'Retirada',
    retire: 'Retirar',
    options: 'Opções, uma por linha',
    optionsHint:
      'Escreve uma opção por linha: o código guardado com a resposta e o texto que a pessoa vê.',
    optionsProblem: (detail) => `Falta completar uma opção: ${detail}`,
    booleanYes: 'Sim',
    booleanNo: 'Não',
  },
  rules: {
    newRule: 'Verificação nova',
    whatMustBeTrue: 'O que deve cumprir-se',
    cannotShowCheck: 'Uma verificação que este editor não consegue mostrar',
    restrictPageHeading: 'Mostrar uma página apenas com uma permissão',
    restrictPage: 'Página',
    restrictPermission: 'Permissão',
    restrictPermissionRequired: 'Escreva uma permissão.',
    applyPermission: 'Aplicar a permissão',
    builder: {
      template: 'O que faz',
      ruleId: 'Nome da verificação (opcional)',
      ruleIdHelp: 'Um nome curto para voltar a encontrar esta verificação.',
      ruleIdPlaceholder: 'ambient_co_limit',
      message: 'Mensagem',
      messagePlaceholder: 'Escreva a mensagem que a pessoa vai ver.',
      messageHelp: 'As palavras que a pessoa vai ver quando esta verificação se aplicar.',
      messageRequiredError: 'Escreva a mensagem que a pessoa vai ver.',
      messagePreview: 'Mensagem que a pessoa vai ver',
      noMessageYet: 'Ainda não há mensagem',
      visibility: 'Ação',
      hard: 'Um bloqueio rígido não pode ser ignorado',
      hardHelp: 'A pessoa não pode enviar enquanto isto for falso.',
      problemsLabel: 'Porque esta verificação ainda não está pronta',
      diagnosticsLabel: 'Problemas desta verificação',
      noOutputColumn: 'Sem coluna de saída',
      commit: 'Adicionar a verificação',
      ready: 'Pronta a adicionar.',
      notReady: 'Ainda não está pronta.',
      condition: 'O que deve cumprir-se',
      nested: 'Outra verificação',
      mode: 'Correspondência',
      predicateMode: 'Uma regra',
      andMode: 'Todas estas',
      orMode: 'Alguma destas',
      notMode: 'Não esta',
      first: 'Primeira regra',
      second: 'Segunda regra',
      templates: {
        require: 'Tornar uma pergunta obrigatória',
        'show-hide': 'Mostrar ou ocultar uma pergunta',
        'calculate-total': 'Somar uma coluna',
        'calculate-count': 'Contar as linhas que coincidem',
        'calculate-any': 'Pelo menos uma linha coincide',
        'calculate-all': 'Todas as linhas coincidem',
        'calculate-formula': 'Calcular com uma fórmula',
        check: 'Verificar um valor',
        'no-duplicate': 'Sem valores duplicados',
        'block-submission': 'Permitir o envio apenas quando',
        'choose-from-table': 'Escolher um valor de uma tabela',
      },
      descriptions: {
        require: 'Sempre, ou apenas enquanto outra resposta o permitir.',
        'show-hide': 'Uma pergunta ou uma secção, enquanto outra resposta o permitir.',
        'calculate-total': 'O total de uma coluna de uma tabela.',
        'calculate-count': 'Quantas linhas coincidem.',
        'calculate-any': 'Se alguma linha coincide.',
        'calculate-all': 'Se todas as linhas coincidem.',
        'calculate-formula': 'Um cálculo que escreve como fórmula.',
        check: 'Uma verificação e a mensagem que mostra.',
        'no-duplicate': 'Uma coluna de uma tabela tem de ser única.',
        'block-submission': 'O envio é bloqueado a menos que isto seja verdadeiro.',
        'choose-from-table': 'Procurar numa tabela e exigir uma linha.',
      },
      guidance: {
        require: 'A pergunta é obrigatória apenas enquanto isto for verdadeiro.',
        'show-hide': 'A pergunta é mostrada ou ocultada enquanto isto for verdadeiro.',
        'calculate-count': 'Só são contadas as linhas que coincidem com isto.',
        'calculate-any': 'Pelo menos uma linha tem de coincidir com isto.',
        'calculate-all': 'Todas as linhas têm de coincidir com isto.',
        'block-submission':
          'O envio é permitido apenas enquanto isto for verdadeiro. É bloqueado enquanto for falso.',
      },
    },
  },
  declarations: {
    pick: 'Definições da pergunta',
    published: 'publicada',
    publishedWhy:
      'Esta pergunta está publicada. A sua obrigatoriedade, visibilidade e limites já são usados, por isso é retirada e substituída em vez de reescrita.',
    none: 'Este formulário ainda não tem perguntas.',
    current: 'Definições atuais',
    value: 'Valor',
    messageKey: 'Nome da mensagem',
    set: 'Definir',
    clear: 'Limpar',
    compiles: 'Acrescenta',
    noEffects: 'Estas definições não acrescentam nenhuma verificação.',
    member: {
      required: 'Obrigatória',
      requiredWhen: 'Obrigatória quando',
      visibleWhen: 'Visível quando',
      minLength: 'Comprimento mínimo',
      maxLength: 'Comprimento máximo',
      minItems: 'Entradas mínimas',
      maxItems: 'Entradas máximas',
      minimum: 'Valor mínimo',
      maximum: 'Valor máximo',
    },
    effect: {
      required: 'uma verificação de que a resposta é obrigatória',
      requiredWhen: 'uma resposta obrigatória, com esta condição',
      visibleWhen: 'uma verificação de visibilidade, com esta condição',
      stringLength: 'uma verificação do comprimento do texto',
      arrayCount: 'uma verificação do número de entradas',
      valueBound: 'uma verificação do valor',
    },
  },
  structure: {
    primary: 'Bloqueio principal',
    primaryGate: 'Bloqueio de envio principal',
    primaryScreen: 'Aviso principal',
    none: 'Nenhum',
    datasets: 'Tabelas',
    table: 'Nome da tabela',
    version: 'Versão da tabela',
    pin: 'Usar esta versão da tabela',
    unpin: 'Deixar de usar',
    digest: 'Soma de verificação',
    digestMissing:
      'Ainda não há soma de verificação. É calculada a partir do conteúdo exato da tabela quando o verificador tem uma cópia.',
    noDatasets: 'Este formulário não usa tabelas.',
    contextRoots: 'Valores partilhados',
    path: 'Caminho',
    primitive: 'Tipo de valor',
    itemPrimitive: 'Tipo de item',
    nullability: 'Pode estar vazio',
    requiredRoot: 'obrigatório',
    optionalRoot: 'opcional',
    addRoot: 'Adicionar o valor',
    removeRoot: 'Remover',
    noRoots: 'Este formulário não tem valores partilhados.',
    onHide: 'Quando oculto',
    preserve: 'manter a resposta',
    exclude: 'deixar a resposta de fora',
    noPolicy: 'Usar a definição habitual',
    savePolicy: 'Guardar',
    title: 'Título do formulário',
    saveTitle: 'Guardar o título',
    signature: 'O que a assinatura cobre',
    signatureFor: () => 'Perguntas que esta assinatura cobre',
    saveCovers: 'Guardar',
    noSignatures: 'Este formulário não tem nenhuma pergunta de assinatura.',
    locales: 'Idiomas (separados por vírgulas)',
    defaultLocale: 'Idioma principal',
    saveLocales: 'Guardar idiomas',
    localesNote: 'Remover um idioma também remove os seus textos, no mesmo passo de anulação.',
    translations: 'Importar traduções',
    batch: 'Lote de traduções (JSON)',
    importBatch: 'Importar',
    batchHint:
      'Uma lista JSON de entradas {"messageKey", "locale", "text"}, aplicada num só passo de anulação.',
  },
  source: {
    intro:
      'Edita todo o formulário como texto. Cola ou escreve JSON ou YAML e escolhe Aplicar alterações. Se algo estiver errado, diz-te o que corrigir e nada muda.',
    format: 'Ler o texto como',
    json: 'JSON',
    yaml: 'YAML',
    text: 'Texto do formulário',
    apply: 'Aplicar alterações',
    reload: 'Descartar as minhas alterações',
    formatText: 'Formatar',
    copy: 'Copiar',
    download: 'Transferir',
    applied: 'As tuas alterações foram aplicadas. Anular volta à versão anterior.',
    edited: 'O teu texto tem alterações que ainda não foram aplicadas.',
    copied: 'O texto está na área de transferência.',
    copyRefused: 'Este navegador não permitiu copiar o texto. Seleciona-o e copia-o tu mesmo.',
    downloaded: (fileName) => `A guardar ${fileName}.`,
    notBuilding: (count) =>
      `Este rascunho ainda não pode ser gerado: há ${counted('pt', count, '{count} problema', '{count} problemas')} para corrigir.`,
    idle: 'Ainda não foi aplicada nenhuma alteração.',
    invalid: (count) =>
      `Nada foi aplicado. Há ${counted('pt', count, '{count} problema', '{count} problemas')} para corrigir:`,
    problemCode: 'Problema',
    problemPath: 'Onde',
    problemRepair: 'Como corrigir',
    problemDetail: 'O que falhou',
    expected: (value) => `Esperava-se ${value}.`,
    suggestions: (value) => `Querias dizer ${value}?`,
    line: (line) => `Linha ${String(line)}`,
    jumpToLine: (line) => `Ir para a linha ${String(line)}`,
    chrome: {
      foldLine: 'Dobrar a linha',
      unfoldLine: 'Desdobrar a linha',
      foldedCode: 'código dobrado',
      unfold: 'desdobrar',
      foldedLines: 'Linhas dobradas',
      unfoldedLines: 'Linhas desdobradas',
      to: 'a',
      selectionDeleted: 'Seleção eliminada',
    },
  },
  refusal: {
    code: 'Problema',
    path: 'Onde',
    detail: 'O que falhou',
    repair: 'Como corrigir',
    technical: 'Detalhes técnicos',
    guidance: PT_REFUSAL_GUIDANCE,
  },
  diagnostics: { guidance: PT_DIAGNOSTIC_GUIDANCE },
  errorBoundary: {
    title: 'Este ecrã deixou de funcionar',
    body: 'Algo correu mal ao mostrar esta página. Recarregue para tentar novamente ou reponha o trabalho guardado neste dispositivo para começar de novo.',
    reload: 'Recarregar a página',
    reset: 'Repor o trabalho guardado',
    resetHint: 'Isto apaga o trabalho guardado neste navegador.',
    copy: 'Copiar os detalhes do erro',
    copied: 'Os detalhes estão na área de transferência.',
    copyRefused:
      'Este navegador não permitiu copiar os detalhes. Selecione-os abaixo e copie-os você.',
    details: 'Detalhes técnicos',
  },
  preview: {
    ready: 'Pronto para preencher. Nada foi publicado.',
    notReady: 'Ainda não pode ser preenchido',
    blockers: (count) => counted('pt', count, '{count} problema', '{count} problemas'),
    draftIncomplete: (translations, diagnostics) => {
      const translationText = counted(
        'pt',
        translations,
        'falta {count} texto por traduzir',
        'faltam {count} textos por traduzir',
      );
      const diagnosticText = counted(
        'pt',
        diagnostics,
        'há {count} problema a corrigir',
        'há {count} problemas a corrigir',
      );
      if (diagnostics === 0) return `Este formulário não está terminado: ${translationText}.`;
      if (translations === 0) return `Este formulário não está terminado: ${diagnosticText}.`;
      return `Este formulário não está terminado: ${translationText} e ${diagnosticText}.`;
    },
    noState: 'Ainda não há nada para pré-visualizar.',
    staleNotice:
      'A mostrar a última versão que foi criada. As tuas últimas edições não estão nesta vista.',
    opaqueIntro:
      'O formulário ainda não pode ser mostrado. O que se segue é uma lista das suas perguntas.',
    previewedFields: 'Perguntas deste formulário',
    principal: 'Pré-visualizar como',
    principalAuthor: 'Autor (editável)',
    principalMasked: 'Leitor com valores mascarados',
    principalReadOnly: 'Leitor somente leitura',
    principalWithheld: 'Leitor com valores retidos',
    utc: '(UTC)',
    rowCount: (count) => counted('pt', count, '{count} linha', '{count} linhas'),
    rowNumber: (position) => `Linha ${String(position)}`,
    rowAdded: (_position, total) =>
      `${counted('pt', total, '{count} linha', '{count} linhas')} na tabela.`,
  },
  translations: {
    summary: (missing, copied) => {
      if (missing === 0 && copied === 0) return 'Cada frase tem o texto de um tradutor.';
      if (missing === 0)
        return `${counted('pt', copied, '{count} frase copiada ainda precisa', '{count} frases copiadas ainda precisam')} de um tradutor.`;
      if (copied === 0)
        return `${counted('pt', missing, '{count} frase precisa', '{count} frases precisam')} de um tradutor.`;
      return `${counted('pt', missing + copied, '{count} frase ainda precisa', '{count} frases ainda precisam')} de um tradutor.`;
    },
    completeness: (translated, total) => `${String(translated)} de ${String(total)} traduzidas`,
    wholeForm: 'O próprio formulário',
    languages: 'Idiomas',
    addLanguage: 'Adicionar um idioma',
    add: 'Adicionar',
    needsQuestion:
      'Adicione primeiro uma pergunta: um formulário precisa de uma antes de poder ter outro idioma.',
    notAdded: 'O idioma não foi adicionado. Tente outra etiqueta.',
    translate: 'Copiar o texto em inglês (precisa de um tradutor)',
    machineNote:
      'Isto copia o texto em inglês para cada idioma a que falta. Um tradutor ainda tem de o substituir, e não é possível publicar até o fazer, ou até o host dispensar o texto copiado.',
    entryLabel: (question, locale) => `${question} em ${locale}`,
  },
  machineText: {
    title: 'Copiado do inglês. Precisa de um tradutor',
    intro:
      'Estas linhas foram copiadas do inglês. Cada uma precisa de um tradutor, e só o host a pode dispensar. Não é possível publicar enquanto restar alguma linha copiada.',
    none: 'Não foi copiado nenhum texto do inglês.',
    unwaived: (count) =>
      `${counted('pt', count, '{count} linha copiada ainda bloqueia', '{count} linhas copiadas ainda bloqueiam')} a publicação.`,
    waived: (count) =>
      `${counted('pt', count, '{count} linha copiada foi', '{count} linhas copiadas foram')} dispensada pelo host.`,
    recorded: (by, at) => `Copiado por ${by} em ${at}.`,
    hostAccepted: 'O host registou uma dispensa para esta linha.',
    hostDecision: 'Publicar texto copiado é decisão do host; este estúdio não a regista.',
    replaceHint: 'Substitui-o em Traduções ou pede ao host que o dispense.',
    blocks: (count) =>
      `${counted('pt', count, '{count} linha copiada ainda bloqueia', '{count} linhas copiadas ainda bloqueiam')} a publicação.`,
  },
  scenarios: {
    intro:
      'Um caso de teste é um conjunto de respostas guardado. Guarda um para provar que uma verificação passa ou falha; o passo de publicação usa-os como prova.',
    capture: 'Guardar estas respostas como teste',
    format: 'Formato',
    csv: 'CSV',
    json: 'JSON',
    suite: 'Ficheiro de testes',
    importLabel: 'Importar um ficheiro de testes',
    run: 'Executar os testes',
    idle: 'Nenhum teste foi executado.',
    cannotCapture: 'o formulário não está terminado, por isso não há nada para guardar',
    cannotReplay: 'o formulário não está terminado, por isso não há testes para executar',
    captureRefused: (codes) => `não foi possível guardar o teste: ${codes}`,
    suiteRefused: (codes) => `não foi possível ler o ficheiro de testes: ${codes}`,
    captured: () => 'Teste guardado.',
    suiteStatus: (status, count) =>
      `${status === 'passed' ? 'Todos os testes passaram' : 'Alguns testes falharam'}: ${counted('pt', count, '{count} caso de teste', '{count} casos de teste')}.`,
  },
  publish: {
    ready: 'Verificado. Publicar tornará esta versão ativa.',
    notReady: 'Ainda não está pronto:',
    doesNotBuild: (diagnostics) =>
      `O formulário tem ${counted('pt', diagnostics, '{count} problema que o impede', '{count} problemas que o impedem')}.`,
    evidenceReadyButBlocked: (reason) =>
      `A prova está pronta, mas o formulário ainda não pode ser publicado: ${reason}`,
    noRevision: 'Não há nenhuma versão publicada com que comparar.',
    revision: (verdict) => {
      switch (verdict) {
        case 'none':
          return 'Só a disposição e o texto mudaram.';
        case 'additive':
          return 'O formulário mudou e a versão avançou.';
        case 'requires-migration':
          return 'As respostas guardadas precisam primeiro de uma migração.';
        default:
          return 'O formulário mudou.';
      }
    },
    revisionRefused: () =>
      'Não foi possível verificar a alteração. Corrige o problema mostrado abaixo.',
    revisionNeedsMigration:
      'As respostas guardadas precisam de uma migração antes de publicar esta versão.',
    action: 'Publicar',
    publishedEdition: (edition) => `Versão ${String(edition)} publicada`,
    behaviorHash: 'Impressão de comportamento',
    bumpAndPublish: (version) => `Passar para a versão ${String(version)} e publicar`,
    advanceEdition: (version) => `Começar a versão ${String(version)} sem publicar`,
    versionAdvanced: (published, draft) =>
      `O formulário mudou, mas ainda diz versão ${String(draft)} e a versão publicada é ${String(published)}. Uma versão só avança.`,
    versionRepair: (version) =>
      `Passa para a versão ${String(version)} e publica: a versão avança e a mesma prova sustenta-a.`,
    migrationRepair:
      'As respostas guardadas precisam de uma migração que este formulário não descreve. Publica a migração primeiro.',
    revisionRepair: 'Corrige o problema mostrado aqui antes de publicar.',
    diagnosticsTitle: 'Problemas a corrigir',
    addCases: 'Adicionar estes casos',
    addAllCases: 'Adicionar todos os casos sugeridos',
    evidenceRepairs: 'Correções de provas',
    machineTextBlocks: (count) =>
      `${counted('pt', count, '{count} linha copiada ainda bloqueia', '{count} linhas copiadas ainda bloqueiam')} a publicação.`,
  },
  errors: {
    screenUnavailable: () => 'Este formulário ainda não pode ser enviado.',
  },
  workspace: {
    outline: 'Estrutura do formulário',
    document: 'Formulário',
    schemaVersion: (version) => `Versão ${String(version)}`,
    dirty: 'Alterações por guardar',
    clean: 'Sem alterações pendentes',
    reviewReadiness: 'Verificar antes de publicar',
    visualMode: 'Editor',
    sourceMode: 'Código',
    editingMode: 'Modo de edição',
    openOutline: 'Abrir a estrutura do formulário',
    closeOutline: 'Fechar a estrutura do formulário',
    outlineShort: 'Estrutura',
    previewAndReadiness: 'Pré-visualização e verificação',
    hidePane: 'Ocultar a pré-visualização',
    showPane: 'Mostrar a pré-visualização',
    jump: 'Ir',
    noTarget: 'Não há nada para abrir aqui.',
    jumpTo: (name) => `Ir para ${name}`,
    jumpToRepair: 'Ir para a parte que precisa de correção',
    editApplied: 'Alteração guardada.',
    themeLight: 'Usar o tema claro',
    themeDark: 'Usar o tema escuro',
    densityCompact: 'Usar o espaçamento compacto',
    densityComfortable: 'Usar o espaçamento cómodo',
    settings: 'Definições',
    darkThemeSwitch: 'Tema escuro',
    compactDensitySwitch: 'Espaçamento compacto',
    schemeChoice: 'Esquema de cor',
    themeAuto: 'Seguir o tema do sistema',
    fieldActions: () => 'Ações desta pergunta',
    advanced: 'Avançado',
  },
  suggestions: {
    region: 'Alternativas',
    name: (index) => `Alternativa ${String(index)}`,
    remove: (index) => `Remover a alternativa ${String(index)}`,
    added: (index) => `A alternativa ${String(index)} foi adicionada.`,
    removed: (index, remaining) =>
      `A alternativa ${String(index)} foi removida. ${counted('pt', remaining, 'resta {count} alternativa', 'restam {count} alternativas')}.`,
    writeRemoved: (index, remaining) =>
      `A escrita ${String(index)} foi removida. ${counted('pt', remaining, 'resta {count} escrita', 'restam {count} escritas')}.`,
  },
  readiness: {
    title: 'Lista de verificação',
    pass: 'Passa',
    fail: 'Falta',
    blockedBy: 'Ainda não está pronto: falta',
    evidenceUnproven: 'A porta ainda não foi provada com evidência executada.',
    diagnostics: 'Problemas',
    gap: (kind) => {
      switch (kind) {
        case 'no_evidence':
          return 'Nenhum teste cobre ainda esta verificação.';
        case 'no_firing':
          return 'Nenhum teste mostra esta verificação a falhar.';
        case 'no_non_firing':
          return 'Nenhum teste mostra esta verificação a passar.';
        case 'unreadable_expectation':
          return 'Um teste não diz o que esta verificação deve fazer.';
        case 'failed_vector':
          return 'Um teste integrado falhou.';
        case 'failed_scenario':
          return 'Um teste falhou.';
        case 'invalid_suite':
          return 'Não foi possível ler o ficheiro de testes.';
        case 'stale_behavior':
          return 'Os testes foram executados sobre outra versão do formulário.';
        case 'stale_dataset':
          return 'Uma tabela não conseguiu responder na versão que este formulário usa.';
        case 'client_artifact':
          return 'Esta versão não pode ser testada aqui.';
        case 'conflicting_environment':
          return 'Os testes e o formulário não concordam quanto às condições de execução.';
        default:
          return 'Este teste precisa de atenção.';
      }
    },
    item: {
      compiler: 'Verificador',
      messages: 'Texto',
      machine: 'Texto copiado',
      gates: 'Bloqueios de envio',
      datasets: 'Tabelas',
      evidence: 'Prova',
      revision: 'Versão',
    },
    detail: {
      compiler: (ok, diagnostics) =>
        ok
          ? 'O verificador não encontra problemas.'
          : `${counted('pt', diagnostics, '{count} problema impede', '{count} problemas impedem')} publicar o formulário.`,
      messages: (outstanding) =>
        outstanding === 0
          ? 'Nenhuma frase está sem tradução.'
          : `${counted('pt', outstanding, '{count} frase precisa', '{count} frases precisam')} de um tradutor.`,
      machine: (unwaived, waived) =>
        unwaived > 0
          ? `${counted('pt', unwaived, '{count} linha copiada ainda precisa', '{count} linhas copiadas ainda precisam')} de um tradutor.`
          : waived > 0
            ? `${counted('pt', waived, '{count} linha copiada foi', '{count} linhas copiadas foram')} dispensada pelo host.`
            : 'Não foi copiado nenhum texto do inglês.',
      gates: (gates, primary, items, hard) =>
        gates === 0
          ? 'Este formulário não tem nenhum bloqueio de envio.'
          : primary
            ? hard === false
              ? 'O bloqueio principal não é rígido, por isso uma linha que falha não trava o formulário.'
              : `O bloqueio principal tem ${counted('pt', items, '{count} linha', '{count} linhas')}.`
            : 'Há um bloqueio definido, mas nenhum é o principal.',
      datasets: (pins, unbound) =>
        pins === 0
          ? 'Este formulário não usa tabelas.'
          : unbound === 0
            ? `${counted('pt', pins, '{count} tabela está', '{count} tabelas estão')} fixada a uma versão.`
            : `${counted('pt', unbound, '{count} tabela não está', '{count} tabelas não estão')} fixada a uma versão.`,
      evidence: (ok, gaps) =>
        ok
          ? 'Os testes cobrem todos os caminhos das verificações.'
          : `${counted('pt', gaps, 'Falta {count} caminho por testar', 'Faltam {count} caminhos por testar')}.`,
      revision: (status) => {
        switch (status) {
          case 'none':
            return 'Só a disposição e o texto mudaram, por isso a versão pode ficar.';
          case 'additive':
            return 'O formulário mudou e a versão avançou.';
          case 'requires-migration':
            return 'As respostas guardadas precisam de uma migração antes desta versão.';
          case 'refused':
            return 'Não foi possível comparar a alteração com a versão publicada.';
          case 'uncompared':
            return 'Não há nenhuma versão publicada com que comparar.';
        }
      },
    },
  },
  changes: {
    title: 'Alterações desde a versão publicada',
    none: 'Sem alterações em relação à versão publicada.',
    fieldAdded: (label) => `Pergunta adicionada: ${label}`,
    fieldRemoved: (label) => `Pergunta removida: ${label}`,
    fieldChanged: (label) => `Pergunta alterada: ${label}`,
    ruleAdded: () => 'Verificação adicionada',
    ruleRemoved: () => 'Verificação removida',
    ruleChanged: () => 'Verificação alterada',
    labelChanged: (_key, locales) =>
      `Texto alterado em ${counted('pt', locales, '{count} idioma', '{count} idiomas')}`,
    localeAdded: (locale) => `Idioma adicionado: ${locale}`,
    localeRemoved: (locale) => `Idioma removido: ${locale}`,
    versionChanged: (from, to) => `Versão: ${from} → ${to}`,
    from: (text) => `de «${text}»`,
    to: (text) => `para «${text}»`,
    fallbackQuestion: 'uma pergunta',
  },
  dialog: {
    confirm: 'Confirmar',
    cancel: 'Cancelar',
    close: 'Fechar janela',
  },
  editor: {
    addQuestionBeforePage:
      'Adiciona primeiro uma pergunta: um formulário sem perguntas não pode ser construído, por isso uma página ainda não teria nada para conter.',
    addQuestionBeforeContainer:
      'Adiciona primeiro uma pergunta: um formulário sem perguntas não pode ser construído, por isso um contentor ainda não teria nada para conter.',
    addPageBeforeQuestion:
      'Adiciona primeiro uma página: um assistente contém apenas páginas, por isso ainda não há onde colocar uma pergunta.',
    changeNotSupported: 'Essa alteração não pode ser feita nesta página.',
    addStructure: 'Adicionar estrutura',
    addQuestionTo: (container) => `Adicionar pergunta a ${container}`,
    emptyCanvasTitle: 'Ainda não há perguntas',
    emptyCanvasDescription:
      'Adiciona uma pergunta a partir do painel ou larga uma secção aqui para começar um grupo.',
    trayTitle: 'Adicionar uma pergunta',
  },
  rail: {
    selectedQuestion: 'Pergunta selecionada',
    selectedContainer: 'Contentor selecionado',
    closeDetails: 'Fechar os detalhes',
    questionDetails: 'Detalhes da pergunta',
    tabField: 'Campo',
    type: 'Tipo',
    question: 'Pergunta',
    required: 'Obrigatória',
    helpText: 'Texto de ajuda',
    placeholder: 'Texto de exemplo',
    currency: 'Moeda',
    decimalPlaces: 'Casas decimais',
    minEntries: 'Entradas mínimas',
    maxEntries: 'Entradas máximas',
    rowsUnit: 'Linhas',
    minLength: 'Comprimento mínimo',
    maxLength: 'Comprimento máximo',
    charactersUnit: 'Carateres',
    minValue: 'Valor mínimo',
    maxValue: 'Valor máximo',
    minValueHelp: 'A resposta deve ser pelo menos este número.',
    maxValueHelp: 'A resposta deve ser no máximo este número.',
    noMinimum: 'Sem mínimo',
    noMaximum: 'Sem máximo',
    step: 'Incremento',
    stepHelp: 'O valor em que a resposta muda.',
    anyAmount: 'Qualquer valor',
    choiceOrder: 'Ordem das opções',
    moveChoiceUp: (label) => `Mover ${label} para cima`,
    moveChoiceDown: (label) => `Mover ${label} para baixo`,
    availabilityLegend: 'Quando uma opção pode ser escolhida',
    availabilityHint:
      'Uma opção sem regra está sempre disponível, por isso não precisa de motivo nem alternativa. Uma opção indisponível mantém a resposta já dada; nada é apagado para quem preenche o formulário.',
    availabilityWriteSummary: 'Indicar quando esta opção pode ser escolhida',
    pickedOnlyWhen: 'Disponível apenas quando',
    pickedOnlyWhenHelp:
      'A comparação que decide isto. Se ficar vazia, a opção está sempre disponível, sem motivo nem alternativas.',
    whyUnavailable: 'Porque não pode ser escolhida',
    whyUnavailableDisabledHelp:
      'Indica primeiro quando esta opção pode ser escolhida. Depois escreve a frase que a pessoa lê quando não a pode manter.',
    whyUnavailableHelp:
      'As palavras que a pessoa lê quando escolhe esta opção e não a pode manter.',
    availabilityAlternativesHint:
      'Indica quando esta opção pode ser escolhida e aparecem aqui as respostas que a pessoa pode aceitar em alternativa.',
    columns: 'Colunas',
    columnSummary: (count) =>
      `${counted('pt', count, '{count} coluna', '{count} colunas')}; cada linha guarda um valor para cada uma.`,
    columnName: (index) => `Nome da coluna ${String(index)}`,
    columnType: (index) => `Tipo da coluna ${String(index)}`,
    removeColumn: (index) => `Remover coluna ${String(index)}`,
    addColumn: 'Adicionar coluna',
    missingTextTitle: 'Falta texto',
    missingLabel: (locales) => `Ainda falta uma etiqueta para ${locales}.`,
    noLabelKey: 'Esta pergunta não tem nenhuma etiqueta para traduzir.',
    labelIn: (locale) => `Etiqueta em ${locale}`,
    noChecks: 'Nenhuma verificação menciona esta pergunta ainda.',
    checkNoMessage: 'Esta verificação ainda não tem mensagem.',
    removeCheck: (sentence) => `Remover a verificação: ${sentence}`,
    openChecksTab: 'Abrir o separador Verificações',
    name: 'Nome',
    itemsInside: (count) =>
      `${counted('pt', count, '{count} elemento', '{count} elementos')} dentro.`,
    removeContainer: (label) => `Remover ${label}`,
    removeContainerTitle: (label) => `Remover ${label}?`,
    removeContainerDescription: 'Tudo o que está dentro também sai. Anular volta a colocá-lo.',
    removeConfirm: 'Remover',
    removeContainerBody: 'As perguntas dentro deste contentor saem do formulário com ele.',
    notHereTitle: 'Não está aqui',
    notHereBody: 'Essa linha já não faz parte do formulário.',
  },
  generatedMessages: {
    required: 'Este campo é obrigatório.',
    minLength: 'Este valor é demasiado curto.',
    maxLength: 'Este valor é demasiado longo.',
    minimum: 'Este valor é demasiado pequeno.',
    maximum: 'Este valor é demasiado grande.',
  },
  inspectorNotes: {
    missingField: 'Essa pergunta já não está no formulário.',
    missingChoice: 'Essa opção já não está nesta lista.',
    choiceAtBoundary: 'Essa opção já está no fim da lista.',
    choiceRemovalRefused:
      'Uma opção que um registo já pode guardar não pode ser removida aqui. Retire-a em vez disso.',
    choiceLabelKeyMissing:
      'Esta opção não tem chave de texto para escrever, pelo que não pode ser renomeada aqui.',
    choicesUnchanged: 'Nada mudou nesta lista.',
    unsupportedBound: 'Esta pergunta não aceita esse limite.',
    columnsReadOnly:
      'As colunas de uma tabela definem-se ao adicioná-la. Adicione outra tabela para as alterar.',
    missingValidationMessage: 'Escreva a mensagem que quem responde vai ver.',
    validationProblem: (problem) => VALIDATION_PROBLEMS.pt[problem.code],
  },
};

/** The action that removes each reason the store refuses a change, in French. */
const FR_REFUSAL_GUIDANCE: RefusalGuidance = {
  MALFORMED_COMMAND:
    'Relancez la modification depuis le panneau. Si l’échec persiste, rechargez la page.',
  UNKNOWN_FIELD: 'Ajoutez d’abord la question, puis choisissez-la ici.',
  UNKNOWN_OPTION: 'Choisissez une réponse que cette question propose, ou ajoutez-la d’abord.',
  MISSING_OPTION_DOMAIN: 'Donnez à cette question au moins une réponse au choix.',
  UNKNOWN_MESSAGE:
    'Ajoutez d’abord la question, la réponse ou la vérification à laquelle ce texte appartient.',
  UNDECLARED_LOCALE: 'Ajoutez cette langue dans Langues avant d’en écrire le texte.',
  INVALID_LOCALE:
    'Écrivez la langue sous forme d’étiquette courte, par exemple es ou pt-BR. Un nom comme Spanish n’en est pas une.',
  UNKNOWN_RULE: 'Ajoutez d’abord la vérification, puis mentionnez-la ici.',
  UNKNOWN_GATE:
    'Ajoutez d’abord la vérification, puis faites-en celle qui décide si le formulaire peut être envoyé.',
  UNKNOWN_SCREEN: 'Ajoutez d’abord l’écran, puis nommez-le ici.',
  UNKNOWN_DATASET: 'Ajoutez d’abord la table, puis choisissez-la ici.',
  UNKNOWN_CONTEXT_ROOT:
    'Ajoutez d’abord la valeur avec laquelle ce formulaire commence, puis utilisez-la ici.',
  UNREPRESENTABLE_EXPRESSION:
    'Écrivez la vérification sous forme de texte, ou construisez-la avec des questions que ce formulaire possède déjà.',
  DUPLICATE_ID:
    'Choisissez un nom que rien d’autre n’utilise, ou retirez l’ancien au lieu de le remplacer.',
  PUBLISHED_FIELD:
    'Cette question est déjà publiée : retirez-la et ajoutez-en une nouvelle au lieu de la modifier.',
  ALREADY_DEPRECATED: 'Rien à faire : cette question est déjà retirée.',
  UNKNOWN_LAYOUT: 'Choisissez une partie de la page que ce formulaire possède réellement.',
  INVALID_STRUCTURE:
    'Modifiez la valeur que le message indique pour qu’elle corresponde à ce formulaire.',
  UNKNOWN_PROPERTY:
    'Retirez le réglage que ce formulaire ne possède pas, ou utilisez celui qu’il possède.',
  C11_VIOLATION:
    'Seule une section, une note ou une page peut être affichée seulement parfois ; déplacez-y la vérification.',
  INVALID_LAYOUT:
    'Placez cette partie là où la page peut la contenir : une page dans le formulaire, une question dans une page ou un groupe.',
  COLUMN_OVERFLOW: 'Élargissez le groupe, ou rendez cette question plus étroite.',
  UNKNOWN_TABLE: 'Ouvrez d’abord la table à laquelle cette modification appartient.',
  UNKNOWN_ROW: 'Ajoutez d’abord la ligne, puis modifiez-la ici.',
  UNKNOWN_COLUMN: 'Ajoutez d’abord la colonne, puis remplissez-la ici.',
  INVALID_CELL:
    'Écrivez la valeur comme sa colonne le demande : du texte, un nombre, une date ou un choix.',
  DUPLICATE_KEY:
    'Choisissez une clé qu’aucune autre ligne n’utilise, ou changez la façon dont les clés répétées sont rapprochées.',
  INVALID_ROW: 'Remplissez la ligne comme cette table le demande.',
  INVALID_COLUMNS:
    'Gardez au moins une colonne clé et retirez les lignes avant de changer ce qui les identifie.',
  INVALID_TABLE: 'Utilisez l’action que cette table accepte.',
  DATASET_PIN_MISMATCH:
    'Publiez le formulaire avec la version que les lignes indiquent maintenant, ou commencez une nouvelle version de la table.',
  STALE_EDITION:
    'Choisissez la version qui a été publiée ou une version ultérieure : un formulaire ne revient jamais en arrière.',
};

/** The action that removes each problem a build reports, in French. */
const FR_DIAGNOSTIC_GUIDANCE: DiagnosticGuidance = {
  JSON_INGEST_ERROR:
    'Corrigez le texte à la position indiquée : chaque nom une seule fois, toutes les guillemets fermées et aucun décimal écrit comme un nombre nu.',
  YAML_INGEST_ERROR:
    'Corrigez le texte à la position indiquée et n’utilisez que le YAML simple que JSON comprend aussi.',
  SCHEMA_INVALID:
    'Modifiez la valeur que le message indique pour qu’elle prenne la forme attendue par ce formulaire.',
  DUPLICATE_IDENTIFIER: 'Choisissez un nom qu’aucune autre partie du formulaire n’utilise.',
  DUPLICATE_WRITER: 'Gardez un seul endroit qui calcule cette réponse.',
  CYCLE_DETECTED:
    'Brisez la boucle : calculez la valeur une fois et lisez la réponse enregistrée ailleurs.',
  INVALID_ROW_KEY:
    'Choisissez comme clé une réponse texte ou un nombre entier à l’intérieur de la ligne.',
  INVALID_CONTROL:
    'Choisissez une façon de répondre que ce type de question propose, ou retirez-la.',
  INVALID_RULE_SCOPE: 'Changez ce à quoi la vérification s’applique, ou la partie qu’elle nomme.',
  SIGNATURE_COVERAGE:
    'Énumérez ce que la signature couvre et faites en sorte que le résumé comparé utilise la même liste.',
  INVALID_TEST_VALUE:
    'Changez les réponses ou le résultat attendu du cas de test pour ce que le formulaire déclare.',
  UNRESOLVED_MESSAGE_KEY:
    'Écrivez ce texte dans Traductions, ou pointez la question ou la vérification vers un texte que le formulaire possède.',
  MESSAGE_LOCALE: 'Écrivez ce texte pour toutes les langues que le formulaire déclare.',
  DATASET_DECLARATION_MISSING:
    'Ce formulaire utilise une table qui n’a pas été fournie : ouvrez la table qu’il nomme et réessayez.',
  MESSAGE_COMPILE_ERROR:
    'Réécrivez ce texte pour que chaque marqueur soit équilibré et ait le bon type de valeur.',
  MESSAGE_BINDING:
    'Donnez à la vérification la valeur que son message mentionne, ou retirez le marqueur du message.',
  RULE_REFERENCE:
    'Déplacez la vérification dans la partie qui décide, ou nommez une vérification que le formulaire possède.',
  UNKNOWN_OPTION: 'Utilisez une réponse que cette question propose.',
  PRIMARY_SELECTION: 'Choisissez une vérification comme celle qui décide, ou retirez ce choix.',
  LAYOUT_STRUCTURE:
    'Déplacez ou renommez la partie que le message indique pour que la page puisse la contenir.',
  OVERLAY_REFUSED:
    'Modifiez la couche supplémentaire nommée pour qu’elle ajoute au formulaire publié au lieu de retirer ou de renommer quoi que ce soit.',
  EXPR_PARSE_ERROR: 'Corrigez la vérification à la position indiquée.',
  TYPE_MISMATCH:
    'Comparez ou convertissez d’abord la valeur pour que les deux côtés soient du même type.',
  UNKNOWN_IDENTIFIER: 'Utilisez un nom que ce formulaire déclare.',
  MONEY_ARITHMETIC:
    'Additionnez ou soustrayez des montants, ou convertissez-les avec les fonctions de montant.',
  PATTERN_UNSUPPORTED:
    'Réécrivez le motif sans anticipation, sans référence arrière et sans répétition imbriquée.',
  COST_BUDGET_EXCEEDED: 'Découpez la vérification en vérifications plus petites et nommées.',
  TABLE_NOT_DECLARED: 'Ajoutez la table que ce formulaire utilise, ou corrigez son nom.',
  INVALID_CONSTANT_EXPRESSION:
    'Changez les nombres ou les bornes pour que le calcul puisse produire une valeur.',
};

const FR: LocaleWords = {
  title: 'Studio d’administration',
  intro:
    'Créez un formulaire, vérifiez-le et publiez-le. Rien de tout cela n’est envoyé à qui que ce soit : les formulaires ci-dessous sont des copies de travail que vous pouvez modifier.',
  tagline: 'Créez un formulaire, vérifiez-le, publiez-le.',
  fixturesNav: 'Exemples',
  languageNav: 'Langue',
  noFixtures: 'Aucun exemple n’est inclus.',
  fixtures: {
    time_window_booking: 'Réservation par créneau',
    multi_column_request: 'Demande en plusieurs colonnes',
    offline_assessment: 'Évaluation hors ligne',
    multi_locale_feedback: 'Enquête de satisfaction (4 langues)',
    lookup_rates: 'Consultation des tarifs régionaux',
    site_audit: 'Audit du site',
  },
  templates: {
    start: 'Partir d’un modèle',
    intro:
      'Chaque modèle est un formulaire déjà prêt. Choisissez-en un pour commencer, puis modifiez n’importe quelle question ou vérification.',
    back: 'Revenir aux modèles',
    startBlank: 'Partir d’une page blanche',
    untitled: 'Formulaire sans titre',
    empty:
      'Cette édition ne contient aucun modèle. Partez d’une page blanche pour créer un formulaire.',
    refusedTitle: 'Certains modèles n’ont pas pu être chargés.',
    refusedDetail: (fixture, code, path) => `${fixture} n’a pas pu être chargé : ${code} à ${path}`,
    pageNoQuestions: 'Cette page n’a pas encore de questions à restreindre.',
    ruleCount: (count) => counted('fr', count, '{count} vérification', '{count} vérifications'),
    fieldCount: (count) => counted('fr', count, '{count} question', '{count} questions'),
    card: {
      intake_request: {
        title: 'Demande d’admission',
        description: 'Nom, coordonnées, consentement et les notes que lit l’équipe de tri.',
      },
      site_visit: {
        title: 'Visite de site',
        description: 'Un code de site, des photos et une signature pris hors ligne.',
      },
      quote_lines: {
        title: 'Devis avec lignes',
        description: 'Des lignes avec quantités, prix unitaires et un total.',
      },
      feedback_survey: {
        title: 'Enquête de satisfaction',
        description:
          'Une note qui demande un commentaire lorsqu’elle est basse, en quatre langues.',
      },
      time_window_booking: {
        title: 'Réservation par créneau',
        description: 'Un créneau, le nombre de personnes concernées et une note.',
      },
      branching_questionnaire: {
        title: 'Questionnaire à embranchements',
        description: 'Une réponse révèle une question de suivi et masque la première page.',
      },
    },
  },
  persistence: {
    restoredWork: (at) => `Votre travail non enregistré a été restauré depuis ${at}.`,
    restoredForm: (at) => `Ce formulaire a été restauré depuis ${at}.`,
    discard: 'Abandonner et revenir aux modèles',
    recoveryKept:
      'Votre travail enregistré vient d’une autre édition de ce studio. Il reste sur cet appareil.',
    recover: 'Reprendre mon travail enregistré',
    forgetRecovery: 'Abandonner le travail enregistré',
    saveFailedTitle: 'Modifications non enregistrées',
    saveFailed:
      'Votre navigateur n’a pas pu enregistrer ce brouillon. Vous pouvez continuer à travailler, mais un rechargement perdra vos modifications.',
    recoverySaveFailed:
      'Votre navigateur n’a pas pu enregistrer le brouillon récupéré. L’original est toujours conservé sur cet appareil : vous pouvez réessayer ou l’abandonner.',
    conflictTitle: 'Un autre onglet a enregistré ce formulaire',
    conflictBody:
      'Ce formulaire a été enregistré depuis un autre onglet après son ouverture. Vos modifications sont toujours là, mais elles ne seront pas enregistrées dans ce navigateur tant que vous n’aurez pas choisi.',
    conflictLoad: 'Charger l’autre brouillon',
    conflictKeep: 'Conserver mes modifications',
    leaveTitle: 'Quitter ce formulaire ?',
    leaveBody:
      'Votre travail non enregistré reste dans ce navigateur. Quitter le conserve, mais un rechargement rouvrira ce formulaire.',
    stay: 'Continuer la modification',
    leave: 'Aller aux modèles',
  },
  section: {
    fields: 'Questions',
    rules: 'Vérifications',
    source: 'Code',
    preview: 'Aperçu',
    translations: 'Traductions',
    scenarios: 'Tests',
    publish: 'Publier',
  },
  history: {
    group: 'Historique',
    undo: 'Annuler',
    redo: 'Rétablir',
    recent: 'Changements récents',
  },
  publishedMode: {
    toggle: 'Ouvrir ce formulaire comme des modifications non enregistrées sur la version publiée',
    note: 'Les questions publiées restent telles quelles. Modifiez une copie, retirez-en une et remplacez-la, ou désactivez cette option.',
  },
  fields: {
    newField: 'Nouvelle question',
    newFieldShape: 'Type de question',
    addField: 'Ajouter la question',
    addGroup: 'Ajouter un groupe de deux colonnes',
    controlFor: () => 'Contrôle de réponse',
    layoutGroups: 'Groupes de mise en page',
    columnsFor: () => 'Colonnes de ce groupe',
    groupLabel: (path) => `Groupe ${path}`,
    placedFields: 'Questions du formulaire',
    spanFor: () => 'Colonnes de cette question',
    primitiveFor: () => 'Type de réponse',
    remove: () => 'Retirer cette question',
    deprecate: () => 'Retirer cette question',
    moveUp: () => 'Déplacer vers le haut',
    moveDown: () => 'Déplacer vers le bas',
    retired: 'Retirée',
    retire: 'Retirer',
    options: 'Choix, un par ligne',
    optionsHint:
      'Écrivez un choix par ligne : le code enregistré avec la réponse et le texte que voit la personne.',
    optionsProblem: (detail) => `Un choix est incomplet : ${detail}`,
    booleanYes: 'Oui',
    booleanNo: 'Non',
  },
  rules: {
    newRule: 'Nouvelle vérification',
    whatMustBeTrue: 'Ce qui doit être vrai',
    cannotShowCheck: 'Une vérification que cet éditeur ne peut pas afficher',
    restrictPageHeading: 'Afficher une page seulement avec une autorisation',
    restrictPage: 'Page',
    restrictPermission: 'Autorisation',
    restrictPermissionRequired: 'Saisissez une autorisation.',
    applyPermission: 'Appliquer l’autorisation',
    builder: {
      template: 'Ce qu’elle fait',
      ruleId: 'Nom de la vérification (facultatif)',
      ruleIdHelp: 'Un nom court pour retrouver cette vérification.',
      ruleIdPlaceholder: 'ambient_co_limit',
      message: 'Message',
      messagePlaceholder: 'Saisissez le message que la personne verra.',
      messageHelp: 'Les mots que la personne verra quand cette vérification s’applique.',
      messageRequiredError: 'Saisissez le message que la personne verra.',
      messagePreview: 'Message que la personne verra',
      noMessageYet: 'Aucun message pour le moment',
      visibility: 'Action',
      hard: 'Un blocage strict ne peut pas être ignoré',
      hardHelp: 'La personne ne peut pas envoyer tant que ceci est faux.',
      problemsLabel: 'Pourquoi cette vérification n’est pas encore prête',
      diagnosticsLabel: 'Problèmes de cette vérification',
      noOutputColumn: 'Aucune colonne de sortie',
      commit: 'Ajouter la vérification',
      ready: 'Prête à ajouter.',
      notReady: 'Pas encore prête.',
      condition: 'Ce qui doit être vrai',
      nested: 'Autre vérification',
      mode: 'Correspondance',
      predicateMode: 'Une règle',
      andMode: 'Toutes celles-ci',
      orMode: 'L’une de celles-ci',
      notMode: 'Pas celle-ci',
      first: 'Première règle',
      second: 'Seconde règle',
      templates: {
        require: 'Rendre une question obligatoire',
        'show-hide': 'Afficher ou masquer une question',
        'calculate-total': 'Additionner une colonne',
        'calculate-count': 'Compter les lignes correspondantes',
        'calculate-any': 'Au moins une ligne correspond',
        'calculate-all': 'Toutes les lignes correspondent',
        'calculate-formula': 'Calculer avec une formule',
        check: 'Vérifier une valeur',
        'no-duplicate': 'Aucune valeur en double',
        'block-submission': 'Autoriser l’envoi seulement quand',
        'choose-from-table': 'Choisir une valeur dans une table',
      },
      descriptions: {
        require: 'Toujours, ou seulement tant qu’une autre réponse le permet.',
        'show-hide': 'Une question ou une section, tant qu’une autre réponse le permet.',
        'calculate-total': 'Le total d’une colonne dans une table.',
        'calculate-count': 'Combien de lignes correspondent.',
        'calculate-any': 'Si une ligne correspond.',
        'calculate-all': 'Si toutes les lignes correspondent.',
        'calculate-formula': 'Un calcul que vous écrivez comme formule.',
        check: 'Une vérification et le message qu’elle affiche.',
        'no-duplicate': 'Une colonne d’une table doit être unique.',
        'block-submission': 'L’envoi est bloqué sauf si ceci est vrai.',
        'choose-from-table': 'Chercher dans une table et exiger une ligne.',
      },
      guidance: {
        require: 'La question est obligatoire seulement tant que ceci est vrai.',
        'show-hide': 'La question est affichée ou masquée tant que ceci est vrai.',
        'calculate-count': 'Seules les lignes qui correspondent à ceci sont comptées.',
        'calculate-any': 'Au moins une ligne doit correspondre à ceci.',
        'calculate-all': 'Toutes les lignes doivent correspondre à ceci.',
        'block-submission':
          'L’envoi est autorisé seulement tant que ceci est vrai. Il est bloqué tant que c’est faux.',
      },
    },
  },
  declarations: {
    pick: 'Réglages de la question',
    published: 'publiée',
    publishedWhy:
      'Cette question est publiée. Son obligation, sa visibilité et ses limites sont déjà utilisées ; elle est donc retirée et remplacée plutôt que réécrite.',
    none: 'Ce formulaire n’a encore aucune question.',
    current: 'Réglages actuels',
    value: 'Valeur',
    messageKey: 'Nom du message',
    set: 'Définir',
    clear: 'Effacer',
    compiles: 'Ajoute',
    noEffects: 'Ces réglages n’ajoutent aucune vérification.',
    member: {
      required: 'Obligatoire',
      requiredWhen: 'Obligatoire quand',
      visibleWhen: 'Visible quand',
      minLength: 'Longueur minimale',
      maxLength: 'Longueur maximale',
      minItems: 'Entrées minimales',
      maxItems: 'Entrées maximales',
      minimum: 'Valeur minimale',
      maximum: 'Valeur maximale',
    },
    effect: {
      required: 'une vérification que la réponse est obligatoire',
      requiredWhen: 'une réponse obligatoire, avec cette condition',
      visibleWhen: 'une vérification de visibilité, avec cette condition',
      stringLength: 'une vérification de la longueur du texte',
      arrayCount: 'une vérification du nombre d’entrées',
      valueBound: 'une vérification de la valeur',
    },
  },
  structure: {
    primary: 'Blocage principal',
    primaryGate: 'Blocage d’envoi principal',
    primaryScreen: 'Avertissement principal',
    none: 'Aucun',
    datasets: 'Tables',
    table: 'Nom de la table',
    version: 'Version de la table',
    pin: 'Utiliser cette version de la table',
    unpin: 'Ne plus l’utiliser',
    digest: 'Somme de contrôle',
    digestMissing:
      'Pas encore de somme de contrôle. Elle est calculée à partir du contenu exact de la table dès que le vérificateur en a une copie.',
    noDatasets: 'Ce formulaire n’utilise aucune table.',
    contextRoots: 'Valeurs partagées',
    path: 'Chemin',
    primitive: 'Type de valeur',
    itemPrimitive: 'Type d’élément',
    nullability: 'Peut être vide',
    requiredRoot: 'obligatoire',
    optionalRoot: 'facultative',
    addRoot: 'Ajouter la valeur',
    removeRoot: 'Retirer',
    noRoots: 'Ce formulaire n’a aucune valeur partagée.',
    onHide: 'Quand masqué',
    preserve: 'garder la réponse',
    exclude: 'laisser la réponse de côté',
    noPolicy: 'Utiliser le réglage habituel',
    savePolicy: 'Enregistrer',
    title: 'Titre du formulaire',
    saveTitle: 'Enregistrer le titre',
    signature: 'Ce que couvre la signature',
    signatureFor: () => 'Questions couvertes par cette signature',
    saveCovers: 'Enregistrer',
    noSignatures: 'Ce formulaire n’a aucune question de signature.',
    locales: 'Langues (séparées par des virgules)',
    defaultLocale: 'Langue principale',
    saveLocales: 'Enregistrer les langues',
    localesNote: 'Retirer une langue retire aussi ses textes, dans le même pas d’annulation.',
    translations: 'Importer des traductions',
    batch: 'Lot de traductions (JSON)',
    importBatch: 'Importer',
    batchHint:
      'Une liste JSON d’entrées {"messageKey", "locale", "text"}, appliquée en un seul pas d’annulation.',
  },
  source: {
    intro:
      'Modifiez tout le formulaire sous forme de texte. Collez ou écrivez du JSON ou du YAML, puis choisissez Appliquer les modifications. Si quelque chose ne va pas, il vous dit quoi corriger et rien ne change.',
    format: 'Lire le texte comme',
    json: 'JSON',
    yaml: 'YAML',
    text: 'Texte du formulaire',
    apply: 'Appliquer les modifications',
    reload: 'Abandonner mes modifications',
    formatText: 'Mettre en forme',
    copy: 'Copier',
    download: 'Télécharger',
    applied: 'Vos modifications ont été appliquées. Annuler revient à la version précédente.',
    edited: 'Votre texte contient des modifications qui ne sont pas encore appliquées.',
    copied: 'Le texte est dans le presse-papiers.',
    copyRefused:
      'Ce navigateur n’a pas permis de copier le texte. Sélectionnez-le et copiez-le vous-même.',
    downloaded: (fileName) => `Enregistrement de ${fileName}.`,
    notBuilding: (count) =>
      `Ce brouillon ne peut pas encore être généré : ${counted('fr', count, '{count} problème', '{count} problèmes')} à corriger.`,
    idle: 'Aucune modification n’a encore été appliquée.',
    invalid: (count) =>
      `Rien n’a été appliqué. ${counted('fr', count, '{count} problème', '{count} problèmes')} à corriger :`,
    problemCode: 'Problème',
    problemPath: 'Où',
    problemRepair: 'Comment corriger',
    problemDetail: 'Ce qui a échoué',
    expected: (value) => `${value} était attendu.`,
    suggestions: (value) => `Vouliez-vous dire ${value} ?`,
    line: (line) => `Ligne ${String(line)}`,
    jumpToLine: (line) => `Aller à la ligne ${String(line)}`,
    chrome: {
      foldLine: 'Plier la ligne',
      unfoldLine: 'Déplier la ligne',
      foldedCode: 'code plié',
      unfold: 'déplier',
      foldedLines: 'Lignes pliées',
      unfoldedLines: 'Lignes dépliées',
      to: 'à',
      selectionDeleted: 'Sélection supprimée',
    },
  },
  refusal: {
    code: 'Problème',
    path: 'Où',
    detail: 'Ce qui a échoué',
    repair: 'Comment corriger',
    technical: 'Détails techniques',
    guidance: FR_REFUSAL_GUIDANCE,
  },
  diagnostics: { guidance: FR_DIAGNOSTIC_GUIDANCE },
  errorBoundary: {
    title: 'Cet écran ne fonctionne plus',
    body: 'Une erreur est survenue pendant l’affichage de cette page. Rechargez pour réessayer, ou réinitialisez le travail enregistré sur cet appareil pour repartir de zéro.',
    reload: 'Recharger la page',
    reset: 'Réinitialiser le travail enregistré',
    resetHint: 'Cela supprime le travail enregistré dans ce navigateur.',
    copy: 'Copier les détails de l’erreur',
    copied: 'Les détails sont dans le presse-papiers.',
    copyRefused:
      'Ce navigateur n’a pas autorisé la copie des détails. Sélectionnez-les ci-dessous et copiez-les vous-même.',
    details: 'Détails techniques',
  },
  preview: {
    ready: 'Prêt à remplir. Rien n’est publié.',
    notReady: 'Pas encore prêt à remplir',
    blockers: (count) => counted('fr', count, '{count} problème', '{count} problèmes'),
    draftIncomplete: (translations, diagnostics) => {
      const translationText = counted(
        'fr',
        translations,
        '{count} texte reste',
        '{count} textes restent',
      );
      const diagnosticText = counted(
        'fr',
        diagnostics,
        '{count} problème reste',
        '{count} problèmes restent',
      );
      if (diagnostics === 0)
        return `Ce formulaire n’est pas terminé : ${translationText} à traduire.`;
      if (translations === 0)
        return `Ce formulaire n’est pas terminé : ${diagnosticText} à corriger.`;
      return `Ce formulaire n’est pas terminé : ${translationText} à traduire et ${diagnosticText} à corriger.`;
    },
    noState: 'Il n’y a encore rien à prévisualiser.',
    staleNotice:
      'Affichage de la dernière version créée. Vos dernières modifications ne sont pas dans cet aperçu.',
    opaqueIntro:
      'Le formulaire ne peut pas encore être affiché. Ce qui suit est une liste de ses questions.',
    previewedFields: 'Questions de ce formulaire',
    principal: 'Aperçu en tant que',
    principalAuthor: 'Auteur (modifiable)',
    principalMasked: 'Lecteur avec valeurs masquées',
    principalReadOnly: 'Lecteur en lecture seule',
    principalWithheld: 'Lecteur avec valeurs retenues',
    utc: '(UTC)',
    rowCount: (count) => counted('fr', count, '{count} ligne', '{count} lignes'),
    rowNumber: (position) => `Ligne ${String(position)}`,
    rowAdded: (_position, total) =>
      `${counted('fr', total, '{count} ligne', '{count} lignes')} dans le tableau.`,
  },
  translations: {
    summary: (missing, copied) => {
      if (missing === 0 && copied === 0) return 'Chaque phrase a le texte d’un traducteur.';
      if (missing === 0)
        return `${counted('fr', copied, '{count} phrase copiée a encore besoin', '{count} phrases copiées ont encore besoin')} d’un traducteur.`;
      if (copied === 0)
        return `${counted('fr', missing, '{count} phrase a besoin', '{count} phrases ont besoin')} d’un traducteur.`;
      return `${counted('fr', missing + copied, '{count} phrase a encore besoin', '{count} phrases ont encore besoin')} d’un traducteur.`;
    },
    completeness: (translated, total) => `${String(translated)} sur ${String(total)} traduites`,
    wholeForm: 'Le formulaire lui-même',
    languages: 'Langues',
    addLanguage: 'Ajouter une langue',
    add: 'Ajouter',
    needsQuestion:
      'Ajoutez d’abord une question : un formulaire en a besoin avant de pouvoir accueillir une autre langue.',
    notAdded: 'Cette langue n’a pas été ajoutée. Essayez une autre étiquette.',
    translate: 'Copier le texte anglais (nécessite un traducteur)',
    machineNote:
      'Cela copie le texte anglais dans chaque langue où il manque. Un traducteur doit encore le remplacer, et vous ne pouvez pas publier tant que ce n’est pas fait, ou que l’hôte déroge au texte copié.',
    entryLabel: (question, locale) => `${question} en ${locale}`,
  },
  machineText: {
    title: 'Copié de l’anglais. Nécessite un traducteur',
    intro:
      'Ces lignes ont été copiées de l’anglais. Chacune a besoin d’un traducteur, et seul l’hôte peut y déroger. Vous ne pouvez pas publier tant qu’une ligne reste copiée.',
    none: 'Aucun texte n’a été copié de l’anglais.',
    unwaived: (count) =>
      `${counted('fr', count, '{count} ligne copiée bloque encore', '{count} lignes copiées bloquent encore')} la publication.`,
    waived: (count) =>
      `${counted('fr', count, '{count} ligne copiée a été', '{count} lignes copiées ont été')} exemptée par l’hôte.`,
    recorded: (by, at) => `Copié par ${by} le ${at}.`,
    hostAccepted: 'L’hôte a enregistré une dérogation pour cette ligne.',
    hostDecision:
      'Publier un texte copié est une décision de l’hôte ; ce studio ne l’enregistre pas.',
    replaceHint: 'Remplacez-le dans Traductions ou demandez à l’hôte d’y déroger.',
    blocks: (count) =>
      `${counted('fr', count, '{count} ligne copiée bloque encore', '{count} lignes copiées bloquent encore')} la publication.`,
  },
  scenarios: {
    intro:
      'Un cas de test est un ensemble de réponses enregistré. Enregistrez-en un pour prouver qu’une vérification réussit ou échoue ; l’étape de publication s’en sert comme preuve.',
    capture: 'Enregistrer ces réponses comme test',
    format: 'Format',
    csv: 'CSV',
    json: 'JSON',
    suite: 'Fichier de tests',
    importLabel: 'Importer un fichier de tests',
    run: 'Exécuter les tests',
    idle: 'Aucun test n’a été exécuté.',
    cannotCapture: 'le formulaire n’est pas terminé, il n’y a donc rien à enregistrer',
    cannotReplay: 'le formulaire n’est pas terminé, il n’y a donc pas de tests à exécuter',
    captureRefused: (codes) => `impossible d’enregistrer le test : ${codes}`,
    suiteRefused: (codes) => `impossible de lire le fichier de tests : ${codes}`,
    captured: () => 'Test enregistré.',
    suiteStatus: (status, count) =>
      `${status === 'passed' ? 'Tous les tests ont réussi' : 'Certains tests ont échoué'} : ${counted('fr', count, '{count} cas de test', '{count} cas de test')}.`,
  },
  publish: {
    ready: 'Vérifié. La publication rendra cette version active.',
    notReady: 'Pas encore prêt :',
    doesNotBuild: (diagnostics) =>
      `Le formulaire a ${counted('fr', diagnostics, '{count} problème qui l’empêche', '{count} problèmes qui l’empêchent')}.`,
    evidenceReadyButBlocked: (reason) =>
      `La preuve est prête, mais le formulaire ne peut pas encore être publié : ${reason}`,
    noRevision: 'Il n’y a aucune version publiée à comparer.',
    revision: (verdict) => {
      switch (verdict) {
        case 'none':
          return 'Seuls la mise en page et le texte ont changé.';
        case 'additive':
          return 'Le formulaire a changé et la version a avancé.';
        case 'requires-migration':
          return 'Les réponses enregistrées ont d’abord besoin d’une migration.';
        default:
          return 'Le formulaire a changé.';
      }
    },
    revisionRefused: () =>
      'Le changement n’a pas pu être vérifié. Corrigez le problème affiché ci-dessous.',
    revisionNeedsMigration:
      'Les réponses enregistrées ont besoin d’une migration avant cette version.',
    action: 'Publier',
    publishedEdition: (edition) => `Version ${String(edition)} publiée`,
    behaviorHash: 'Empreinte de comportement',
    bumpAndPublish: (version) => `Passer à la version ${String(version)} et publier`,
    advanceEdition: (version) => `Commencer la version ${String(version)} sans publier`,
    versionAdvanced: (published, draft) =>
      `Le formulaire a changé, mais il indique encore la version ${String(draft)} alors que la version publiée est ${String(published)}. Une version ne fait qu’avancer.`,
    versionRepair: (version) =>
      `Passez à la version ${String(version)} et publiez : la version avance et la même preuve la porte.`,
    migrationRepair:
      'Les réponses enregistrées ont besoin d’une migration que ce formulaire ne décrit pas. Publiez la migration d’abord.',
    revisionRepair: 'Corrigez le problème affiché ici avant de publier.',
    diagnosticsTitle: 'Problèmes à corriger',
    addCases: 'Ajouter ces cas',
    addAllCases: 'Ajouter tous les cas suggérés',
    evidenceRepairs: 'Correctifs de preuve',
    machineTextBlocks: (count) =>
      `${counted('fr', count, '{count} ligne copiée bloque encore', '{count} lignes copiées bloquent encore')} la publication.`,
  },
  errors: {
    screenUnavailable: () => 'Ce formulaire ne peut pas encore être envoyé.',
  },
  workspace: {
    outline: 'Plan du formulaire',
    document: 'Formulaire',
    schemaVersion: (version) => `Version ${String(version)}`,
    dirty: 'Modifications non enregistrées',
    clean: 'Aucune modification en attente',
    reviewReadiness: 'Vérifier avant de publier',
    visualMode: 'Éditeur',
    sourceMode: 'Code',
    editingMode: 'Mode d’édition',
    openOutline: 'Ouvrir le plan du formulaire',
    closeOutline: 'Fermer le plan du formulaire',
    outlineShort: 'Plan',
    previewAndReadiness: 'Aperçu et vérification',
    hidePane: 'Masquer l’aperçu',
    showPane: 'Afficher l’aperçu',
    jump: 'Aller',
    noTarget: 'Il n’y a rien à ouvrir ici.',
    jumpTo: (name) => `Aller à ${name}`,
    jumpToRepair: 'Aller à la partie à corriger',
    editApplied: 'Modification enregistrée.',
    themeLight: 'Utiliser le thème clair',
    themeDark: 'Utiliser le thème sombre',
    densityCompact: 'Utiliser l’espacement compact',
    densityComfortable: 'Utiliser l’espacement confortable',
    settings: 'Réglages',
    darkThemeSwitch: 'Thème sombre',
    compactDensitySwitch: 'Espacement compact',
    schemeChoice: 'Jeu de couleurs',
    themeAuto: 'Suivre le thème du système',
    fieldActions: () => 'Actions de cette question',
    advanced: 'Avancé',
  },
  suggestions: {
    region: 'Alternatives',
    name: (index) => `Alternative ${String(index)}`,
    remove: (index) => `Retirer l’alternative ${String(index)}`,
    added: (index) => `Alternative ${String(index)} ajoutée.`,
    removed: (index, remaining) =>
      `Alternative ${String(index)} retirée. ${counted('fr', remaining, '{count} alternative reste', '{count} alternatives restent')}.`,
    writeRemoved: (index, remaining) =>
      `Écriture ${String(index)} retirée. ${counted('fr', remaining, '{count} écriture reste', '{count} écritures restent')}.`,
  },
  readiness: {
    title: 'Liste de contrôle',
    pass: 'Réussit',
    fail: 'Manque',
    blockedBy: 'Pas encore prêt : il manque',
    evidenceUnproven: 'La porte n’a pas encore été prouvée par une preuve exécutée.',
    diagnostics: 'Problèmes',
    gap: (kind) => {
      switch (kind) {
        case 'no_evidence':
          return 'Aucun test ne couvre encore cette vérification.';
        case 'no_firing':
          return 'Aucun test ne montre cette vérification en échec.';
        case 'no_non_firing':
          return 'Aucun test ne montre cette vérification réussie.';
        case 'unreadable_expectation':
          return 'Un test ne dit pas ce que cette vérification doit faire.';
        case 'failed_vector':
          return 'Un test intégré a échoué.';
        case 'failed_scenario':
          return 'Un test a échoué.';
        case 'invalid_suite':
          return 'Le fichier de tests n’a pas pu être lu.';
        case 'stale_behavior':
          return 'Les tests ont été exécutés sur une autre version du formulaire.';
        case 'stale_dataset':
          return 'Une table n’a pas pu répondre à la version utilisée par ce formulaire.';
        case 'client_artifact':
          return 'Cette version ne peut pas être testée ici.';
        case 'conflicting_environment':
          return 'Les tests et le formulaire ne sont pas d’accord sur les conditions d’exécution.';
        default:
          return 'Ce test demande votre attention.';
      }
    },
    item: {
      compiler: 'Vérificateur',
      messages: 'Texte',
      machine: 'Texte copié',
      gates: 'Blocages d’envoi',
      datasets: 'Tables',
      evidence: 'Preuve',
      revision: 'Version',
    },
    detail: {
      compiler: (ok, diagnostics) =>
        ok
          ? 'Le vérificateur ne trouve aucun problème.'
          : `${counted('fr', diagnostics, '{count} problème empêche', '{count} problèmes empêchent')} de publier le formulaire.`,
      messages: (outstanding) =>
        outstanding === 0
          ? 'Aucune phrase ne manque de traduction.'
          : `${counted('fr', outstanding, '{count} phrase a besoin', '{count} phrases ont besoin')} d’un traducteur.`,
      machine: (unwaived, waived) =>
        unwaived > 0
          ? `${counted('fr', unwaived, '{count} ligne copiée a encore besoin', '{count} lignes copiées ont encore besoin')} d’un traducteur.`
          : waived > 0
            ? `${counted('fr', waived, '{count} ligne copiée a été', '{count} lignes copiées ont été')} exemptée par l’hôte.`
            : 'Aucun texte n’a été copié de l’anglais.',
      gates: (gates, primary, items, hard) =>
        gates === 0
          ? 'Ce formulaire n’a aucun blocage d’envoi.'
          : primary
            ? hard === false
              ? 'Le blocage principal n’est pas strict : une ligne en échec ne bloque pas le formulaire.'
              : `Le blocage principal porte ${counted('fr', items, '{count} ligne', '{count} lignes')}.`
            : 'Un blocage est défini, mais aucun n’est le principal.',
      datasets: (pins, unbound) =>
        pins === 0
          ? 'Ce formulaire n’utilise aucune table.'
          : unbound === 0
            ? `${counted('fr', pins, '{count} table est', '{count} tables sont')} liée à une version.`
            : `${counted('fr', unbound, '{count} table n’est', '{count} tables ne sont')} pas liée à une version.`,
      evidence: (ok, gaps) =>
        ok
          ? 'Les tests couvrent tous les chemins des vérifications.'
          : `${counted('fr', gaps, '{count} chemin reste', '{count} chemins restent')} à tester.`,
      revision: (status) => {
        switch (status) {
          case 'none':
            return 'Seuls la mise en page et le texte ont changé ; la version peut rester.';
          case 'additive':
            return 'Le formulaire a changé et la version a avancé.';
          case 'requires-migration':
            return 'Les réponses enregistrées ont besoin d’une migration avant cette version.';
          case 'refused':
            return 'Le changement n’a pas pu être comparé à la version publiée.';
          case 'uncompared':
            return 'Il n’y a aucune version publiée à comparer.';
        }
      },
    },
  },
  changes: {
    title: 'Changements depuis la version publiée',
    none: 'Aucun changement par rapport à la version publiée.',
    fieldAdded: (label) => `Question ajoutée : ${label}`,
    fieldRemoved: (label) => `Question retirée : ${label}`,
    fieldChanged: (label) => `Question modifiée : ${label}`,
    ruleAdded: () => 'Vérification ajoutée',
    ruleRemoved: () => 'Vérification retirée',
    ruleChanged: () => 'Vérification modifiée',
    labelChanged: (_key, locales) =>
      `Texte modifié dans ${counted('fr', locales, '{count} langue', '{count} langues')}`,
    localeAdded: (locale) => `Langue ajoutée : ${locale}`,
    localeRemoved: (locale) => `Langue retirée : ${locale}`,
    versionChanged: (from, to) => `Version : ${from} → ${to}`,
    from: (text) => `de « ${text} »`,
    to: (text) => `à « ${text} »`,
    fallbackQuestion: 'une question',
  },
  dialog: {
    confirm: 'Confirmer',
    cancel: 'Annuler',
    close: 'Fermer la fenêtre',
  },
  editor: {
    addQuestionBeforePage:
      'Ajoutez d’abord une question : un formulaire sans question ne peut pas être construit, donc une page n’a encore rien à contenir.',
    addQuestionBeforeContainer:
      'Ajoutez d’abord une question : un formulaire sans question ne peut pas être construit, donc un conteneur n’a encore rien à contenir.',
    addPageBeforeQuestion:
      'Ajoutez d’abord une page : un assistant ne contient que des pages, il n’y a donc encore nulle part où placer une question.',
    changeNotSupported: 'Cette modification ne peut pas être faite sur cette page.',
    addStructure: 'Ajouter une structure',
    addQuestionTo: (container) => `Ajouter une question dans ${container}`,
    emptyCanvasTitle: 'Aucune question pour le moment',
    emptyCanvasDescription:
      'Ajoutez une question depuis la palette ou déposez une section ici pour commencer un groupe.',
    trayTitle: 'Ajouter une question',
  },
  rail: {
    selectedQuestion: 'Question sélectionnée',
    selectedContainer: 'Conteneur sélectionné',
    closeDetails: 'Fermer les détails',
    questionDetails: 'Détails de la question',
    tabField: 'Champ',
    type: 'Type',
    question: 'Question',
    required: 'Obligatoire',
    helpText: 'Texte d’aide',
    placeholder: 'Texte indicatif',
    currency: 'Devise',
    decimalPlaces: 'Décimales',
    minEntries: 'Entrées minimales',
    maxEntries: 'Entrées maximales',
    rowsUnit: 'Lignes',
    minLength: 'Longueur minimale',
    maxLength: 'Longueur maximale',
    charactersUnit: 'Caractères',
    minValue: 'Valeur minimale',
    maxValue: 'Valeur maximale',
    minValueHelp: 'La réponse doit être au moins égale à ce nombre.',
    maxValueHelp: 'La réponse doit être au plus égale à ce nombre.',
    noMinimum: 'Aucun minimum',
    noMaximum: 'Aucun maximum',
    step: 'Pas',
    stepHelp: 'L’écart entre deux valeurs.',
    anyAmount: 'N’importe quelle valeur',
    choiceOrder: 'Ordre des choix',
    moveChoiceUp: (label) => `Monter ${label}`,
    moveChoiceDown: (label) => `Descendre ${label}`,
    availabilityLegend: 'Quand un choix peut être sélectionné',
    availabilityHint:
      'Un choix sans règle est toujours proposé ; il n’a donc besoin ni de motif ni d’alternative. Un choix indisponible conserve la réponse déjà saisie ; rien n’est effacé pour la personne qui remplit le formulaire.',
    availabilityWriteSummary: 'Indiquer quand ce choix peut être sélectionné',
    pickedOnlyWhen: 'Disponible uniquement quand',
    pickedOnlyWhenHelp:
      'La comparaison qui en décide. Laissez vide pour que ce choix soit toujours proposé, sans motif ni alternative.',
    whyUnavailable: 'Pourquoi ce choix est indisponible',
    whyUnavailableDisabledHelp:
      'Indiquez d’abord quand ce choix peut être sélectionné. Écrivez ensuite la phrase que la personne lit lorsqu’elle ne peut pas le garder.',
    whyUnavailableHelp:
      'Les mots que la personne lit lorsqu’elle choisit cette option et ne peut pas la garder.',
    availabilityAlternativesHint:
      'Indiquez quand ce choix peut être sélectionné, et les réponses que la personne peut accepter à la place apparaîtront ici.',
    columns: 'Colonnes',
    columnSummary: (count) =>
      `${counted('fr', count, '{count} colonne', '{count} colonnes')} ; chaque ligne contient une valeur pour chacune.`,
    columnName: (index) => `Nom de la colonne ${String(index)}`,
    columnType: (index) => `Type de la colonne ${String(index)}`,
    removeColumn: (index) => `Supprimer la colonne ${String(index)}`,
    addColumn: 'Ajouter une colonne',
    missingTextTitle: 'Texte manquant',
    missingLabel: (locales) => `Il manque encore un libellé pour ${locales}.`,
    noLabelKey: 'Cette question n’a aucun libellé à traduire.',
    labelIn: (locale) => `Libellé en ${locale}`,
    noChecks: 'Aucune vérification ne mentionne encore cette question.',
    checkNoMessage: 'Cette vérification n’a encore aucun message.',
    removeCheck: (sentence) => `Supprimer la vérification : ${sentence}`,
    openChecksTab: 'Ouvrir l’onglet Vérifications',
    name: 'Nom',
    itemsInside: (count) =>
      `${counted('fr', count, '{count} élément', '{count} éléments')} à l’intérieur.`,
    removeContainer: (label) => `Supprimer ${label}`,
    removeContainerTitle: (label) => `Supprimer ${label} ?`,
    removeContainerDescription: 'Tout ce qu’il contient est aussi supprimé. Annuler le rétablit.',
    removeConfirm: 'Supprimer',
    removeContainerBody:
      'Les questions à l’intérieur de ce conteneur quittent le formulaire avec lui.',
    notHereTitle: 'Introuvable',
    notHereBody: 'Cette ligne ne fait plus partie du formulaire.',
  },
  generatedMessages: {
    required: 'Ce champ est obligatoire.',
    minLength: 'Cette valeur est trop courte.',
    maxLength: 'Cette valeur est trop longue.',
    minimum: 'Cette valeur est trop petite.',
    maximum: 'Cette valeur est trop grande.',
  },
  inspectorNotes: {
    missingField: 'Cette question ne figure plus dans le formulaire.',
    missingChoice: 'Ce choix ne figure plus dans cette liste.',
    choiceAtBoundary: 'Ce choix est déjà en fin de liste.',
    choiceRemovalRefused:
      'Un choix qu’un enregistrement peut déjà contenir ne peut pas être supprimé ici. Retirez-le plutôt.',
    choiceLabelKeyMissing:
      'Ce choix n’a pas de clé de texte à écrire, il ne peut donc pas être renommé ici.',
    choicesUnchanged: 'Rien n’a changé dans cette liste.',
    unsupportedBound: 'Cette question ne peut pas utiliser cette limite.',
    columnsReadOnly:
      'Les colonnes d’un tableau se définissent à son ajout. Ajoutez un autre tableau pour les modifier.',
    missingValidationMessage: 'Écrivez le message que verra la personne qui répond.',
    validationProblem: (problem) => VALIDATION_PROBLEMS.fr[problem.code],
  },
};

/**
 * The languages the studio's own chrome speaks.
 *
 * The preview's rendered-form words come from `@azx-pbc/axiom-web`, whose catalogue carries
 * Arabic as well; this host's chrome does not. The boundary is deliberate and visible: the four
 * languages every committed fixture declares are translated here, and a document that declares a
 * fifth renders its **form** in that language while this page stays English. Translating the
 * chrome is the work that removes the boundary, and `test/a11y/copy-parity.test.ts` fails when a
 * fixture asks for a language this table does not carry rather than letting the gap stay silent.
 */
export const STUDIO_CHROME_LOCALES = ['en', 'es', 'pt', 'fr'] as const;

/** One language the studio's chrome carries. */
type StudioChromeLocale = (typeof STUDIO_CHROME_LOCALES)[number];

const CATALOGUE: Readonly<Record<StudioChromeLocale, LocaleWords>> = {
  en: EN,
  es: ES,
  pt: PT,
  fr: FR,
};

/** The studio catalogue's own spelling of a locale tag, or `undefined` when it is not carried. */
function chromeLocale(tag: string): StudioChromeLocale | undefined {
  for (const locale of STUDIO_CHROME_LOCALES) {
    if (locale === tag) return locale;
  }
  return undefined;
}

/** The copy for one locale, falling back to English for a locale this host does not carry. */
export function studioCopy(locale: string | undefined): StudioCopy {
  const base = locale === undefined ? 'en' : (locale.split('-')[0] ?? locale);
  const words = CATALOGUE[chromeLocale(base) ?? 'en'];
  // The rendered-form words are the reference renderer's: the preview paints its rows, its
  // buffer refusals and its boolean/list spellings, so this host reads that one catalogue.
  const form = formCopy(base);
  return {
    title: words.title,
    intro: words.intro,
    tagline: words.tagline,
    fixturesNav: words.fixturesNav,
    languageNav: words.languageNav,
    noFixtures: words.noFixtures,
    form,
    fixture: (id) => words.fixtures[id] ?? id,
    templates: words.templates,
    persistence: words.persistence,
    section: words.section,
    history: words.history,
    publishedMode: words.publishedMode,
    fields: words.fields,
    rules: words.rules,
    declarations: words.declarations,
    structure: words.structure,
    source: words.source,
    refusal: words.refusal,
    diagnostics: words.diagnostics,
    errorBoundary: words.errorBoundary,
    preview: words.preview,
    translations: words.translations,
    machineText: words.machineText,
    scenarios: words.scenarios,
    publish: words.publish,
    errors: words.errors,
    workspace: words.workspace,
    suggestions: words.suggestions,
    readiness: words.readiness,
    changes: words.changes,
    dialog: words.dialog,
    editor: words.editor,
    rail: words.rail,
    generatedMessages: words.generatedMessages,
    inspectorNotes: words.inspectorNotes,
  };
}

/** The copy the rendered panels read; the page supplies the provider for the selected locale. */
export const StudioCopyContext = createContext<StudioCopy>(studioCopy('en'));

/** The copy in force for the tree being rendered. */
export function useStudioCopy(): StudioCopy {
  return useContext(StudioCopyContext);
}
