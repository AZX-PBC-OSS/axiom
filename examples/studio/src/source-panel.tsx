import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useStudioCopy } from './copy.js';
import { Button } from './ui/Button.js';
import { Field } from './ui/Field.js';
import { ProblemList } from './refusal-view.js';
import type { DraftSession } from './studio/session.js';
import { applySource, draftSource, lineOfOffset } from './studio/source.js';
import type { SourceFormat, SourceProblem } from './studio/source.js';

/**
 * The source editor: the whole draft written as JSON or as YAML, beside the visual panels.
 *
 * Nothing is read while the author types. `Apply` is the one action: the text crosses the
 * compiler's front door and the builder's reader, and only a document both admit becomes the
 * draft — in one history boundary, so one undo returns to the draft the author had. A refusal
 * leaves the draft byte for byte as it was and states every reason, at the path the compiler
 * named, with the repair it implies.
 *
 * The editor is a first-class authoring surface rather than a text box: line numbers make a
 * compiler offset legible, and a diagnostic that carries one can put the caret on the line it
 * names. The diagnostics are the same `ProblemList` every other refusal uses, so an author reads
 * one vocabulary whichever door they came through.
 */
export function SourcePanel(props: {
  readonly session: DraftSession;
  readonly document: AuthoringDocument;
}): ReactElement {
  const copy = useStudioCopy();
  const [format, setFormat] = useState<SourceFormat>('json');
  const [text, setText] = useState(() => draftSource(props.document));
  const [problems, setProblems] = useState<readonly SourceProblem[]>([]);
  const [applied, setApplied] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const previous = useRef(props.document);
  useEffect(() => {
    // A visual edit elsewhere changes the draft. The editor follows it unless the author has
    // typed text of their own, which is recognised as text that no longer matches the draft it
    // opened. A source editor that silently kept the old bytes would show a document the page is
    // not editing.
    if (previous.current === props.document) return;
    const opened = draftSource(previous.current);
    if (text === opened) setText(draftSource(props.document));
    previous.current = props.document;
  }, [props.document, text]);
  const lineCount = Math.max(1, text.split('\n').length);
  const shown = problems.map((problem) => {
    const line = lineOfOffset(text, problem.offset);
    return line === undefined ? problem : { ...problem, line };
  });
  const jumpToLine = (line: number): void => {
    const area = textarea.current;
    if (area === null) return;
    const lines = text.split('\n');
    let start = 0;
    for (let index = 0; index < line - 1; index += 1) {
      start += (lines[index]?.length ?? 0) + 1;
    }
    const end = start + (lines[line - 1]?.length ?? 0);
    area.focus();
    area.setSelectionRange(start, end);
    const lineHeight = Number.parseFloat(globalThis.getComputedStyle(area).lineHeight);
    if (Number.isFinite(lineHeight)) {
      area.scrollTop = Math.max(0, (line - 1) * lineHeight - area.clientHeight / 3);
    }
  };
  return (
    <div className="ax-source">
      <p className="ax-muted">{copy.source.intro}</p>
      <div className="ax-toolbar">
        <Field id="source-format" label={copy.source.format}>
          {(control) => (
            <select
              {...control}
              value={format}
              onChange={(event) =>
                setFormat(event.currentTarget.value === 'yaml' ? 'yaml' : 'json')
              }
            >
              <option value="json">{copy.source.json}</option>
              <option value="yaml">{copy.source.yaml}</option>
            </select>
          )}
        </Field>
        <button
          type="button"
          onClick={() => {
            setText(draftSource(props.document));
            setProblems([]);
            setApplied(false);
          }}
        >
          {copy.source.reload}
        </button>{' '}
        <Button
          variant="primary"
          onClick={() => {
            // Read the control, not the last render's state. A paste and a click can arrive in
            // one task in a browser; the textarea is the value the author can see, and applying
            // the older render would silently discard the paste.
            const sourceText = textarea.current?.value ?? text;
            const result = applySource(props.session, sourceText, format);
            // After a successful apply the editor holds the document's canonical text, not the
            // spelling that was pasted: the next edit elsewhere must be recognised as a change to
            // follow rather than mistaken for text the author is still writing.
            setText(result.ok ? draftSource(props.session.getState().document) : sourceText);
            setProblems(result.ok ? [] : result.problems);
            setApplied(result.ok);
          }}
        >
          {copy.source.apply}
        </Button>
      </div>
      <Field id="source-text" label={copy.source.text}>
        {(control) => (
          <div className="ax-code-editor">
            <pre ref={gutter} className="ax-code-gutter" aria-hidden="true">
              {Array.from({ length: lineCount }, (_unused, index) => String(index + 1)).join('\n')}
            </pre>
            <textarea
              {...control}
              ref={textarea}
              className="ax-code-input"
              rows={14}
              wrap="off"
              spellCheck={false}
              value={text}
              onScroll={(event) => {
                if (gutter.current !== null)
                  gutter.current.scrollTop = event.currentTarget.scrollTop;
              }}
              onChange={(event) => setText(event.currentTarget.value)}
            />
          </div>
        )}
      </Field>
      <p
        role="status"
        aria-live="polite"
        data-source-status={applied ? 'applied' : problems.length === 0 ? 'idle' : 'refused'}
      >
        {applied
          ? copy.source.applied
          : problems.length === 0
            ? copy.source.idle
            : copy.source.invalid(problems.length)}
      </p>
      <ProblemList problems={shown} onJumpToLine={jumpToLine} />
    </div>
  );
}
