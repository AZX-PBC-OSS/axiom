import type { AuthoringDocument, AuthoringRefusal, DispatchOutcome } from '@azx-pbc/axiom-builder';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { useStudioCopy } from '../copy.js';
import { PageFrame } from '../editor/PageFrame.js';
import { RefusalNotice } from '../refusal-view.js';
import type { CommandOutcome } from '../studio/authoring.js';
import { copiedRecords } from '../studio/machine-text.js';
import type { MachineTextRecord } from '../studio/machine-text.js';
import type { DraftSession } from '../studio/session.js';
import type { TranslationRow, TranslationWork } from '../studio/translation-work.js';
import { missingReport } from '../studio/translations.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { Input } from '../ui/Input.js';

/**
 * What became of one add-language request.
 *
 * The panel states the answer where the language was typed, so a declaration that did not land
 * never looks like one that did, and the tag the author entered stays put for the second attempt.
 */
type LocaleAddition = 'added' | 'needs-question' | 'refused';

/**
 * One translator's row: what the sentence is, and the field that writes it.
 *
 * The value commits on blur or Enter, like every other text row in the Studio, so one sentence is
 * one history step. A copied row starts with the copy the ledger recorded; typing over it is the
 * person's replacement, which is what clears the copied debt.
 */
function TranslationEntry(props: {
  readonly row: TranslationRow;
  readonly onTranslate: (messageKey: string, locale: string, text: string) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { row } = props;
  const initial = row.state === 'copied' ? row.sentence : '';
  // The row's own text is derived: `edit` is only the sentence being typed, so a change the ledger
  // records is visible at once and there is no effect mirroring one value into another. The list
  // keys each row by its state, locale and key, so an edit never travels to another sentence.
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const draft = edit ?? initial;
  const commit = (): void => {
    const text = (edit ?? '').trim();
    setEdit(undefined);
    if (text === '' || text === row.sentence) return;
    props.onTranslate(row.messageKey, row.locale, text);
  };
  return (
    <li
      data-translation-row=""
      data-translation-state={row.state}
      data-locale={row.locale}
      data-message-key={row.messageKey}
    >
      <p>
        <strong>{row.question ?? copy.translations.wholeForm}</strong>{' '}
        <span className="ax-muted">({row.locale.toUpperCase()})</span>
      </p>
      <p className="ax-muted">{row.sentence}</p>
      <label className="ax-field">
        <span className="ax-field__label">
          {copy.translations.entryLabel(
            row.question ?? copy.translations.wholeForm,
            row.locale.toUpperCase(),
          )}
        </span>
        <Input
          value={draft}
          placeholder={row.sentence}
          onChange={(event) => setEdit(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            // Clearing without blurring: a blur here would commit the sentence Escape discarded,
            // because the handler runs before React renders the restored value.
            if (event.key === 'Escape') setEdit(undefined);
          }}
        />
      </label>
      <details className="ax-advanced" data-developer-surface="">
        <summary>{copy.workspace.advanced}</summary>
        <code>{row.path}</code>
      </details>
    </li>
  );
}

/**
 * The translation work list: every sentence that still owes a translator.
 *
 * A missing entry and a copied entry are two states of the same work. The panel states the one
 * count the publish gate reads, names the question and the sentence for each row, and carries the
 * catalogue path behind its own disclosure. It offers the host's one convenience — copying the
 * default language's text under the missing tag — and says, in the same panel, that the result is
 * copied text a translator must replace. That is not a translation, and the panel never calls it
 * one; the machine-text ledger on the publish panel states the same rows until a person replaces
 * them or the host's waiver covers them.
 */
function TranslationWorkPanel(props: {
  readonly work: TranslationWork;
  /** Every language the draft declares, in declaration order. */
  readonly locales: readonly string[];
  /** Declares one more language; its missing texts become rows here. */
  readonly onAddLocale: (locale: string) => LocaleAddition;
  readonly onCopyFromEnglish: () => void;
  /** Writes one translator's sentence under one declared language. */
  readonly onTranslate: (messageKey: string, locale: string, text: string) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { work } = props;
  const [newLocale, setNewLocale] = useState('');
  const [addition, setAddition] = useState<LocaleAddition | undefined>(undefined);
  const tag = newLocale.trim();
  const canAdd = tag !== '' && !props.locales.includes(tag);
  const additionProblem =
    addition === 'needs-question'
      ? copy.translations.needsQuestion
      : addition === 'refused'
        ? copy.translations.notAdded
        : undefined;
  return (
    <div
      className="ax-inline-panel"
      data-missing-translations
      data-missing-count={work.missingCount}
      data-copied-count={work.copiedCount}
      data-outstanding-count={work.outstandingCount}
      data-translated-count={work.translatedCount}
      data-total-count={work.totalCount}
    >
      <p
        className="ax-eyebrow"
        data-translation-completeness=""
        data-translated-count={work.translatedCount}
        data-total-count={work.totalCount}
      >
        {copy.translations.completeness(work.translatedCount, work.totalCount)}
      </p>
      <div className="ax-language-bar" data-translation-languages="">
        <p className="ax-eyebrow">{copy.translations.languages}</p>
        <ul className="ax-language-list">
          {props.locales.map((locale) => (
            <li key={locale} data-language={locale}>
              {locale.toUpperCase()}
            </li>
          ))}
        </ul>
        <form
          className="ax-actions"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canAdd) return;
            const outcome = props.onAddLocale(tag);
            setAddition(outcome === 'added' ? undefined : outcome);
            // A tag that was not accepted stays in the field: the author's next attempt is one
            // question away, not a retype.
            if (outcome === 'added') setNewLocale('');
          }}
        >
          <Field
            id="studio-add-language"
            label={copy.translations.addLanguage}
            error={additionProblem}
          >
            {(control) => (
              <Input
                {...control}
                value={newLocale}
                onChange={(event) => {
                  setNewLocale(event.currentTarget.value);
                  setAddition(undefined);
                }}
                placeholder="es"
                autoComplete="off"
              />
            )}
          </Field>
          <Button type="submit" disabled={!canAdd}>
            {copy.translations.add}
          </Button>
        </form>
      </div>
      <p
        aria-live="polite"
        data-outstanding
        data-outstanding-count={work.outstandingCount}
        data-missing-count={work.missingCount}
        data-copied-count={work.copiedCount}
      >
        {copy.translations.summary(work.missingCount, work.copiedCount)}
      </p>
      {work.rows.length === 0 ? null : (
        <ul className="ax-translation-work" data-translation-work="">
          {work.rows.map((row) => (
            <TranslationEntry
              key={`${row.state}:${row.locale}:${row.messageKey}`}
              row={row}
              onTranslate={props.onTranslate}
            />
          ))}
        </ul>
      )}
      {work.missingCount === 0 ? null : (
        <>
          <Button data-machine-text="" data-copy-english="" onClick={props.onCopyFromEnglish}>
            {copy.translations.translate}
          </Button>
          <p className="ax-muted" data-machine-text-note="">
            {copy.translations.machineNote}
          </p>
        </>
      )}
      {work.copiedCount === 0 ? null : (
        <p className="ax-note" data-copied-outstanding data-copied-count={work.copiedCount}>
          {copy.machineText.unwaived(work.copiedCount)}
        </p>
      )}
      {work.acceptedCount === 0 ? null : (
        <p className="ax-muted" data-accepted-count={work.acceptedCount}>
          {copy.machineText.waived(work.acceptedCount)}
        </p>
      )}
    </div>
  );
}

export interface TranslationsPanelProps {
  readonly document: AuthoringDocument;
  readonly declaredLocales: readonly string[];
  readonly work: TranslationWork;
  readonly actor: string;
  readonly refusal: AuthoringRefusal | undefined;
  readonly session: DraftSession;
  readonly onApplyOutcome: (outcome: DispatchOutcome, announcement?: string) => CommandOutcome;
  readonly onRememberMachine: (records: readonly MachineTextRecord[]) => void;
}

/**
 * The Translations tab: declares additional locales, lists missing and copied sentences, and
 * records human translations or explicit machine-copied placeholders.
 */
export function TranslationsPanel(props: TranslationsPanelProps): ReactElement {
  const copy = useStudioCopy();
  const { document, declaredLocales, session } = props;

  /**
   * Copies every missing text from the default locale, and says so.
   *
   * This is machine text: the English string under another locale tag. It is offered because a
   * host needs *some* complete catalogue to compile, and it is never called a translation — the
   * panel states what it wrote and what a translator must replace.
   */
  const copyMissingFromEnglish = (): void => {
    const defaultLocale = document.defaultLocale ?? 'en';
    const copiedAt = new Date().toISOString();
    const written: { messageKey: string; locale: string }[] = [];
    for (const entry of missingReport(document)) {
      for (const key of entry.keys) {
        const text = document.messages[key]?.[defaultLocale];
        if (text === undefined || text === '') continue;
        const outcome = session.dispatch({
          kind: 'setMessageText',
          messageKey: key,
          locale: entry.locale,
          text,
        });
        props.onApplyOutcome(outcome);
        if (outcome.ok) written.push({ messageKey: key, locale: entry.locale });
      }
    }
    props.onRememberMachine(
      copiedRecords({ document, entries: written, recordedBy: props.actor, recordedAt: copiedAt }),
    );
  };

  /**
   * Declares one more language for the draft.
   *
   * The Languages panel is where translation work is listed, so it is also where a language is
   * added: the store's `setLocales` writes the declaration without inventing a text, and every
   * message the new language has no text for becomes a row in the same panel.
   *
   * A form with no question cannot hold a declaration at all, because the shape every document
   * must have asks for at least one; so the prerequisite is answered here, in the words of the
   * panel that asked for the language, instead of letting the store refuse the whole change with
   * a structural reason an author cannot act on.
   */
  const addLocale = (locale: string): LocaleAddition => {
    const tag = locale.trim();
    // The panel submits no empty or already-declared tag, so a value that reaches here is a
    // declaration nothing was added for. It is answered as one that did not land rather than as a
    // success the page would then have to contradict.
    if (tag === '' || declaredLocales.includes(tag)) return 'refused';
    if (document.fields.length === 0) return 'needs-question';
    const defaultLocale = document.defaultLocale ?? declaredLocales[0] ?? 'en';
    const outcome = props.onApplyOutcome(
      session.dispatch({
        kind: 'setLocales',
        locales: [...declaredLocales, tag],
        defaultLocale,
      }),
    );
    return outcome.accepted ? 'added' : 'refused';
  };

  /**
   * Writes one translator's sentence.
   *
   * The machine-text ledger stays intact rather than deleting its entry: `machineTextEvidence`
   * derives live copied rows by comparing each record against the current document, so replacing
   * the copied text clears the debt immediately and undoing the edit restores both the English
   * text and the publish-gate failure together.
   */
  const translateEntry = (messageKey: string, locale: string, text: string): void => {
    props.onApplyOutcome(session.dispatch({ kind: 'setMessageText', messageKey, locale, text }));
    session.seal();
  };

  return (
    <PageFrame
      section="translations"
      title={copy.section.translations}
      notice={<RefusalNotice name="draft" refusal={props.refusal} />}
    >
      <TranslationWorkPanel
        work={props.work}
        locales={declaredLocales}
        onAddLocale={addLocale}
        onCopyFromEnglish={copyMissingFromEnglish}
        onTranslate={translateEntry}
      />
    </PageFrame>
  );
}
