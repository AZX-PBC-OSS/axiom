/**
 * `@azx-pbc/axiom-native/copy/ar`: the Arabic catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/ar';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/ar';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words Arabic answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'نعم', no: 'لا' };

/** What separates the members of a list in Arabic. */
const LIST_SEPARATOR: string = '، ';

/** The marks Arabic prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = { group: ',', decimal: '.', minimumGroupingDigits: 1 };

/** The month names Arabic reads, January first. */
const MONTHS: readonly string[] = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

/** What Arabic places between a date and the clock that follows it. */
const INSTANT_GLUE: string = '، ';

/** The unit names Arabic reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { zero: 'ساعات', one: 'ساعة', two: 'ساعتان', few: 'ساعات', many: 'ساعة', other: 'ساعة' },
  minutes: {
    zero: 'دقائق',
    one: 'دقيقة',
    two: 'دقيقتان',
    few: 'دقائق',
    many: 'دقيقة',
    other: 'دقيقة',
  },
  seconds: {
    zero: 'ثوانٍ',
    one: 'ثانية',
    two: 'ثانيتان',
    few: 'ثوانٍ',
    many: 'ثانية',
    other: 'ثانية',
  },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = {
  zero: 'صفوف',
  one: 'صف',
  two: 'صفان',
  few: 'صفوف',
  many: 'صفًا',
  other: 'صف',
};

/** Where Arabic places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'after', gap: '\u00A0' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'م';

/** The byte-size unit symbols Arabic prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = Object.freeze({
  b: 'بايت',
  scaled: ['كيلوبايت', 'ميغابايت', 'غيغابايت', 'تيرابايت'] as const,
});

/** How Arabic writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-month-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns Arabic names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'صورة',
  audio: 'ملف صوتي',
  video: 'فيديو',
  file: 'ملف',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'صور',
  audio: 'ملفات صوتية',
  video: 'مقاطع فيديو',
  file: 'ملفات',
};

/** What Arabic calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: 'نوع لا يقبله هذا الحقل',
  many: 'أنواع ملفات أخرى',
};

/** How Arabic frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: ' أو ',
  grammar: { kind: 'noun-first' },
};

/** The Arabic value vocabulary the display port and the media constraint sentence read. */
const DISPLAY: DisplayWords = {
  yes: YES_NO.yes,
  no: YES_NO.no,
  listSeparator: LIST_SEPARATOR,
  numeric: NUMERIC,
  date: DATE,
  durationUnits: DURATION_FORMS,
  rowNouns: ROW_NOUNS,
  money: MONEY,
  metreSymbol: METRE,
  byteUnits: BYTE_UNITS,
};

