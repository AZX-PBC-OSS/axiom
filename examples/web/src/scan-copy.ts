import { resolveLocale } from '@azx-pbc/axiom-web/format';
import type { Locale } from '@azx-pbc/axiom-web/format';

/**
 * The barcode scan dialog's own words, in the nine locales this example offers.
 *
 * The trigger and the dialog's heading are the reference renderer's sentence
 * (`FormCopy.scanBarcode`), so the action the page paints and the panel it opens say the same
 * thing in every locale. These four are the dialog's alone: the labels it offers, the code it
 * asks for, and the choice that commits it. Equipment codes are identities, never translated;
 * only this page's sentences are.
 */
export interface ScanCopy {
  /** The name of the preset codes' group. */
  readonly presets: string;
  /** What the dialog asks the reader to do. */
  readonly hint: string;
  /** The name of the custom code entry. */
  readonly customCode: string;
  /** The action that commits the chosen code. */
  readonly useCode: string;
}

const COPY: Readonly<Record<Locale, ScanCopy>> = {
  en: {
    presets: 'Equipment labels',
    hint: 'Choose a code from the labels on the equipment, or type the code printed under the barcode.',
    customCode: 'Code from the label',
    useCode: 'Use this code',
  },
  es: {
    presets: 'Etiquetas del equipo',
    hint: 'Elija un código de las etiquetas del equipo o escriba el código impreso bajo el código de barras.',
    customCode: 'Código de la etiqueta',
    useCode: 'Usar este código',
  },
  pt: {
    presets: 'Etiquetas do equipamento',
    hint: 'Escolha um código das etiquetas do equipamento ou introduza o código impresso sob o código de barras.',
    customCode: 'Código da etiqueta',
    useCode: 'Usar este código',
  },
  fr: {
    presets: 'Étiquettes des équipements',
    hint: 'Choisissez un code parmi les étiquettes des équipements ou saisissez le code imprimé sous le code-barres.',
    customCode: "Code de l'étiquette",
    useCode: 'Utiliser ce code',
  },
  ar: {
    presets: 'ملصقات المعدات',
    hint: 'اختر رمزًا من ملصقات المعدات أو أدخل الرمز المطبوع أسفل الرمز الشريطي.',
    customCode: 'الرمز الموجود على الملصق',
    useCode: 'استخدام هذا الرمز',
  },
  de: {
    presets: 'Geräteetiketten',
    hint: 'Wählen Sie einen Code von den Geräteetiketten oder geben Sie den unter dem Barcode gedruckten Code ein.',
    customCode: 'Code vom Etikett',
    useCode: 'Diesen Code verwenden',
  },
  it: {
    presets: 'Etichette delle apparecchiature',
    hint: 'Scegli un codice dalle etichette delle apparecchiature oppure digita il codice stampato sotto il codice a barre.',
    customCode: "Codice dall'etichetta",
    useCode: 'Usa questo codice',
  },
  ru: {
    presets: 'Ярлыки оборудования',
    hint: 'Выберите код с ярлыка оборудования или введите код, напечатанный под штрихкодом.',
    customCode: 'Код с ярлыка',
    useCode: 'Использовать этот код',
  },
  zh: {
    presets: '设备标签',
    hint: '从设备标签中选择一个代码，或输入条形码下方印制的代码。',
    customCode: '标签上的代码',
    useCode: '使用此代码',
  },
};

/** The dialog's words for one locale, falling back to English for one this page does not carry. */
export function scanCopyFor(locale: string | undefined): ScanCopy {
  return COPY[resolveLocale(locale).language];
}
