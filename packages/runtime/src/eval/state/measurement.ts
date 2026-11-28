/**
 * Measurement hooks for the derivation's algorithmic properties.
 *
 * A hook is never an input: no decision reads a counter. They exist so a test can state that a
 * derivation does not scan the report once per row, or rebuild a binding snapshot per read,
 * as a count rather than a wall-clock duration, which is not a property of the code. The
 * spelling follows `wireValidations` and `restrictedCanonicalizations`.
 */
let derivedEntries = 0;
let rowTokenBuilds = 0;
let bindingSnapshots = 0;
let ruleResultReads = 0;
let compiledRuleReads = 0;
let addressingBuilds = 0;
let closureScans = 0;
let rowScans = 0;
let blockerIdentities = 0;
let rowTemplateWalks = 0;
let artifactDerivations = 0;
let availabilityConditionCount = 0;
let availabilityMapCopyCount = 0;

/** Records one field entry a derivation actually derived rather than carried over. */
export function noteDerivedEntry(): void {
  derivedEntries += 1;
}

/** The field entries derived since the process started. */
export function derivedFieldEntries(): number {
  return derivedEntries;
}

/** Records one row-key token a derivation built to look one row's results up. */
export function noteReportRowTokenBuild(): void {
  rowTokenBuilds += 1;
}

/**
 * The row-key tokens report-result lookups built since the process started.
 *
 * A pass builds one token per addressed row it derives, and every rule naming that row looks its
 * answer up by the same token. Building the token inside each lookup made the count the rows
 * times the rules, which is the allocation this hook exists to make visible.
 */
export function reportRowTokenBuilds(): number {
  return rowTokenBuilds;
}

/** Records one binding snapshot built from a derived entry. */
export function noteBindingSnapshotBuild(): void {
  bindingSnapshots += 1;
}

/** The binding snapshots built since the process started. */
export function bindingSnapshotBuilds(): number {
  return bindingSnapshots;
}

/** Records one report result a derivation examined while grouping or looking one up. */
export function noteRuleResultRead(): void {
  ruleResultReads += 1;
}

/**
 * The report results a derivation examined since the process started.
 *
 * One derivation groups the report's results once, so this equals `report.rules.length` per
 * pass. A pass that instead scans the report for every rule it asks about multiplies the two
 * counts, which is the cost this hook exists to make visible.
 */
export function ruleResultsRead(): number {
  return ruleResultReads;
}

/** Records one compiled rule a derivation examined to answer a per-field question. */
export function noteCompiledRuleRead(): void {
  compiledRuleReads += 1;
}

/**
 * The compiled rules a derivation examined since the process started.
 *
 * Asking each field whether a writer owns it must not walk the rule list per field: the writer
 * targets are derived in one pass, so one derivation reads the artifact's rules once for them.
 * The derivation also reads the rule list once to index each rule by the field it decides, so a
 * derivation reads the list twice and a pass that adds a third walk is visible here.
 */
export function compiledRulesRead(): number {
  return compiledRuleReads;
}

/** Records one array's addressing a derivation built. */
export function noteAddressingBuild(): void {
  addressingBuilds += 1;
}

/**
 * Records one candidate rule a closure walked to follow a visibility or a block-kind edge.
 *
 * A `visible` rule re-enters every rule that asks `is_relevant`, and a rule that folds a block
 * kind re-enters every block rule of that kind. Both edges used to be found by scanning the whole
 * rule list for each rule the closure reached, so the walk was the rules squared; the artifact
 * now states the destination list, and the count is the rules the edge actually reaches.
 */
export function noteClosureRuleScan(): void {
  closureScans += 1;
}

/**
 * The candidate rules closures walked since the process started, `[ENGINE-3.1.4]`.
 *
 * One change to a form with R rules, of which one is `visible` and one folds a block kind, walked
 * R rules per pass to follow those two edges; a session that writes once per row does that R
 * times, which is the quadratic term this hook exists to make visible.
 */
