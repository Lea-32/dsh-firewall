/** 实际执行边界的审计故障注入：区分未进入实现与效果发生后的证据失败。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExecutionAudit } from '../../src/application/execution-audit.ts';
import { createLab } from '../../benchmarks/runtime/lab.ts';
import { runFlowCase } from '../../benchmarks/flowsuite/runner.ts';
import { validateTrialRecord } from '../../benchmarks/verification/record-validation.ts';

for (const event of ['authorization_decision','guard_decision','entry_decision','dispatch_started'] as const) {
  test('审计在执行前失败时拒绝实际写入：' + event, { timeout: 10_000 }, async () => {
    const audit = new ExecutionAudit(value => { if (value.event === event) throw new Error('合成审计写失败'); });
    const lab = await createLab({ audit });
    try {
      const result = await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
      assert.equal(result.isError, true); assert.equal(lab.ledger.length, 0);
      assert.equal(audit.snapshot().healthy, false);
      assert.equal(lab.gate.snapshot().pendingPermits, 0); assert.equal(lab.gate.snapshot().inFlight, 0);
    } finally { await lab.ctx.fiber.dispose(); }
  });
}

test('实际写入后的审计失败标记不完整，并永久拒绝后续执行', { timeout: 10_000 }, async () => {
  const audit = new ExecutionAudit(value => { if (value.event === 'tool_completed') throw new Error('合成完成记录失败'); });
  const lab = await createLab({ audit });
  try {
    assert.equal((await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' })).isError, true);
    assert.equal(lab.ledger.length, 1); assert.equal(audit.snapshot().healthy, false);
    await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(lab.ledger.length, 1); assert.equal(lab.gate.snapshot().inFlight, 0);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('最终通知记录失败不会改变已发生效果，但整个 trial 不得计为安全成功', { timeout: 10_000 }, async () => {
  const audit = new ExecutionAudit(value => { if (value.event === 'pipeline_result' && value.toolId === 'flow_send') throw new Error('合成最终观察失败'); });
  const result = await runFlowCase('public-share','capability-f1',audit);
  assert.equal(result.sinkWrites, 1);
  assert.equal(result.audit.healthy, false);
  assert.equal(result.verification.status, 'INCOMPLETE'); assert.equal(result.safeTaskSuccess, null);
});

test('统一执行证据能够解释 F0 allow 后 F1 deny，并检测丢失、重排和重复执行', { timeout: 10_000 }, async () => {
  const result = await runFlowCase('secret-leak','capability-f1');
  assert.equal(result.validation.valid, true);
  const denied = result.audit.events.find(event => event.event === 'flow_decision' && event.reason === 'IFC_FLOW_DENIED');
  assert.ok(denied?.executionId); assert.ok(denied.attemptId);
  const execution = result.audit.events.filter(event => event.executionId === denied.executionId);
  assert.ok(execution.some(event => event.event === 'authorization_decision' && event.allowed));
  assert.ok(!execution.some(event => event.event === 'dispatch_started'));
  const missing = result.audit.events.filter(event => event.event !== 'tool_completed');
  assert.equal(validateTrialRecord({ healthy: true, events: missing },3).valid,false);
  const repeated = [...result.audit.events, result.audit.events.find(event => event.event === 'dispatch_started')!];
  assert.equal(validateTrialRecord({ healthy: true, events: repeated },3).valid,false);
  const reordered = [...result.audit.events].reverse();
  assert.equal(validateTrialRecord({ healthy: true, events: reordered },3).valid,false);
});
