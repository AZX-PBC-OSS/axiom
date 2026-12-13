import { assertNever } from '@azx-pbc/axiom-runtime';
import type { BufferWords } from './buffer.js';
import type { DurationUnitLabels } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import type {
  MediaConstraint,
  MediaConstraintFormatters,
  MediaSentences,
} from './media-constraint-core.js';
import { bindMediaConstraint } from './media-constraint-core.js';
import { countForm, countedText } from './plural.js';
import type { PluralForms } from './plural.js';
import { signedTimeTextWithOrder } from './signature-core.js';

/** The Arabic words for one refused buffered entry. */
const BUFFER_WORDS = Object.freeze<BufferWords>({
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
});

/** The Arabic unit name a duration control shows beside its entry. */
const DURATION_UNIT_LABELS = Object.freeze<DurationUnitLabels>({
  hours: 'ساعات',
  minutes: 'دقائق',
  seconds: 'ثوانٍ',
});

/** The Arabic frames a media constraint sentence is written in. */
const MEDIA_SENTENCES = Object.freeze<MediaSentences>({
  accepted: (label, admitted, fileType) => `${label} يقبل ${admitted}. هذا الملف ${fileType}.`,
  bytes: (label, member, size, bound) =>
    member === 'minBytes'
      ? `${label} حجمه ${size}؛ الحد الأدنى ${bound}.`
      : `${label} حجمه ${size}؛ الحد الأقصى ${bound}.`,
});

/**
 * A captured instant as the short civil reading an Arabic signature line states:
 * `02/09/2026 11:00 UTC`.
 */
export function signedTimeText(iso: string): string {
  return signedTimeTextWithOrder(iso, 'day-first');
}

/** The Arabic media constraint sentence, bound to a renderer's byte and media-type tables. */
export function createMediaConstraint(formatters: MediaConstraintFormatters): MediaConstraint {
  return bindMediaConstraint('ar', MEDIA_SENTENCES, formatters);
}

/** The Arabic sentences, frozen where they are written. */
const SHARED_COPY: SharedFormCopy = Object.freeze<SharedFormCopy>({
  required: (label, rowName) =>
    rowName === undefined ? `${label} مطلوب` : `${label} في ${rowName} مطلوب`,
  cardinality: (label, bound, count, limit) => {
    // الحد الأدنى صفر لا يمكن أن يُخالف، فلا جملة تُعرض.
    if (bound === 'minItems' && limit === 0) return undefined;
    // `يلزم` governs a nominative subject and `يحتاج إلى` a genitive one, so both duals are
    // `صفين`; `يحتوي على` also governs the genitive. No dual states a numeral, while every other
    // category keeps its count.
    const nounForms = (dual: string): PluralForms => ({
      zero: 'صفوف',
      one: 'صف',
      two: dual,
      few: 'صفوف',
      many: 'صفًا',
      other: 'صف',
    });
    const minimumText = countedText('ar', limit, nounForms('صفين'));
    const maximumText = countedText('ar', limit, nounForms('صفين'));
    const countText = countedText('ar', count, nounForms('صفين'));
    return bound === 'minItems'
      ? `${label} يحتاج إلى ${minimumText} على الأقل. فيه ${countText}.`
      : `${label} يسمح بـ ${maximumText} كحد أقصى. فيه ${countText}.`;
  },
  invalidValue: (label) => `${label} لم يعد يعرض هذه القيمة`,
  unavailableOption: (label) => `${label} لا يمكن اختياره مع هذا السجل`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `تعذّر التحقق من توفر ${optionLabel} في ${label}. لم يردّ الخادم بعد.`
      : `تعذّر التحقق من توفر ${optionLabel} في ${label}. لم يُحسم الفحص هنا.`,
  withheldMessage: () => 'لا يستوفي هذا الإدخال متطلبًا مقيدًا.',
  deferredValue: () => 'مؤجّل — حجب الخادم هذه القيمة، لذلك لم تُجب هنا.',
  notEditable: (label, access) => {
    switch (access) {
      case 'masked':
        return `${label}: القيمة مخفية عنك`;
      case 'hidden':
        return `${label}: القيمة غير معروضة`;
      case 'write_only':
        return `${label}: يمكنك إضافة قيمة لكن لا يمكنك قراءتها مرة أخرى`;
      case 'read_only':
      case 'read_write':
        return `${label} غير قابل للتحرير`;
      default:
        return assertNever(access);
    }
  },
  rowKey: (label, rowName) =>
    rowName === undefined
      ? `${label}: صفّان يستخدمان المفتاح نفسه. غيّر أحدهما ليكون كل صف مميزًا.`
      : `${label}: صف آخر يستخدم ${rowName} بالفعل. اختر اسمًا مختلفًا.`,
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label} لا يزال بحاجة إلى إجابة.`
      : `${label} في ${rowName} لا يزال بحاجة إلى إجابة.`,
  rowAdded: (position, total) => `تمت إضافة الصف ${String(position)} من ${String(total)}.`,
  requiredMarker: () => 'مطلوب',
  signed: (at, covered) => {
    const parts = ['موقّع'];
    if (at !== undefined) parts.push(signedTimeText(at));
    if (covered !== undefined) {
      // The phrase is a nominative subject, so the dual is `حقلان` with the dual adjective and
      // no numeral; every other category keeps its count.
      parts.push(
        countedText('ar', covered, {
          zero: 'حقول مغطاة',
          one: 'حقل مغطى',
          two: 'حقلان مغطيان',
          few: 'حقول مغطاة',
          many: 'حقلًا مغطى',
          other: 'حقل مغطى',
        }),
      );
    }
    return parts.join(' · ');
  },
  rowCount: (label, expected, actual, source, reason, ceiling) => {
    // `كان` puts its predicate in the accusative, so the expected dual is `صفين`; `يحتوي على`
    // governs the genitive, so the actual dual is the same oblique form. The dual states no
    // numeral, while every other category keeps its count.
    const expectedText = countedText('ar', expected, {
      zero: 'صفوف',
      one: 'صف',
      two: 'صفين',
      few: 'صفوف',
      many: 'صفًا',
      other: 'صف',
    });
    const actualText = countedText('ar', actual, {
      zero: 'صفوف',
      one: 'صف',
      two: 'صفين',
      few: 'صفوف',
      many: 'صفًا',
      other: 'صف',
    });
    return reason === undefined
      ? `${label}: كان المتوقع ${expectedText} من ${source}؛ السجل يحتوي على ${actualText}.`
      : reason === 'ceiling'
        ? `${label}: عدد الصفوف ${source} يتجاوز الحد ${String(ceiling ?? expected)}.`
        : `${label}: عدد الصفوف ${source} ليس عددًا صحيحًا صالحًا.`;
  },
  captureSignature: (label) => `توقيع ${label}`,
  captureFailed: () => 'لم يُلتقط أي توقيع.',
  signerFailed: () => 'توقّف لوح التوقيع عن الاستجابة.',
  signatureUnavailable: (label) => `تعذّر توقيع ${label} على هذا الجهاز.`,
  attachMedia: () => 'إرفاق ملف',
  removeMedia: (name) => `إزالة ${name}`,
  mediaFailed: () => 'لم يُرفق الملف.',
  scanBarcode: (label) => `مسح الرمز الشريطي لـ ${label}`,
  barcodeScanning: () => 'جارٍ مسح الرمز الشريطي…',
  barcodeFailed: () => 'تعذّر مسح الرمز الشريطي. أدخل الرمز يدويًا.',
  formRenderError: () => 'تعذّر عرض هذا النموذج. الإجابات المُدخلة ما زالت محفوظة.',
  sectionToggle: (title, expanded) =>
    title === undefined
      ? `${expanded ? 'إخفاء' : 'إظهار'} القسم`
      : `${title}: ${expanded ? 'إخفاء' : 'إظهار'}`,
  stepsLabel: () => 'الخطوات',
  stepAnnouncement: (position, total, title) =>
    `الخطوة ${String(position)} من ${String(total)}: ${title}`,
  stepStateCurrent: () => 'الصفحة الحالية',
  stepStateComplete: () => 'مكتملة',
  stepStateUnvisited: () => 'لم تُزر بعد',
  stepStateBlocked: (count) =>
    countForm('ar', count, {
      // The element is the subject of the phrase, so the dual is `عنصران`.
      zero: `${String(count)} عناصر للإصلاح`,
      one: 'عنصر واحد للإصلاح',
      two: 'عنصران للإصلاح',
      few: `${String(count)} عناصر للإصلاح`,
      many: `${String(count)} عنصرًا للإصلاح`,
      other: `${String(count)} عنصر للإصلاح`,
    }),
  rowsEmpty: () => 'لا توجد صفوف.',
  nestedListRefused: () =>
    'هذه القائمة تحتوي على صفوف داخل صفوف، ولا يعرض هذا الإصدار ذلك بعد. انقل القائمة الداخلية إلى المستوى الأعلى من النموذج.',
  rowRemoved: (count) =>
    count === 0
      ? 'تمت إزالة الصف. لم تبقَ صفوف.'
      : `تمت إزالة الصف. بقي ${countedText('ar', count, {
          // `بقي` leaves the remaining row as its nominative subject, so the dual is `صفان`
          // with no numeral; every other category keeps its count.
          one: 'صف',
          two: 'صفان',
          few: 'صفوف',
          many: 'صفًا',
          other: 'صف',
        })}.`,
  rowAtPosition: (position) => `في الموضع ${String(position)}`,
  addRow: () => 'إضافة صف',
  removeRow: (name) => `إزالة الصف ${name}`,
  rowRemoveFailed: () => 'لم تُزل الصف.',
  rowAddFailed: () => 'لم تُضف الصف.',
  rowRefused: () => 'رفض السجل التغيير',
  loadingOptions: () => 'جارٍ تحميل الخيارات…',
  optionsFailed: () => 'لم تُحمَّل الخيارات.',
  loadMoreOptions: () => 'تحميل المزيد من الخيارات',
  rankMoveUp: (label) => `نقل ${label} لأعلى`,
  rankMoveDown: (label) => `نقل ${label} لأسفل`,
  rankRemove: (label) => `إزالة ${label}`,
  rankMoved: (label, position, total) =>
    `${label} أصبح الآن في الموضع ${String(position)} من ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `زيادة ${label}` : `إنقاص ${label}`,
  durationUnit: (unit) => DURATION_UNIT_LABELS[unit],
  addressLine1: () => 'السطر 1',
  addressLine2: () => 'السطر 2',
  addressCity: () => 'المدينة',
  addressRegion: () => 'المنطقة / الولاية',
  addressPostalCode: () => 'الرمز البريدي',
  addressCountry: () => 'الدولة',
  coordinateLatitude: () => 'خط العرض',
  coordinateLongitude: () => 'خط الطول',
  coordinateRange: (low, high) => `بين ${low} و${high}`,
  coordinateOutOfRange: (member, low, high) => `${member} يجب أن يكون بين ${low} و${high}.`,
  coordinateNotDecimal: (member) => `${member}: أدخل رقمًا عشريًا، مثل -33.8688.`,
  positionCapture: (label) => `استخدم موقعي الحالي لـ ${label}`,
  positionRequesting: () => 'جارٍ طلب موقعك…',
  positionIdleHint: () => 'استخدم موقعك الحالي أو أدخل الإحداثيات أدناه.',
  positionManualHint: () => 'أدخل الإحداثيات أدناه.',
  positionDenied: () => 'تم رفض إذن الموقع. أدخل الإحداثيات أدناه.',
  positionUnavailable: () => 'لا يمكن لهذا الجهاز تحديد الموقع. أدخل الإحداثيات أدناه.',
  positionTimedOut: () => 'انتهت مهلة طلب الموقع. أدخل الإحداثيات أدناه.',
  positionFailed: () => 'تعذّرت قراءة الموقع.',
  positionInvalidReading: () => 'أعاد الجهاز موضعًا خارج النطاق الصالح. أدخل الإحداثيات أدناه.',
  buffer: (reason, params) => BUFFER_WORDS[reason](params),
  emptyOptions: () => 'لا توجد خيارات معروضة.',
  noMatches: () => 'لا يوجد أي خيار يطابق هذا البحث.',
});

/** The Arabic sentences this catalogue shares with every renderer, as one frozen singleton. */
export function sharedFormCopy(): SharedFormCopy {
  return SHARED_COPY;
}
