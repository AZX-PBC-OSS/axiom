import type { DiagnosticCode } from './types.js';

/**
 * One refusal from the untrusted boundary, stated as data.
 *
 * A host that receives a request body must branch on the answer rather than catch a throw, so
 * an `AxiomError` is turned into the three facts it carries: the runtime's diagnostic code, the
 * path the refusal happened at, and the plain-language detail without the path the message
 * already appends. `path` is `$` for the request document itself and `$.values.<fieldId>` for a
 * member the wire cannot carry.
 */
export interface BoundaryRefusal {
  readonly code: DiagnosticCode;
  readonly path: string;
  readonly detail: string;
}

/**
 * A refusal from the runtime that carries a diagnostic code and the path it
 * happened at, so a caller can turn it into a diagnostic without the cause being
 * discarded. `evaluate` catches these; nothing else swallows them.
 */
export class AxiomError extends Error {
  readonly code: DiagnosticCode;
  readonly path: string;
  /**
   * The value-free cause of the refusal, without the ` at <path>` suffix `message` carries.
   *
   * A report may relay this sentence (`ENGINE_ERROR` with a cause an operator can act on), so it
   * follows the same convention a wire refusal's `detail` does: it states the cause and never
   * quotes the submitted value. A throw site whose message echoes an authored value — the
   * authoring decimal reader, for example — passes the value-free form here.
   */
  readonly detail: string;

  constructor(code: DiagnosticCode, message: string, path = '', detail?: string) {
    super(path === '' ? message : `${message} at ${path}`);
    this.name = 'AxiomError';
    this.code = code;
    this.path = path;
    this.detail = detail ?? message;
  }
}

/**
 * A host supplied a value that contradicts the declared domain of the slot it is read into.
 *
 * This is a host bug, not a form error: the value never became a value of the declared domain,
 * so the rule that read it cannot decide and stays `UNKNOWN`. The diagnostic carries the
 * operand path, the declared domain, the received domain and `origin: 'host'`, so a host can
 * branch on `LATE_BOUND_TYPE_MISMATCH` and log it rather than asking the respondent to repair
 * a form they cannot see.
 */
export class LateBoundTypeMismatch extends AxiomError {
  readonly declaredDomain: string;
  readonly receivedDomain: string;
  readonly origin = 'host' as const;

  constructor(
    path: string,
    declaredDomain: string,
    receivedDomain: string,
    detail = `the host supplied a ${receivedDomain} where the declaration states ${declaredDomain}`,
  ) {
    super('LATE_BOUND_TYPE_MISMATCH', detail, path, detail);
    this.name = 'LateBoundTypeMismatch';
    this.declaredDomain = declaredDomain;
    this.receivedDomain = receivedDomain;
  }
}

/**
 * A JSON document that is not a well-formed restricted-JSON input. Raised at
 * ingestion, before validation or hashing, so a duplicate member name can never
 * reach a validator that would silently keep the last one.
 */
export type JsonIngestReason =
  | 'syntax'
  | 'trailing_content'
  | 'nesting'
  | 'integer'
  | 'negative_zero'
  | 'unsafe_integer'
  | 'unterminated_string'
  | 'unpaired_surrogate'
  | 'control_character'
  | 'unicode_escape'
  | 'invalid_escape'
  | 'duplicate_member';

export class JsonIngestError extends Error {
  readonly offset: number;
  readonly path: string;
  readonly reason: JsonIngestReason;
  /** The cause of the ingestion refusal without the ` at <path>` or ` at offset <n>` suffix. */
  readonly detail: string;

  constructor(message: string, offset: number, path = '', reason: JsonIngestReason = 'syntax') {
    super(path === '' ? `${message} at offset ${offset}` : `${message} at ${path}`);
    this.name = 'JsonIngestError';
    this.offset = offset;
    this.path = path;
    this.reason = reason;
    this.detail = message;
  }
}

/**
 * Proves a union is exhausted. A new variant reaching this function is a type error at
 * the call site, so a switch over a closed union cannot silently fall through — the
 * failure mode that would otherwise drop a message node or fold an outcome as `PASS`.
 *
 * The refusal names the variant tag or the value type, never the value: the file's own
 * rule above keeps a submitted value out of a refusal, and a defect report is no
 * exception.
 */
export function assertNever(value: never): never {
  throw new AxiomError(
    'ENGINE_ERROR',
    `internal error: the engine reached a case it cannot handle for ${variantTag(value)}; report the artifact and the rule that produced it`,
  );
}

/** The tag an unreachable variant carries, or its type when it carries none. */
function variantTag(value: unknown): string {
  if (typeof value === 'object' && value !== null) {
    const kind: unknown = Reflect.get(value, 'kind');
    if (typeof kind === 'string') {
      return `kind ${kind}`;
    }
    return 'an untagged object';
  }
  return `type ${typeof value}`;
}
