import { assertNever, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * Reading two things the app did not author: a compiled expression and a sealed report.
 *
 * Both arrive as data, so both are narrowed here rather than printed as if their shape were a
 * type. An expression is compiled (the AST is the source of truth when the authored text is not
 * shipped); a report crosses the API as canonical JSON. Nothing in this module accepts a value
 * it cannot name, and a malformed document yields `undefined` for the caller to state.
 */

/** A readable prefix spelling of one compiled expression, for the Rules view. */
export function expressionText(expr: ExprNode): string {
  switch (expr.kind) {
    case 'literal':
      return expr.value === null ? 'null' : JSON.stringify(expr.value);
    case 'path':
      return expr.path;
    case 'list':
      return `[${expr.items.map(expressionText).join(', ')}]`;
    case 'and':
      return `(${expr.args.map(expressionText).join(' and ')})`;
    case 'or':
      return `(${expr.args.map(expressionText).join(' or ')})`;
    case 'not':
      return `not(${expressionText(expr.args[0])})`;
    case 'compare':
      return `(${expressionText(expr.args[0])} ${expr.op} ${expressionText(expr.args[1])})`;
    case 'if':
      return `if(${expr.args.map(expressionText).join(', ')})`;
    case 'coalesce':
      return `coalesce(${expr.args.map(expressionText).join(', ')})`;
    case 'call':
      return `${expr.op}(${expr.args.map(expressionText).join(', ')})`;
    case 'comprehension': {
      const head = `${expr.binder.name} in ${expressionText(expr.source)}`;
      if (expr.valueExpr === undefined && expr.predicate === undefined) return `[${head}]`;
      const value = expr.valueExpr === undefined ? '' : ` | ${expressionText(expr.valueExpr)}`;
      const predicate =
        expr.predicate === undefined ? '' : ` where ${expressionText(expr.predicate)}`;
      return `[${head}${value}${predicate}]`;
    }
    default:
      return assertNever(expr);
  }
}

/** One rule result, as the report states it. */
export interface ReportRule {
  readonly ruleId: string;
  readonly kind: string;
  readonly scope: string;
  readonly status: string;
  readonly severity?: string;
  readonly messageKey?: string;
  readonly fields: readonly string[];
}

/** One gate item result. */
export interface ReportGateItem {
  readonly itemId: string;
  readonly status: string;
  readonly messageKey: string;
}

/** One declared gate and the items it folded. */
export interface ReportGate {
  readonly gateId: string;
  readonly active: boolean;
  readonly items: readonly ReportGateItem[];
}

/** One diagnostic the evaluation recorded. */
export interface ReportDiagnostic {
  readonly code: string;
  readonly messageKey: string;
  readonly severity?: string;
  readonly fieldId?: string;
}

/** One table the evaluation resolved against, or the table it could not resolve. */
export interface ReportLookup {
  readonly tableId: string;
  readonly tableVersion?: number;
  readonly hit?: boolean;
  readonly matchedRowId?: string;
  readonly reason?: string;
}

/** The sealed report, read into the facts the Report view shows. */
export interface ReportView {
  readonly schemaId?: string;
  readonly schemaVersion?: number;
  readonly status?: string;
  readonly reportHash?: string;
  readonly behaviorHash?: string;
  readonly accessVersion?: number;
  readonly rules: readonly ReportRule[];
  readonly gates: readonly ReportGate[];
  readonly diagnostics: readonly ReportDiagnostic[];
  readonly lookups: readonly ReportLookup[];
  readonly composition?: unknown;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function recordsOf(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

function fieldNamesOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const fieldId = textOf(entry['fieldId']);
    if (fieldId === undefined) return [];
    const rowKey = entry['rowKey'];
    if (typeof rowKey === 'string' || typeof rowKey === 'number') {
      return [`${fieldId}@${String(rowKey)}`];
    }
    return [fieldId];
  });
}

