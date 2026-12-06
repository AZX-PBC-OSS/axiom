import { HOST_COPY_LOCALES } from '@azx-pbc/axiom-native/copy';
import type { HostCopyLocale } from '@azx-pbc/axiom-native';

/**
 * The shell's own words: the switcher title, the empty installation, the submit and report
 * labels, and the note that this device signs with a stand-in.
 *
 * These are host facts rather than artifact facts, so no compiled catalog carries them, and
 * `@azx-pbc/axiom-native/copy` deliberately holds only the sentences a renderer paints beside a
 * field. The nine locales are the same nine the package catalogue carries, so one reader sees
 * one language from the title down to the field errors.
 */
export interface HostChrome {
  /** The fixture browser's own heading. */
  readonly title: string;
  /** A build that serves no fixture at all. */
  readonly empty: string;
  /** The submit action. */
  readonly submit: string;
  /** The label above the canonical report a submission produced. */
  readonly report: string;
  /** A submit that failed for a reason no field explains. */
  readonly submitFailed: string;
  /** Names the reference signer a demo device wires as a stand-in. */
  readonly demoSigner: string;
}

const CHROME: Readonly<Record<HostCopyLocale, HostChrome>> = {
  en: {
    title: 'Axiom client fixtures',
    empty: 'No fixtures are bundled.',
    submit: 'Submit',
    report: 'Report',
    submitFailed: 'The form could not be submitted.',
    demoSigner:
      'This device signs with a stand-in capture. Replace the signer with your own signing ceremony before shipping.',
  },
  es: {
    title: 'Formularios de ejemplo de Axiom',
    empty: 'No hay formularios incluidos.',
    submit: 'Enviar',
    report: 'Informe',
    submitFailed: 'No se pudo enviar el formulario.',
    demoSigner:
      'Este dispositivo firma con una captura simulada. Sustituye el firmante por tu propia ceremonia de firma antes de publicar.',
  },
  pt: {
    title: 'Formulários de exemplo da Axiom',
    empty: 'Não há formulários incluídos.',
    submit: 'Enviar',
    report: 'Relatório',
    submitFailed: 'Não foi possível enviar o formulário.',
    demoSigner:
      'Este dispositivo assina com uma captura simulada. Substitua o signatário pela sua própria cerimónia de assinatura antes de publicar.',
  },
  fr: {
    title: 'Formulaires d’exemple Axiom',
    empty: 'Aucun formulaire n’est inclus.',
    submit: 'Envoyer',
    report: 'Rapport',
    submitFailed: 'Le formulaire n’a pas pu être envoyé.',
    demoSigner:
      'Cet appareil signe avec une capture simulée. Remplacez le signataire par votre propre cérémonie de signature avant la mise en production.',
  },
  ar: {
    title: 'نماذج أكسيوم التجريبية',
    empty: 'لا توجد نماذج مضمّنة.',
    submit: 'إرسال',
    report: 'التقرير',
    submitFailed: 'تعذّر إرسال النموذج.',
    demoSigner: 'يوقّع هذا الجهاز بلقطة بديلة. استبدل الموقّع بمراسم التوقيع الخاصة بك قبل الإصدار.',
  },
  de: {
    title: 'Axiom-Beispielformulare',
    empty: 'Es sind keine Formulare enthalten.',
    submit: 'Absenden',
    report: 'Bericht',
    submitFailed: 'Das Formular konnte nicht gesendet werden.',
    demoSigner:
      'Dieses Gerät signiert mit einer Ersatzaufnahme. Ersetzen Sie den Unterzeichner vor der Veröffentlichung durch Ihre eigene Signaturzeremonie.',
  },
  it: {
    title: 'Moduli di esempio Axiom',
    empty: 'Nessun modulo è incluso.',
    submit: 'Invia',
    report: 'Rapporto',
    submitFailed: 'Non è stato possibile inviare il modulo.',
    demoSigner:
      'Questo dispositivo firma con un’acquisizione sostitutiva. Sostituisci il firmatario con la tua cerimonia di firma prima della pubblicazione.',
  },
  ru: {
    title: 'Примеры форм Axiom',
    empty: 'Формы не включены.',
    submit: 'Отправить',
    report: 'Отчёт',
    submitFailed: 'Не удалось отправить форму.',
    demoSigner:
      'Это устройство подписывает заменяющим снимком. Замените подписывающее лицо собственной процедурой подписания перед выпуском.',
  },
  zh: {
    title: 'Axiom 客户端示例',
    empty: '未捆绑任何表单。',
    submit: '提交',
    report: '报告',
    submitFailed: '无法提交该表单。',
    demoSigner: '此设备使用替代捕获完成签名。发布前请将签名者替换为你自己的签名流程。',
  },
};

/**
 * The language subtag a host tag names.
 *
 * The nine tags and the rule are `hostCopyLocale`'s, which `@azx-pbc/axiom-native` keeps out of
 * its public doors; a tag this table does not carry reads English, exactly as `hostCopy` does.
 */
function chromeLocale(locale: string | undefined): HostCopyLocale {
  if (locale === undefined) return 'en';
  const base =
    locale
      .trim()
      .toLowerCase()
      .split(/[-_]/u)
      .find((segment) => segment !== '') ?? '';
  for (const carried of HOST_COPY_LOCALES) {
    if (carried === base) return carried;
  }
  return 'en';
}

/** The shell's sentences in the language the screen is showing. */
export function hostChrome(locale: string | undefined): HostChrome {
  return CHROME[chromeLocale(locale)];
}
