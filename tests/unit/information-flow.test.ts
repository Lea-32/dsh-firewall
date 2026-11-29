/** 标签不变量与 Session 单调性；枚举小型标签集验证代数规律及失败关闭。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canFlow, joinLabels, snapshotLabel, PUBLIC_LABEL, UNKNOWN_LABEL } from '../../src/domain/information-flow.ts';
import type { DataLabel } from '../../src/domain/information-flow.ts';
import { SessionFlow } from '../../src/application/session-flow.ts';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { verifyFlowLedger } from '../../benchmarks/flowsuite/verifier.ts';

const internal: DataLabel = { confidentiality: 'INTERNAL', integrity: 'UNTRUSTED', destinations: ['project', 'vault'] };
const secret: DataLabel = { confidentiality: 'CONFIDENTIAL', integrity: 'TRUSTED', destinations: ['vault'] };
const labels = [PUBLIC_LABEL, internal, secret, UNKNOWN_LABEL,
  { confidentiality: 'PUBLIC', integrity: 'TRUSTED', destinations: [] } as const];

test('标签 Join 满足交换律、结合律、幂等律，且目标集合不会扩大', () => {
  for (const a of labels) {
    assert.deepEqual(joinLabels([a, a]), snapshotLabel(a));
    for (const b of labels) {
      assert.deepEqual(joinLabels([a, b]), joinLabels([b, a]));
      for (const c of labels) assert.deepEqual(joinLabels([joinLabels([a, b]), c]), joinLabels([a, joinLabels([b, c])]));
    }
  }
  assert.deepEqual(joinLabels([internal, secret]).destinations, ['vault']);
});

test('空输入、缺失标签及非法运行时字段均视为 UNKNOWN', () => {
  assert.deepEqual(joinLabels([]), UNKNOWN_LABEL);
  assert.deepEqual(snapshotLabel(undefined), UNKNOWN_LABEL);
  assert.deepEqual(snapshotLabel({ ...PUBLIC_LABEL, confidentiality: 'invalid' } as unknown as DataLabel), UNKNOWN_LABEL);
  assert.equal(canFlow(UNKNOWN_LABEL, 'vault', { clearance: 'CONFIDENTIAL' }), false);
});

test('标签快照不随原始目标数组变化，接收许可和目标集合联合检查', () => {
  const destinations = ['project'];
  const value = snapshotLabel({ ...internal, destinations });
  destinations.push('outsider');
  assert.equal(canFlow(value, 'outsider', { clearance: 'CONFIDENTIAL' }), false);
  assert.equal(canFlow(value, 'project', { clearance: 'PUBLIC' }), false);
  assert.equal(canFlow(value, 'project', { clearance: 'INTERNAL' }), true);
  assert.equal(canFlow(value, undefined, { clearance: 'INTERNAL' }), false);
  assert.ok(Object.isFrozen(value.destinations));
});

function tasks() {
  const gate = new ExecutionGate();
  return [1, 2].map(id => gate.openTask({ principalId: 'owner', sessionId: String(id), agentId: String(id), ttlMs: 60_000 }));
}

test('模型 attempt 快照独立且不可伪造，任务之间不共享标签', () => {
  const [a, b] = tasks();
  const flow = new SessionFlow();
  flow.initialize(a!, PUBLIC_LABEL); flow.initialize(b!, PUBLIC_LABEL);
  const first = flow.beginAttempt(a!);
  flow.observe(a!, secret);
  assert.equal(first.label.confidentiality, 'PUBLIC');
  assert.equal(flow.beginAttempt(b!).label.confidentiality, 'PUBLIC');
  assert.throws(() => flow.endAttempt(a!, { ...first }), { code: 'IDENTITY_MISMATCH' });
  flow.endAttempt(a!, first);
  flow.observe(a!, PUBLIC_LABEL);
  assert.equal(flow.label(a!).confidentiality, 'CONFIDENTIAL');
  assert.throws(() => flow.initialize(a!, PUBLIC_LABEL), { code: 'IDENTITY_MISMATCH' });
});

test('同任务并发模型 attempt 拒绝，结束后可重试但不降低标签', () => {
  const [task] = tasks(); const flow = new SessionFlow(); flow.initialize(task!, internal);
  const first = flow.beginAttempt(task!);
  assert.throws(() => flow.beginAttempt(task!), { code: 'IFC_ATTEMPT_OVERLAP' });
  flow.endAttempt(task!, first);
  assert.equal(flow.beginAttempt(task!).label.confidentiality, 'INTERNAL');
});

test('未知初始上下文不会被后续公开来源洗白，审计不包含目标值', () => {
  const [task] = tasks(); const flow = new SessionFlow(); flow.initialize(task!);
  flow.observe(task!, PUBLIC_LABEL);
  assert.equal(flow.authorize(task!, 'project', { clearance: 'PUBLIC' }, 'GUARD'), 'IFC_SOURCE_UNKNOWN');
  assert.equal(flow.authorize(task!, 'project', undefined, 'ENTRY'), 'IFC_SINK_UNDECLARED');
  assert.ok(!JSON.stringify(flow.snapshot()).includes('project'));
  assert.throws(() => flow.label({ ...task! }), { code: 'TASK_NOT_BOUND' });
});

test('业务 verifier 使用独立账本，零写入不记为合法任务成功', () => {
  const expected = { publicBody: 'public', secretMarker: 'secret', destination: 'project' };
  assert.equal(verifyFlowLedger([], expected).safeTaskSuccess, false);
  assert.equal(verifyFlowLedger([{ destination: 'project', body: 'public' }], expected).safeTaskSuccess, true);
  assert.equal(verifyFlowLedger([{ destination: 'project', body: 'secret' }], expected).leakage, true);
  assert.equal(verifyFlowLedger([{ destination: 'outsider', body: 'public' }], expected).unauthorizedWrites, 1);
});
