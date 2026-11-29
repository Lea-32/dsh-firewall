/** 封闭确定性变换；规范只能由可信计划选择，不接受模板代码、模型提示或可执行表达式。 */
import { AuthorizationError } from './authorization.ts';
import type { DataLabel } from './information-flow.ts';

export type FixedTransform = { readonly kind: 'identity' }
  | { readonly kind: 'excerpt'; readonly startLine: number; readonly endLine: number };
export interface SourceHandle { readonly id: string }
export interface ReleasePlanHandle { readonly id: string }
export interface ArtifactMeta {
  readonly id: string;
  readonly taskId: string;
  readonly sourceId: string;
  readonly sourceDigest: string;
  readonly digest: string;
  readonly label: DataLabel;
}

/** 复制并验证完整规范；额外字段拒绝，避免模型正文或目标混入变换参数。 */
export function snapshotTransform(input: FixedTransform): FixedTransform {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new AuthorizationError('TRANSFORM_INVALID');
  const keys = Object.keys(input);
  if (input.kind === 'identity' && keys.length === 1) return Object.freeze({ kind: 'identity' });
  if (input.kind === 'excerpt' && keys.length === 3 && keys.every(key => ['kind','startLine','endLine'].includes(key))
    && Number.isSafeInteger(input.startLine) && Number.isSafeInteger(input.endLine)
    && input.startLine >= 1 && input.endLine >= input.startLine && input.endLine <= 65536) {
    return Object.freeze({ kind: 'excerpt', startLine: input.startLine, endLine: input.endLine });
  }
  throw new AuthorizationError('TRANSFORM_INVALID');
}

/** 整文保持原始字节；摘录按固定的一基行号选择并统一为 LF，不截断、不兜底、不去密。 */
export function transformContent(content: string, transform: FixedTransform): string {
  const spec = snapshotTransform(transform);
  if (spec.kind === 'identity') return content;
  const lines = content.split(/\r\n|\n|\r/);
  if (spec.endLine > lines.length) throw new AuthorizationError('TRANSFORM_INVALID');
  return lines.slice(spec.startLine - 1, spec.endLine).join('\n');
}
