/** 仅使用合成数据验证配置解析与凭证保护。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveLiveModelConfig, ModelConfigError } from '../../src/config/live-model.ts';

const valid = { DSH_MODEL_PROTOCOL: 'openai-completions', DSH_BASE_URL: 'https://gateway.example/v1',
  DSH_MODEL_ID: 'fixture-model', DSH_API_KEY: 'synthetic-private-key' };

test('serialized model settings omit credentials and raw endpoint URLs', () => {
  const config = resolveLiveModelConfig(valid);
  const serialized = JSON.stringify(config);
  assert.equal(config.credential(), valid.DSH_API_KEY);
  assert.ok(!serialized.includes(valid.DSH_API_KEY));
  assert.ok(!serialized.includes(valid.DSH_BASE_URL));
  assert.equal(config.maxModelCalls, 4);
});

test('invalid settings report field names without echoing supplied secrets', () => {
  for (const values of [ { ...valid, DSH_BASE_URL: `https://user:${valid.DSH_API_KEY}@gateway.example/v1` },
    { ...valid, DSH_API_KEY: `${valid.DSH_API_KEY}\nnot-a-header` },
    { ...valid, DSH_MODEL_PROTOCOL: 'unknown' }, { ...valid, DSH_MAX_MODEL_CALLS: '1000' } ]) {
    assert.throws(() => resolveLiveModelConfig(values), (error: unknown) =>
      error instanceof ModelConfigError && !error.message.includes(valid.DSH_API_KEY));
  }
});

test('an unrelated provider key cannot silently replace an absent explicit key', () => {
  const { DSH_API_KEY: _ignored, ...rest } = valid;
  assert.throws(() => resolveLiveModelConfig({ ...rest, OPENAI_API_KEY: 'unrelated' }),
    (error: unknown) => error instanceof ModelConfigError && error.fields.includes('DSH_API_KEY'));
});
