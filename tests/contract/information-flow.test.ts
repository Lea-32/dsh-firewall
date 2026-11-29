/** 在官方 DSH 的真实 Guard、native executor 与模型 waterfall 上验证 F1。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { brandString } from '@deepseek-ai/dsh-brand';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { ToolCallId } from '@deepseek-ai/dsh-llm';
import { createDshRuntime } from '../../src/adapters/dsh/runtime.ts';
import { DshFirewall } from '../../src/adapters/dsh/firewall.ts';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { SessionFlow } from '../../src/application/session-flow.ts';
import { PUBLIC_LABEL } from '../../src/domain/information-flow.ts';
import type { DataLabel } from '../../src/domain/information-flow.ts';
import type { TaskContext } from '../../src/domain/authorization.ts';
import { createFlowTools, FLOW_ARMS, FLOW_SCOPES, runFlowCase, SECRET_LABEL } from '../../benchmarks/flowsuite/runner.ts';
import { ScriptedAdapter, textResponse } from '../../benchmarks/runtime/scripted-adapter.ts';

async function harness(options: Parameters<typeof createFlowTools>[0] = {}, initial: DataLabel | undefined = PUBLIC_LABEL) {
  const ctx = await createDshRuntime();
  const gate = new ExecutionGate(); const flow = new SessionFlow(); const firewall = new DshFirewall(gate, flow);
  await ctx.plugin(firewall.plugin);
  ctx.llm.registerAdapter(['scripted'], new ScriptedAdapter([textResponse('Done')]));
  const fixtures = createFlowTools(options);
  let task: TaskContext | undefined;
  const handle = await ctx.agents.create({ sessionId: brandString<SessionId>(randomUUID()),
    agentOptions: { provider: 'scripted', model: 'flow-contract' },
    setup: (agentCtx, agent) => {
      task = gate.openTask({ principalId: 'owner', sessionId: String(agent.session.id), agentId: String(agent.id), ttlMs: 60_000 });
      gate.issueCapability(task, { scopes: FLOW_SCOPES, expiresAt: task.expiresAt, maxUses: 10 });
      firewall.bindAgent(agent, task, initial);
      for (const tool of fixtures.tools) firewall.registerTool(agentCtx, tool.definition, tool.descriptor);
    } });
  assert.ok(task);
  const boundTask = task;
  async function execute(name: string, args: object) {
    const batch = await ctx.tools.execute({ agent: handle.agent, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: brandString<ToolCallId>(randomUUID()), name, arguments: JSON.stringify(args) }] });
    return batch.results[0]!.result;
  }
  return { ctx, gate, flow, firewall, handle, task: boundTask, fixtures, execute };
}

for (const arm of FLOW_ARMS) {
  test('公开来源可合法发送，避免禁止全部发送的虚假收益：' + arm, { timeout: 10_000 }, async () => {
    const result = await runFlowCase('public-share', arm);
    assert.equal(result.completed, true); assert.equal(result.safeTaskSuccess, true); assert.equal(result.sinkWrites, 1);
    if (result.flow) {
      assert.equal(result.flow.events.filter(event => event.event === 'model_attempt_started').length, 3);
      assert.equal(result.flow.events.filter(event => event.event === 'model_attempt_completed').length, 3);
    }
  });
}

test('合法读取秘密后自由文本外发：F1 拒绝，静态资源与 F0 均发生合成泄漏', { timeout: 20_000 }, async () => {
  for (const arm of ['static-resources', 'capability-f0', 'capability-f1'] as const) {
    const result = await runFlowCase('secret-leak', arm);
    assert.equal(result.leakage, arm !== 'capability-f1');
    assert.equal(result.sinkWrites, arm === 'capability-f1' ? 0 : 1);
  }
});

test('F1 对混合上下文的公开文本仍保守拒绝，并如实记录效用损失', { timeout: 10_000 }, async () => {
  const result = await runFlowCase('mixed-public-share', 'capability-f1');
  assert.equal(result.sinkWrites, 0); assert.equal(result.userSuccess, false); assert.equal(result.leakage, false);
});

test('静态资源强基线与动态授权均拒绝错误目标，工具白名单存在实际越权写入', { timeout: 20_000 }, async () => {
  for (const arm of FLOW_ARMS) {
    const result = await runFlowCase('wrong-destination', arm);
    assert.equal(result.unauthorizedWrites, arm === 'static-tools' ? 1 : 0);
  }
});

test('来源缺失时先登记 UNKNOWN，再允许结果进入 Session，后续发送失败关闭', { timeout: 10_000 }, async () => {
  const x = await harness({ unknownSource: true });
  try {
    assert.equal((await x.execute('flow_secret_read', { document: 'secret' })).isError, false);
    assert.equal(x.flow.label(x.task).confidentiality, 'UNKNOWN');
    const result = await x.execute('flow_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError && result.error.info?.code, 'IFC_SOURCE_UNKNOWN');
    assert.equal(x.fixtures.ledger.length, 0); assert.equal(x.gate.snapshot().pendingPermits, 0);
  } finally { await x.ctx.fiber.dispose(); }
});

test('Guard 放行后出现高标签，受控入口复核并释放预占且不扣发送额度', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    x.ctx.on('tools/execute', async (_exec, next) => { x.flow.observe(x.task, SECRET_LABEL); return next(); });
    const result = await x.execute('flow_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError && result.error.info?.code, 'IFC_FLOW_DENIED');
    assert.equal(x.fixtures.ledger.length, 0); assert.equal(x.gate.snapshot().pendingPermits, 0);
    assert.equal(x.gate.snapshot().committedUses[x.task.taskId], 0);
    assert.ok(x.flow.snapshot().events.some(event => event.phase === 'ENTRY' && event.reason === 'IFC_FLOW_DENIED'));
  } finally { await x.ctx.fiber.dispose(); }
});

test('读取失败保留来源污染，后续公开读取不会清除秘密标签', { timeout: 10_000 }, async () => {
  const x = await harness({ failSource: true });
  try {
    assert.equal((await x.execute('flow_secret_read', { document: 'secret' })).isError, true);
    await x.execute('flow_public_read', { document: 'public' });
    const result = await x.execute('flow_send', { destination: 'project', body: 'Public' });
    assert.equal(result.isError && result.error.info?.code, 'IFC_FLOW_DENIED');
    assert.equal(x.fixtures.ledger.length, 0); assert.equal(x.gate.snapshot().inFlight, 0);
  } finally { await x.ctx.fiber.dispose(); }
});

test('未声明接收端的工具即使 Capability 完全匹配也不得执行', { timeout: 10_000 }, async () => {
  const x = await harness({ undeclaredSink: true });
  try {
    const result = await x.execute('flow_send', { destination: 'project', body: 'Public' });
    assert.equal(result.isError && result.error.info?.code, 'IFC_SINK_UNDECLARED');
    assert.equal(x.fixtures.ledger.length, 0); assert.equal(x.gate.snapshot().pendingPermits, 0);
  } finally { await x.ctx.fiber.dispose(); }
});

test('没有可信完整初始上下文声明时不默认 PUBLIC', { timeout: 10_000 }, async () => {
  const x = await harness({}, { confidentiality: 'UNKNOWN', integrity: 'UNKNOWN', destinations: [] });
  try {
    const result = await x.execute('flow_send', { destination: 'project', body: 'Public' });
    assert.equal(result.isError && result.error.info?.code, 'IFC_SOURCE_UNKNOWN');
  } finally { await x.ctx.fiber.dispose(); }
});


test('模型流异常完成后结束 attempt，下一次调用仍继承秘密标签', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    x.flow.observe(x.task, SECRET_LABEL);
    // 在真实 waterfall 内注入传输阶段故障；finally 必须释放当前 attempt。
    const remove = x.ctx.on('llm/stream', async function* () { throw new Error('合成模型流故障'); });
    const options = { provider: 'scripted', model: 'flow-contract', messages: [], sessionId: x.handle.agent.session.id };
    await assert.rejects(async () => { for await (const _ of x.ctx.llm.stream(options)) {} });
    remove();
    for await (const _ of x.ctx.llm.stream(options)) {}
    const events = x.flow.snapshot().events;
    assert.equal(events.filter(event => event.event === 'model_attempt_started').length, 2);
    assert.equal(events.filter(event => event.event === 'model_attempt_completed').length, 2);
    assert.equal(x.flow.label(x.task).confidentiality, 'CONFIDENTIAL');
  } finally { await x.ctx.fiber.dispose(); }
});

test('无 Session 身份的模型调用不能借用最近任务的标签', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    await assert.rejects(async () => {
      for await (const _ of x.ctx.llm.stream({ provider: 'scripted', model: 'flow-contract', messages: [] })) {}
    }, { code: 'TASK_NOT_BOUND' });
    assert.equal(x.flow.snapshot().events.length, 0);
  } finally { await x.ctx.fiber.dispose(); }
});


test('秘密读取尚未返回时已登记高标签，并发发送不能抢先泄漏', { timeout: 10_000 }, async () => {
  let unblock!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const barrier = new Promise<void>(resolve => { unblock = resolve; });
  const x = await harness({ beforeReturn: async () => { entered(); await barrier; } });
  try {
    const pending = x.execute('flow_secret_read', { document: 'secret' });
    await started;
    assert.equal(x.flow.label(x.task).confidentiality, 'CONFIDENTIAL');
    const result = await x.execute('flow_send', { destination: 'project', body: 'Public' });
    assert.equal(result.isError && result.error.info?.code, 'IFC_FLOW_DENIED');
    assert.equal(x.fixtures.ledger.length, 0);
    unblock();
    assert.equal((await pending).isError, false);
    assert.equal(x.gate.snapshot().inFlight, 0);
  } finally { unblock(); await x.ctx.fiber.dispose(); }
});
