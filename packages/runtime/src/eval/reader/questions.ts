import type { CompiledField, FieldRef } from '../../model/types.js';
import { isUndetermined } from '../../model/types.js';
import type { AccessWindow } from '../access/window.js';
import type { Evaluated, Presence } from '../expr/value.js';
import type { DeclaredPath } from '../reader-paths.js';
import type { FieldVisibility, RecordIndex, Resolved } from './declarations.js';

/** The reader state presence, access and relevance questions need. */
export interface PathQuestions {
  readonly index: RecordIndex;
  readonly access: AccessWindow;
  readonly visibility: FieldVisibility;
  isContextPath(path: string): boolean;
  resolveCached(path: string): Resolved;
  noteWithheld(path: string): void;
  noteReadDenials(path: string): void;
  noteRedactedInput(): void;
  rawPresence(path: string): Presence;
  read(path: string): Evaluated;
  walked(path: string): DeclaredPath | undefined;
  isReadable(ref: FieldRef): boolean;
  recordDenied(fieldId: string): void;
  denyUnreadableMember(field: CompiledField): string | undefined;
  markConsidered(fieldId: string): void;
  noteWithheldField(fieldId: string): void;
}

/** Presence metadata for one path, answered without delivering the value as a value. */
export function presenceOf(questions: PathQuestions, path: string): Presence {
  const resolved = questions.resolveCached(path);
  questions.noteWithheld(path);
  switch (resolved.kind) {
    case 'absent':
      return 'absent';
    case 'unreadable':
      // presence is metadata, not the value. A masked, hidden or stored
      // `write_only` field this device may not read is still present when the record holds
      // it, and answering `absent` would let a rule conclude "nothing was recorded" from an
      // access decision. The value itself is never read here — but the question still
      // observed the refusal, so a gate item that only asks presence is answered by the
      // same policy a value read is.
      questions.noteReadDenials(path);
      return questions.rawPresence(path);
    case 'redacted':
      questions.noteRedactedInput();
      return 'redacted';
    case 'value': {
      // Presence is answered from the same validated read a value path gets, so a
      // stored value outside its declaration cannot be reported as present.
      const evaluated = questions.read(path);
      if (evaluated.kind === 'absent') return 'absent';
      if (isUndetermined(evaluated.value)) return 'undetermined';
      return evaluated.value === null ? 'null' : 'present';
    }
  }
}

/** Whether this device may read a path, including every container it crosses. */
export function canReadPath(questions: PathQuestions, path: string): boolean {
  // A binder path names an element this reader already delivered, and a context root is
  // never withheld by the record's access overlay.
  if (path.startsWith('$') || questions.isContextPath(path)) return true;
  const walked = questions.walked(path);
  // Only a declared field is a reference the overlay answers. A path no declaration reaches
  // is not this reader's to refuse — the value read reports it undeclared — and asking the
  // raw segments would let a field whose identifier spells an intrinsic member (`currency`)
  // decide whether an unrelated value may be read.
  if (walked === undefined) return true;
  if (walked.declared.some((fieldId) => !questions.isReadable({ fieldId }))) return false;
  // A record or array read carries every member it holds, so a member this device may not
  // read makes the container unreadable, exactly as the value read does.
  return questions.denyUnreadableMember(walked.field) === undefined;
}

/**
 * `is_relevant`: relevance is metadata, so it is false for a declared field the overlay
 * masks or hides and for a field a `visible` rule decided `FAIL`. The value is never read.
 *
 * The question is asked about the declarations the path reaches, never about its raw
 * segments: `f_fee.currency` reads the money value's member, and a record field that happens
 * to be named `currency` is a different declaration with no say in the answer.
 */
export function isRelevantPath(questions: PathQuestions, path: string): boolean {
  if (path.startsWith('$') || questions.isContextPath(path)) return true;
  const walked = questions.walked(path);
  if (walked === undefined) return true;
  for (const fieldId of walked.declared) {
    questions.markConsidered(fieldId);
    questions.noteWithheldField(fieldId);
    const access = questions.access.accessFor({ fieldId });
    if (access === 'masked' || access === 'hidden') return false;
    // A container a rule hides from view hides what it holds, so every declared field the
    // path crosses is asked rather than only the one it lands on.
    if (!questions.visibility(fieldId)) return false;
  }
  return true;
}
