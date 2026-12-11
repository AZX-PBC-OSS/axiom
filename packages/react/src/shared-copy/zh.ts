import { assertNever } from '@azx-pbc/axiom-runtime';
import { bufferCopy } from './buffer.js';
import { DURATION_UNIT_LABELS } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import { countForm } from './plural.js';
import { SIGNED_COPY } from './signature.js';

/** The Chinese sentences this catalogue shares with every renderer. */
export const zh: SharedFormCopy = {
  required: (label, rowName) =>
    rowName === undefined ? `${label}为必填项` : `${rowName}中的${label}为必填项`,
  cardinality: (label, bound, count, limit) => {
    // 下限为零时不会被违反，因此没有要显示的句子。
    if (bound === 'minItems' && limit === 0) return undefined;
    const noun = (value: number): string => countForm('zh', value, { other: '行' });
    return bound === 'minItems'
      ? `${label}至少需要 ${String(limit)} ${noun(limit)}。当前有 ${String(count)} ${noun(count)}。`
      : `${label}最多允许 ${String(limit)} ${noun(limit)}。当前有 ${String(count)} ${noun(count)}。`;
  },
  invalidValue: (label) => `${label}：不再提供该值`,
  unavailableOption: (label) => `${label}：此记录不能选择该选项`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `无法确认${optionLabel}是否可用于${label}。服务器尚未答复。`
      : `无法确认${optionLabel}是否可用于${label}。此处无法完成这项检查。`,
  withheldMessage: () => '此输入不符合受限要求。',
  deferredValue: () => '已延后：服务器未提供该值，因此此处尚无答复。',
  notEditable: (label, access) => {
    switch (access) {
      case 'masked':
        return `${label}：该值对你不可见。`;
      case 'hidden':
        return `${label}：该值不显示。`;
      case 'write_only':
        return `${label}：可以填写，但无法读回。`;
      case 'read_only':
      case 'read_write':
        return `${label}不可编辑`;
      default:
        return assertNever(access);
    }
  },
  rowKey: (label, rowName) =>
    rowName === undefined
      ? `${label}：有两行使用了同一个键。请修改其中一行，使每行各不相同。`
      : `${label}：另一行已使用${rowName}。请换一个。`,
  notAnswered: (label, rowName) =>
    rowName === undefined ? `${label}尚未回答。` : `${rowName}中的${label}尚未回答。`,
  rowAdded: (position, total) => `已添加第 ${String(position)} 行，共 ${String(total)} 行。`,
  requiredMarker: () => '必填',
  signed: SIGNED_COPY.zh,
  rowCount: (label, expected, actual, source, reason, ceiling) => {
    const noun = (value: number): string => countForm('zh', value, { other: '行' });
    return reason === undefined
      ? `${label}：按 ${source} 应为 ${String(expected)} ${noun(expected)}，当前记录有 ${String(actual)} ${noun(actual)}。`
      : reason === 'ceiling'
        ? `${label}：按 ${source} 计算的行数超过上限 ${String(ceiling ?? expected)}。`
        : `${label}：按 ${source} 计算的行数不是有效的整数。`;
  },
  captureSignature: (label) => `签署${label}`,
  captureFailed: () => '未获取到签名。',
  signerFailed: () => '签名面板已停止响应。',
  signatureUnavailable: (label) => `${label}无法在此设备上签名。`,
  attachMedia: () => '添加文件',
  removeMedia: (name) => `移除${name}`,
  mediaFailed: () => '文件未添加。',
  scanBarcode: (label) => `扫描${label}的条形码`,
  barcodeScanning: () => '正在扫描条形码……',
  barcodeFailed: () => '无法扫描条形码。请手动输入代码。',
  formRenderError: () => '无法显示此表单。已填写的答案仍会保留。',
  sectionToggle: (title, expanded) =>
    title === undefined
      ? expanded
        ? '收起区块'
        : '展开区块'
      : expanded
        ? `${title}：收起`
        : `${title}：展开`,
  stepsLabel: () => '步骤',
  stepAnnouncement: (position, total, title) =>
    `第 ${String(position)} 步，共 ${String(total)} 步：${title}`,
  stepStateCurrent: () => '当前页',
  stepStateComplete: () => '已完成',
  stepStateUnvisited: () => '未访问',
  stepStateBlocked: (count) => countForm('zh', count, { other: `待修正 ${String(count)} 项` }),
  rowsEmpty: () => '没有行。',
  nestedListRefused: () => '该列表包含行内行，当前版本尚不支持显示。请将内层列表移到表单的顶层。',
  rowRemoved: (count) =>
    count === 0
      ? '已删除该行，列表为空。'
      : countForm('zh', count, { other: `已删除该行，还剩 ${String(count)} 行。` }),
  rowAtPosition: (position) => `位于第 ${String(position)} 行`,
  addRow: () => '添加行',
  removeRow: (name) => `删除该行：${name}`,
  rowRemoveFailed: () => '未删除该行。',
  rowAddFailed: () => '未添加行。',
  rowRefused: () => '记录拒绝了该修改',
  loadingOptions: () => '正在加载选项……',
  optionsFailed: () => '选项未加载。',
  loadMoreOptions: () => '加载更多选项',
  rankMoveUp: (label) => `上移${label}`,
  rankMoveDown: (label) => `下移${label}`,
  rankRemove: (label) => `移除${label}`,
  rankMoved: (label, position, total) =>
    `${label} 现在位于第 ${String(position)} 位，共 ${String(total)} 项。`,
  integerStep: (label, direction) => (direction === 'increase' ? `增加${label}` : `减少${label}`),
  durationUnit: (unit) => DURATION_UNIT_LABELS.zh[unit],
  addressLine1: () => '地址行 1',
  addressLine2: () => '地址行 2',
  addressCity: () => '城市',
  addressRegion: () => '省/州',
  addressPostalCode: () => '邮政编码',
  addressCountry: () => '国家',
  coordinateLatitude: () => '纬度',
  coordinateLongitude: () => '经度',
  coordinateRange: (low, high) => `${low} 至 ${high}`,
  coordinateOutOfRange: (member, low, high) => `${member}必须介于 ${low} 和 ${high} 之间。`,
  coordinateNotDecimal: (member) => `${member}：请填写小数，例如 -33.8688。`,
  positionCapture: (label) => `使用我的位置填写${label}`,
  positionRequesting: () => '正在获取位置……',
  positionIdleHint: () => '可以使用当前位置，也可以在下方填写坐标。',
  positionManualHint: () => '请在下方填写坐标。',
  positionDenied: () => '位置权限已被拒绝。请在下方填写坐标。',
  positionUnavailable: () => '此设备无法提供位置。请在下方填写坐标。',
  positionTimedOut: () => '获取位置超时。请在下方填写坐标。',
  positionFailed: () => '无法获取位置。',
  positionInvalidReading: () => '设备返回的位置超出有效范围。请在下方填写坐标。',
  buffer: (reason, params) => bufferCopy('zh', reason, params),
  emptyOptions: () => '没有可用的选项。',
  noMatches: () => '没有匹配该搜索的选项。',
};
