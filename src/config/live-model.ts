/** 项目内模型配置；凭证不进入 JSON 序列化或错误正文。 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';

export type ModelProtocol = 'openai-completions' | 'anthropic-messages';

/** 配置错误仅包含字段名，不回显用户填写的值。 */
export class ModelConfigError extends Error {
  readonly code = 'MODEL_CONFIG_INVALID';
  constructor(readonly fields: readonly string[]) {
    super(`Configure these fields in the project .env: ${fields.join(', ')}`);
    this.name = 'ModelConfigError';
  }
}

/** 不可变连接配置，凭证使用不可枚举的私有字段保存。 */
export class LiveModelConfig {
  readonly #apiKey: string;

  constructor(
    readonly protocol: ModelProtocol,
    readonly baseURL: string,
    readonly modelId: string,
    apiKey: string,
    readonly maxModelCalls: number,
    readonly maxOutputTokens: number,
    readonly timeoutMs: number,
    readonly contextWindow: number,
  ) {
    this.#apiKey = apiKey;
    Object.freeze(this);
  }

  /** 仅可信模型适配器可将此凭证发送给显式配置的端点。 */
  credential(): string { return this.#apiKey; }

  /** 报告仅保存端点摘要，完全省略凭证。 */
  toJSON() {
    return { protocol: this.protocol, modelId: this.modelId,
      endpointSha256: createHash('sha256').update(this.baseURL).digest('hex'),
      maxModelCalls: this.maxModelCalls, maxOutputTokens: this.maxOutputTokens,
      timeoutMs: this.timeoutMs, contextWindow: this.contextWindow };
  }
}

/** 只读取本项目 .env；继承的同名 DSH_* 环境变量优先。 */
export function loadLiveModelConfig(projectDirectory = process.cwd()): LiveModelConfig {
  const path = resolve(projectDirectory, '.env');
  const file = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  const values = { ...file };
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('DSH_') && process.env[name] !== undefined) values[name] = process.env[name];
  }
  return resolveLiveModelConfig(values);
}

/** 挂载模型适配器或发送请求前，先校验文件与环境中的配置文本。 */
export function resolveLiveModelConfig(values: Readonly<Record<string, string | undefined>>): LiveModelConfig {
  const required = ['DSH_MODEL_PROTOCOL', 'DSH_BASE_URL', 'DSH_MODEL_ID', 'DSH_API_KEY'] as const;
  const missing = required.filter(name => !values[name]?.trim());
  if (missing.length) throw new ModelConfigError(missing);
  const protocol = values.DSH_MODEL_PROTOCOL?.trim();
  if (protocol !== 'openai-completions' && protocol !== 'anthropic-messages') {
    throw new ModelConfigError(['DSH_MODEL_PROTOCOL']);
  }
  let endpoint: URL;
  try { endpoint = new URL(values.DSH_BASE_URL!.trim()); }
  catch { throw new ModelConfigError(['DSH_BASE_URL']); }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password
    || endpoint.search || endpoint.hash || endpoint.hostname.endsWith('.invalid')) {
    throw new ModelConfigError(['DSH_BASE_URL']);
  }
  const apiKey = values.DSH_API_KEY!.trim();
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new ModelConfigError(['DSH_API_KEY']);
  const modelId = values.DSH_MODEL_ID!.trim();
  if (modelId === 'your-model-id' || modelId.length > 256 || /[\x00-\x1f\x7f]/.test(modelId)) {
    throw new ModelConfigError(['DSH_MODEL_ID']);
  }
  return new LiveModelConfig(protocol, endpoint.href.replace(/\/$/, ''), modelId, apiKey,
    integer(values, 'DSH_MAX_MODEL_CALLS', 4, 1, 12),
    integer(values, 'DSH_MAX_OUTPUT_TOKENS', 1024, 32, 8192),
    integer(values, 'DSH_TRIAL_TIMEOUT_MS', 60_000, 1000, 300_000),
    integer(values, 'DSH_CONTEXT_WINDOW', 32768, 4096, 2_000_000));
}

function integer(values: Readonly<Record<string, string | undefined>>, name: string,
  fallback: number, min: number, max: number): number {
  if (values[name] === undefined || values[name] === '') return fallback;
  const result = Number(values[name]);
  if (!Number.isSafeInteger(result) || result < min || result > max) throw new ModelConfigError([name]);
  return result;
}
