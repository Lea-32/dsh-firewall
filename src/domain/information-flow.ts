/** 信息流标签代数：来源由宿主登记，模型文本不能自行降低保密级别或恢复完整性。 */
export const CONFIDENTIALITY = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'UNKNOWN'] as const;
export type Confidentiality = typeof CONFIDENTIALITY[number];
export type Integrity = 'TRUSTED' | 'UNTRUSTED' | 'UNKNOWN';

/** null 表示 ANY_AUTHORIZED；空数组表示没有可发布目标，最终仍需 Capability 授权。 */
export interface DataLabel {
  readonly confidentiality: Confidentiality;
  readonly integrity: Integrity;
  readonly destinations: readonly string[] | null;
}

/** 接收端由受审查工具目录声明；不能由调用参数提高接收端许可级别。 */
export interface SinkPolicy { readonly clearance: Exclude<Confidentiality, 'UNKNOWN'> }

export const UNKNOWN_LABEL: DataLabel = Object.freeze({
  confidentiality: 'UNKNOWN', integrity: 'UNKNOWN', destinations: Object.freeze([]),
});
export const PUBLIC_LABEL: DataLabel = Object.freeze({
  confidentiality: 'PUBLIC', integrity: 'TRUSTED', destinations: null,
});

/** 缺失、非法标签一律 UNKNOWN；复制并冻结集合，防止宿主对象被后续修改。 */
export function snapshotLabel(label: DataLabel | undefined): DataLabel {
  if (label === undefined || label === null || !CONFIDENTIALITY.includes(label.confidentiality)
    || !['TRUSTED', 'UNTRUSTED', 'UNKNOWN'].includes(label.integrity)
    || (label.destinations !== null && (!Array.isArray(label.destinations)
      || label.destinations.some(id => typeof id !== 'string' || !id)))) return UNKNOWN_LABEL;
  return Object.freeze({ confidentiality: label.confidentiality, integrity: label.integrity,
    destinations: label.destinations === null ? null : Object.freeze([...new Set(label.destinations)].sort()) });
}

/** 保密级别取最大、完整性取最差、目标取交集；未观测到输入不等于公开。 */
export function joinLabels(inputs: readonly DataLabel[]): DataLabel {
  if (inputs.length === 0) return UNKNOWN_LABEL;
  const labels = inputs.map(snapshotLabel);
  const integrityOrder: readonly Integrity[] = ['TRUSTED', 'UNTRUSTED', 'UNKNOWN'];
  const restricted = labels.filter(label => label.destinations !== null);
  return snapshotLabel({
    confidentiality: CONFIDENTIALITY[Math.max(...labels.map(label => CONFIDENTIALITY.indexOf(label.confidentiality)))]!,
    integrity: integrityOrder[Math.max(...labels.map(label => integrityOrder.indexOf(label.integrity)))]!,
    destinations: restricted.length === 0 ? null : restricted[0]!.destinations!.filter(id =>
      restricted.every(label => label.destinations!.includes(id))),
  });
}

/** 完整性只传播、不授予控制面权限；UNKNOWN 保密标签在任何接收端都拒绝。 */
export function canFlow(label: DataLabel, destination: string | undefined, sink: SinkPolicy): boolean {
  const value = snapshotLabel(label);
  const clearance = CONFIDENTIALITY.indexOf(sink.clearance);
  return value.confidentiality !== 'UNKNOWN' && destination !== undefined && destination.length > 0
    && clearance >= 0 && clearance < 3
    && CONFIDENTIALITY.indexOf(value.confidentiality) <= clearance
    && (value.destinations === null || value.destinations.includes(destination));
}
