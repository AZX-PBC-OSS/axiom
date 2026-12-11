import type { BufferRefusalReason } from '../store/parse-print.js';
import type { CopyLocale } from './locales.js';
import { countForm } from './plural.js';

/** The values a buffer refusal message interpolates. */
export type BufferParams = Readonly<Record<string, string | number>> | undefined;

/**
 * A reason the rendered layer states where the parser's key would name the wrong family.
 *
 * The parser keeps its own keys: a renderer restates an over-scale quantity and a whole-number
 * refusal on a percentage, and states the bounds and step an integer entry carries, through the
 * same door with the numbers they name. Both renderers state the same eight, so the table is
 * closed over them once; the device renderer publishes the union under its own name,
 * `ExtraBufferReason`.
 */
export type RestatedBufferReason =
  | 'buffer.quantity.scale_exceeded'
  | 'buffer.percentage.digits'
  | 'buffer.percentage.no_point'
  | 'buffer.percentage.not_safe'
  | 'buffer.integer.minimum'
  | 'buffer.integer.maximum'
  | 'buffer.integer.range'
  | 'buffer.integer.step';

/** One locale's words for every refusal the buffer layer can state. */
type BufferWords = Readonly<
  Record<BufferRefusalReason | RestatedBufferReason, (params: BufferParams) => string>
>;

