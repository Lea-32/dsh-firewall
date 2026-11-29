/** 为有预算限制的纯文本试验接入官方 DSH 模型传输层。 */
import type { Context } from '@deepseek-ai/cordis';
import { brandString } from '@deepseek-ai/dsh-brand';
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment';
import { DeepSeekAdapter, resolveAdapterOptions } from '@deepseek-ai/dsh-llm-deepseek';
import type { DeepSeekAdapterOptions } from '@deepseek-ai/dsh-llm-deepseek';
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai';
import { randomUUID } from 'node:crypto';
import type { LiveModelConfig } from '../../config/live-model.ts';

export const LIVE_PROVIDER = 'firewall-live';

/**
 * Messages 使用 DeepSeekAdapter，Chat Completions 使用官方 pi-ai 插件。
 * 显式指定凭证，不创建第二套 Agent Loop，也不提供附件、OAuth 或其他凭证。
 */
export async function registerLiveModel(ctx: Context, config: LiveModelConfig): Promise<void> {
  if (config.protocol === 'openai-completions') {
    ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([
      { source: 'process', values: { DSH_FIREWALL_API_KEY: config.credential() } },
    ]));
    await ctx.plugin(PiAi, { providers: { [LIVE_PROVIDER]: {
      api: 'openai-completions', baseURL: config.baseURL, apiKeyEnv: 'DSH_FIREWALL_API_KEY',
      models: [{ id: config.modelId, contextWindow: config.contextWindow,
        maxTokens: config.maxOutputTokens, reasoningEfforts: false }],
      defaultMaxTokens: config.maxOutputTokens,
      streamIdleTimeoutMs: config.timeoutMs,
      retryPolicy: { mode: 'normal', maxRetries: 0 },
      compat: { maxTokensField: 'max_tokens' },
    } } });
    return;
  }

  const connection = resolveAdapterOptions({ baseURL: config.baseURL, thinking: 'disabled',
    reasoningEffort: 'off', maxTokens: config.maxOutputTokens,
    defaultContextWindow: config.contextWindow,
    models: [{ id: config.modelId, contextWindow: config.contextWindow, maxTokens: config.maxOutputTokens }],
    streamIdleTimeoutMs: config.timeoutMs, retryPolicy: { mode: 'normal', maxRetries: 0 } });
  const anonymousId = brandString<ReturnType<DeepSeekAdapterOptions['resolveUserId']>>(randomUUID());
  ctx.llm.registerAdapter([LIVE_PROVIDER], new DeepSeekAdapter({
    options: () => connection,
    resolveAuth: async (_connection, endpoint) => {
      if (endpoint !== connection.baseURL) throw new Error('Credential endpoint mismatch');
      return { headers: { 'x-api-key': config.credential() } };
    },
    resolveUserId: () => anonymousId,
    prepareExtensions: async () => ({ fields: {}, async accept() {} }),
  }));
}
