import { createRequire } from 'node:module';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { build } from 'tsdown';
import * as runtimeRoot from '@azx-pbc/axiom-runtime';
import * as runtimeCache from '@azx-pbc/axiom-runtime/cache';
import * as runtimeDescribe from '@azx-pbc/axiom-runtime/describe';
import * as runtimeDocs from '@azx-pbc/axiom-runtime/docs';
import * as runtimeEvaluate from '@azx-pbc/axiom-runtime/evaluate';
import * as runtimeLookup from '@azx-pbc/axiom-runtime/lookup';
import * as runtimeMessages from '@azx-pbc/axiom-runtime/messages';
import * as runtimeCategories from '@azx-pbc/axiom-runtime/messages/categories';
import * as runtimeOfflineSqlite from '@azx-pbc/axiom-runtime/offline-sqlite';
import * as runtimeTesting from '@azx-pbc/axiom-runtime/testing';

/**
 * Bundle contents of the runtime's public entry shapes, measured through the project's bundler.
 * A rule-only host must not pay for CLDR data; a message renderer needs the cardinal rules but
 * not the compiler's category lists; the narrow evaluate door must stay inside the root's module
 * graph. These are device-cost contracts, not source-shape checks, so the assertions read the
 * modules Rolldown actually emits.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const SOURCE_ROOT = path.join(repoRoot, 'packages/runtime/src');

const ENTRY_NAMES = [
  'root',
  'evaluate',
  'messages',
  'categories',
  'cache',
  'offlineSqlite',
] as const;
type EntryName = (typeof ENTRY_NAMES)[number];

const ENTRIES: Readonly<Record<EntryName, string>> = {
  root: path.join(SOURCE_ROOT, 'index.ts'),
  evaluate: path.join(SOURCE_ROOT, 'evaluate.ts'),
  messages: path.join(SOURCE_ROOT, 'expr/messages.ts'),
  categories: path.join(SOURCE_ROOT, 'expr/plural-categories.ts'),
  cache: path.join(SOURCE_ROOT, 'cache/index.ts'),
  offlineSqlite: path.join(SOURCE_ROOT, 'offline-sqlite/index.ts'),
};

const EVALUATION_MODULE = path.join(SOURCE_ROOT, 'eval/evaluate.ts');
const ENGINE_DIRECTORY = `${path.join(SOURCE_ROOT, 'eval/engine')}${path.sep}`;
const UPCAST_MODULE = path.join(SOURCE_ROOT, 'eval/evolution/upcast.ts');
const SELECT_MODULE = path.join(SOURCE_ROOT, 'eval/evolution/select.ts');
const PRESENTATION_MODULE = path.join(SOURCE_ROOT, 'eval/presentation.ts');
const FORM_STATE_MODULE = path.join(SOURCE_ROOT, 'eval/state/describe.ts');
const SIGNATURE_MODULE = path.join(SOURCE_ROOT, 'eval/verify-signature.ts');
const LOOKUP_DOCUMENT_MODULE = path.join(SOURCE_ROOT, 'lookup/document.ts');
const LOOKUP_INSTALL_MODULE = path.join(SOURCE_ROOT, 'lookup/install.ts');
const LOOKUP_STORE_MODULE = path.join(SOURCE_ROOT, 'lookup/store.ts');
const RULES_MODULE = path.join(SOURCE_ROOT, 'expr/plural.ts');
const DESCRIBE_MODULE = path.join(SOURCE_ROOT, 'describe/index.ts');
const OFFLINE_MODULE = path.join(SOURCE_ROOT, 'offline/index.ts');
const OFFLINE_SQLITE_DIRECTORY = `${path.join(SOURCE_ROOT, 'offline-sqlite')}${path.sep}`;
const MESSAGES_MODULE = ENTRIES.messages;
const BUNDLED_DEPENDENCIES = ['decimal.js', '@noble/hashes', 'make-plural'] as const;

const runtimeRequire = createRequire(path.join(repoRoot, 'packages/runtime/package.json'));
const CARDINALS_MODULE = runtimeRequire.resolve('make-plural/cardinals');
const CATEGORY_LISTS_MODULE = runtimeRequire.resolve('make-plural/pluralCategories');

const builtModules = new Map<EntryName, readonly string[]>();

beforeAll(async () => {
  await Promise.all(
    ENTRY_NAMES.map(async (name) => {
      const handle = await build({
        cwd: repoRoot,
        entry: ENTRIES[name],
        outDir: 'dist/runtime-entry-split',
        format: 'esm',
        platform: 'neutral',
        dts: false,
        write: false,
        // An externalised import would be invisible to this check even when the entry reaches it.
        // `onlyBundle` is the whitelist: a package inlined without being named here throws
        // instead of arriving silently, which is what makes this a dependency contract.
        deps: {
          alwaysBundle: [...BUNDLED_DEPENDENCIES],
          onlyBundle: [...BUNDLED_DEPENDENCIES],
          onlyImport: [],
        },
        logLevel: 'error',
      });
      const modules = handle.bundles
        .flatMap((bundle) => bundle.chunks)
        .flatMap((chunk) => (chunk.type === 'chunk' ? Object.keys(chunk.modules) : []));
      builtModules.set(name, modules);
    }),
  );
}, 120_000);

function modulesFor(name: EntryName): readonly string[] {
  const modules = builtModules.get(name);
  if (modules === undefined) throw new Error(`the ${name} entry was not built`);
  expect(modules.length).toBeGreaterThan(0);
  return modules;
}

function includesModule(modules: readonly string[], target: string): boolean {
  return modules.some((module) => module.endsWith(target));
}

function pluralRegistryModules(modules: readonly string[]): readonly string[] {
  return modules.filter((module) => module.includes('/make-plural/'));
}

/**
 * Every module the bundle carries from the stateful session's subtree.
 *
 * The engine is a directory, not one file: `createEngine` and every helper it reaches (the
 * candidate key, the candidate store, and the derived-fact caches). A host on the narrow door
 * must pay for none of them, and pinning the directory is what keeps a future engine module from
 * arriving there as one more silent import.
 */
