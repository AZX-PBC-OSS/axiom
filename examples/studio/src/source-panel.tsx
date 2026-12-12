import { partitionDiagnostics } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudioCopy } from './copy.js';
import type { StudioCopy } from './copy.js';
import { ProblemList } from './refusal-view.js';
import { SourceEditor } from './source-editor.js';
import type { SourceEditorHandle } from './source-editor.js';
import type { DraftSession } from './studio/session.js';
import { copyText } from './studio/clipboard.js';
import { applySource, readSource, sourceText } from './studio/source.js';
import type { SourceFormat, SourceProblem } from './studio/source.js';
import { saveSourceFile, sourceDataHref, sourceFileName } from './studio/source-transfer.js';
import { Button } from './ui/Button.js';
import { Field } from './ui/Field.js';

/**
 * The source editor: the whole draft written as JSON or as YAML, beside the visual panels.
 *
 * Nothing is read while the author types. `Apply` is the one action: the text crosses the
 * compiler's front door and the builder's reader, and only a document both admit becomes the
 * draft, in one history boundary, so one undo returns to the draft the author had. A refusal
 * leaves the draft byte for byte as it was and states every reason, at the path the compiler
 * named, at the line it was read on.
 *
 * The format control drives the text, not only the parser: switching it re-spells what is in the
 * editor, and a successful apply leaves the draft in the spelling being read rather than snapping
 * back to the canonical bytes that identity uses. Format, copy and download act on the text in the
 * editor, so an author can tidy, hand over or save exactly what they are looking at.
 *
 * A draft that does not build is not a refusal. The strict build's verdict is stated beside the
 * text, because the panel would otherwise report a paste as wholly successful while the preview
 * and the publish gate refused it.
 */

/** The last thing the panel did, as the one sentence its status states. */
type SourceAction =
  | { readonly kind: 'none' }
  | { readonly kind: 'applied' }
  | { readonly kind: 'copied' }
  | { readonly kind: 'copyRefused' }
  | { readonly kind: 'downloaded'; readonly fileName: string }
  | { readonly kind: 'refused'; readonly problems: readonly SourceProblem[] };

/** The status paragraph's hook and, when the alert is not already speaking, its sentence. */
interface SourceStatus {
  readonly state:
    | 'idle'
    | 'edited'
    | 'applied'
    | 'refused'
    | 'copied'
    | 'copyRefused'
    | 'downloaded';
  /** `undefined` where another region owns the announcement: the refusal alert. */
  readonly message: string | undefined;
}

function statusOf(action: SourceAction, dirty: boolean, copy: StudioCopy): SourceStatus {
  switch (action.kind) {
    case 'refused':
      return { state: 'refused', message: undefined };
    case 'applied':
      return dirty
        ? { state: 'edited', message: copy.source.edited }
        : { state: 'applied', message: copy.source.applied };
    case 'copied':
      return { state: 'copied', message: copy.source.copied };
    case 'copyRefused':
      return { state: 'copyRefused', message: copy.source.copyRefused };
    case 'downloaded':
      return { state: 'downloaded', message: copy.source.downloaded(action.fileName) };
    case 'none':
      return dirty
        ? { state: 'edited', message: copy.source.edited }
        : { state: 'idle', message: copy.source.idle };
    default:
      return assertNever(action);
  }
}

