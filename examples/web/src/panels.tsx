import { artifactBehaviour, assertNever, rowKeyToken } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  FormBlocker,
  LayoutNode,
  RuleKind,
  RuleResult,
} from '@azx-pbc/axiom-runtime';
import { useFormatMessage, useForm, useFormState, useLocaleAttributes } from '@azx-pbc/axiom-react';
import type { LocaleAttributes, MessageFormatter } from '@azx-pbc/axiom-react';
import { useHostCopy } from '@azx-pbc/axiom-web';
import type { HostCopy } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';
import { expressionText, readReportView } from './inspect';
import type { ReportView } from './inspect';
import { labelKeysOf, liveStateOutcomeOf, offlineReportOf, visitFields } from './form-support';
import { chromeFor } from './host-copy';
import type { HostChrome } from './host-copy';
import { describeRule, translatedMessage } from './rule-sentence';
import type { RuleContext } from './rule-sentence';
import { humanise } from './showcase';
import { loadAccessMatrix, loadRecord, loadRecords, reportServed } from './served';
import type {
  AccessMatrixLoad,
  AccessMatrixLoadCause,
  RecordDetail,
  RecordLoadCause,
  RecordSummary,
  RecordsLoad,
} from './served';
import type { ReportOrigin, SessionFacts, ShownReport } from './view-types';

/**
 * The inspection views beside the form: the artifact, the rules, the decision, the report, the
 * server's access answer, the authoring path and the records this process holds.
 *
 * Each panel mounts when its tab is opened and is unmounted when it closes, so the record it
 * describes is the one the user left on the Form tab. A panel evaluates the same input the
 * provider does — `liveStateOf` is the one translation — and states a failure beside the view
 * rather than throwing out of render.
 */

/**
 * Keeps keyboard focus on the alert while a retry runs.
 *
 * A retry that unmounts the failed button drops focus to the document body, and a disabled
 * button is not a reliable focus target in every browser. The alert container is the live
 * target: it stays mounted through the retry and accepts focus programmatically.
 */
function usePendingAlertFocus(pending: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const previousPending = useRef(false);
  useEffect(() => {
    if (pending && !previousPending.current) ref.current?.focus();
    previousPending.current = pending;
  }, [pending]);
  return ref;
}

/* -------------------------------------------------------------------------- schema */

interface Counts {
  readonly fields: number;
  readonly sections: number;
  readonly rules: number;
}