const BUFFER_COPY: Readonly<Record<CopyLocale, BufferWords>> = {
  en: {
    'buffer.decimal.one_point': () => 'Use one decimal point.',
    'buffer.decimal.digits': () => 'Use digits only, with an optional leading minus.',
    'buffer.decimal.fraction_digits': () => 'Use digits after the decimal point.',
    'buffer.decimal.not_canonical': () => 'That number cannot be stored exactly as typed.',
    'buffer.integer.digits': () => 'Use whole digits only.',
    'buffer.integer.no_point': () => 'A whole number has no decimal point.',
    'buffer.integer.not_safe': () => 'That whole number is too large to store safely.',
    'buffer.money.not_amount': () => 'Enter an amount.',
    'buffer.money.scale_exceeded': (params) =>
      `Use at most ${String(params?.['scale'] ?? 0)} decimal places.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Use at most ${String(params?.['scale'] ?? 0)} decimal places.`,
    'buffer.percentage.digits': () =>
      'Use whole digits only for the percentage, with an optional leading minus.',
    'buffer.percentage.no_point': () => 'A percentage has no decimal point.',
    'buffer.percentage.not_safe': () => 'That percentage is too large to store safely.',
    'buffer.integer.minimum': (params) => `Enter ${String(params?.['minimum'] ?? 0)} or more.`,
    'buffer.integer.maximum': (params) => `Enter ${String(params?.['maximum'] ?? 0)} or less.`,
    'buffer.integer.range': (params) =>
      `Enter ${String(params?.['minimum'] ?? 0)} to ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `Enter a multiple of ${String(params?.['step'] ?? 1)}, or type the answer.`,
    'buffer.phone.e164': () => 'Use an international number, such as +14155550123.',
    'buffer.date.nonexistent_day': () => 'That day does not exist.',
    'buffer.date.format': () => 'Use the format YYYY-MM-DD.',
  },
  es: {
    'buffer.decimal.one_point': () => 'Usa un solo punto decimal.',
    'buffer.decimal.digits': () => 'Usa solo dígitos, con un signo menos inicial opcional.',
    'buffer.decimal.fraction_digits': () => 'Usa dígitos después del punto decimal.',
    'buffer.decimal.not_canonical': () =>
      'Ese número no se puede guardar exactamente como lo escribiste.',
    'buffer.integer.digits': () => 'Usa solo dígitos enteros.',
    'buffer.integer.no_point': () => 'Un número entero no lleva punto decimal.',
    'buffer.integer.not_safe': () =>
      'Ese número entero es demasiado grande para guardarlo con seguridad.',
    'buffer.money.not_amount': () => 'Introduce un importe.',
    'buffer.money.scale_exceeded': (params) =>
      `Usa como máximo ${String(params?.['scale'] ?? 0)} decimales.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Usa como máximo ${String(params?.['scale'] ?? 0)} decimales para la cantidad.`,
    'buffer.percentage.digits': () =>
      'Usa solo dígitos enteros para el porcentaje, con un signo menos inicial opcional.',
    'buffer.percentage.no_point': () => 'Un porcentaje no lleva punto decimal.',
    'buffer.percentage.not_safe': () =>
      'Ese porcentaje es demasiado grande para guardarlo con seguridad.',
    'buffer.integer.minimum': (params) => `Introduce ${String(params?.['minimum'] ?? 0)} o más.`,
    'buffer.integer.maximum': (params) => `Introduce ${String(params?.['maximum'] ?? 0)} o menos.`,
    'buffer.integer.range': (params) =>
      `Introduce un valor entre ${String(params?.['minimum'] ?? 0)} y ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `El paso declarado es ${String(params?.['step'] ?? 1)}; escribe la respuesta.`,
    'buffer.phone.e164': () => 'Usa un número internacional, por ejemplo +14155550123.',
    'buffer.date.nonexistent_day': () => 'Ese día no existe.',
    'buffer.date.format': () => 'Usa el formato AAAA-MM-DD.',
  },
  pt: {
    'buffer.decimal.one_point': () => 'Usa apenas um ponto decimal.',
    'buffer.decimal.digits': () => 'Usa apenas dígitos, com um sinal de menos inicial opcional.',
    'buffer.decimal.fraction_digits': () => 'Usa dígitos depois do ponto decimal.',
    'buffer.decimal.not_canonical': () =>
      'Esse número não pode ser guardado exatamente como escrito.',
    'buffer.integer.digits': () => 'Usa apenas dígitos inteiros.',
    'buffer.integer.no_point': () => 'Um número inteiro não tem ponto decimal.',
    'buffer.integer.not_safe': () =>
      'Esse número inteiro é demasiado grande para guardar com segurança.',
    'buffer.money.not_amount': () => 'Introduz um valor.',
    'buffer.money.scale_exceeded': (params) =>
      `Usa no máximo ${String(params?.['scale'] ?? 0)} casas decimais.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Usa no máximo ${String(params?.['scale'] ?? 0)} casas decimais para a quantidade.`,
    'buffer.percentage.digits': () =>
      'Usa apenas dígitos inteiros para a percentagem, com um sinal de menos inicial opcional.',
    'buffer.percentage.no_point': () => 'Uma percentagem não tem ponto decimal.',
    'buffer.percentage.not_safe': () =>
      'Essa percentagem é demasiado grande para guardar com segurança.',
    'buffer.integer.minimum': (params) => `Introduz ${String(params?.['minimum'] ?? 0)} ou mais.`,
    'buffer.integer.maximum': (params) => `Introduz ${String(params?.['maximum'] ?? 0)} ou menos.`,
    'buffer.integer.range': (params) =>
      `Introduz um valor entre ${String(params?.['minimum'] ?? 0)} e ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `O passo declarado é ${String(params?.['step'] ?? 1)}; escreve a resposta.`,
    'buffer.phone.e164': () => 'Usa um número internacional, por exemplo +14155550123.',
    'buffer.date.nonexistent_day': () => 'Esse dia não existe.',
    'buffer.date.format': () => 'Usa o formato AAAA-MM-DD.',
  },
  ar: {
    'buffer.decimal.one_point': () => 'استخدم نقطة عشرية واحدة.',
    'buffer.decimal.digits': () => 'استخدم الأرقام فقط، مع إشارة سالب اختيارية في البداية.',
    'buffer.decimal.fraction_digits': () => 'استخدم أرقامًا بعد النقطة العشرية.',
    'buffer.decimal.not_canonical': () => 'لا يمكن تخزين هذا الرقم تمامًا كما كُتب.',
    'buffer.integer.digits': () => 'استخدم أرقامًا صحيحة فقط.',
    'buffer.integer.no_point': () => 'العدد الصحيح لا يحتوي على نقطة عشرية.',
    'buffer.integer.not_safe': () => 'هذا العدد الصحيح أكبر من أن يُخزَّن بأمان.',
    'buffer.money.not_amount': () => 'أدخل مبلغًا.',
    'buffer.money.scale_exceeded': (params) =>
      `استخدم ${String(params?.['scale'] ?? 0)} منازل عشرية كحد أقصى.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `استخدم ${String(params?.['scale'] ?? 0)} منازل عشرية كحد أقصى للكمية.`,
    'buffer.percentage.digits': () =>
      'استخدم أرقامًا صحيحة فقط للنسبة المئوية، مع إشارة سالب اختيارية في البداية.',
    'buffer.percentage.no_point': () => 'النسبة المئوية لا تحتوي على نقطة عشرية.',
    'buffer.percentage.not_safe': () => 'هذه النسبة المئوية أكبر من أن تُخزَّن بأمان.',
    'buffer.integer.minimum': (params) => `أدخل ${String(params?.['minimum'] ?? 0)} أو أكثر.`,
    'buffer.integer.maximum': (params) => `أدخل ${String(params?.['maximum'] ?? 0)} أو أقل.`,
    'buffer.integer.range': (params) =>
      `أدخل قيمة بين ${String(params?.['minimum'] ?? 0)} و${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `الخطوة المعلنة هي ${String(params?.['step'] ?? 1)}؛ اكتب الإجابة.`,
    'buffer.phone.e164': () => 'استخدم رقمًا دوليًا، مثل +14155550123.',
    'buffer.date.nonexistent_day': () => 'هذا اليوم غير موجود.',
    'buffer.date.format': () => 'استخدم الصيغة YYYY-MM-DD.',
  },
  fr: {
    'buffer.decimal.one_point': () => 'Utilisez un seul point décimal.',
    'buffer.decimal.digits': () =>
      'Utilisez uniquement des chiffres, avec un signe moins initial facultatif.',
    'buffer.decimal.fraction_digits': () => 'Utilisez des chiffres après le point décimal.',
    'buffer.decimal.not_canonical': () =>
      'Ce nombre ne peut pas être enregistré exactement tel que saisi.',
    'buffer.integer.digits': () => 'Utilisez uniquement des chiffres entiers.',
    'buffer.integer.no_point': () => "Un nombre entier n'a pas de point décimal.",
    'buffer.integer.not_safe': () =>
      'Ce nombre entier est trop grand pour être enregistré en toute sécurité.',
    'buffer.money.not_amount': () => 'Saisissez un montant.',
    'buffer.money.scale_exceeded': (params) =>
      `Utilisez au maximum ${String(params?.['scale'] ?? 0)} décimales.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Utilisez au maximum ${String(params?.['scale'] ?? 0)} décimales pour la quantité.`,
    'buffer.percentage.digits': () =>
      'Utilisez uniquement des chiffres entiers pour le pourcentage, avec un signe moins initial facultatif.',
    'buffer.percentage.no_point': () => "Un pourcentage n'a pas de point décimal.",
    'buffer.percentage.not_safe': () =>
      'Ce pourcentage est trop grand pour être enregistré en toute sécurité.',
    'buffer.integer.minimum': (params) => `Saisissez ${String(params?.['minimum'] ?? 0)} ou plus.`,
    'buffer.integer.maximum': (params) => `Saisissez ${String(params?.['maximum'] ?? 0)} ou moins.`,
    'buffer.integer.range': (params) =>
      `Saisissez une valeur entre ${String(params?.['minimum'] ?? 0)} et ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `Le pas déclaré est de ${String(params?.['step'] ?? 1)} ; saisissez la réponse.`,
    'buffer.phone.e164': () => 'Utilisez un numéro international, par exemple +14155550123.',
    'buffer.date.nonexistent_day': () => "Ce jour n'existe pas.",
    'buffer.date.format': () => 'Utilisez le format AAAA-MM-JJ.',
  },
  // The three `buffer.decimal.*` sentences name a separator without seeing the parser. German
  // writes a comma; if the field accepts only a full stop, this wording misleads.
  de: {
    'buffer.decimal.one_point': () => 'Verwenden Sie genau ein Dezimaltrennzeichen.',
    'buffer.decimal.digits': () => 'Verwenden Sie nur Ziffern; ein führendes Minus ist optional.',
    'buffer.decimal.fraction_digits': () => 'Verwenden Sie Ziffern nach dem Dezimaltrennzeichen.',
    'buffer.decimal.not_canonical': () =>
      'Diese Zahl lässt sich nicht genau so speichern, wie sie eingegeben wurde.',
    'buffer.integer.digits': () => 'Verwenden Sie nur Ziffern ohne Nachkommastellen.',
    'buffer.integer.no_point': () => 'Eine ganze Zahl hat kein Dezimaltrennzeichen.',
    'buffer.integer.not_safe': () => 'Diese ganze Zahl ist zu groß, um sie sicher zu speichern.',
    'buffer.money.not_amount': () => 'Geben Sie einen Betrag ein.',
    'buffer.money.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('de', scale, {
        one: `Verwenden Sie höchstens ${String(scale)} Nachkommastelle.`,
        other: `Verwenden Sie höchstens ${String(scale)} Nachkommastellen.`,
      });
    },
    'buffer.quantity.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('de', scale, {
        one: `Verwenden Sie höchstens ${String(scale)} Nachkommastelle für die Menge.`,
        other: `Verwenden Sie höchstens ${String(scale)} Nachkommastellen für die Menge.`,
      });
    },
    'buffer.percentage.digits': () =>
      'Verwenden Sie für den Prozentsatz nur Ziffern ohne Nachkommastellen; ein führendes Minus ist optional.',
    'buffer.percentage.no_point': () => 'Ein Prozentsatz hat kein Dezimaltrennzeichen.',
    'buffer.percentage.not_safe': () =>
      'Dieser Prozentsatz ist zu groß, um ihn sicher zu speichern.',
    'buffer.integer.minimum': (params) =>
      `Geben Sie ${String(params?.['minimum'] ?? 0)} oder mehr ein.`,
    'buffer.integer.maximum': (params) =>
      `Geben Sie ${String(params?.['maximum'] ?? 0)} oder weniger ein.`,
    'buffer.integer.range': (params) =>
      `Geben Sie ${String(params?.['minimum'] ?? 0)} bis ${String(params?.['maximum'] ?? 0)} ein.`,
    // `Schritt` is the wizard step in this catalogue (`Schritte`, `Schritt 1 von 3`), so the
    // numeric increment names itself: `Schrittweite`.
    'buffer.integer.step': (params) =>
      `Die angegebene Schrittweite ist ${String(params?.['step'] ?? 1)}; geben Sie die Antwort ein.`,
    'buffer.phone.e164': () =>
      'Verwenden Sie eine internationale Nummer, zum Beispiel +14155550123.',
    'buffer.date.nonexistent_day': () => 'Diesen Tag gibt es nicht.',
    'buffer.date.format': () => 'Verwenden Sie das Format JJJJ-MM-TT.',
  },
  // The three `buffer.decimal.*` sentences name a separator without seeing the parser. Russian
  // writes a comma; if the field accepts only a full stop, this wording misleads.
  ru: {
    'buffer.decimal.one_point': () => 'Используйте один десятичный разделитель.',
    'buffer.decimal.digits': () => 'Используйте только цифры, минус в начале необязателен.',
    'buffer.decimal.fraction_digits': () => 'После десятичного разделителя нужны цифры.',
    'buffer.decimal.not_canonical': () =>
      'Это число нельзя сохранить точно в том виде, в каком оно введено.',
    'buffer.integer.digits': () => 'Используйте только цифры без дробной части.',
    'buffer.integer.no_point': () => 'В целом числе нет десятичного разделителя.',
    'buffer.integer.not_safe': () => 'Это целое число слишком велико для надёжного сохранения.',
    'buffer.money.not_amount': () => 'Укажите сумму.',
    'buffer.money.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('ru', scale, {
        one: `Используйте не более ${String(scale)} знака после запятой.`,
        few: `Используйте не более ${String(scale)} знаков после запятой.`,
        many: `Используйте не более ${String(scale)} знаков после запятой.`,
        other: `Используйте не более ${String(scale)} знаков после запятой.`,
      });
    },
    'buffer.quantity.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('ru', scale, {
        one: `Используйте не более ${String(scale)} знака после запятой для количества.`,
        few: `Используйте не более ${String(scale)} знаков после запятой для количества.`,
        many: `Используйте не более ${String(scale)} знаков после запятой для количества.`,
        other: `Используйте не более ${String(scale)} знаков после запятой для количества.`,
      });
    },
    'buffer.percentage.digits': () =>
      'Для процента используйте только целые цифры, минус в начале необязателен.',
    'buffer.percentage.no_point': () => 'У процента нет десятичного разделителя.',
    'buffer.percentage.not_safe': () => 'Этот процент слишком велик для надёжного сохранения.',
    'buffer.integer.minimum': (params) => `Введите ${String(params?.['minimum'] ?? 0)} или больше.`,
    'buffer.integer.maximum': (params) => `Введите ${String(params?.['maximum'] ?? 0)} или меньше.`,
    'buffer.integer.range': (params) =>
      `Введите от ${String(params?.['minimum'] ?? 0)} до ${String(params?.['maximum'] ?? 0)}.`,
    // `шаг` alone is the wizard step in this catalogue (`Шаги`, `Шаг 1 из 3`), so the numeric
    // increment names itself: `приращения`.
    'buffer.integer.step': (params) =>
      `Заданный шаг приращения: ${String(params?.['step'] ?? 1)}; введите ответ.`,
    'buffer.phone.e164': () => 'Укажите международный номер, например +14155550123.',
    'buffer.date.nonexistent_day': () => 'Такого дня не существует.',
    'buffer.date.format': () => 'Используйте формат ГГГГ-ММ-ДД.',
  },
  // The three `buffer.decimal.*` sentences name a separator without seeing the parser. Italian
  // writes a comma; if the field accepts only a full stop, this wording misleads.
  it: {
    'buffer.decimal.one_point': () => 'Usa un solo separatore decimale.',
    'buffer.decimal.digits': () => 'Usa solo cifre; il segno meno iniziale è facoltativo.',
    'buffer.decimal.fraction_digits': () => 'Dopo il separatore decimale servono delle cifre.',
    'buffer.decimal.not_canonical': () =>
      'Questo numero non può essere salvato esattamente come è stato digitato.',
    'buffer.integer.digits': () => 'Usa solo cifre senza decimali.',
    'buffer.integer.no_point': () => 'Un numero intero non ha separatore decimale.',
    'buffer.integer.not_safe': () =>
      'Questo numero intero è troppo grande per essere salvato in modo sicuro.',
    'buffer.money.not_amount': () => 'Inserisci un importo.',
    'buffer.money.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('it', scale, {
        one: `Usa al massimo ${String(scale)} decimale.`,
        other: `Usa al massimo ${String(scale)} decimali.`,
      });
    },
    'buffer.quantity.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('it', scale, {
        one: `Usa al massimo ${String(scale)} decimale per la quantità.`,
        other: `Usa al massimo ${String(scale)} decimali per la quantità.`,
      });
    },
    'buffer.percentage.digits': () =>
      'Usa solo cifre intere per la percentuale, con un segno meno iniziale facoltativo.',
    'buffer.percentage.no_point': () => 'Una percentuale non ha separatore decimale.',
    'buffer.percentage.not_safe': () =>
      'Questa percentuale è troppo grande per essere salvata in modo sicuro.',
    'buffer.integer.minimum': (params) => `Inserisci ${String(params?.['minimum'] ?? 0)} o più.`,
    'buffer.integer.maximum': (params) => `Inserisci ${String(params?.['maximum'] ?? 0)} o meno.`,
    'buffer.integer.range': (params) =>
      `Inserisci un valore tra ${String(params?.['minimum'] ?? 0)} e ${String(params?.['maximum'] ?? 0)}.`,
    // `passo` is the wizard step in this catalogue (`Passi`, `Passo 1 di 3`), so the numeric
    // increment names itself: `incremento`.
    'buffer.integer.step': (params) =>
      `L'incremento dichiarato è ${String(params?.['step'] ?? 1)}; digita la risposta.`,
    'buffer.phone.e164': () => 'Usa un numero internazionale, per esempio +14155550123.',
    'buffer.date.nonexistent_day': () => 'Quel giorno non esiste.',
    'buffer.date.format': () => 'Usa il formato AAAA-MM-GG.',
  },
  zh: {
    'buffer.decimal.one_point': () => '请只使用一个小数点。',
    'buffer.decimal.digits': () => '请只填写数字，可在开头添加负号。',
    'buffer.decimal.fraction_digits': () => '小数点后请填写数字。',
    'buffer.decimal.not_canonical': () => '该数字无法按所填内容原样保存。',
    'buffer.integer.digits': () => '请只填写整数。',
    'buffer.integer.no_point': () => '整数不带小数点。',
    'buffer.integer.not_safe': () => '该整数过大，无法安全保存。',
    'buffer.money.not_amount': () => '请填写金额。',
    'buffer.money.scale_exceeded': (params) =>
      `最多保留 ${String(params?.['scale'] ?? 0)} 位小数。`,
    'buffer.quantity.scale_exceeded': (params) =>
      `数量最多保留 ${String(params?.['scale'] ?? 0)} 位小数。`,
    'buffer.percentage.digits': () => '百分比请只填写整数，可在开头添加负号。',
    'buffer.percentage.no_point': () => '百分比不带小数点。',
    'buffer.percentage.not_safe': () => '该百分比过大，无法安全保存。',
    'buffer.integer.minimum': (params) => `请填写不小于 ${String(params?.['minimum'] ?? 0)} 的值。`,
    'buffer.integer.maximum': (params) => `请填写不大于 ${String(params?.['maximum'] ?? 0)} 的值。`,
    'buffer.integer.range': (params) =>
      `请填写 ${String(params?.['minimum'] ?? 0)} 到 ${String(params?.['maximum'] ?? 0)} 之间的值。`,
    'buffer.integer.step': (params) =>
      `声明的步长为 ${String(params?.['step'] ?? 1)}；请填写答案。`,
    'buffer.phone.e164': () => '请填写国际号码，例如 +14155550123。',
    'buffer.date.nonexistent_day': () => '该日期不存在。',
    'buffer.date.format': () => '请使用 YYYY-MM-DD 的格式。',
  },
};

/** One refusal in the renderer's words. Both tables are closed, so neither can print a key. */
export function bufferCopy(
  locale: CopyLocale,
  reason: BufferRefusalReason | RestatedBufferReason,
  params: BufferParams,
): string {
  return BUFFER_COPY[locale][reason](params);
}
