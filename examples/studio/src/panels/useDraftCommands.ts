import type { AuthoringCommand, AuthoringDocument, DispatchOutcome } from '@azx-pbc/axiom-builder';
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';
import { useMemo, useRef, useState } from 'react';
import { studioCopy, useStudioCopy } from '../copy.js';
import type { CommandOutcome } from '../studio/authoring.js';
import { commandsForInspectorChange } from '../studio/inspector-commands.js';
import {
  inspectorCopiedRecords,
  machineTextEvidence,
  machineTextKey,
} from '../studio/machine-text.js';
import type { MachineTextEvidence, MachineTextRecord } from '../studio/machine-text.js';
import type { DraftSession } from '../studio/session.js';
import { translationWork } from '../studio/translation-work.js';
import type { TranslationWork } from '../studio/translation-work.js';

/**
 * The rows the host's approval record waives.
 *
 * A publish waiver is the host's decision, not the authoring surface's: the studio states which
 * copied rows are still a gap and the count the host accepted, and it records no approver. This
 * demo is handed no host record, so every live copied row stays a gap.
 */
const NO_HOST_WAIVERS: ReadonlySet<string> = new Set();

export interface AnnouncementMessage {
  readonly text: string;
  readonly id: number;
}

export interface DraftCommandsInput {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly actor: string;
  readonly session: DraftSession;
  readonly initialMachineRecords: readonly MachineTextRecord[];
}

export interface DraftCommandsState {
  readonly announcement: AnnouncementMessage | undefined;
  readonly inspectorNote: string | undefined;
  readonly setInspectorNote: (note: string | undefined) => void;
  readonly machineLedger: readonly MachineTextRecord[];
  readonly machineText: MachineTextEvidence;
  readonly translation: TranslationWork;
  readonly announce: (text: string) => void;
  readonly announceAction: (text: string) => void;
  readonly clearAnnouncement: () => void;
  readonly apply: (outcome: DispatchOutcome, announcementText?: string) => CommandOutcome;
  readonly applyPalette: (command: AuthoringCommand, announcementText?: string) => CommandOutcome;
  readonly applyInspectorChange: (change: InspectorChange) => void;
  readonly rememberMachine: (records: readonly MachineTextRecord[]) => void;
  readonly forgetMachine: (messageKey: string, locale: string) => void;
}

/**
 * Bridges authoring UI actions into the builder session: live-region announcements, inspector
 * notes, palette prerequisite guards, inspector-to-command translation, and the machine-text
 * ledger that feeds both translation work and the publish gate.
 */
