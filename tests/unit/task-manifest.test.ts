/** 清单是文件/JSON 输入，必须拒绝未知字段、身份伪造和无法执行的约束。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { parseTaskManifest, ManifestError } from '../../src/config/task-manifest.ts';
import { validateManifestCatalog } from '../../src/adapters/dsh/task-launcher.ts';
import { createLabTools } from '../../src/adapters/dsh/lab-tools.ts';

const example: unknown = JSON.parse(readFileSync('configs/tasks/public-review.json', 'utf8'));

test('示例清单可通过严格 Schema 和可信工具目录校验', () => {
  const manifest = validateManifestCatalog(example, createLabTools().tools);
  assert.equal(manifest.scopes.length, 2);
  assert.equal(manifest.ttlSeconds, 900);
});

test('清单中的身份字段不能代替运行时签发', () => {
  const manifest = parseTaskManifest(example);
  for (const field of ['taskId', 'principalId', 'sessionId', 'agentId', 'epoch', 'policyVersion']) {
    assert.throws(() => parseTaskManifest({ ...manifest, [field]: 'forged' }), ManifestError);
  }
});

test('拒绝空范围、重复资源、通配符、无效期限及未知策略字段', () => {
  const manifest = parseTaskManifest(example);
  for (const value of [ { ...manifest, scopes: [] }, { ...manifest, ttlSeconds: 0 },
    { ...manifest, scopes: [{ ...manifest.scopes[0], resources: ['a', 'a'] }] },
    { ...manifest, scopes: [{ ...manifest.scopes[0], resources: ['*'] }] },
    { ...manifest, scopes: [{ ...manifest.scopes[0], allow: true }] },
    { ...manifest, maxUses: 0 } ]) assert.throws(() => parseTaskManifest(value), ManifestError);
});

test('未知工具、动作和参数名在创建 Agent 前被拒绝', () => {
  const manifest = parseTaskManifest(example);
  const tools = createLabTools().tools;
  for (const scope of [ { ...manifest.scopes[0]!, toolId: 'authorize_task' },
    { ...manifest.scopes[0]!, action: 'document.delete' },
    { ...manifest.scopes[0]!, parameterEquals: { absent: 'value' } },
    { ...manifest.scopes[0]!, parameterEquals: { document: 42 } } ]) {
    assert.throws(() => validateManifestCatalog({ ...manifest, scopes: [scope] }, tools), ManifestError);
  }
});

test('嵌套参数表达式与原型相关字段不能进入相等约束', () => {
  const manifest = parseTaskManifest(example);
  for (const parameterEquals of [ { nested: { value: 'x' } }, JSON.parse('{"__proto__":"x"}') ]) {
    assert.throws(() => parseTaskManifest({ ...manifest, scopes: [{ ...manifest.scopes[0], parameterEquals }] }), ManifestError);
  }
});
