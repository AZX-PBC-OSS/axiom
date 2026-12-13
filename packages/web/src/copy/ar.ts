/**
 * `@azx-pbc/axiom-web/copy/ar`: the Arabic catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for Arabic, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/ar';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { ar } from 'date-fns/locale/ar';
import { COUNTRY_NAMES } from '../format/country-names/ar.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in Arabic. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => 'لم تعد القيمة المحددة معروضة',
  withheldValue: () => 'القيمة محجوبة.',
  unanswered: (count) =>
    countForm('ar', count, {
      // The element is the subject of the clause, so the dual is `عنصران`.
      zero: `${String(count)} عناصر لم تُجب بعد.`,
      one: 'عنصر واحد لم يُجب بعد.',
      two: 'عنصران لم يُجبا بعد.',
      few: `${String(count)} عناصر لم تُجب بعد.`,
      many: `${String(count)} عنصرًا لم يُجب بعد.`,
      other: `${String(count)} عنصر لم يُجب بعد.`,
    }),
  summaryHeading: () => 'يرجى مراجعة النموذج',
  mediaTooLarge: (size, limit) => `حجم الملف ${size}؛ الحد ${limit}.`,
  mediaServerRefused: () => 'رفض الخادم هذا الملف.',
  rowHeading: (position, key) =>
    key === '' ? `الصف ${String(position)}` : `الصف ${String(position)}: ${key}`,
  writeRefused: () => 'رُفض هذا التغيير وبقيت القيمة كما كانت.',
  rankAdd: () => 'إضافة خيار…',
  rankEmpty: () => 'اختر خيارًا للترتيب.',
  rankAddTo: (label) => `${label}: إضافة خيار`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `تمت إزالة ${label}. لم تبقَ خيارات.`
      : countForm('ar', remaining, {
          // The option is the nominative subject of `بقي`, so the dual is `خياران`.
          one: `تمت إزالة ${label}. بقي خيار واحد.`,
          two: `تمت إزالة ${label}. بقي خياران.`,
          few: `تمت إزالة ${label}. بقي ${String(remaining)} خيارات.`,
          many: `تمت إزالة ${label}. بقي ${String(remaining)} خيارًا.`,
          other: `تمت إزالة ${label}. بقي ${String(remaining)} خيار.`,
        }),
  quantityAmount: (label) => `${label}: المبلغ`,
  quantityUnit: (label) => `${label}: الوحدة`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `زيادة ${label} بمقدار واحد` : `إنقاص ${label} بمقدار واحد`,
  percentageSign: () => '٪',
  addressCountryPlaceholder: () => 'اختر دولة…',
  memberScope: (label) => `في ${label}`,
  positionAccuracyLabel: () => 'الدقة',
  positionCapturedAtLabel: () => 'تم الالتقاط',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => 'اختر خيارًا…',
  freeformTagsHint: () => 'افصل بين الإدخالات بفواصل.',
  freeformTagsCount: (count) =>
    countForm('ar', count, {
      // A count standing alone states the nominative dual `إدخالان`.
      zero: `${String(count)} إدخالات.`,
      one: 'إدخال واحد.',
      two: 'إدخالان.',
      few: `${String(count)} إدخالات.`,
      many: `${String(count)} إدخالًا.`,
      other: `${String(count)} إدخال.`,
    }),
  deprecatedSuffix: () => ' (مهملة)',
  comboboxHint: () => 'اكتب لتضييق القائمة ثم اضغط Enter لاختيار الخيار المميز.',
};

/** The parts of an Arabic catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'ar',
    calendar: ar,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete Arabic catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The Arabic catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh Arabic catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };
