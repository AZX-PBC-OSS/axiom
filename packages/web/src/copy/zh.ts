/**
 * `@azx-pbc/axiom-web/copy/zh`: the Chinese catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for Chinese, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/zh';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { zhCN } from 'date-fns/locale/zh-CN';
import { COUNTRY_NAMES } from '../format/country-names/zh.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in Chinese. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => '已选的值不再提供',
  withheldValue: () => '该值未提供。',
  unanswered: (count) => countForm('zh', count, { other: `还有 ${String(count)} 项未回答。` }),
  summaryHeading: () => '请检查表单',
  mediaTooLarge: (size, limit) => `该文件为 ${size}，上限为 ${limit}。`,
  mediaServerRefused: () => '服务器已拒绝该文件。',
  rowHeading: (position, key) =>
    key === '' ? `第 ${String(position)} 行` : `第 ${String(position)} 行：${key}`,
  writeRefused: () => '该修改已被拒绝，值保持原样。',
  rankAdd: () => '添加选项……',
  rankEmpty: () => '请选择一个选项进行排序。',
  rankAddTo: (label) => `${label}：添加选项`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `已移除${label}，列表为空。`
      : countForm('zh', remaining, {
          other: `已移除${label}，还剩 ${String(remaining)} 个选项。`,
        }),
  quantityAmount: (label) => `${label}：数量`,
  quantityUnit: (label) => `${label}：单位`,
  quantityStep: (label, direction) => (direction === 'increase' ? `${label}加一` : `${label}减一`),
  percentageSign: () => '%',
  addressCountryPlaceholder: () => '请选择国家……',
  memberScope: (label) => `所属：${label}`,
  positionAccuracyLabel: () => '精度',
  positionCapturedAtLabel: () => '获取时间',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => '请选择一个选项……',
  freeformTagsHint: () => '多个条目请用英文逗号分隔。',
  freeformTagsCount: (count) => countForm('zh', count, { other: `${String(count)} 条。` }),
  deprecatedSuffix: () => '（已弃用）',
  comboboxHint: () => '输入文字可缩小列表范围，然后按 Enter 键选择高亮选项。',
};

/** The parts of a Chinese catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'zh',
    calendar: zhCN,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete Chinese catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The Chinese catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh Chinese catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };
