import { exportMissingTranslations } from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringRefusal,
  DispatchOutcome,
  TranslationEntry as BuilderTranslationEntry,
} from '@azx-pbc/axiom-builder';
import type { ReactElement } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudioCopy } from '../copy.js';
import { PageFrame } from '../editor/PageFrame.js';
import { RefusalNotice } from '../refusal-view.js';
import type { CommandOutcome } from '../studio/authoring.js';
import { copiedRecords } from '../studio/machine-text.js';
import type { MachineTextEvidence, MachineTextRecord } from '../studio/machine-text.js';
import type { DraftSession } from '../studio/session.js';
import { translatedRows } from '../studio/translation-work.js';
import type { TranslatedRow, TranslationRow, TranslationWork } from '../studio/translation-work.js';
import { Button } from '../ui/Button.js';
import { Chip } from '../ui/Chip.js';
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
    if (text === '') return;
    // A copied row is pre-populated with `row.sentence`; blurring without editing leaves it copied.
    // A missing row accepts any non-empty translation, including cognates matching the default text.
    if (row.state === 'copied' && text === row.sentence) return;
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

/** One already-translated entry, editable in place to fix typos. */
function TranslatedEntry(props: {
  readonly row: TranslatedRow;
  readonly onTranslate: (messageKey: string, locale: string, text: string) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { row } = props;
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const draft = edit ?? row.text;
  const commit = (): void => {
    const text = (edit ?? '').trim();
    setEdit(undefined);
    if (text === '' || text === row.text) return;
    props.onTranslate(row.messageKey, row.locale, text);
  };
  return (
    <li
      data-translation-row=""
      data-translation-state="translated"
      data-locale={row.locale}
      data-message-key={row.messageKey}
    >
      <p>
        <strong>{row.question ?? copy.translations.wholeForm}</strong>{' '}
        <span className="ax-muted">({row.locale.toUpperCase()})</span>
      </p>
      {row.sourceText === '' ? null : <p className="ax-muted">{row.sourceText}</p>}
      <label className="ax-field">
        <span className="ax-field__label">
          {copy.translations.entryLabel(
            row.question ?? copy.translations.wholeForm,
            row.locale.toUpperCase(),
          )}
        </span>
        <Input
          value={draft}
          onChange={(event) => setEdit(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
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
  readonly translated: readonly TranslatedRow[];
  /** Every language the draft declares, in declaration order. */
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly incompleteLocales: ReadonlySet<string>;
  readonly canCopyMissing: boolean;
  /** Declares one more language; its missing texts become rows here. */
  readonly onAddLocale: (locale: string) => LocaleAddition;
  readonly onSetDefaultLocale: (locale: string) => boolean;
  readonly onRemoveLocale: (locale: string) => boolean;
  readonly onCopyFromDefault: () => void;
  /** Writes one translator's sentence under one declared language. */
  readonly onTranslate: (messageKey: string, locale: string, text: string) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { work } = props;
  const [newLocale, setNewLocale] = useState('');
  const [addition, setAddition] = useState<LocaleAddition | undefined>(undefined);
  const [showTranslated, setShowTranslated] = useState(false);
  const languageListRef = useRef<HTMLUListElement | null>(null);
  const [languageFocusTick, setLanguageFocusTick] = useState(0);
  useEffect(() => {
    if (languageFocusTick === 0) return;
    const list = languageListRef.current;
    if (list === null) return;
    const enabledButton = list.querySelector<HTMLButtonElement>('button:not([disabled])');
    if (enabledButton !== null) {
      enabledButton.focus();
      return;
    }
    list.focus();
  }, [languageFocusTick]);
  const tag = newLocale.trim();
  const canAdd = tag !== '' && !props.locales.includes(tag);
  const defaultUpper = props.defaultLocale.toUpperCase();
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
        <ul className="ax-language-list" ref={languageListRef} tabIndex={-1}>
          {props.locales.map((locale) => {
            const isDefault = locale === props.defaultLocale;
            const upper = locale.toUpperCase();
            const incomplete = props.incompleteLocales.has(locale);
            const incompleteReasonId = incomplete
              ? `studio-default-incomplete-${locale}`
              : undefined;
            return (
              <li
                key={locale}
                data-language-item={locale}
                data-default-language={isDefault ? 'true' : undefined}
              >
                <span data-language={locale}>{upper}</span>
                {isDefault ? (
                  <Chip>{copy.translations.defaultBadge}</Chip>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      data-set-default-language={locale}
                      disabled={incomplete}
                      title={
                        incomplete ? copy.translations.defaultRequiresComplete(upper) : undefined
                      }
                      aria-describedby={incompleteReasonId}
                      onClick={() => {
                        if (!props.onSetDefaultLocale(locale)) return;
                        setLanguageFocusTick((current) => current + 1);
                      }}
                    >
                      {copy.translations.setDefaultLanguage(upper)}
                    </Button>
                    {incompleteReasonId === undefined ? null : (
                      <span id={incompleteReasonId} className="ax-sr-only">
                        {copy.translations.defaultRequiresComplete(upper)}
                      </span>
                    )}
                    <Button
                      variant="ghost"
                      data-remove-language={locale}
                      onClick={() => {
                        if (!props.onRemoveLocale(locale)) return;
                        setLanguageFocusTick((current) => current + 1);
                      }}
                    >
                      {copy.translations.removeLanguage(upper)}
                    </Button>
                  </>
                )}
              </li>
            );
          })}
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
      {work.missingCount === 0 || !props.canCopyMissing ? null : (
        <>
          <Button
            data-machine-text=""
            data-copy-default={props.defaultLocale}
            onClick={props.onCopyFromDefault}
          >
            {copy.translations.translate(defaultUpper)}
          </Button>
          <p className="ax-muted" data-machine-text-note="">
            {copy.translations.machineNote(defaultUpper)}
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
      {props.translated.length === 0 ? null : (
        <div className="ax-translated-review">
          <Button
            variant="ghost"
            data-toggle-translated=""
            aria-expanded={showTranslated}
            onClick={() => setShowTranslated((current) => !current)}
          >
            {showTranslated ? copy.translations.hideTranslated : copy.translations.showTranslated}
          </Button>
          {!showTranslated ? null : (
            <>
              <h3>{copy.translations.translatedHeading}</h3>
              <ul className="ax-translation-work" data-translated-list="">
                {props.translated.map((row) => (
                  <TranslatedEntry
                    key={`translated:${row.locale}:${row.messageKey}`}
                    row={row}
                    onTranslate={props.onTranslate}
                  />
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export interface TranslationsPanelProps {
  readonly document: AuthoringDocument;
  readonly declaredLocales: readonly string[];
  readonly work: TranslationWork;
  readonly machineText: MachineTextEvidence;
  readonly actor: string;
  readonly refusal: AuthoringRefusal | undefined;
  readonly session: DraftSession;
  readonly onApplyOutcome: (outcome: DispatchOutcome, announcement?: string) => CommandOutcome;
  readonly onRememberMachine: (records: readonly MachineTextRecord[]) => void;
  readonly onForgetMachine: (messageKey: string, locale: string) => void;
}

/** Non-empty source text for one missing key, preferring `defaultLocale` and falling back to any declared locale. */
function copyableSourceText(
  document: AuthoringDocument,
  messageKey: string,
  defaultLocale: string,
  declaredLocales: readonly string[],
): string | undefined {
  const entry = document.messages[messageKey];
  if (entry === undefined) return undefined;
  const preferred = entry[defaultLocale];
  if (preferred !== undefined && preferred.trim() !== '') return preferred;
  for (const candidate of declaredLocales) {
    const fallback = entry[candidate];
    if (fallback !== undefined && fallback.trim() !== '') return fallback;
  }
  return undefined;
}

/**
 * The Translations tab: declares additional locales, lists missing and copied sentences, and
 * records human translations or explicit machine-copied placeholders.
 */
export function TranslationsPanel(props: TranslationsPanelProps): ReactElement {
  const copy = useStudioCopy();
  const { document, declaredLocales, session } = props;
  const defaultLocale = document.defaultLocale ?? declaredLocales[0] ?? 'en';

  const incompleteLocales = useMemo(() => {
    const missing = new Set<string>();
    for (const row of props.work.rows) {
      if (row.state === 'missing') missing.add(row.locale);
    }
    return missing;
  }, [props.work.rows]);

  const copyableEntries = useMemo(() => {
    const translations: BuilderTranslationEntry[] = [];
    for (const gap of exportMissingTranslations(document)) {
      const text = copyableSourceText(document, gap.messageKey, defaultLocale, declaredLocales);
      if (text === undefined) continue;
      translations.push({ messageKey: gap.messageKey, locale: gap.locale, text });
    }
    return translations;
  }, [document, defaultLocale, declaredLocales]);

  /**
   * Copies every missing text from the default language (or a populated fallback when the default
   * itself has gaps from Source editing), and records the machine-text debt.
   */
  const copyMissingFromDefault = (): void => {
    if (copyableEntries.length === 0) return;
    const copiedAt = new Date().toISOString();
    // One bulk `importTranslations` command records a single undo step instead of N individual edits.
    const outcome = session.dispatch({ kind: 'importTranslations', translations: copyableEntries });
    props.onApplyOutcome(outcome);
    if (!outcome.ok) return;
    props.onRememberMachine(
      copiedRecords({
        document,
        entries: copyableEntries.map(({ messageKey, locale }) => ({ messageKey, locale })),
        recordedBy: props.actor,
        recordedAt: copiedAt,
      }),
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
   * the copied text clears the debt immediately and undoing the edit restores both the copied
   * text and the publish-gate failure together.
   */
  const translateEntry = (messageKey: string, locale: string, text: string): void => {
    const prior = document.messages[messageKey]?.[locale];
    const outcome = props.onApplyOutcome(
      session.dispatch({ kind: 'setMessageText', messageKey, locale, text }),
    );
    if (!outcome.accepted) return;
    // Translating a missing row (including a cognate matching the default language) is human work;
    // clear any stale ledger record left behind by an undone earlier copy. Replacing a live copied
    // row leaves the ledger record intact so Undo restores the copied debt together with the text.
    if (prior === undefined || prior === '') {
      props.onForgetMachine(messageKey, locale);
    }
    session.seal();
  };

  const setDefaultLocale = (nextDefault: string): boolean => {
    if (
      nextDefault === defaultLocale ||
      !declaredLocales.includes(nextDefault) ||
      incompleteLocales.has(nextDefault)
    ) {
      return false;
    }
    return props.onApplyOutcome(
      session.dispatch({
        kind: 'setLocales',
        locales: declaredLocales,
        defaultLocale: nextDefault,
      }),
    ).accepted;
  };

  const removeLocale = (localeToRemove: string): boolean => {
    if (localeToRemove === defaultLocale || declaredLocales.length <= 1) return false;
    const remaining = declaredLocales.filter((entry) => entry !== localeToRemove);
    if (remaining.length === 0) return false;
    return props.onApplyOutcome(
      session.dispatch({
        kind: 'setLocales',
        locales: remaining,
        defaultLocale,
      }),
    ).accepted;
  };

  const translated = useMemo(
    () => translatedRows(document, props.machineText),
    [document, props.machineText],
  );

  return (
    <PageFrame
      section="translations"
      title={copy.section.translations}
      notice={<RefusalNotice name="draft" refusal={props.refusal} />}
    >
      <TranslationWorkPanel
        work={props.work}
        translated={translated}
        locales={declaredLocales}
        defaultLocale={defaultLocale}
        incompleteLocales={incompleteLocales}
        canCopyMissing={copyableEntries.length > 0}
        onAddLocale={addLocale}
        onSetDefaultLocale={setDefaultLocale}
        onRemoveLocale={removeLocale}
        onCopyFromDefault={copyMissingFromDefault}
        onTranslate={translateEntry}
      />
    </PageFrame>
  );
}