function engineModules(modules: readonly string[]): readonly string[] {
  return modules.filter((module) => module.startsWith(ENGINE_DIRECTORY));
}

/**
 * One module the runtime bundled that the whitelist does not name.
 *
 * The runtime's own source is the entry; the declared dependencies are the only packages it may
 * inline. Rolldown's inline helper for a namespace import is the one non-package module the
 * bundle carries, so it is named here rather than excused by a prefix.
 */
function unexpectedModules(modules: readonly string[]): readonly string[] {
  const runtimeRoot = `${path.join(repoRoot, 'packages/runtime/src')}${path.sep}`;
  return modules.filter(
    (module) =>
      module !== '\u0000rolldown/runtime.js' &&
      !module.startsWith(runtimeRoot) &&
      !BUNDLED_DEPENDENCIES.some((dependency) => module.includes(`/node_modules/${dependency}/`)),
  );
}

describe('runtime entry split', () => {
  it('keeps rule-only consumers off message rendering and CLDR data', () => {
    const root = modulesFor('root');

    expect(unexpectedModules(root)).toEqual([]);
    expect(includesModule(root, EVALUATION_MODULE)).toBe(true);
    // Evolution is part of the root entry: a host that replays stored records resolves a
    // version, upcasts by `fieldId` and verifies a signature from the same import.
    expect(includesModule(root, UPCAST_MODULE)).toBe(true);
    expect(includesModule(root, SELECT_MODULE)).toBe(true);
    expect(includesModule(root, MESSAGES_MODULE)).toBe(false);
    expect(includesModule(root, RULES_MODULE)).toBe(false);
    expect(includesModule(root, DESCRIBE_MODULE)).toBe(false);
    expect(pluralRegistryModules(root)).toEqual([]);
  });

  it('reads dataset text on the root entry without the store that resolves against it', () => {
    const root = modulesFor('root');

    // A browser or Hermes host parses a table from the root entry, so the closed contract's
    // reader rides there. The store that resolves against a document, and the installer that
    // admits it, are device cost a host that only parses does not pay.
    expect(includesModule(root, LOOKUP_DOCUMENT_MODULE)).toBe(true);
    expect(includesModule(root, LOOKUP_INSTALL_MODULE)).toBe(false);
    expect(includesModule(root, LOOKUP_STORE_MODULE)).toBe(false);
  });

  it('keeps the narrow evaluate door inside the root entry and off the stateful doors', () => {
    const root = modulesFor('root');
    const narrow = modulesFor('evaluate');

    expect(unexpectedModules(narrow)).toEqual([]);
    // A module the narrow door reaches that the root does not would be a second surface, not a
    // subset; `./evaluate` exists to load less of the same evaluator graph. The door's own entry
    // shim is not reached code, so it is the one module outside that comparison.
    const rootModules = new Set(root);
    const reached = narrow.filter((module) => module !== ENTRIES.evaluate);
    expect(reached.filter((module) => !rootModules.has(module))).toEqual([]);
    expect(includesModule(narrow, EVALUATION_MODULE)).toBe(true);
    // The signature verifier is *not* excluded: `evaluateSubmission` lives on this door, and a
    // server that calls it must verify what the body claims. It was omitted when the door did no
    // verification, and keeping the omission now would be a smaller bundle bought with trust.
    expect(includesModule(narrow, SIGNATURE_MODULE)).toBe(true);
    // Pairing the positive and the empty assertion keeps the exclusion non-vacuous: the root
    // really reaches the subtree, so an empty result means the door excluded it rather than that
    // the directory named nothing.
    expect(engineModules(root).length).toBeGreaterThan(0);
    expect(engineModules(narrow)).toEqual([]);
    // These are the omissions `packages/runtime/README.md` names for the narrow entry.
    for (const excluded of [
      UPCAST_MODULE,
      SELECT_MODULE,
      PRESENTATION_MODULE,
      FORM_STATE_MODULE,
      DESCRIBE_MODULE,
      MESSAGES_MODULE,
      RULES_MODULE,
    ]) {
      expect(includesModule(narrow, excluded), excluded).toBe(false);
    }
  });

  it('ships cardinal rules, but no compiler category lists, to a message renderer', () => {
    const messages = modulesFor('messages');

    expect(unexpectedModules(messages)).toEqual([]);
    expect(includesModule(messages, RULES_MODULE)).toBe(true);
    expect(includesModule(messages, CARDINALS_MODULE)).toBe(true);
    expect(includesModule(messages, CATEGORY_LISTS_MODULE)).toBe(false);
    expect(includesModule(messages, ENTRIES.categories)).toBe(false);
  });

  it('ships category lists, but no renderer rules, to the compiler', () => {
    const categories = modulesFor('categories');

    expect(unexpectedModules(categories)).toEqual([]);
    expect(includesModule(categories, CATEGORY_LISTS_MODULE)).toBe(true);
    expect(includesModule(categories, CARDINALS_MODULE)).toBe(false);
    expect(includesModule(categories, RULES_MODULE)).toBe(false);
  });

  it('keeps the storage contract off the SQLite adapter, its drivers and Node', () => {
    const cache = modulesFor('cache');
    const adapter = modulesFor('offlineSqlite');

    // The contract door is what a store-independent host imports; the adapter that owns SQL,
    // migrations and a driver is a separate door, so it must not arrive with it.
    expect(cache.filter((module) => module.startsWith(OFFLINE_SQLITE_DIRECTORY))).toEqual([]);
    expect(cache.some((module) => /expo-sqlite|node:sqlite/u.test(module))).toBe(false);
    expect(includesModule(cache, OFFLINE_MODULE)).toBe(true);
    // Pairing the exclusion keeps it non-vacuous: the adapter door really does reach the contract,
    // and it carries no driver of its own because the host supplies it.
    expect(
      adapter.filter((module) => module.startsWith(OFFLINE_SQLITE_DIRECTORY)).length,
    ).toBeGreaterThan(0);
    expect(includesModule(adapter, OFFLINE_MODULE)).toBe(true);
    expect(adapter.some((module) => /expo-sqlite|node:sqlite/u.test(module))).toBe(false);
    expect(unexpectedModules(adapter)).toEqual([]);
  });
});