export function SourcePanel(props: {
  readonly session: DraftSession;
  readonly document: AuthoringDocument;
  /** The strict build of this draft, whose verdict the panel states beside the text. */
  readonly build: CompileResult;
}): ReactElement {
  const copy = useStudioCopy();
  const [format, setFormat] = useState<SourceFormat>('json');
  const [action, setAction] = useState<SourceAction>({ kind: 'none' });
  const actionRevision = useRef(0);
  // Every action advances the revision, so a clipboard promise that settles later cannot clear a
  // fresh refusal or misstate a later edit: only the newest revision may speak.
  const beginAction = (): number => {
    actionRevision.current += 1;
    return actionRevision.current;
  };
  const updateAction = (next: SourceAction | ((previous: SourceAction) => SourceAction)): void => {
    beginAction();
    setAction(next);
  };
  const editor = useRef<SourceEditorHandle>(null);
  // The clean text is the draft as the active format spells it, so dirtiness is a comparison
  // rather than a second flag that could disagree with the buffer. One serialization answers
  // both the comparison and the buffer it writes: an edit costs one, not three.
  const clean = useMemo(() => sourceText(props.document, format), [props.document, format]);
  // The draft, format and clean text the buffer was last synchronised to. A visual edit elsewhere
  // is followed only while the buffer still holds the text that edit replaced; text of the
  // author's own is never overwritten.
  const synced = useRef({ document: props.document, format, clean });
  const [text, setText] = useState(clean);
  const dirty = text !== clean;
  const status = statusOf(action, dirty, copy);
  // A build refusal states two kinds of finding: a declaration the compiler cannot accept, and a
  // sentence a declared language has no text for. The second is translation work with its own
  // panel, so only the first is reported beside the text; counting both would tell an author who
  // added a language that their document is broken.
  const buildProblems = useMemo(
    () => (props.build.ok ? [] : partitionDiagnostics(props.build.diagnostics).structural),
    [props.build],
  );

  useEffect(() => {
    const previous = synced.current;
    synced.current = { document: props.document, format, clean };
    if (previous.document === props.document) return;
    // What the buffer held before this render: the previous draft's clean text, re-spelled when
    // the format moved under it. The author's own text stays whenever it differs, because an
    // edit elsewhere belongs to the panels and a buffer that no longer matches the draft it was
    // synchronised to is work in progress.
    const replaced =
      previous.format === format ? previous.clean : sourceText(previous.document, format);
    if (text !== replaced) return;
    editor.current?.setText(clean);
    setText(clean);
    actionRevision.current += 1;
    setAction({ kind: 'none' });
  }, [props.document, format, clean, text]);

  const write = (next: string): void => {
    editor.current?.setText(next);
    setText(next);
  };

  // The buffer the author can see, read at the moment an action runs. The editor is authoritative
  // because a paste and a click can arrive in one task, before React has rendered the paste.
  const currentText = (): string => editor.current?.text() ?? text;

  const apply = (): void => {
    const result = applySource(props.session, currentText(), format);
    if (!result.ok) {
      updateAction({ kind: 'refused', problems: result.problems });
      return;
    }
    write(sourceText(props.session.getState().document, format));
    updateAction({ kind: 'applied' });
  };

  const reformat = (): void => {
    const read = readSource(currentText(), format);
    if (!read.ok) {
      updateAction({ kind: 'refused', problems: read.problems });
      return;
    }
    write(sourceText(read.document, format));
    // Re-spelling what was already applied leaves the draft applied; anything else is now the
    // author's unapplied text, which the dirty comparison states.
    updateAction((previous) => (previous.kind === 'applied' ? previous : { kind: 'none' }));
  };

  const changeFormat = (next: SourceFormat): void => {
    const source = currentText();
    setFormat(next);
    // A spelling the current format cannot read is not converted: the switch only chooses how
    // the next read looks at it, and the author's bytes stay as they wrote them.
    const read = readSource(source, format);
    if (read.ok) write(sourceText(read.document, next));
    updateAction((previous) => (previous.kind === 'applied' ? previous : { kind: 'none' }));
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
                changeFormat(event.currentTarget.value === 'yaml' ? 'yaml' : 'json')
              }
            >
              <option value="json">{copy.source.json}</option>
              <option value="yaml">{copy.source.yaml}</option>
            </select>
          )}
        </Field>
        <Button
          onClick={() => {
            write(clean);
            updateAction({ kind: 'none' });
          }}
        >
          {copy.source.reload}
        </Button>
        <Button onClick={reformat}>{copy.source.formatText}</Button>
        <Button
          onClick={() => {
            const revision = beginAction();
            void copyText(currentText()).then((copied) => {
              if (actionRevision.current === revision) {
                setAction({ kind: copied ? 'copied' : 'copyRefused' });
              }
            });
          }}
        >
          {copy.source.copy}
        </Button>
        <Button
          onClick={() => {
            // The file is built when it is asked for: a data URL of the whole document on every
            // keystroke is bytes nobody reads.
            const fileName = sourceFileName(props.document.schemaId, format);
            saveSourceFile(fileName, sourceDataHref(currentText(), format));
            updateAction({ kind: 'downloaded', fileName });
          }}
        >
          {copy.source.download}
        </Button>
        <Button variant="primary" onClick={apply}>
          {copy.source.apply}
        </Button>
      </div>
      <Field id="source-text" label={copy.source.text}>
        {(control) => (
          <SourceEditor
            ref={editor}
            id={control.id}
            labelledBy={control['aria-labelledby']}
            describedBy={control['aria-describedby']}
            invalid={control['aria-invalid']}
            format={format}
            initialText={text}
            chrome={copy.source.chrome}
            onChange={(next) => {
              setText(next);
              updateAction({ kind: 'none' });
            }}
          />
        )}
      </Field>
      {buildProblems.length === 0 ? null : (
        <p className="ax-muted" data-source-build-problems={String(buildProblems.length)}>
          {copy.source.notBuilding(buildProblems.length)}
        </p>
      )}
      <p role="status" aria-live="polite" data-source-status={status.state}>
        {status.message}
      </p>
      <ProblemList
        problems={action.kind === 'refused' ? action.problems : []}
        onJumpToLine={(line) => editor.current?.jumpToLine(line)}
      />
    </div>
  );
}