export function useDraftCommands(input: DraftCommandsInput): DraftCommandsState {
  const copy = useStudioCopy();
  const { document, locale, actor, session } = input;

  const [announcement, setAnnouncement] = useState<AnnouncementMessage | undefined>(undefined);
  const [inspectorNote, setInspectorNote] = useState<string | undefined>(undefined);
  // The machine-text ledger: a copied entry is a debt until a person replaces the text or the host
  // waives the row. The ledger map survives recompiles; the document decides which rows are still
  // live.
  const [machineRecords, setMachineRecords] = useState<ReadonlyMap<string, MachineTextRecord>>(
    () =>
      new Map(
        input.initialMachineRecords.map((record) => [
          machineTextKey(record.messageKey, record.locale),
          record,
        ]),
      ),
  );
  // The ledger as a stable list for the snapshot: a new array every render would reset the
  // autosave debounce on every render instead of on every change.
  const machineLedger = useMemo(() => [...machineRecords.values()], [machineRecords]);
  // How many palette title texts belong to a node this host answered instead of dispatching.
  // A palette composition is one synchronous run of commands, so a count is the whole state it
  // needs; it is a ref because it never affects a render.
  const skippedTexts = useRef(0);

  const machineText = useMemo(
    () => machineTextEvidence(document, machineRecords.values(), NO_HOST_WAIVERS),
    [document, machineRecords],
  );
  // One derivation of the translator work, read by the Languages panel, the publish checklist
  // and the preview. A missing entry and a copied entry are the two states of the same count.
  const translation = useMemo(
    () => translationWork(document, machineText),
    [document, machineText],
  );

  const announce = (text: string): void =>
    setAnnouncement((previous) =>
      // A batch of commands can carry the same sentence; speaking the identical sentence again
      // makes one edit sound like several. A new sentence still raises the identity.
      previous?.text === text ? previous : { text, id: (previous?.id ?? 0) + 1 },
    );

  const announceAction = (text: string): void =>
    setAnnouncement((previous) => ({ text, id: (previous?.id ?? 0) + 1 }));

  const clearAnnouncement = (): void => setAnnouncement(undefined);

  const apply = (outcome: DispatchOutcome, announcementText?: string): CommandOutcome => {
    // The session records a refusal for the banner itself; this reports only the outcome.
    if (outcome.ok) {
      announce(announcementText ?? copy.workspace.editApplied);
      return announcementText === undefined
        ? { accepted: true }
        : { accepted: true, announcement: announcementText };
    }
    setAnnouncement(undefined);
    return { accepted: false };
  };

  const rememberMachine = (records: readonly MachineTextRecord[]): void => {
    if (records.length === 0) return;
    setMachineRecords((current) => {
      const next = new Map(current);
      for (const record of records) {
        next.set(machineTextKey(record.messageKey, record.locale), record);
      }
      return next;
    });
  };

  const forgetMachine = (messageKey: string, targetLocale: string): void => {
    const key = machineTextKey(messageKey, targetLocale);
    setMachineRecords((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  };

  /**
   * One command the editor sent: dispatched, except a page the draft cannot hold yet.
   *
   * A form with no questions cannot be built at all (the metaschema asks for at least one
   * declaration), so a page pressed first is answered with its prerequisite instead of the store's
   * `$.fields` refusal. The title text the palette sends next belongs to the node that did not
   * land, so it is dropped.
   */
  const applyPalette = (command: AuthoringCommand, announcementText?: string): CommandOutcome => {
    if (skippedTexts.current > 0) {
      skippedTexts.current -= 1;
      if (command.kind === 'setMessageText') return { accepted: true };
    }
    if (
      command.kind === 'addLayoutNode' &&
      command.node['kind'] === 'wizard' &&
      document.fields.length === 0
    ) {
      skippedTexts.current = 1;
      const note = copy.editor.addQuestionBeforePage;
      setInspectorNote(note);
      announce(note);
      return { accepted: false };
    }
    const accepted = apply(session.dispatch(command), announcementText);
    // The note states a prerequisite the *previous* draft did not meet; the edit that meets it
    // must not leave the sentence standing over a document that no longer has that problem.
    setInspectorNote(undefined);
    return accepted;
  };

  const applyInspectorChange = (change: InspectorChange): void => {
    // The package's translation pane has a copy-from-default control of its own; a change that
    // writes the default's text into another locale is recorded as machine text, because a person
    // typing the English verbatim is the same risk and one waiver costs less than a silent pass.
    rememberMachine(
      inspectorCopiedRecords({
        document,
        change,
        recordedBy: actor,
        recordedAt: new Date().toISOString(),
      }),
    );
    // Two languages, deliberately: the sentence this edit mints into the draft is written in the
    // language the declaration is being written in, while the sentence the author reads about a
    // change that could not be made is the language of the page.
    const outcome = commandsForInspectorChange(document, change, locale, {
      generatedText: studioCopy(locale).generatedMessages,
      notes: copy.inspectorNotes,
    });
    if (outcome.commands.length === 0) {
      const note = outcome.note ?? copy.editor.changeNotSupported;
      setInspectorNote(note);
      if (outcome.note !== undefined) announce(outcome.note);
      return;
    }
    setInspectorNote(undefined);
    for (const command of outcome.commands) apply(session.dispatch(command));
    // The control the author used commits on blur or Enter, so this is the end of the sentence,
    // not a keystroke inside it: the next visit to the same field is its own undo step.
    session.seal();
  };

  return {
    announcement,
    inspectorNote,
    setInspectorNote,
    machineLedger,
    machineText,
    translation,
    announce,
    announceAction,
    clearAnnouncement,
    apply,
    applyPalette,
    applyInspectorChange,
    rememberMachine,
    forgetMachine,
  };
}