/**
 * The names each runtime door states, reviewed as a closed set.
 *
 * A door's name list is a contract in both directions: a name that disappears breaks a consumer,
 * and a name that appears without review is how a test-only helper ends up on a device entry. The
 * table below is the reviewed surface, so adding, renaming or removing an export means editing it
 * in the same change and saying why in the commit. The parity oracle and the counters sit on
 * `./testing`, which is not a host API; they are in this table because that door is pinned too.
 *
 * `.` is the umbrella door, so a narrow door repeats a name the root already states rather than
 * removing it: `./evaluate` exists to load the stateless evaluator without the rest of the root,
 * and `./lookup` to load the store without the evaluator, and a host that already imports those
 * names from `.` keeps working. No two narrow doors may share a name, and only `./evaluate` and
 * `./lookup` may repeat the root's.
 *
 * These are runtime values. A type-only export is erased at build time and never reaches a device
 * bundle, so `BoundaryRefusal` or `SubmissionEvaluation` are proven by `pnpm packages:check`
 * (publint and attw) rather than by this table.
 */
const EXPORT_DOORS = {
  root: runtimeRoot,
  evaluate: runtimeEvaluate,
  describe: runtimeDescribe,
  messages: runtimeMessages,
  categories: runtimeCategories,
  lookup: runtimeLookup,
  cache: runtimeCache,
  offlineSqlite: runtimeOfflineSqlite,
  docs: runtimeDocs,
  testing: runtimeTesting,
} as const;

