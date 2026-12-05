import type { AuthoringRefusal } from '@azx-pbc/axiom-builder';
import { schemaDiagnosticRepair } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { ReactElement } from 'react';
import { useEffect, useRef } from 'react';
import { useStudioCopy } from './copy.js';
import { Chip } from './ui/Chip.js';
import { StudioJumpButton } from './studio/navigation.js';
import type { SourceProblem } from './studio/source.js';

/**
 * The refusal surfaces: one store refusal beside the control that caused it, the reasons the
 * source door refused a document, and the compiler diagnostics a build or a publish attempt
 * reported.
 *
 * A refusal is first-class here rather than a single banner: its code, the document path it names
 * and the repair the store states are the three facts an author acts on, and the panel that
 * issued the command owns the notice so the message cannot be attributed to another control.
 *
 * The sentence an author reads is this host's, keyed by the closed code the engine states and
 * rendered in the page's own language; the code, the path, the engine's cause and its repair sit
 * in the Advanced disclosure beside it. That split is the point of the surface: an administrator
 * gets an action, a developer gets the exact node, and no reader gets an English engine sentence
 * filed under a Spanish label.
 *
 * A refusal is also a place, not only a sentence. It takes focus when it appears — an author who
 * presses "Add field" with an empty label is looking at that form, and a notice 300 pixels away is
 * not an answer — and every path it names offers a jump to the field, rule or section that owns
 * the member. A path this draft cannot resolve is still shown, with the reason it cannot be
 * opened, rather than turned into a button that goes nowhere.
 */

/** One store refusal as an alert that takes focus when it appears. */
export function RefusalNotice(props: {
  readonly refusal: AuthoringRefusal | undefined;
  /** A stable hook for a test and for a host that reports the refusal elsewhere. */
  readonly name: string;
}): ReactElement | null {
  const copy = useStudioCopy();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.refusal !== undefined) ref.current?.focus();
  }, [props.refusal]);
  if (props.refusal === undefined) return null;
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="ax-refusal"
      data-refusal={props.name}
      data-refusal-code={props.refusal.code}
      data-refusal-path={props.refusal.path}
    >
      {/* The action leads, in the author's own language. The store's own sentence names the cause,
          the path and the repair in English for the developers who read its logs; that material
          sits inside the disclosure the plain-language gate skips, so an administrator reads a
          next step and a developer still finds the exact node. */}
      <p>{copy.refusal.guidance[props.refusal.code]}</p>
      <StudioJumpButton path={props.refusal.path} name={copy.workspace.jumpToRepair} />
      <details className="ax-advanced" data-developer-surface="">
        <summary>{copy.refusal.technical}</summary>
        <p className="ax-refusal__head">
          <Chip tone="danger">{props.refusal.code}</Chip>{' '}
          <span>
            {copy.refusal.path} <code>{props.refusal.path}</code>
          </span>
        </p>
        <p>
          {copy.refusal.detail}: {props.refusal.detail}
        </p>
        <p>
          {copy.refusal.repair}: {props.refusal.repair}
        </p>
      </details>
    </div>
  );
}