function countsOf(nodes: readonly LayoutNode[], fields: number, rules: number): Counts {
  let sections = 0;
  const walk = (children: readonly LayoutNode[]): void => {
    for (const node of children) {
      if (node.kind === 'section') {
        sections += 1;
        walk(node.children);
      } else if (node.kind === 'group' || node.kind === 'step') {
        walk(node.children);
      } else if (node.kind === 'wizard') {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return { fields, sections, rules };
}

export function SchemaPanel({ facts }: { readonly facts: SessionFacts }): ReactElement {
  const artifact = facts.fixture.artifact;
  let fieldCount = 0;
  visitFields(artifact.fields, () => {
    fieldCount += 1;
  });
  const counts = countsOf(artifact.layout ?? [], fieldCount, artifact.rules?.length ?? 0);
  return (
    <section aria-labelledby="schema-title" data-schema-view="">
      <h2 id="schema-title">Compiled schema</h2>
      <p className="lede">
        The bytes this build admitted, not the document an author wrote. Behaviour is hashed; the
        layout is presentation only.
      </p>
      <dl className="facts" data-schema-summary="">
        <div>
          <dt>schemaId</dt>
          <dd>
            <code>{artifact.schemaId}</code>
          </dd>
        </div>
        <div>
          <dt>schemaVersion</dt>
          <dd>{artifact.schemaVersion}</dd>
        </div>
        <div>
          <dt>exprVersion</dt>
          <dd>{artifact.exprVersion}</dd>
        </div>
        <div>
          <dt>producerVersion</dt>
          <dd>{artifact.producerVersion ?? 'not stamped'}</dd>
        </div>
        <div>
          <dt>behaviorHash</dt>
          <dd>
            <code data-behavior-hash="">{artifactBehaviour(artifact).behaviorHash}</code>
          </dd>
        </div>
        <div>
          <dt>Fields</dt>
          <dd>{counts.fields}</dd>
        </div>
        <div>
          <dt>Sections</dt>
          <dd>{counts.sections}</dd>
        </div>
        <div>
          <dt>Rules</dt>
          <dd>{counts.rules}</dd>
        </div>
      </dl>
      <details className="disclosure">
        <summary>Compiled artifact JSON</summary>
        <pre dir="ltr" data-artifact-json="">
          {JSON.stringify(artifact, null, 2)}
        </pre>
      </details>
    </section>
  );
}

/* --------------------------------------------------------------------------- rules */

function rulesByKind(
  rules: readonly CompiledRule[],
): ReadonlyMap<RuleKind, readonly CompiledRule[]> {
  const grouped = new Map<RuleKind, CompiledRule[]>();
  for (const rule of rules) {
    const list = grouped.get(rule.kind);
    if (list === undefined) grouped.set(rule.kind, [rule]);
    else list.push(rule);
  }
  return grouped;
}

const RULE_KIND_LABELS: Readonly<Record<RuleKind, string>> = {
  required: 'Required answers',
  validate: 'Checks',
  compute: 'Calculated values',
  defaultCompute: 'Starting values',
  visible: 'When a field appears',
  enabled: 'When a field can be edited',
  gate: 'Submission gates',
  screen: 'Review screens',
};

function ruleContextOf(
  artifact: { readonly fields: readonly CompiledField[] },
  translate: MessageFormatter,
): RuleContext {
  const fields = new Map<string, CompiledField>();
  visitFields(artifact.fields, (field) => {
    fields.set(field.fieldId, field);
  });
  return {
    labelOf: (fieldId) => {
      const field = fields.get(fieldId);
      if (field?.labelKey !== undefined) return translate(field.labelKey);
      return humanise(fieldId.replace(/^f_/, '').replaceAll('_', ' '));
    },
    optionLabelOf: (fieldId, code) => {
      const field = fields.get(fieldId);
      const option = field?.options?.find((entry) => String(entry.code) === String(code));
      return option === undefined ? undefined : translate(option.labelKey);
    },
  };
}

function ruleStatusOf(
  rule: CompiledRule,
  results: readonly RuleResult[],
  translate: MessageFormatter,
): { readonly key: 'passes' | 'fails' | 'not-answered'; readonly text: string } {
  const failed = results.find((result) => result.status === 'FAIL');
  if (failed !== undefined) {
    const fallback =
      rule.kind === 'visible'
        ? 'the field is hidden for this record'
        : rule.kind === 'enabled'
          ? 'the field is not editable for this record'
          : 'a check did not pass';
    const reason = translatedMessage(translate, failed.messageKey, failed.params) ?? fallback;
    return { key: 'fails', text: `fails — ${reason}` };
  }
  if (results.length === 0 || results.some((result) => result.status !== 'PASS')) {
    return { key: 'not-answered', text: 'not answered' };
  }
  return { key: 'passes', text: 'passes' };
}

/**
 * Lazy loaders for the authored corpus documents, split into on-demand chunks by Vite so the
 * initial landing bundle never inlines raw source files only read on the Rules and Builder tabs.
 */
const AUTHORED_JSON_LOADERS: Readonly<Record<string, () => Promise<unknown>>> = import.meta.glob(
  '../../../spec/corpus/business-process/*/schema.json',
  { eager: false, query: '?raw', import: 'default' },
);

const AUTHORED_YAML_LOADERS: Readonly<Record<string, () => Promise<unknown>>> = import.meta.glob(
  '../../../spec/corpus/business-process/*/schema.yaml',
  { eager: false, query: '?raw', import: 'default' },
);

const RAW_SOURCE_CACHE = new Map<string, string | undefined>();
const EMPTY_EXPRESSIONS: ReadonlyMap<string, string> = new Map();

function loaderOf(
  loaders: Readonly<Record<string, () => Promise<unknown>>>,
  fixture: string,
  file: string,
): (() => Promise<unknown>) | undefined {
  for (const [entryPath, loader] of Object.entries(loaders)) {
    if (entryPath.endsWith(`/${fixture}/${file}`)) return loader;
  }
  return undefined;
}

async function loadRawSource(
  loaders: Readonly<Record<string, () => Promise<unknown>>>,
  fixture: string,
  file: string,
): Promise<string | undefined> {
  const key = `${fixture}/${file}`;
  if (RAW_SOURCE_CACHE.has(key)) return RAW_SOURCE_CACHE.get(key);
  const loader = loaderOf(loaders, fixture, file);
  if (loader === undefined) {
    RAW_SOURCE_CACHE.set(key, undefined);
    return undefined;
  }
  try {
    const loaded = await loader();
    const text = typeof loaded === 'string' ? loaded : undefined;
    RAW_SOURCE_CACHE.set(key, text);
    return text;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The authored expression text for one fixture's rules, keyed by rule id.
 *
 * The compiled artifact carries the AST, not the source; the authored document beside it keeps
 * the spelling the author wrote. Reading it here is a report, not a second validation: a rule
 * with no authored string falls back to the compiled expression, so the view never hides a rule.
 */
function parseAuthoredExpressions(text: string | undefined): ReadonlyMap<string, string> {
  if (text === undefined) return EMPTY_EXPRESSIONS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return EMPTY_EXPRESSIONS;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['rules'])) return EMPTY_EXPRESSIONS;
  const found = new Map<string, string>();
  for (const rule of parsed['rules']) {
    if (!isRecord(rule)) continue;
    const ruleId = rule['ruleId'];
    const expr = rule['expr'];
    if (typeof ruleId === 'string' && typeof expr === 'string') found.set(ruleId, expr);
  }
  return found;
}

function useAuthoredExpressions(fixture: string): ReadonlyMap<string, string> {
  const cacheKey = `${fixture}/schema.json`;
  const [loaded, setLoaded] = useState<{
    readonly fixture: string;
    readonly map: ReadonlyMap<string, string>;
  }>(() => ({
    fixture,
    map: parseAuthoredExpressions(RAW_SOURCE_CACHE.get(cacheKey)),
  }));
  useEffect(() => {
    let cancelled = false;
    void loadRawSource(AUTHORED_JSON_LOADERS, fixture, 'schema.json').then((text) => {
      if (!cancelled) setLoaded({ fixture, map: parseAuthoredExpressions(text) });
    });
    return () => {
      cancelled = true;
    };
  }, [fixture]);
  return loaded.fixture === fixture
    ? loaded.map
    : parseAuthoredExpressions(RAW_SOURCE_CACHE.get(cacheKey));
}

function useAuthoredSources(fixture: string): {
  readonly json: string | undefined;
  readonly yaml: string | undefined;
} {
  const jsonKey = `${fixture}/schema.json`;
  const yamlKey = `${fixture}/schema.yaml`;
  const [loaded, setLoaded] = useState<{
    readonly fixture: string;
    readonly json: string | undefined;
    readonly yaml: string | undefined;
  }>(() => ({
    fixture,
    json: RAW_SOURCE_CACHE.get(jsonKey),
    yaml: RAW_SOURCE_CACHE.get(yamlKey),
  }));
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadRawSource(AUTHORED_JSON_LOADERS, fixture, 'schema.json'),
      loadRawSource(AUTHORED_YAML_LOADERS, fixture, 'schema.yaml'),
    ]).then(([json, yaml]) => {
      if (!cancelled) setLoaded({ fixture, json, yaml });
    });
    return () => {
      cancelled = true;
    };
  }, [fixture]);
  if (loaded.fixture === fixture) return { json: loaded.json, yaml: loaded.yaml };
  return { json: RAW_SOURCE_CACHE.get(jsonKey), yaml: RAW_SOURCE_CACHE.get(yamlKey) };
}