function ruleOf(value: Readonly<Record<string, unknown>>): ReportRule | undefined {
  const ruleId = textOf(value['ruleId']);
  const kind = textOf(value['kind']);
  const scope = textOf(value['scope']);
  const status = textOf(value['status']);
  if (ruleId === undefined || kind === undefined || scope === undefined || status === undefined) {
    return undefined;
  }
  const severity = textOf(value['severity']);
  const messageKey = textOf(value['messageKey']);
  return {
    ruleId,
    kind,
    scope,
    status,
    ...(severity === undefined ? {} : { severity }),
    ...(messageKey === undefined ? {} : { messageKey }),
    fields: fieldNamesOf(value['fields']),
  };
}

function gateOf(gateId: string, value: Readonly<Record<string, unknown>>): ReportGate {
  const items = recordsOf(value['items']).flatMap((item) => {
    const itemId = textOf(item['itemId']);
    const status = textOf(item['status']);
    const messageKey = textOf(item['messageKey']) ?? itemId ?? '';
    if (itemId === undefined || status === undefined) return [];
    return [{ itemId, status, messageKey }];
  });
  return { gateId, active: value['active'] !== false, items };
}

/**
 * The report text, read into the facts the view shows, or `undefined` when it is not a report.
 *
 * The text is the server's canonical spelling or this device's sealed evaluation; either way it
 * is untrusted input at this boundary. A missing member is absent from the view rather than
 * guessed, so a truncated report shows what it contains and no more.
 */
export function readReportView(text: string): ReportView | undefined {
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  if (textOf(parsed['status']) === undefined || textOf(parsed['reportHash']) === undefined) {
    return undefined;
  }
  const gates = isRecord(parsed['gates'])
    ? Object.entries(parsed['gates']).flatMap(([gateId, gate]) =>
        isRecord(gate) ? [gateOf(gateId, gate)] : [],
      )
    : [];
  const diagnostics = recordsOf(parsed['diagnostics']).flatMap((entry) => {
    const code = textOf(entry['code']);
    const messageKey = textOf(entry['messageKey']);
    if (code === undefined || messageKey === undefined) return [];
    const severity = textOf(entry['severity']);
    const fieldId = textOf(entry['fieldId']);
    return [
      {
        code,
        messageKey,
        ...(severity === undefined ? {} : { severity }),
        ...(fieldId === undefined ? {} : { fieldId }),
      },
    ];
  });
  const lookups = recordsOf(parsed['lookups']).flatMap((entry) => {
    const tableId = textOf(entry['tableId']);
    if (tableId === undefined) return [];
    const tableVersion = numberOf(entry['tableVersion']);
    const matched = entry['matchedRowId'];
    const matchedRowId =
      typeof matched === 'string'
        ? matched
        : Array.isArray(matched)
          ? matched.filter((value): value is string => typeof value === 'string').join(', ')
          : undefined;
    const reason = textOf(entry['reason']);
    return [
      {
        tableId,
        ...(tableVersion === undefined ? {} : { tableVersion }),
        ...(typeof entry['hit'] === 'boolean' ? { hit: entry['hit'] } : {}),
        ...(matchedRowId === undefined || matchedRowId === '' ? {} : { matchedRowId }),
        ...(reason === undefined ? {} : { reason }),
      },
    ];
  });
  const composition = parsed['composition'];
  const schemaId = textOf(parsed['schemaId']);
  const schemaVersion = numberOf(parsed['schemaVersion']);
  const status = textOf(parsed['status']);
  const reportHash = textOf(parsed['reportHash']);
  const behaviorHash = textOf(parsed['behaviorHash']);
  const accessVersion = numberOf(parsed['accessVersion']);
  return {
    ...(schemaId === undefined ? {} : { schemaId }),
    ...(schemaVersion === undefined ? {} : { schemaVersion }),
    ...(status === undefined ? {} : { status }),
    ...(reportHash === undefined ? {} : { reportHash }),
    ...(behaviorHash === undefined ? {} : { behaviorHash }),
    ...(accessVersion === undefined ? {} : { accessVersion }),
    rules: recordsOf(parsed['rules']).flatMap((entry) => {
      const rule = ruleOf(entry);
      return rule === undefined ? [] : [rule];
    }),
    gates,
    diagnostics,
    lookups,
    ...(composition === undefined ? {} : { composition }),
  };
}