const DOOR_NAMES = [
  'root',
  'evaluate',
  'describe',
  'messages',
  'categories',
  'lookup',
  'cache',
  'offlineSqlite',
  'docs',
  'testing',
] as const satisfies readonly (keyof typeof EXPORT_DOORS)[];

/**
 * The doors below `.`. A narrow door may repeat the root's names so that it is additive; it must
 * not repeat another narrow door's, because that would make two device entries answer the same
 * import.
 */
const NARROW_DOORS = [
  'evaluate',
  'describe',
  'messages',
  'categories',
  'lookup',
  'cache',
  'offlineSqlite',
  'docs',
  'testing',
] as const satisfies readonly (typeof DOOR_NAMES)[number][];

const REVIEWED_EXPORTS: Readonly<Record<keyof typeof EXPORT_DOORS, readonly string[]>> = {
  root: [
    'ARITHMETIC_OPERATORS',
    'AXIOM_VERSION',
    'AxiomDecimal',
    'AxiomError',
    'BASE_REGEX_FLAGS',
    'BUILTIN_OPERATORS',
    'CODE_PATTERN',
    'COMPARISON_OPERATORS',
    'COMPILE_DIAGNOSTIC_CODES',
    'CONTROLS',
    'COUNTRY_CODE_PATTERN',
    'CURRENCY_CODE_PATTERN',
    'DATASET_BUILTINS',
    // The dataset's scalar vocabulary and the item subset are derived from the metaschema enum,
    // so a host that validates a declaration it authored reads the same list the engine reads.
    'DATASET_SCALAR_PRIMITIVES',
    'DATASET_SCALAR_PRIMITIVE_SET',
    'DECIMAL_PRECISION',
    'DECIMAL_TEXT_PATTERN',
    'DEFAULT_EVALUATION_TIER',
    'DEFAULT_EVIDENCE_TIER',
    'DEFERRED',
    'DEPRECATED_BUILTINS',
    'DIAGNOSTICS',
    'DURATION_UNITS',
    'EXPR_OPERATORS',
    'IDENTIFIER_PATTERN',
    'IMPLEMENTED_OPERATORS',
    'INSTANT_PATTERN',
    'INTEGER_TEXT_PATTERN',
    'ITEM_PRIMITIVES',
    'JsonIngestError',
    // The error class behind the catchable `LATE_BOUND_TYPE_MISMATCH`: a host may branch on the
    // code or on the class, and the class is what carries both domains.
    'LateBoundTypeMismatch',
    'MAX_DECIMAL_EXPONENT',
    'MEDIA_EXTENSION_TYPES',
    'MIME_TYPE_PATTERN',
    'OPTION_NO_LONGER_ELIGIBLE',
    'PLAIN_DATE_PATTERN',
    'POW_EXPONENT_SCALE_LIMIT',
    'PRIMITIVES',
    'REGEX_FLAGS',
    'REGEX_SUBJECT_LIMIT',
    'RESERVED_CONTEXT_ROOTS',
    'ROW_COUNT_CEILING',
    'RULE_KINDS',
    'RUNTIME_DIAGNOSTIC_CODES',
    'SECONDS_PER_DAY',
    'SESSION_REFUSAL_CODES',
    'SESSION_REFUSAL_REPAIRS',
    'SHA256_HEX_PATTERN',
    'SessionRefusedError',
    'TIERS',
    'TIME_PATTERN',
    'UNIT_CODE_PATTERN',
    'UNKNOWN',
    'WRITE_REFUSAL_CODES',
    'WRITE_REFUSAL_REPAIRS',
    'WriteRefusedError',
    'absDecimalText',
    'accessFor',
    'addDays',
    'addMinutesToInstant',
    'addMinutesToTime',
    'addMonths',
    'addYears',
    'admitContextRoots',
    'and4',
    'andAll',
    'applyApprovedOverrides',
    'applyBuiltin',
    'artifactBehaviour',
    'asAccessVersion',
    'asDecimalString',
    'asWireDecimalString',
    'assertCivilDate',
    'assertNever',
    'averageValue',
    'canonicalDecimal',
    'canonicalFlags',
    'canonicalHash',
    'canonicalHashOwned',
    'canonicalMediaAcceptEntry',
    'canonicalTimeText',
    'canonicalizeDecimalText',
    'canonicalizeOwned',
    'canonicalizeRestricted',
    'ceilDecimal',
    'checkWrite',
    'civilDateOfInstant',
    'civilFromDays',
    'clockTimeFromSeconds',
    'collectReadRefs',
    'compareCodePoints',
    'compareDecimalTexts',
    'compareDurations',
    'compareMoney',
    'compareQuantities',
    'compareTimeText',
    'compilePattern',
    'compileRegex',
    'copyRestricted',
    'createAccessResolver',
    'createAccessWindow',
    'createCancellationPort',
    'createEngine',
    'currencyRate',
    'daysBetween',
    'daysFromCivil',
    'daysInMonth',
    'decideGate',
    'decidedGateStatus',
    'declaredContextKeys',
    'declaredContextRoots',
    'declaredFieldExpressions',
    'declaredFieldIds',
    'declaredFieldReads',
    'decodeRowAddress',
    'decodeUtf8Strict',
    'deriveFormState',
    'describeFormState',
    'diagnosticDoc',
    'digestsMatch',
    'directionOf',
    'divideDecimalTexts',
    'divideRoundDecimal',
    'durationAdd',
    'durationMinutes',
    'durationSeconds',
    'durationSub',
    'durationZero',
    'effectiveTier',
    'encodeRowAddress',
    'evaluate',
    'evaluateExpr',
    'evaluateForm',
    'evaluateGate',
    'evaluatePresentation',
    'evaluateReadiness',
    'evaluateSubmission',
    'evaluationBudget',
    'exactAverageDecimalTexts',
    'explain',
    'exportSubmission',
    'fieldKey',
    'findUnattestedWriteOnly',
    'firingBranch',
    'firstValue',
    'floorDecimal',
    'formatClockTime',
    'formatPlainDate',
    'fractionalDigitCount',
    'gateInputHash',
    'gateInputHashOrNone',
    'gateItemCommitments',
    'gateItemReads',
    'gateItemsOf',
    'gateOutcome',
    'gateStatusUnderPolicy',
    'ineligibleOptionValue',
    'ineligibleWireValue',
    'inspectDeps',
    'instantToEpochMilliseconds',
    'integerPower',
    'intrinsicMembers',
    'isArtifactBehaviourOf',
    'isCanonicalMediaAcceptEntry',
    'isCompositionReport',
    'isContextRootPath',
    'isDurationUnit',
    'isE164PhoneNumber',
    'isEmailAddress',
    'isFiring',
    'isHttpUrl',
    'isImplementedOperator',
    'isIntrinsicPrimitive',
    'isItemPrimitive',
    'isLeapYear',
    'isLookupTableDocument',
    'isRecord',
    'isReservedContextRoot',
    'isRuleKind',
    'isRuntimeDiagnosticCode',
    'isScalarPrimitive',
    'isTier',
    'isTimeslotValue',
    'isUndetermined',
    'isVersionText',
    'isWireValue',
    'joinDecided',
    'lastDecided',
    'lastValue',
    'liftOutcome',
    'matchCompiledPattern',
    'matchRegex',
    'mediaAcceptEntryMatches',
    'mediaAcceptMatches',
    'medianDecimalTexts',
    'medianValue',
    'meetAccess',
    'memberOf',
    'minutesBetweenDurations',
    'minutesBetweenInstants',
    'minutesBetweenTimes',
    'modeValue',
    'moneyAdd',
    'moneyAmountText',
    'moneyFromMinor',
    'moneyMinor',
    'moneySub',
    'monthsBetween',
    'multiplyDecimalTexts',
    'negateDecimalText',
    'normalizeDecimalString',
    'not4',
    'numericPower',
    'optionCodeValue',
    'optionEligibility',
    'or4',
    'parseClockTime',
    'parseDecimal',
    'parseInstant',
    'parseLookupTableDocument',
    'parsePlainDate',
    'parseRestrictedJson',
    'parseWirePlainDate',
    'permitsUserWrite',
    'powDecimal',
    'powDecimalTexts',
    'powToPrecisionDecimal',
    'projectAccessEntries',
    'projectSubmission',
    'quantityAdd',
    'quantityAmount',
    'quantitySub',
    'quantityZero',
    'readArtifact',
    'readGateOverrides',
    'recordIndexFromDeclarations',
    'refusalOf',
    'regexRefusalError',
    'resolveOverlay',
    'resolveSchemaLocale',
    'restrictedNumberTextRefusal',
    'restrictedNumberViolation',
    'restrictedValueRefusal',
    'roundDecimal',
    'rowKeyToken',
    'rowKeyValue',
    'ruleContextReads',
    'ruleExpressions',
    'ruleOkTargets',
    'ruleReadFor',
    'ruleReads',
    'ruleTargets',
    'sameValueDomain',
    'sameWireValue',
    'sealReport',
    'secondsSinceMidnight',
    'selectEffectiveSchema',
    'sessionRefusalRepair',
    'sha256Hex',
    'sha256HexOfBytes',
    'signatureBinding',
    'startOfDayInstant',
    'submissionVerdict',
    'subtractDecimalTexts',
    'sumDecimalTexts',
    'sumDecimals',
    'toAccessEntry',
    'toAccessOverlay',
    'toContextRootKey',
    'toContextRoots',
    'toCoordinateValue',
    'toDurationValue',
    'toEngineOperations',
    'toEvaluationContext',
    'toEvaluationEnv',
    'toEvaluationInput',
    'toEvaluationRecord',
    'toFieldRef',
    'toGateOverride',
    'toHostWireValue',
    'toLookupPort',
    'toMoneyValue',
    'toQuantityValue',
    'toSessionWireValue',
    'toSubmissionInput',
    'toWireQuantityValue',
    'toWireValue',
    'tryCanonicalizeRestricted',
    'tryDecimalString',
    'tryDescribeFormState',
    'tryEvaluateGate',
    'tryEvaluateSubmission',
    'tryExportSubmission',
    'tryFieldRef',
    'tryParsePlainDate',
    'tryParseRestrictedJson',
    'tryProjectSubmission',
    'unpairableRows',
    'unreachableBranchOf',
    'unresolvedUpcasters',
    'unsafePattern',
    'upcastRecord',
    'utf8BytesOf',
    'valueDomainOf',
    'valueFreeReadiness',
    'verifySignature',
    'wireDeclarationOf',
    'wireDeclarationOfColumn',
    'wireDeclarationOfDomain',
    'writeRefusalRepair',
  ],
  evaluate: [
    'artifactBehaviour',
    'evaluate',
    'evaluateGate',
    'evaluateSubmission',
    'evaluationBudget',
    'explain',
    'exportSubmission',
    'findUnattestedWriteOnly',
    'isArtifactBehaviourOf',
    'tryEvaluateGate',
    'tryEvaluateSubmission',
    'tryExportSubmission',
  ],
  describe: ['describeArtifact'],
  messages: ['cardinalCategory', 'formatCatalogueMessage', 'formatMessage'],
  categories: ['cardinalCategories'],
  lookup: [
    'DATASET_LIMITS',
    'MemoryLookupStore',
    'createMemoryLookupStore',
    'datasetDigestMismatch',
    'datasetInstallationProblems',
    'isLookupTableDocument',
    'parseLookupTableDocument',
    'resolveDatasetPins',
    'toProvenance',
  ],
  cache: [
    'MemoryOfflineStore',
    'UnreadableDraftError',
    'admitOfflineArtifact',
    'admitPinnedDatasets',
    'checkReadiness',
    'readSealedReport',
    'verifyArtifactHash',
  ],
  offlineSqlite: ['createSqliteOfflineStore', 'fromExpoSqlite', 'fromSyncSqlite'],
  docs: [
    'WALKING_SKELETON_BUILTINS',
    'containsSentinel',
    'evaluateExample',
    'parseExampleExpression',
  ],
  testing: [
    'BudgetExceededError',
    'artifactBehaviourDerivations',
    'artifactStaticDerivations',
    'availabilityConditionsEvaluated',
    'availabilityMapCopies',
    'blockerIdentityBuilds',
    'createEvaluationState',
    'deliveryIndexWalks',
    'evaluateAllNaive',
    'evaluateSuggestions',
    'evaluationInputOf',
    'evaluatorFor',
    'overlayRowRuleComparisons',
    'parsedAccessOf',
    'projectionWithheldComparisons',
    'readArtifactVersion',
    'restrictedCanonicalizations',
    'rowTemplateMemberWalks',
    'sealsPerformed',
    'wireValidations',
  ],
};