export function RulesPanel({ facts }: { readonly facts: SessionFacts }): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const translate = useFormatMessage(facts.locale);
  const authored = useAuthoredExpressions(facts.fixture.name);
  const outcome = liveStateOutcomeOf(form.getValues(), facts);
  const live = outcome.kind === 'state' ? outcome.state : undefined;
  const failure = outcome.kind === 'failed' ? outcome.detail : undefined;
  const results = live?.report.rules ?? [];
  const grouped = rulesByKind(facts.fixture.artifact.rules ?? []);
  const context = ruleContextOf(facts.fixture.artifact, translate);
  return (
    <section aria-labelledby="rules-title" data-rules-view="">
      <h2 id="rules-title">Compiled rules</h2>
      <p className="lede">
        Grouped by kind. The status is this record&rsquo;s result, read from the same evaluation the
        form runs; the local verdict is <strong>{summary.verdict}</strong>.
      </p>
      {failure === undefined ? null : (
        <p role="alert" className="notice notice--danger">
          {failure}
        </p>
      )}
      {[...grouped.entries()].map(([kind, rules]) => (
        <section key={kind} aria-labelledby={`rules-${kind}`} className="rule-group">
          <h3 id={`rules-${kind}`}>
            {RULE_KIND_LABELS[kind]} <span className="count">{rules.length}</span>
          </h3>
          <ul className="rule-list">
            {rules.map((rule) => {
              const ruleResults = results.filter((result) => result.ruleId === rule.ruleId);
              const firstResult = ruleResults[0];
              const source = authored.get(rule.ruleId) ?? expressionText(rule.expr);
              const message = translatedMessage(translate, rule.messageKey, firstResult?.params);
              const description = describeRule(rule, context, message);
              const status = ruleStatusOf(rule, ruleResults, translate);
              return (
                <li key={rule.ruleId} data-rule={rule.ruleId} className="rule">
                  <div className="rule__head">
                    <code>{rule.ruleId}</code>
                    <span className="chip chip--quiet">{rule.scope}</span>
                  </div>
                  <p className="rule__sentence" data-rule-sentence={rule.ruleId}>
                    {description.sentence}
                  </p>
                  <p className="rule__expr">
                    <code>{source}</code>
                  </p>
                  <p
                    className="rule__status"
                    data-rule-status={status.key}
                    data-rule-status-text={status.text}
                  >
                    {status.text}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {[...grouped.keys()].length === 0 ? <p>This schema declares no rules.</p> : null}
    </section>
  );
}

/* ---------------------------------------------------------------------- validation */

function labelOfField(
  labels: ReadonlyMap<string, string>,
  translate: MessageFormatter,
  fieldId: string,
): string {
  const key = labels.get(fieldId);
  return key === undefined ? fieldId : translate(key);
}

function blockerTextOf(
  blocker: FormBlocker,
  labels: ReadonlyMap<string, string>,
  translate: MessageFormatter,
  copy: HostCopy,
): string {
  switch (blocker.kind) {
    case 'rule': {
      const label =
        blocker.fieldId === undefined
          ? ''
          : `${labelOfField(labels, translate, blocker.fieldId)}: `;
      return `${label}${translate(blocker.messageKey, blocker.params)}`;
    }
    case 'required':
      return copy.required(labelOfField(labels, translate, blocker.fieldId), blocker.rowName);
    case 'gate':
      return translate(blocker.messageKey, blocker.params);
    case 'cardinality':
      return (
        copy.cardinality(
          labelOfField(labels, translate, blocker.fieldId),
          blocker.bound,
          blocker.count,
          blocker.limit,
        ) ?? ''
      );
    case 'invalidOption': {
      const label = labelOfField(labels, translate, blocker.fieldId);
      return `${label}: the stored value is no longer one of the offered values.`;
    }
    case 'unavailableOption':
      // The domain offers this code and this record may not hold it, which is a different cause
      // from an unoffered value. A declaration that states its reason speaks it; otherwise the
      // example host writes the sentence.
      return blocker.messageKey === undefined
        ? copy.unavailableOption(labelOfField(labels, translate, blocker.fieldId))
        : translate(blocker.messageKey, blocker.params);
    case 'screen': {
      const sentence =
        blocker.messageKey === undefined
          ? 'A review step refused this record.'
          : translate(blocker.messageKey);
      const reasons = blocker.reasons
        .map((reason) => translate(reason.messageKey, reason.params))
        .join(' ');
      return reasons === '' ? sentence : `${sentence} ${reasons}`;
    }
    case 'rowCount': {
      // A list whose source row count does not meet its declaration is a decided refusal with
      // no artifact message, so the host writes the sentence and names both counts.
      const label = labelOfField(labels, translate, blocker.fieldId);
      return `${label}: the source produced ${String(blocker.actual)} rows where ${String(
        blocker.expected,
      )} were expected.`;
    }
    case 'media': {
      // A captured file outside its declared constraint is a decided fact with no artifact
      // message, `MODEL-2.1.20`, so the host writes the sentence and names the value.
      const label = labelOfField(labels, translate, blocker.fieldId);
      const where = blocker.index === undefined ? '' : ` #${String(blocker.index + 1)}`;
      if (blocker.member === 'accept') {
        return `${label}${where}: ${blocker.value} is not an accepted file type (${blocker.limit.join(', ')}).`;
      }
      const comparison = blocker.member === 'maxBytes' ? 'over' : 'under';
      return `${label}${where}: ${String(blocker.value)} bytes is ${comparison} the ${String(blocker.limit)}-byte ${
        blocker.member === 'maxBytes' ? 'limit' : 'minimum'
      }.`;
    }
    case 'scale': {
      // The declaration requires `maxScaleMessageKey`, so the artifact states the sentence; a
      // hand-built artifact that omitted it names the field rather than inventing host copy.
      return blocker.messageKey === undefined
        ? labelOfField(labels, translate, blocker.fieldId)
        : translate(blocker.messageKey);
    }
    default:
      return assertNever(blocker);
  }
}

export function ValidationPanel({ facts }: { readonly facts: SessionFacts }): ReactElement {
  const form = useForm();
  useFormState();
  const translate = useFormatMessage(facts.locale);
  const copy = useHostCopy();
  const labels = labelKeysOf(facts.fixture.artifact.fields);
  const outcome = liveStateOutcomeOf(form.getValues(), facts);
  const live = outcome.kind === 'state' ? outcome.state : undefined;
  const failure = outcome.kind === 'failed' ? outcome.detail : undefined;
  if (live === undefined) {
    return (
      <section aria-labelledby="validation-title">
        <h2 id="validation-title">Validation</h2>
        <p role="alert" className="notice notice--danger">
          {failure ?? 'the record could not be evaluated'}
        </p>
      </section>
    );
  }
  const skipKey = (kind: string, id: string, rowKey?: string | number): string =>
    `${kind}\u0000${id}\u0000${rowKey === undefined ? '' : rowKeyToken(rowKey)}`;
  const skippedKeys = new Set(
    live.skippedChecks.map((check) =>
      check.kind === 'rule'
        ? skipKey('rule', check.ruleId, check.rowKey)
        : check.kind === 'gate'
          ? skipKey('gate', check.gateId, check.itemId)
          : skipKey('screen', check.screenId),
    ),
  );
  // A report keeps the sealed UNKNOWN outcome. The readiness disposition is what keeps an
  // access-skipped result out of the painted list and out of every count, including required
  // conditions and the gate/screen results that do not use the ordinary `rule` identity.
  const reportedRules = live.report.rules.filter((rule) => {
    if (rule.kind === 'screen') return !skippedKeys.has(skipKey('screen', rule.ruleId));
    if (rule.kind === 'gate') return !skippedKeys.has(skipKey('gate', rule.ruleId));
    return !skippedKeys.has(skipKey('rule', rule.ruleId, rule.rowKey));
  });
  const failing = reportedRules.filter((rule) => rule.status !== 'PASS');
  const visibleGates = live.gates.flatMap((gate) => {
    if (skippedKeys.has(skipKey('gate', gate.gateId))) return [];
    const items = gate.items.filter(
      (item) => !skippedKeys.has(skipKey('gate', gate.gateId, item.itemId)),
    );
    return [{ ...gate, items }];
  });
  const visibleScreens = live.screens.filter(
    (screen) => !skippedKeys.has(skipKey('screen', screen.screenId)),
  );
  const checks = [
    ...reportedRules.map((rule) => rule.status),
    ...visibleGates.flatMap((gate) => gate.items.map((item) => item.status)),
    ...visibleScreens.map((screen) =>
      screen.outcome === 'SCREEN_PASS'
        ? 'PASS'
        : screen.outcome === 'SCREEN_FAIL' || screen.outcome === 'SCREEN_REFER'
          ? 'FAIL'
          : 'UNKNOWN',
    ),
  ];
  const passing = checks.filter((status) => status === 'PASS').length;
  const failingCount = checks.filter((status) => status === 'FAIL').length;
  const unanswered = checks.length - passing - failingCount;
  const checkSummary = `${String(passing)} ${
    passing === 1 ? 'check passes' : 'checks pass'
  }, ${String(failingCount)} ${failingCount === 1 ? 'fails' : 'fail'}, ${String(
    unanswered,
  )} not answered.`;
  return (
    <section aria-labelledby="validation-title" data-validation-view="">
      <h2 id="validation-title">Validation</h2>
      <p className="lede" data-check-summary="">
        {checkSummary}
      </p>
      <p className="lede" data-live-verdict={live.verdict}>
        This record is <strong>{live.verdict}</strong> as this device reads it. The server decides
        again on submit.
      </p>

      <h3>What blocks submit</h3>
      {live.blockers.length === 0 ? (
        <p>Nothing decided is blocking this record.</p>
      ) : (
        <ul className="failures" data-blockers="">
          {live.blockers.map((blocker, index) => (
            <li key={`${blocker.kind}:${index}`} data-blocker={blocker.kind}>
              {blockerTextOf(blocker, labels, translate, copy)}
            </li>
          ))}
        </ul>
      )}

      {live.undeterminedChecks.length === 0 ? null : (
        <>
          <h3>Open checks this device could not decide</h3>
          <ul className="failures" data-undetermined-list="">
            {live.undeterminedChecks.map((check, index) => (
              <li key={`${check.kind}:${index}`} data-undetermined-check={check.kind}>
                {check.kind === 'required'
                  ? copy.required(labelOfField(labels, translate, check.fieldId))
                  : check.kind === 'rule'
                    ? check.messageKey === undefined
                      ? check.ruleId
                      : translate(check.messageKey, check.params)
                    : check.kind === 'gate'
                      ? check.itemId === undefined
                        ? check.gateId
                        : `${check.gateId}.${check.itemId}`
                      : check.kind === 'unavailableOption'
                        ? copy.undeterminedOption(
                            labelOfField(labels, translate, check.fieldId),
                            check.labelKey === undefined
                              ? 'this choice'
                              : translate(check.labelKey),
                            check.cause,
                          )
                        : check.messageKey === undefined
                          ? check.screenId
                          : translate(check.messageKey)}
              </li>
            ))}
          </ul>
        </>
      )}

      {reportedRules.length === 0 && live.report.rules.length > 0 ? null : (
        <>
          <h3>Rule results</h3>
          {failing.length === 0 ? (
            <p>Every reported rule passed.</p>
          ) : (
            <ul className="failures" data-failing-rules="">
              {failing.map((rule, index) => (
                <li key={`${rule.ruleId}:${String(rule.rowKey ?? '')}:${String(index)}`}>
                  <code>{rule.ruleId}</code> <span className="chip chip--quiet">{rule.status}</span>
                  {' · '}
                  {rule.fields === undefined || rule.fields.length === 0
                    ? 'record scope'
                    : rule.fields
                        .map((field) =>
                          field.rowKey === undefined
                            ? labelOfField(labels, translate, field.fieldId)
                            : `${labelOfField(labels, translate, field.fieldId)} (row ${String(field.rowKey)})`,
                        )
                        .join(', ')}
                  {' · '}
                  {translate(rule.messageKey ?? rule.ruleId, rule.params)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {live.gates.length > 0 || live.screens.length > 0 ? (
        visibleGates.length === 0 && visibleScreens.length === 0 ? null : (
          <>
            <h3>Gates and screens</h3>
            <ul className="failures">
              {visibleGates.map((gate) => (
                <li key={gate.gateId} data-gate={gate.gateId}>
                  <code>{gate.gateId}</code>{' '}
                  <span className="chip chip--quiet">{gate.outcome}</span>
                  {gate.items.length === 0 ? null : (
                    <ul className="nested">
                      {gate.items.map((item) => (
                        <li key={item.itemId}>
                          <code>{item.itemId}</code> {item.status} ·{' '}
                          {translate(item.messageKey, item.params)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
              {visibleScreens.map((screen) => (
                <li key={screen.screenId} data-screen={screen.screenId}>
                  <code>{screen.screenId}</code>{' '}
                  <span className="chip chip--quiet">{screen.outcome}</span>
                  {screen.reasons.length === 0
                    ? null
                    : ` · ${screen.reasons.map((reason) => translate(reason.messageKey, reason.params)).join(', ')}`}
                </li>
              ))}
            </ul>
          </>
        )
      ) : (
        <>
          <h3>Gates and screens</h3>
          <p>This schema declares no gate or screen.</p>
        </>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- report */

function ReportGates({ view }: { readonly view: ReportView }): ReactElement | null {
  if (view.gates.length === 0) return null;
  return (
    <>
      <h3>Gates</h3>
      <ul className="failures" data-report-gates="">
        {view.gates.map((gate) => (
          <li key={gate.gateId}>
            <code>{gate.gateId}</code>{' '}
            <span className="chip chip--quiet">{gate.active ? 'in force' : 'inactive'}</span>
            {gate.items.length === 0 ? null : (
              <ul className="nested">
                {gate.items.map((item) => (
                  <li key={item.itemId}>
                    <code>{item.itemId}</code> {item.status} · {item.messageKey}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function ReportViewBody({
  view,
  text,
}: {
  readonly view: ReportView;
  readonly text: string;
}): ReactElement {
  return (
    <>
      <dl className="facts">
        <div>
          <dt>Verdict</dt>
          <dd>
            <strong data-report-verdict="">{view.status ?? 'unknown'}</strong>
          </dd>
        </div>
        <div>
          <dt>reportHash</dt>
          <dd>
            <code data-report-hash="">{view.reportHash ?? 'absent'}</code>
          </dd>
        </div>
        <div>
          <dt>behaviorHash</dt>
          <dd>
            <code>{view.behaviorHash ?? 'absent'}</code>
          </dd>
        </div>
        <div>
          <dt>Schema</dt>
          <dd>
            {view.schemaId ?? 'unknown'} v{String(view.schemaVersion ?? '?')}
          </dd>
        </div>
      </dl>
      <ReportGates view={view} />
      {view.diagnostics.length === 0 ? null : (
        <>
          <h3>Diagnostics</h3>
          <ul className="failures" data-report-diagnostics="">
            {view.diagnostics.map((entry, index) => (
              <li key={`${entry.code}:${String(index)}`}>
                <code>{entry.code}</code> {entry.messageKey}
                {entry.fieldId === undefined ? '' : ` · ${entry.fieldId}`}
              </li>
            ))}
          </ul>
        </>
      )}
      {view.lookups.length === 0 ? null : (
        <>
          <h3>Lookup provenance</h3>
          <ul className="failures" data-report-lookups="">
            {view.lookups.map((entry, index) => (
              <li key={`${entry.tableId}:${String(index)}`}>
                <code>{entry.tableId}</code>
                {entry.tableVersion === undefined ? '' : ` v${String(entry.tableVersion)}`}
                {' · '}
                {entry.reason === undefined
                  ? `hit ${String(entry.hit ?? false)}${
                      entry.matchedRowId === undefined ? '' : ` · ${entry.matchedRowId}`
                    }`
                  : entry.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {view.composition === undefined ? null : (
        <>
          <h3>Composition</h3>
          <pre dir="ltr">{JSON.stringify(view.composition, null, 2)}</pre>
        </>
      )}
      <details className="disclosure">
        <summary>Canonical report JSON</summary>
        <pre dir="ltr" data-report-canonical="">
          {text}
        </pre>
      </details>
    </>
  );
}

interface ChosenReport {
  readonly origin: ReportOrigin;
  readonly text: string;
  readonly recordId?: string;
}

export function ReportPanel({
  facts,
  sessionReport,
  selected,
}: {
  readonly facts: SessionFacts;
  readonly sessionReport: ShownReport | undefined;
  readonly selected: RecordDetail | undefined;
}): ReactElement {
  const form = useForm();
  // The panel only needs the report's authority and bytes; the receipt's short id and recorded
  // time are added by the submit path that owns a stored record.
  const [requested, setRequested] = useState<ChosenReport | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected === undefined) return;
    const active = document.activeElement;
    if (active === null || active === document.body) headingRef.current?.focus();
  }, [selected]);
  let offlineText: string | undefined;
  let offlineFailure: string | undefined;
  if (
    !facts.online &&
    selected === undefined &&
    requested === undefined &&
    sessionReport === undefined
  ) {
    const outcome = offlineReportOf(facts.fixture, form.getValues());
    if (outcome.kind === 'text') offlineText = outcome.text;
    else offlineFailure = outcome.detail;
  }
  const chosen: ChosenReport | undefined =
    selected !== undefined
      ? { origin: 'server', text: selected.report, recordId: selected.id }
      : requested !== undefined
        ? { origin: requested.origin, text: requested.text }
        : sessionReport !== undefined
          ? { origin: sessionReport.origin, text: sessionReport.text }
          : offlineText === undefined
            ? undefined
            : { origin: 'offline', text: offlineText };
  const request = async (): Promise<void> => {
    setBusy(true);
    setFailure(undefined);
    const outcome = await reportServed(facts.fixture.name, form.getValues(), facts.principal);
    setBusy(false);
    if (outcome.kind === 'accepted') {
      setRequested({ origin: 'server', text: outcome.report });
      return;
    }
    if (outcome.kind === 'refused') {
      setFailure(
        "The server refused the request, so nothing was saved. Check the record and submit again, or ask the server's owner to look at it.",
      );
      return;
    }
    setFailure(outcome.detail);
  };
  const view = chosen === undefined ? undefined : readReportView(chosen.text);
  return (
    <section aria-labelledby="report-view-title" data-report-view="">
      <h2 id="report-view-title" ref={headingRef} tabIndex={-1}>
        Sealed report
      </h2>
      {failure === undefined ? null : (
        <p role="alert" className="notice notice--danger">
          {failure}
        </p>
      )}
      {offlineFailure === undefined ? null : (
        <p role="alert" className="notice notice--danger">
          {offlineFailure}
        </p>
      )}
      {chosen === undefined ? (
        facts.online ? (
          <>
            <p>
              No report has been sealed for this record yet. Submit the form, or ask the server to
              seal the record as it stands.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void request();
              }}
            >
              {busy ? 'Requesting…' : "Get the server's sealed report"}
            </button>
          </>
        ) : null
      ) : (
        <>
          <p className="notice" data-report-origin={chosen.origin}>
            {chosen.origin === 'server'
              ? chosen.recordId === undefined
                ? 'Sealed by the server for the record as it stood when requested.'
                : `Sealed by the server for record ${chosen.recordId}.`
              : 'Offline evaluation — this device computed and sealed this report; no server attested it.'}
          </p>
          {view === undefined ? (
            <>
              <p role="alert" className="notice notice--danger">
                This saved report was written by a different version of the form, so this build
                cannot show its parts. The full text is below.
              </p>
              <pre dir="ltr">{chosen.text}</pre>
            </>
          ) : (
            <ReportViewBody view={view} text={chosen.text} />
          )}
        </>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- access */

/** The access view's frame: the request before its answer, a retry in flight, and the answer. */
type AccessView =
  | AccessMatrixLoad
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'retrying';
      readonly cause: AccessMatrixLoadCause;
      readonly detail: string;
    };

function accessFailureCopy(cause: AccessMatrixLoadCause, chrome: HostChrome): string {
  switch (cause) {
    case 'refused':
      return chrome.accessRefused;
    case 'unavailable':
      return chrome.accessUnavailable;
    case 'malformed':
      return chrome.accessMalformed;
    default:
      return assertNever(cause);
  }
}

function AccessBody({
  state,
  chrome,
  locale,
  onRetry,
}: {
  readonly state: AccessView;
  readonly chrome: HostChrome;
  readonly locale: LocaleAttributes;
  readonly onRetry: () => void;
}): ReactElement {
  const retrying = state.kind === 'retrying';
  const alertRef = usePendingAlertFocus(retrying);
  switch (state.kind) {
    case 'static':
      return (
        <p className="notice">
          This is a static build. The access matrix is the server&rsquo;s decision, so turn off
          &ldquo;Simulate offline&rdquo; on a served page to see it.
        </p>
      );
    case 'loading':
      return <p>Reading the server&rsquo;s decision&hellip;</p>;
    case 'failed':
    case 'retrying':
      return (
        <>
          <div
            ref={alertRef}
            role="alert"
            className="notice notice--danger"
            tabIndex={-1}
            lang={locale.lang}
            dir={locale.dir}
            aria-busy={retrying}
            data-access-failure=""
            data-failure-detail={state.detail}
          >
            <p>{accessFailureCopy(state.cause, chrome)}</p>
            <button type="button" data-access-retry="" disabled={retrying} onClick={onRetry}>
              {chrome.retry}
            </button>
          </div>
          <p role="status" className="ax-visually-hidden" data-access-pending="">
            {retrying ? chrome.retrying : ''}
          </p>
        </>
      );
    case 'loaded': {
      const matrix = state.matrix;
      return (
        <>
          <table className="matrix" data-access-matrix="">
            <caption>Fields for the {matrix.principal} principal</caption>
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Access</th>
                <th scope="col">Read</th>
                <th scope="col">Write</th>
                <th scope="col">Payload</th>
              </tr>
            </thead>
            <tbody>
              {matrix.fields.map((field) => {
                const redacted = matrix.redacted.includes(field.fieldId);
                const withheld = matrix.withheld.find((entry) => entry.fieldId === field.fieldId);
                return (
                  <tr key={field.fieldId} data-access-field={field.fieldId}>
                    <th scope="row">
                      <code>{field.fieldId}</code>
                    </th>
                    <td>{field.access}</td>
                    <td>{field.readable ? 'yes' : 'no'}</td>
                    <td>{field.writable ? 'yes' : 'no'}</td>
                    <td data-withheld-reason={withheld?.reason}>
                      {redacted
                        ? 'redacted by the server'
                        : withheld !== undefined
                          ? 'withheld by this page’s access rule'
                          : field.present
                            ? 'present'
                            : field.readable
                              ? 'no value'
                              : 'not delivered'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <h3>Raw projection</h3>
          <p>
            Exactly the payload the server sent this principal. A value it did not deliver is absent
            rather than blanked, and the two lists say which handoff produced each one: a value the
            server holds, and a value the overlay itself withholds.
          </p>
          <pre dir="ltr" data-access-projection="">
            {JSON.stringify(
              { values: matrix.values, redacted: matrix.redacted, withheld: matrix.withheld },
              null,
              2,
            )}
          </pre>
        </>
      );
    }
    default:
      return assertNever(state);
  }
}

export function AccessPanel({
  facts,
  principals,
}: {
  readonly facts: SessionFacts;
  readonly principals: readonly string[];
}): ReactElement {
  const [choice, setChoice] = useState(facts.principal);
  const [attempt, setAttempt] = useState(0);
  const contextKey = `${facts.online ? 'online' : 'offline'}|${facts.fixture.name}|${choice}`;
  const key = `${contextKey}|${String(attempt)}`;
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly contextKey: string;
    readonly state: AccessView;
  }>(() => ({
    key,
    contextKey,
    state: facts.online ? { kind: 'loading' } : { kind: 'static' },
  }));
  const chrome = chromeFor(facts.locale);
  const locale = useLocaleAttributes(facts.locale);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!facts.online) return;
    const controller = new AbortController();
    const load = async (): Promise<void> => {
      try {
        const loaded = await loadAccessMatrix(facts.fixture.name, choice, controller.signal);
        if (!controller.signal.aborted) setAnswer({ key, contextKey, state: loaded });
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        setAnswer({
          key,
          contextKey,
          state: {
            kind: 'failed',
            cause: 'unavailable',
            detail: error instanceof Error ? error.message : 'The access answer could not be read',
          },
        });
      }
    };
    void load();
    return () => {
      controller.abort();
    };
  }, [facts.online, facts.fixture.name, choice, key, contextKey]);
  const stateNow: AccessView = !facts.online
    ? { kind: 'static' }
    : answer.key === key
      ? answer.state
      : answer.contextKey === contextKey && answer.state.kind === 'failed'
        ? { kind: 'retrying', cause: answer.state.cause, detail: answer.state.detail }
        : { kind: 'loading' };
  const previousKind = useRef<AccessView['kind']>(stateNow.kind);
  useEffect(() => {
    const previous = previousKind.current;
    previousKind.current = stateNow.kind;
    if (
      (previous === 'failed' || previous === 'retrying') &&
      stateNow.kind === 'loaded' &&
      (document.activeElement === null || document.activeElement === document.body)
    ) {
      headingRef.current?.focus();
    }
  }, [stateNow.kind]);
  const choices = principals.includes(choice) ? principals : [choice, ...principals];
  return (
    <section aria-labelledby="access-title" data-access-view="">
      <h2 id="access-title" ref={headingRef} tabIndex={-1}>
        Access
      </h2>
      <p className="lede">
        The server resolves access; the device only renders the answer. A value this principal may
        not read is absent from the payload below &mdash; not hidden by the page.
      </p>
      <div className="control">
        <label htmlFor="access-principal">Principal</label>
        <select
          id="access-principal"
          value={choice}
          onChange={(event) => {
            setChoice(event.target.value);
          }}
        >
          {choices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <AccessBody
        state={stateNow}
        chrome={chrome}
        locale={locale}
        onRetry={() => {
          setAttempt((value) => value + 1);
        }}
      />
    </section>
  );
}

/* ------------------------------------------------------------------------- builder */

export function BuilderPanel({ facts }: { readonly facts: SessionFacts }): ReactElement {
  const name = facts.fixture.name;
  const { json, yaml } = useAuthoredSources(name);
  return (
    <section aria-labelledby="builder-title" data-builder-view="">
      <h2 id="builder-title">Builder</h2>
      <p className="lede">
        The form on the Form tab came from a document someone authored, compiled and pinned. The
        runtime admits the compiled bytes; it never reads the author&rsquo;s spelling.
      </p>
      <h3>Open the authoring studio</h3>
      <p>
        The Studio is the reference authoring surface over the same builder store: fields,
        structure, rules and the publish gate.
      </p>
      <p>
        <a
          className="button-link"
          data-studio-link=""
          href={`http://127.0.0.1:5175/?fixture=${encodeURIComponent(name)}`}
          target="_blank"
          rel="noreferrer"
        >
          Open Studio for this form
        </a>
      </p>
      <details className="disclosure">
        <summary>Studio command</summary>
        <p>
          Run it on the port this link names:
          <br />
          <code>pnpm --dir examples/studio run dev -- --port 5175</code>
          <br />
          <code>PORT=5175 pnpm --dir examples/studio run serve</code>
        </p>
      </details>
      <details className="disclosure">
        <summary>CLI recipe</summary>
        <ol className="steps">
          <li>
            Write the document as <code>schema.json</code> — or as <code>schema.yaml</code> with the
            comments a person needs.
          </li>
          <li>
            Check it: <code>pnpm exec axiom-cli check schema.json</code>.
          </li>
          <li>
            Compile it: <code>pnpm exec axiom-cli compile schema.json</code>. The command writes the
            artifact and the pin beside it.
          </li>
          <li>
            Add the fixture&rsquo;s files to the corpus. This page and the server both read the same{' '}
            <code>FIXTURES</code> tuple, so the card appears without an edit to either.
          </li>
        </ol>
      </details>
      <details className="disclosure" open={json !== undefined}>
        <summary>Authored schema.json</summary>
        {json === undefined ? (
          <p>This fixture&rsquo;s authored JSON is not in the corpus this build carries.</p>
        ) : (
          <pre dir="ltr" data-authored-json="">
            {json}
          </pre>
        )}
      </details>
      <details className="disclosure" open={yaml !== undefined}>
        <summary>Authored schema.yaml</summary>
        {yaml === undefined ? (
          <p>No YAML spelling is committed for this fixture.</p>
        ) : (
          <pre dir="ltr" data-authored-yaml="">
            {yaml}
          </pre>
        )}
      </details>
    </section>
  );
}

/* ------------------------------------------------------------------------- records */

/** The list's frame: the request before its answer, a retry in flight, and the answer. */
type RecordsView =
  | RecordsLoad
  | { readonly kind: 'loading' }
  | { readonly kind: 'retrying'; readonly detail: string };

/** What the records tab paints for one answer, distinct from the empty and static states. */
function RecordsBody({
  state,
  opening,
  onOpen,
  onRetry,
  failureLabel,
  retryLabel,
  retryingLabel,
  locale,
}: {
  readonly state: RecordsView;
  readonly opening: string | undefined;
  readonly onOpen: (record: RecordSummary) => void;
  readonly onRetry: () => void;
  readonly failureLabel: string;
  readonly retryLabel: string;
  readonly retryingLabel: string;
  readonly locale: LocaleAttributes;
}): ReactElement {
  const retrying = state.kind === 'retrying';
  const alertRef = usePendingAlertFocus(retrying);
  switch (state.kind) {
    case 'static':
      return (
        <p className="notice">
          Offline: this device evaluates the record but has no server on which to keep it.
        </p>
      );
    case 'loading':
      return <p>Reading this process&rsquo;s records&hellip;</p>;
    case 'failed':
    case 'retrying':
      return (
        <>
          <div
            ref={alertRef}
            role="alert"
            className="notice notice--danger"
            tabIndex={-1}
            lang={locale.lang}
            dir={locale.dir}
            aria-busy={retrying}
            data-records-failure=""
            data-failure-detail={state.detail}
          >
            <p>{failureLabel}</p>
            <button type="button" data-records-retry="" disabled={retrying} onClick={onRetry}>
              {retryLabel}
            </button>
          </div>
          <p role="status" className="ax-visually-hidden" data-records-pending="">
            {retrying ? retryingLabel : ''}
          </p>
        </>
      );
    case 'loaded':
      return state.records.length === 0 ? (
        <p data-records-empty="">No records yet. Submit a form to seal one.</p>
      ) : (
        <ul className="records" data-record-list="">
          {state.records.map((record) => {
            const openingThis = opening === record.id;
            return (
              <li key={record.id}>
                <button
                  type="button"
                  className="record"
                  data-record={record.id}
                  {...(openingThis ? { 'aria-disabled': true } : {})}
                  onClick={() => {
                    if (openingThis) return;
                    onOpen(record);
                  }}
                >
                  <span className="chip" data-record-status={record.status}>
                    {record.status}
                  </span>
                  <span className="record__fixture">{record.fixture}</span>
                  <code className="record__hash">{record.reportHash}</code>
                  <time dateTime={record.submittedAt}>{record.submittedAt}</time>
                  <span className="record__principal">{record.principal}</span>
                </button>
              </li>
            );
          })}
        </ul>
      );
    default:
      return assertNever(state);
  }
}

/** The detail read's state: nothing open, opening one record, or a failed read to retry. */
type RecordOpenState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'opening'; readonly recordId: string }
  | {
      readonly kind: 'failed';
      readonly record: RecordSummary;
      readonly cause: RecordLoadCause;
      readonly detail: string;
    }
  | {
      readonly kind: 'retrying';
      readonly record: RecordSummary;
      readonly cause: RecordLoadCause;
      readonly detail: string;
    };

function recordDetailFailureCopy(cause: RecordLoadCause, chrome: HostChrome): string {
  switch (cause) {
    case 'missing':
      return chrome.recordDetailMissing;
    case 'refused':
      return chrome.recordDetailRefused;
    case 'unavailable':
      return chrome.recordDetailUnavailable;
    case 'malformed':
      return chrome.recordDetailMalformed;
    default:
      return assertNever(cause);
  }
}

export function RecordsPanel({
  facts,
  onOpen,
}: {
  readonly facts: SessionFacts;
  readonly onOpen: (record: RecordDetail) => void;
}): ReactElement {
  const [attempt, setAttempt] = useState(0);
  const contextKey = `${facts.online ? 'online' : 'static'}|${facts.principal}`;
  const key = `${contextKey}|${String(attempt)}`;
  const [state, setState] = useState<{
    readonly key: string;
    readonly contextKey: string;
    readonly load: RecordsView;
  }>(() => ({
    key,
    contextKey,
    load: facts.online ? { kind: 'loading' } : { kind: 'static' },
  }));
  const [openState, setOpenState] = useState<RecordOpenState>({ kind: 'idle' });
  const openAttempt = useRef(0);
  const openController = useRef<AbortController | undefined>(undefined);
  const chrome = chromeFor(facts.locale);
  const locale = useLocaleAttributes(facts.locale);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!facts.online) return;
    const controller = new AbortController();
    const load = async (): Promise<void> => {
      const loaded = await loadRecords(facts.principal, controller.signal);
      if (!controller.signal.aborted) setState({ key, contextKey, load: loaded });
    };
    void load();
    return () => {
      controller.abort();
      // A detail answer belongs to the list and principal that asked for it. Leaving the panel
      // or changing that context supersedes it before it can navigate the workspace.
      openAttempt.current += 1;
      openController.current?.abort();
    };
  }, [facts.online, facts.principal, key, contextKey]);
  const stateNow: RecordsView = !facts.online
    ? { kind: 'static' }
    : state.key === key
      ? state.load
      : state.contextKey === contextKey && state.load.kind === 'failed'
        ? { kind: 'retrying', detail: state.load.detail }
        : { kind: 'loading' };
  const previousKind = useRef<RecordsView['kind']>(stateNow.kind);
  useEffect(() => {
    const previous = previousKind.current;
    previousKind.current = stateNow.kind;
    if (
      (previous === 'failed' || previous === 'retrying') &&
      stateNow.kind === 'loaded' &&
      (document.activeElement === null || document.activeElement === document.body)
    ) {
      headingRef.current?.focus();
    }
  }, [stateNow.kind]);
  const retry = (): void => {
    setOpenState({ kind: 'idle' });
    setAttempt((value) => value + 1);
  };
  const open = async (
    summary: RecordSummary,
    retryOf?: { readonly cause: RecordLoadCause; readonly detail: string },
  ): Promise<void> => {
    const attemptId = openAttempt.current + 1;
    openAttempt.current = attemptId;
    openController.current?.abort();
    const controller = new AbortController();
    openController.current = controller;
    setOpenState(
      retryOf === undefined
        ? { kind: 'opening', recordId: summary.id }
        : { kind: 'retrying', record: summary, cause: retryOf.cause, detail: retryOf.detail },
    );
    const result = await loadRecord(summary.id, facts.principal, controller.signal);
    if (attemptId !== openAttempt.current) return;
    switch (result.kind) {
      case 'loaded':
        setOpenState({ kind: 'idle' });
        onOpen(result.record);
        return;
      case 'static':
        setOpenState({ kind: 'idle' });
        return;
      case 'failed':
        setOpenState({
          kind: 'failed',
          record: summary,
          cause: result.cause,
          detail: result.detail,
        });
        return;
      default:
        return assertNever(result);
    }
  };
  const detailFailure =
    openState.kind === 'failed' || openState.kind === 'retrying' ? openState : undefined;
  const detailPending = detailFailure?.kind === 'retrying';
  const detailAlertRef = usePendingAlertFocus(detailPending);
  const openingId =
    openState.kind === 'opening'
      ? openState.recordId
      : openState.kind === 'retrying'
        ? openState.record.id
        : undefined;
  return (
    <section aria-labelledby="records-title" data-records-view="">
      <h2 id="records-title" ref={headingRef} tabIndex={-1}>
        Records
      </h2>
      <p className="lede">
        This list lives in the server process&rsquo;s memory. Restarting the server forgets every
        record; the report it returned is the only sealed copy.
      </p>
      {detailFailure === undefined ? null : (
        <>
          <div
            ref={detailAlertRef}
            role="alert"
            className="notice notice--danger"
            tabIndex={-1}
            lang={locale.lang}
            dir={locale.dir}
            aria-busy={detailPending}
            data-record-detail-failure=""
            data-failure-detail={detailFailure.detail}
          >
            <p>{recordDetailFailureCopy(detailFailure.cause, chrome)}</p>
            <button
              type="button"
              data-record-detail-retry=""
              disabled={detailPending}
              onClick={() => {
                void open(detailFailure.record, {
                  cause: detailFailure.cause,
                  detail: detailFailure.detail,
                });
              }}
            >
              {chrome.retry}
            </button>
          </div>
          <p role="status" className="ax-visually-hidden" data-record-detail-pending="">
            {detailPending ? chrome.retrying : ''}
          </p>
        </>
      )}
      <RecordsBody
        state={stateNow}
        opening={openingId}
        onOpen={(record) => {
          void open(record);
        }}
        onRetry={retry}
        failureLabel={chrome.recordsFailed}
        retryLabel={chrome.retry}
        retryingLabel={chrome.retrying}
        locale={locale}
      />
    </section>
  );
}
