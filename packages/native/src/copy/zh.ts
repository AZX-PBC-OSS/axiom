/**
 * `@azx-pbc/axiom-native/copy/zh`: the Chinese catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/zh';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/zh';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words Chinese answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: '是', no: '否' };

/** What separates the members of a list in Chinese. */
const LIST_SEPARATOR: string = '、';

/** The marks Chinese prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = { group: ',', decimal: '.', minimumGroupingDigits: 1 };

/** What Chinese places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ' ';

/** The unit names Chinese reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { other: '小时' },
  minutes: { other: '分钟' },
  seconds: { other: '秒' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = { other: '行' };

/** Where Chinese places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'before', gap: '' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = '米';

/** The byte-size unit symbols Chinese prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = Object.freeze({
  b: '字节',
  scaled: ['KB', 'MB', 'GB', 'TB'] as const,
});

/** How Chinese writes a civil date. */
const DATE: DateWords = { kind: 'cjk', dateTimeGlue: INSTANT_GLUE };

/** The media nouns Chinese names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: '图片',
  audio: '音频文件',
  video: '视频',
  file: '文件',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: '图片',
  audio: '音频文件',
  video: '视频',
  file: '文件',
};

/** What Chinese calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: '此字段不接受的文件类型',
  many: '其他文件类型',
};

/** How Chinese frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: '或',
  grammar: { kind: 'typename-first' },
};

/** The Chinese value vocabulary the display port and the media constraint sentence read. */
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

/** The sentences only this renderer states, in Chinese. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? '请先填写所需的前置字段以查看选项。'
      : `请先填写${labels.join(LIST_SEPARATOR)}以查看选项。`,
  screenUnavailable: (screenId) => `无法提交此表单（${screenId}）。`,
  positionClear: (label) => `清除${label}`,
  searchOptions: (label) => `搜索${label}`,
  stepPrevious: () => '上一步',
  stepNext: () => '下一步',
  timeFormat: () => '请使用 HH:MM 或 HH:MM:SS 的格式。',
  instantFormat: () => '请使用 YYYY-MM-DDTHH:mm:ss.sssZ 的格式。',
  cacheLoading: () => '正在打开已保存的表单……',
  cacheOpenFailed: () => '无法从本地存储打开此表单。',
  cacheOpenFailedDetail: () => '无法读取已保存的副本。请重试；如果仍然失败，请检查更新。',
  cacheReopenFailed: () => '无法重新打开本地存储。你的回答仍在此屏幕上。',
  cacheOffline: () => '无法离线打开此表单。',
  cacheRetry: () => '重试',
  cacheSubmit: () => '提交',
  cacheSubmitWriteFailed: () => '本地存储拒绝写入。你的回答仍在此屏幕上，请重试。',
  cacheSubmitInvalid: () => '表单无法提交。请检查标记的字段并重试。',
  cacheSavedQueued: () => '已保存到此设备，网络恢复后发送。',
  cacheSavedExisting: () => '此内容之前已保存到此设备，网络恢复后发送。',
  cacheDraftTitle: () => '继续已保存的回答？',
  cacheDraftBody: (updatedAt) =>
    `你在 ${draftTimestampText(updatedAt, DATE)} 保存过回答。可以继续，也可以重新开始。`,
  cacheDraftResume: () => '继续已保存的回答',
  cacheDraftDiscard: () => '重新开始',
  cacheDraftDiscardFailed: () => '无法删除已保存的回答。它们仍在此设备上，请重试。',
  cacheDraftReadFailed: () => '无法读取已保存的回答。此设备上的内容未被替换，请重试。',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return '已保存的表单与预期副本不一致。请检查更新并重试。';
      case 'no_record_date':
        return '此表单需要记录日期才能离线打开。请在设置日期后打开。';
      case 'table_digest_missing':
        return '此表单需要的表格无法在此设备上验证。请检查更新并重试。';
      case 'table_digest_mismatch':
        return '已保存的表格与此表单不一致。请检查更新并重试。';
      case 'table_missing':
        return '此表单需要的表格尚未保存到此设备。请检查更新并重试。';
      case 'table_stale':
        return '已保存的表格对此记录已过期。请检查更新并重试。';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return '已保存的表单与预期副本不一致，因此未安装。请检查更新并重试。';
      case 'artifact_conflict':
        return '此设备上已存在另一个表单副本。请检查更新并重试。';
      case 'dataset_digest_mismatch':
        return '表格与此表单不一致，因此未安装任何内容。请检查更新并重试。';
      case 'dataset_conflict':
        return '此设备上已存在另一个表格副本。请检查更新并重试。';
      case 'dataset_unpinned':
        return '更新包含此表单未使用的表格，因此未安装任何内容。请检查更新并重试。';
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

/** Everything the Chinese catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'zh',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The Chinese catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The Chinese catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}