/** The sentences only this renderer states, in Arabic. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'أكمل الحقول السابقة المطلوبة لعرض الخيارات.'
      : `أجب عن ${labels.join(LIST_SEPARATOR)} أولًا لعرض الخيارات.`,
  screenUnavailable: (screenId) => `لا يمكن إرسال هذا النموذج (${screenId}).`,
  positionClear: (label) => `مسح ${label}`,
  searchOptions: (label) => `البحث في ${label}`,
  stepPrevious: () => 'السابق',
  stepNext: () => 'التالي',
  timeFormat: () => 'استخدم الصيغة HH:MM أو HH:MM:SS.',
  instantFormat: () => 'استخدم الصيغة YYYY-MM-DDTHH:mm:ss.sssZ.',
  cacheLoading: () => 'جارٍ فتح النموذج المحفوظ…',
  cacheOpenFailed: () => 'تعذّر فتح هذا النموذج من الذاكرة.',
  cacheOpenFailedDetail: () =>
    'تعذّرت قراءة النسخة المحفوظة. حاول مجددًا، وابحث عن تحديث إذا استمر الفشل.',
  cacheReopenFailed: () => 'تعذّرت إعادة فتح الذاكرة. إجاباتك ما زالت على هذه الشاشة.',
  cacheOffline: () => 'تعذّر فتح هذا النموذج دون اتصال.',
  cacheRetry: () => 'حاول مجددًا',
  cacheSubmit: () => 'إرسال',
  cacheSubmitWriteFailed: () =>
    'رفضت الذاكرة الحفظ. إجاباتك ما زالت على هذه الشاشة، لذا حاول مجددًا.',
  cacheSubmitInvalid: () => 'تعذّر إرسال النموذج. راجع الحقول المميزة وحاول مجددًا.',
  cacheSavedQueued: () => 'تم الحفظ على هذا الجهاز. سيتم الإرسال عند عودة الاتصال.',
  cacheSavedExisting: () => 'هذا محفوظ مسبقًا على هذا الجهاز. سيتم الإرسال عند عودة الاتصال.',
  cacheDraftTitle: () => 'هل تريد متابعة إجاباتك المحفوظة؟',
  cacheDraftBody: (updatedAt) =>
    `لديك إجابات محفوظة من ${draftTimestampText(updatedAt, DATE)}. يمكنك متابعتها أو البدء من جديد.`,
  cacheDraftResume: () => 'متابعة الإجابات المحفوظة',
  cacheDraftDiscard: () => 'البدء من جديد',
  cacheDraftDiscardFailed: () => 'تعذّر حذف إجاباتك المحفوظة. ما زالت على هذا الجهاز، فحاول مجددًا.',
  cacheDraftReadFailed: () =>
    'تعذّرت قراءة إجاباتك المحفوظة. لم يُستبدل شيء على هذا الجهاز، فحاول مجددًا.',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'النموذج المحفوظ لا يطابق النسخة المتوقعة. ابحث عن تحديث وحاول مجددًا.';
      case 'no_record_date':
        return 'يحتاج هذا النموذج إلى تاريخ سجل ليُفتح دون اتصال. افتحه مع تحديد تاريخ.';
      case 'table_digest_missing':
        return 'تعذّر التحقق من جدول يحتاجه هذا النموذج على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
      case 'table_digest_mismatch':
        return 'جدول محفوظ لا يطابق النموذج الذي يستخدمه. ابحث عن تحديث وحاول مجددًا.';
      case 'table_missing':
        return 'جدول يحتاجه هذا النموذج غير محفوظ بعد على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
      case 'table_stale':
        return 'جدول محفوظ قديم بالنسبة لهذا السجل. ابحث عن تحديث وحاول مجددًا.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return 'النسخة المحفوظة لا تطابق النسخة المتوقعة، لذلك لم يتم التثبيت. ابحث عن تحديث وحاول مجددًا.';
      case 'artifact_conflict':
        return 'توجد مسبقًا نسخة مختلفة من هذا النموذج على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
      case 'dataset_digest_mismatch':
        return 'جدول لا يطابق النموذج الذي يستخدمه، لذلك لم يتم تثبيت شيء. ابحث عن تحديث وحاول مجددًا.';
      case 'dataset_conflict':
        return 'توجد مسبقًا نسخة مختلفة من جدول على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
      case 'dataset_unpinned':
        return 'يحمل التحديث جدولًا لا يستخدمه هذا النموذج، لذلك لم يتم تثبيت شيء. ابحث عن تحديث وحاول مجددًا.';
    }
  },
};

/**
 * The byte and type tables this catalogue's media constraint sentence is bound to.
 *
 * Every formatter answers in this file's language, which is the only one its sentence states.
 */
const MEDIA_FORMATTERS: MediaConstraintFormatters = {
  formatBytes: (bytes) => bytesText(bytes, NUMERIC, BYTE_UNITS),
  mediaTypeName: (_locale, mediaType) => mediaTypeNameIn(MEDIA, mediaType),
  mediaTypePlural: (_locale, mediaType) => mediaTypePluralIn(MEDIA, mediaType),
  mediaTypeSeparator: () => MEDIA.separator,
};

/** Everything the Arabic catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'ar',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The Arabic catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The Arabic catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}