export function closureRuleScans(): number {
  return closureScans;
}

/**
 * Records the rows one session operation walked to say which rows an array addresses.
 *
 * A row write asks the array's identity for the position of the written row, and a write that can
 * move a row's identity asks again whether the array is still addressable. Each ask that had to
 * re-derive the array's addressing is charged here in full, so the count states the work a write
 * actually caused rather than the number of times it asked.
 */
export function noteRowKeyScan(rows: number): void {
  rowScans += rows;
}

/**
 * The rows session operations walked to address an array's rows since the process started.
 *
 * An operation reads the answer the pass that committed the record already stated, so an ordinary
 * member write adds nothing however many rows the array holds. Only a write that replaces the
 * element list — a re-keyed row, a replaced container — derives a new answer, and then it is
 * charged for the rows it had to walk and for no more than those.
 */
export function rowKeyScans(): number {
  return rowScans;
}

/**
 * The array addressings a derivation built since the process started.
 *
 * Every member of an array asks the same question — which rows does this array address — so one
 * pass must build it once per declared array rather than once per field that reads it. An
 * artifact with M members once built M+1 copies of the same rows and M+1 token sets per pass.
 */
export function addressingsBuilt(): number {
  return addressingBuilds;
}

/** Records one blocker identity canonicalised to compare two derived states. */
export function noteBlockerIdentity(): void {
  blockerIdentities += 1;
}

/**
 * The blocker identities canonicalised since the process started.
 *
 * A delta compares two blocker lists, so every blocker on either side needs one identity. The
 * count is twice the sum of the two lists when each identity is rebuilt for the added and the
 * cleared set; a delta that builds each once moves it to the sum.
 */
export function blockerIdentityBuilds(): number {
  return blockerIdentities;
}

/** Records one member a row template read to resolve a template member. */
export function noteRowTemplateMemberWalk(count = 1): void {
  rowTemplateWalks += count;
}

/**
 * The array members a row template read since the process started.
 *
 * Resolving each template member by scanning the declaration list is the template's entries
 * times the array's members, per alternative and per failing row. An index built once per
 * declaration charges the array's members once, which is the count this hook makes visible.
 */
export function rowTemplateMemberWalks(): number {
  return rowTemplateWalks;
}

/** Records one recomputation of a fact that depends only on the compiled artifact. */
export function noteArtifactStaticDerivation(): void {
  artifactDerivations += 1;
}

/**
 * The artifact-static facts recomputed since the process started.
 *
 * Budget limits and declaration indexes depend on the compiled artifact and no record, so a
 * session pays for them once rather than once per pass and once per evaluation isolate.
 */
export function artifactStaticDerivations(): number {
  return artifactDerivations;
}

/** Records one declared option condition evaluated against the record. */
export function noteAvailabilityCondition(): void {
  availabilityConditionCount += 1;
}

/**
 * The option availability conditions evaluated since the process started.
 *
 * Availability is evaluated for every conditioned option on every addressed row. A pass that
 * scopes it by the change closure evaluates only the declarations the change could move, so a
 * write to an unrelated field leaves this count unchanged.
 */
export function availabilityConditionsEvaluated(): number {
  return availabilityConditionCount;
}

/** Records one merge of a scoped availability answer into the committed map. */
export function noteAvailabilityMapCopy(): void {
  availabilityMapCopyCount += 1;
}

/**
 * The availability maps a commit rebuilt since the process started.
 *
 * A commit that re-evaluated no declaration cannot move an answer, so it states the committed map
 * unchanged and allocates nothing. The count is the commits whose scope named at least one
 * conditioned declaration, which is the only case that pays a merge over every committed binding;
 * the scoped answer itself may be empty (every condition on the reached row decided `true`) and
 * still needs the merge to remove the committed binding it replaced.
 */
export function availabilityMapCopies(): number {
  return availabilityMapCopyCount;
}