/** One problem the source reader stated, with the path and repair the compiler named. */
export function ProblemList(props: {
  readonly problems: readonly SourceProblem[];
  /** Focus the editor at the line one problem falls on, when the host can show one. */
  readonly onJumpToLine?: (line: number) => void;
}): ReactElement | null {
  const copy = useStudioCopy();
  const ref = useRef<HTMLDivElement>(null);
  const signature = props.problems
    .map((problem) => `${problem.code}\u0000${problem.path}\u0000${problem.detail}`)
    .join('\u0001');
  useEffect(() => {
    if (signature !== '') ref.current?.focus();
  }, [signature]);
  if (props.problems.length === 0) return null;
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="ax-refusal" data-source-problems="">
      <p>{copy.source.invalid(props.problems.length)}</p>
      <ul className="ax-diagnostic-list">
        {props.problems.map((problem) => {
          const line = problem.line;
          return (
            <li
              key={`${problem.code}:${problem.path}:${problem.detail}`}
              className="ax-diagnostic"
              data-diagnostic={problem.code}
            >
              {line === undefined ? null : (
                <p className="ax-diagnostic__head">
                  <Chip>{copy.source.line(line)}</Chip>
                </p>
              )}
              <p>
                {copy.source.problemDetail}: {problem.detail}
              </p>
              <p>
                {copy.source.problemRepair}: {problem.repair}
              </p>
              {/* The engine's code and the document path are the developer's material: they sit
                  behind the disclosure the plain-language gate skips, so an administrator reads a
                  sentence and a developer can still find the exact node. */}
              <details className="ax-advanced" data-developer-surface="">
                <summary>{copy.refusal.technical}</summary>
                <p className="ax-diagnostic__head">
                  <Chip tone="danger">{problem.code}</Chip>{' '}
                  <span>
                    {copy.source.problemPath} <code>{problem.path}</code>
                  </span>
                </p>
              </details>
              {problem.expected === undefined ? null : (
                <p>{copy.source.expected(problem.expected)}</p>
              )}
              {problem.suggestions === undefined || problem.suggestions.length === 0 ? null : (
                <p>{copy.source.suggestions(problem.suggestions.join(', '))}</p>
              )}
              <span className="ax-diagnostic__actions">
                <StudioJumpButton path={problem.path} name={copy.workspace.jumpToRepair} />
                {line === undefined || props.onJumpToLine === undefined ? null : (
                  <button
                    type="button"
                    className="ax-jump"
                    onClick={() => props.onJumpToLine?.(line)}
                  >
                    {copy.source.jumpToLine(line)}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The compiler's own diagnostics for a draft that does not build.
 *
 * The build and the publish gate both answer with `SchemaDiagnostic`s; rendering their count and
 * nothing else leaves the one question an author asks ("which field?") unanswered. Each row
 * states the action its code implies, in the page's language, and the path is a jump control
 * whenever this draft holds the node it names. The region takes focus when a new set of diagnostics
 * arrives, the same signature-focus the source problem list uses, so an author who builds or
 * publishes hears that the gate answered.
 */
export function DiagnosticList(props: {
  readonly diagnostics: readonly SchemaDiagnostic[];
  /** The accessible name of the region. */
  readonly label: string;
}): ReactElement | null {
  const copy = useStudioCopy();
  const ref = useRef<HTMLDivElement>(null);
  const signature = props.diagnostics
    .map((diagnostic) => `${diagnostic.code}\u0000${diagnostic.path}\u0000${diagnostic.detail}`)
    .join('\u0001');
  useEffect(() => {
    if (signature !== '') ref.current?.focus();
  }, [signature]);
  if (props.diagnostics.length === 0) return null;
  return (
    <div
      ref={ref}
      role="region"
      aria-label={props.label}
      aria-live="polite"
      tabIndex={-1}
      className="ax-diagnostics"
      data-diagnostics-list=""
    >
      <ul className="ax-diagnostic-list">
        {props.diagnostics.map((diagnostic) => (
          <li
            key={`${diagnostic.code}:${diagnostic.path}:${diagnostic.detail}`}
            className="ax-diagnostic"
            data-diagnostic={diagnostic.code}
          >
            {/* The action, in the author's own language and keyed by the compiler's own code. The
                details and the spellings it suggests are the engine's material: a field id or a
                type name is not a sentence an administrator can act on, so both sit behind the
                disclosure a developer opens. */}
            <p>{copy.diagnostics.guidance[diagnostic.code]}</p>
            <details className="ax-advanced" data-developer-surface="">
              <summary>{copy.refusal.technical}</summary>
              <p className="ax-diagnostic__head">
                <Chip tone="danger">{diagnostic.code}</Chip>{' '}
                <span>
                  {copy.source.problemPath} <code>{diagnostic.path}</code>
                </span>
              </p>
              <p>
                {copy.source.problemDetail}: {diagnostic.detail}
              </p>
              <p>
                {copy.source.problemRepair}: {schemaDiagnosticRepair(diagnostic.code).repair}
              </p>
              {diagnostic.expected === undefined ? null : (
                <p>{copy.source.expected(diagnostic.expected)}</p>
              )}
              {diagnostic.suggestions === undefined ||
              diagnostic.suggestions.length === 0 ? null : (
                <p>{copy.source.suggestions(diagnostic.suggestions.join(', '))}</p>
              )}
            </details>
            <span className="ax-diagnostic__actions">
              <StudioJumpButton path={diagnostic.path} name={copy.workspace.jumpToRepair} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