describe('runtime door names', () => {
  it.each(DOOR_NAMES)('states exactly the reviewed export names of the %s door', (door) => {
    expect(Object.keys(EXPORT_DOORS[door]).sort()).toEqual([...REVIEWED_EXPORTS[door]]);
  });

  it('states no exported name on more than one narrow door', () => {
    const owner = new Map<string, string>();
    const collisions: string[] = [];
    for (const door of NARROW_DOORS) {
      for (const name of Object.keys(EXPORT_DOORS[door])) {
        const first = owner.get(name);
        if (first === undefined) owner.set(name, door);
        else collisions.push(`${name}: ${first} and ${door}`);
      }
    }
    expect(collisions).toEqual([]);
  });

  it('repeats root names only on the doors that subset or add to the root', () => {
    const rootNames = new Set(Object.keys(runtimeRoot));
    const overlapping = NARROW_DOORS.filter((door) =>
      Object.keys(EXPORT_DOORS[door]).some((name) => rootNames.has(name)),
    );

    expect(overlapping).toEqual(['evaluate', 'lookup']);
    // `./evaluate` subsets the root, so every name it states is one the root already states;
    // a name that lived here alone would be reachable only through the narrow entry.
    expect(Object.keys(runtimeEvaluate).filter((name) => !rootNames.has(name))).toEqual([]);
    // `./lookup` adds the store, which a rule-only host must not pay for. The only names it may
    // repeat are the two a host already reads from the root: the dataset reader and its guard.
    expect(Object.keys(runtimeLookup).filter((name) => rootNames.has(name))).toEqual([
      'isLookupTableDocument',
      'parseLookupTableDocument',
    ]);
  });

  it('keeps the test oracle and the counters off every host door', () => {
    for (const name of [
      'artifactBehaviourDerivations',
      'artifactStaticDerivations',
      'availabilityConditionsEvaluated',
      'availabilityMapCopies',
      'blockerIdentityBuilds',
      'deliveryIndexWalks',
      'evaluateAllNaive',
      'overlayRowRuleComparisons',
      'projectionWithheldComparisons',
      'restrictedCanonicalizations',
      'rowTemplateMemberWalks',
      'sealsPerformed',
      'wireValidations',
    ]) {
      expect(Object.keys(runtimeRoot)).not.toContain(name);
      expect(Object.keys(runtimeEvaluate)).not.toContain(name);
    }
    expect(Object.keys(runtimeTesting)).toContain('evaluateAllNaive');
    expect(Object.keys(runtimeMessages)).not.toContain('resolveSchemaLocale');
  });
});
