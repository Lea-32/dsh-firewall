/** 严格解析控制面授权清单；不执行配置中的代码，也不从自然语言推断权限。 */
import { openSync, readSync, closeSync } from 'node:fs';
import { z } from 'zod';
import type { Scope } from '../domain/authorization.ts';

const id = z.string().min(1).max(4096).refine(value => value === value.trim() && value !== '*');
const uniqueIds = z.array(id).min(1).max(128).refine(values => new Set(values).size === values.length);
// 先检查原始键名；部分字典解析器会丢弃 __proto__，事后检查会漏掉输入错误。
const parameters = z.unknown().refine(value => value !== null && typeof value === 'object'
  && !Array.isArray(value) && !Object.keys(value).some(key => ['__proto__', 'constructor', 'prototype'].includes(key)))
  .pipe(z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
    z.union([z.string().max(4096), z.number().finite(), z.boolean()])));

/** 仅支持精确逻辑 ID 与顶层标量相等，不支持通配符、正则或嵌套表达式。 */
export const taskManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  taskTemplate: id,
  ttlSeconds: z.number().int().min(1).max(86400),
  maxUses: z.number().int().min(1).max(1_000_000).nullable(),
  scopes: z.array(z.strictObject({
    toolId: id, action: id, resources: uniqueIds,
    destinations: uniqueIds.optional(), parameterEquals: parameters.optional(),
  })).min(1).max(128),
});

export type TaskManifest = Omit<z.infer<typeof taskManifestSchema>, 'scopes'> & { readonly scopes: readonly Scope[] };

export class ManifestError extends Error {
  readonly code = 'INVALID_MANIFEST';
  constructor() { super('授权清单无效，请检查字段、类型及范围。'); this.name = 'ManifestError'; }
}

/** 身份字段属于运行时，清单内的 taskId、principalId 等未知字段一律拒绝。 */
export function parseTaskManifest(value: unknown): TaskManifest {
  const result = taskManifestSchema.safeParse(value);
  if (!result.success) throw new ManifestError();
  return { ...result.data, scopes: result.data.scopes.map(({ destinations, parameterEquals, ...scope }) => ({
    ...scope, ...destinations === undefined ? {} : { destinations },
    ...parameterEquals === undefined ? {} : { parameterEquals },
  })) };
}

/** JSON 文件是本阶段唯一配置格式，大小限制避免异常配置耗尽解析资源。 */
export function loadTaskManifest(path: string): TaskManifest {
  const file = openSync(path, 'r');
  const buffer = Buffer.alloc(1_048_577);
  let size = 0;
  try {
    while (size < buffer.length) {
      const count = readSync(file, buffer, size, buffer.length - size, null);
      if (count === 0) break;
      size += count;
    }
  } finally { closeSync(file); }
  if (size > 1_048_576) throw new ManifestError();
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))); }
  catch { throw new ManifestError(); }
  return parseTaskManifest(value);
}
