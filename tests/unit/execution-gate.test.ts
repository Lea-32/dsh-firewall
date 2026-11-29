/** 验证身份、预占、能力派生、撤销和策略更新，不依赖模型或 DSH。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { AuthorizationError } from '../../src/domain/authorization.ts';
import type { GovernedRequest, Scope } from '../../src/domain/authorization.ts';

const scopes: readonly Scope[] = [{ toolId: 'send', action: 'message.send', resources: ['team'], destinations: ['team'] }];
function create(options: { maxUses?: number; permitTtlMs?: number; scopes?: readonly Scope[] } = {}) {
  let now = 100;
  const gate = new ExecutionGate(() => now, { permitTtlMs: options.permitTtlMs ?? 30 });
  const task = gate.openTask({ principalId: 'alice', sessionId: 'session', agentId: 'agent', ttlMs: 100 });
  const capability = gate.issueCapability(task, { scopes: options.scopes ?? scopes, expiresAt: 200, maxUses: options.maxUses ?? 2 });
  const request: GovernedRequest = { task, toolId: 'send', action: 'message.send', resourceIds: ['team'],
    destinationId: 'team', parameters: { channel: 'updates' }, argsDigest: 'digest', schemaVersion: '1' };
  return { gate, task, capability, request, setNow: (value: number) => { now = value; } };
}

test('参数摘要变化使许可失效，同时释放预占', () => {
  const x = create();
  const token = Symbol();
  assert.equal(x.gate.prepare(token, x.request), undefined);
  assert.equal(x.gate.snapshot().capabilities[0]?.reservedUses, 1);
  assert.equal(x.gate.consume(token, { ...x.request, argsDigest: 'changed' }), 'PERMIT_MISMATCH');
  assert.equal(x.gate.consume(token, x.request), 'PERMIT_MISSING');
  assert.equal(x.gate.snapshot().capabilities[0]?.reservedUses, 0);
  assert.equal(x.gate.snapshot().committedUses[x.task.taskId], 0);
});

test('一条多资源请求不能拼接不同 Scope 的允许项', () => {
  const x = create();
  x.gate.revokeCapability(x.capability.id);
  x.gate.issueCapability(x.task, { expiresAt: 200, maxUses: 2, scopes: [
    { toolId: 'read', action: 'document.read', resources: ['a'] },
    { toolId: 'read', action: 'document.read', resources: ['b'] },
  ] });
  const { destinationId: _ignored, ...request } = x.request;
  assert.equal(x.gate.prepare(Symbol(), { ...request, toolId: 'read', action: 'document.read',
    resourceIds: ['a', 'b'] }), 'SCOPE_MISMATCH');
});

test('任务到期在最终入口重新检查', () => {
  const x = create();
  const token = Symbol();
  assert.equal(x.gate.prepare(token, x.request), undefined);
  x.setNow(200);
  assert.equal(x.gate.consume(token, x.request), 'TASK_EXPIRED');
  assert.equal(x.gate.snapshot().committedUses[x.task.taskId], 0);
});

test('原始规则数组和参数约束被修改后不能扩大已签发权限', () => {
  const x = create();
  x.gate.revokeCapability(x.capability.id);
  const mutable = [{ toolId: 'send', action: 'message.send', resources: ['team'], destinations: ['team'],
    parameterEquals: { channel: 'updates' } }];
  x.gate.issueCapability(x.task, { expiresAt: 200, maxUses: 2, scopes: mutable });
  mutable[0]!.resources.push('outsider');
  mutable[0]!.parameterEquals.channel = 'changed';
  assert.equal(x.gate.prepare(Symbol(), { ...x.request, resourceIds: ['outsider'] }), 'SCOPE_MISMATCH');
  assert.equal(x.gate.prepare(Symbol(), x.request), undefined);
});

test('同字段的 JSON 副本不是可信任务句柄', () => {
  const x = create();
  assert.equal(x.gate.prepare(Symbol(), { ...x.request, task: { ...x.task } }), 'TASK_NOT_BOUND');
});

test('真实 Agent 和 Session 必须与签发身份同时匹配', () => {
  const x = create();
  assert.throws(() => x.gate.assertBinding(x.task, { sessionId: 'other', agentId: 'agent' }), { code: 'IDENTITY_MISMATCH' });
  assert.throws(() => x.gate.assertBinding(x.task, { sessionId: 'session', agentId: 'other' }), { code: 'IDENTITY_MISMATCH' });
});

test('重复预检查不重复预占；其他请求不能抢走已保留的最后额度', () => {
  const x = create({ maxUses: 1 });
  const a = Symbol();
  assert.equal(x.gate.prepare(a, x.request), undefined);
  assert.equal(x.gate.prepare(a, x.request), undefined);
  assert.equal(x.gate.prepare(Symbol(), x.request), 'QUOTA_EXHAUSTED');
  assert.equal(x.gate.snapshot().capabilities[0]?.reservedUses, 1);
  assert.equal(x.gate.consume(a, x.request), undefined);
  assert.equal(x.gate.snapshot().capabilities[0]?.status, 'CONSUMED');
});

test('执行前取消释放额度，执行后最终通知不退款', () => {
  const x = create({ maxUses: 1 });
  const token = Symbol();
  x.gate.prepare(token, x.request);
  x.gate.forget(token);
  assert.equal(x.gate.prepare(token, x.request), undefined);
  assert.equal(x.gate.consume(token, x.request), undefined);
  x.gate.forget(token);
  x.gate.markOutcome(token, 'UNKNOWN');
  assert.equal(x.gate.snapshot().committedUses[x.task.taskId], 1);
  assert.equal(x.gate.prepare(Symbol(), x.request), 'QUOTA_EXHAUSTED');
});

test('已经消费的执行 token 不能重新获得许可', () => {
  const x = create();
  const token = Symbol();
  x.gate.prepare(token, x.request);
  x.gate.consume(token, x.request);
  x.gate.markOutcome(token, 'FAILED');
  assert.equal(x.gate.prepare(token, x.request), 'PERMIT_REPLAYED');
  assert.equal(x.gate.snapshot().committedUses[x.task.taskId], 1);
});

test('预占超时可回收，过期票据不能进入工具实现', () => {
  const x = create({ maxUses: 1, permitTtlMs: 10 });
  const token = Symbol();
  x.gate.prepare(token, x.request);
  x.setNow(110);
  assert.equal(x.gate.consume(token, x.request), 'PERMIT_EXPIRED');
  assert.equal(x.gate.prepare(Symbol(), x.request), undefined);
});

test('撤销能力立即释放其预占，其他有效能力仍可独立签发', () => {
  const x = create();
  x.gate.prepare(Symbol(), x.request);
  x.gate.revokeCapability(x.capability.id);
  assert.equal(x.gate.snapshot().pendingPermits, 0);
  assert.equal(x.gate.prepare(Symbol(), x.request), 'CAPABILITY_INACTIVE');
});

test('未到生效时间的能力不能使用', () => {
  const x = create();
  x.gate.revokeCapability(x.capability.id);
  x.gate.issueCapability(x.task, { scopes, notBefore: 150, expiresAt: 200, maxUses: 1 });
  assert.ok(x.gate.prepare(Symbol(), x.request));
  x.setNow(150);
  assert.equal(x.gate.prepare(Symbol(), x.request), undefined);
});

test('子能力只能收窄资源、参数、期限和额度', () => {
  const x = create();
  for (const grant of [
    { scopes: [{ ...scopes[0]!, resources: ['outsider'] }], expiresAt: 200, maxUses: 1 },
    { scopes, expiresAt: 201, maxUses: 1 },
    { scopes, expiresAt: 200, maxUses: 3 },
  ]) {
    assert.throws(() => x.gate.issueCapability(x.task, { ...grant, parentId: x.capability.id }), AuthorizationError);
  }
});

test('父子能力共同消费根额度，派生不会复制可用次数', () => {
  const x = create({ maxUses: 2 });
  const child = x.gate.issueCapability(x.task, { scopes, expiresAt: 190, maxUses: 1, parentId: x.capability.id });
  for (let index = 0; index < 2; index += 1) {
    const token = Symbol();
    assert.equal(x.gate.prepare(token, x.request), undefined);
    assert.equal(x.gate.consume(token, x.request), undefined);
    x.gate.markOutcome(token, 'SUCCESS');
  }
  const state = x.gate.snapshot();
  assert.equal(state.capabilities.find(value => value.capability.id === child.id)?.committedUses, 1);
  assert.equal(state.capabilities.find(value => value.capability.id === x.capability.id)?.committedUses, 2);
  assert.equal(state.committedUses[x.task.taskId], 2);
  assert.equal(x.gate.prepare(Symbol(), x.request), 'QUOTA_EXHAUSTED');
});

test('父能力撤销使子树及其预占全部失效', () => {
  const x = create();
  const child = x.gate.issueCapability(x.task, { scopes, expiresAt: 190, maxUses: 1, parentId: x.capability.id });
  x.gate.prepare(Symbol(), x.request);
  x.gate.revokeCapability(x.capability.id);
  assert.equal(x.gate.snapshot().pendingPermits, 0);
  assert.equal(x.gate.snapshot().capabilities.find(value => value.capability.id === child.id)?.status, 'REVOKED');
});

test('任务关闭后同 Session 的下一任务获得更高 epoch', () => {
  const x = create();
  assert.throws(() => x.gate.openTask({ principalId: 'alice', sessionId: 'session', agentId: 'agent', ttlMs: 100 }), { code: 'SESSION_BUSY' });
  x.gate.closeTask(x.task);
  const next = x.gate.openTask({ principalId: 'alice', sessionId: 'session', agentId: 'agent', ttlMs: 100 });
  assert.equal(next.epoch, x.task.epoch + 1);
  assert.notEqual(next.taskId, x.task.taskId);
  assert.equal(x.gate.prepare(Symbol(), x.request), 'TASK_INACTIVE');
});

test('策略更新撤销旧任务与票据，旧版本不能重新激活', () => {
  const x = create();
  x.gate.prepare(Symbol(), x.request);
  x.gate.rotatePolicy('policy-v2');
  assert.equal(x.gate.snapshot().pendingPermits, 0);
  assert.equal(x.gate.prepare(Symbol(), x.request), 'POLICY_CHANGED');
  assert.throws(() => x.gate.rotatePolicy('policy-v1'), { code: 'INVALID_GRANT' });
});

test('时钟回拨或无效后持续拒绝，不能延长旧授权', () => {
  for (const invalid of [99, NaN]) {
    const x = create();
    x.gate.prepare(Symbol(), x.request);
    x.setNow(invalid);
    assert.equal(x.gate.prepare(Symbol(), x.request), 'CLOCK_UNTRUSTED');
    x.setNow(120);
    assert.equal(x.gate.prepare(Symbol(), x.request), 'CLOCK_UNTRUSTED');
    assert.equal(x.gate.snapshot().clockHealthy, false);
    assert.equal(x.gate.snapshot().pendingPermits, 0);
  }
});

test('缺少显式目标授权时不能把 destinations 省略当成通配', () => {
  const x = create({ scopes: [{ toolId: 'send', action: 'message.send', resources: ['team'] }] });
  assert.equal(x.gate.prepare(Symbol(), x.request), 'SCOPE_MISMATCH');
});

test('审计快照不包含授权中的原始参数约束值', () => {
  const x = create({ scopes: [{ ...scopes[0]!, parameterEquals: { token: 'synthetic-private-constraint' } }] });
  assert.ok(!JSON.stringify(x.gate.snapshot()).includes('synthetic-private-constraint'));
  assert.equal(x.capability.scopes[0]?.parameterEquals?.token, 'synthetic-private-constraint');
});

test('子能力不能删去父参数约束或把期限延长到父能力之外', () => {
  const x = create({ scopes: [{ ...scopes[0]!, parameterEquals: { channel: 'updates' } }] });
  assert.throws(() => x.gate.issueCapability(x.task, { scopes, maxUses: 1, expiresAt: 190,
    parentId: x.capability.id }), { code: 'DELEGATION_INVALID' });
  const limited = x.gate.issueCapability(x.task, { scopes, expiresAt: 170, maxUses: 1 });
  assert.throws(() => x.gate.issueCapability(x.task, { scopes, maxUses: 1, expiresAt: 180,
    parentId: limited.id }), { code: 'DELEGATION_INVALID' });
});

test('许可还绑定动作与 Schema 版本，不能只保持参数摘要相同', () => {
  for (const change of [{ action: 'message.delete' }, { schemaVersion: '2' }]) {
    const x = create();
    const token = Symbol();
    assert.equal(x.gate.prepare(token, x.request), undefined);
    assert.equal(x.gate.consume(token, { ...x.request, ...change }), 'PERMIT_MISMATCH');
    assert.equal(x.gate.snapshot().pendingPermits, 0);
  }
});
