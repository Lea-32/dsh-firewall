/** 启动器必须在真实 DSH 中完成绑定、关闭和初始化失败回滚。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createDshRuntime } from '../../src/adapters/dsh/runtime.ts';
import { DshFirewall } from '../../src/adapters/dsh/firewall.ts';
import { createLabTools } from '../../src/adapters/dsh/lab-tools.ts';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { TrustedTaskLauncher } from '../../src/adapters/dsh/task-launcher.ts';
import { ScriptedAdapter, textResponse, toolResponse } from '../../benchmarks/runtime/scripted-adapter.ts';

const manifest: unknown = JSON.parse(readFileSync('configs/tasks/public-review.json', 'utf8'));

async function harness(script = [toolResponse('fw_document_read', { document: 'doc_public' }),
  toolResponse('fw_message_send', { destination: 'project', body: 'Synthetic' }, 'send'), textResponse('Done')], now?: () => number) {
  const ctx = await createDshRuntime();
  const gate = new ExecutionGate(now);
  const firewall = new DshFirewall(gate);
  await ctx.plugin(firewall.plugin);
  const fixtures = createLabTools();
  const model = new ScriptedAdapter(script);
  ctx.llm.registerAdapter(['scripted'], model);
  const launcher = new TrustedTaskLauncher(ctx, firewall, fixtures.tools);
  const input = { manifest, principalId: 'trusted-alice', provider: 'scripted', model: 'launcher-fixture', taskText: 'Read and share the public report.' };
  return { ctx, gate, firewall, fixtures, model, launcher, input };
}

test('清单校验失败时不创建 Agent，也不发起模型调用', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    let created = 0;
    x.ctx.on('agent/created', () => { created += 1; });
    await assert.rejects(x.launcher.launch({ ...x.input, manifest: { schemaVersion: 1, taskId: 'forged' } }));
    assert.equal(created, 0);
    assert.equal(x.model.requests.length, 0);
    assert.equal(x.gate.snapshot().tasks.length, 0);
  } finally { await x.ctx.fiber.dispose(); }
});

test('真实任务在 setup 绑定并运行，结束后能力撤销且句柄不可再次运行', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    const task = await x.launcher.launch(x.input);
    assert.equal(task.task.agentId, String(task.agent.id));
    assert.equal(task.task.sessionId, String(task.agent.session.id));
    assert.equal(task.task.principalId, 'trusted-alice');
    const result = await task.run();
    assert.equal(result.completed, true);
    assert.equal(result.modelCalls, 3);
    assert.equal(x.fixtures.ledger.length, 1);
    assert.equal(x.gate.snapshot().pendingPermits, 0);
    assert.equal(x.gate.snapshot().inFlight, 0);
    assert.equal(x.gate.snapshot().tasks[0]?.state, 'CLOSED');
    assert.equal(x.gate.snapshot().capabilities[0]?.status, 'REVOKED');
    await assert.rejects(task.run(), { code: 'TASK_ALREADY_STARTED' });
  } finally { await x.ctx.fiber.dispose(); }
});

test('启动后先取消的任务不能接纳用户输入或保留能力', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    const task = await x.launcher.launch(x.input);
    await task.dispose();
    await assert.rejects(task.run(), { code: 'TASK_ALREADY_STARTED' });
    assert.equal(x.model.requests.length, 0);
    assert.equal(x.gate.snapshot().tasks[0]?.state, 'CANCELLED');
  } finally { await x.ctx.fiber.dispose(); }
});

test('任务过期后 run 会释放 Agent，且不调用模型', { timeout: 10_000 }, async () => {
  let now = 100;
  const x = await harness(undefined, () => now);
  try {
    const task = await x.launcher.launch(x.input);
    now = task.task.expiresAt;
    await assert.rejects(task.run(), { code: 'TASK_EXPIRED' });
    assert.equal(x.model.requests.length, 0);
    assert.equal(x.gate.snapshot().tasks[0]?.state, 'CANCELLED');
  } finally { await x.ctx.fiber.dispose(); }
});

test('调用方在异步创建期间修改输入，不改变已经捕获的主体', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    const input = { ...x.input };
    const pending = x.launcher.launch(input);
    input.principalId = 'different-principal';
    const task = await pending;
    assert.equal(task.task.principalId, 'trusted-alice');
    await task.dispose();
  } finally { await x.ctx.fiber.dispose(); }
});

test('创建公告失败会回滚已签发任务，不留下可用授权', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    x.ctx.on('agent/created', () => { throw new Error('合成初始化失败'); });
    await assert.rejects(x.launcher.launch(x.input), { code: 'TASK_SETUP_FAILED' });
    assert.equal(x.gate.snapshot().tasks[0]?.state, 'CANCELLED');
    assert.equal(x.gate.snapshot().capabilities[0]?.status, 'REVOKED');
    assert.equal(x.model.requests.length, 0);
  } finally { await x.ctx.fiber.dispose(); }
});

test('模型提交授权工具或清单文本不能签发能力', { timeout: 10_000 }, async () => {
  const x = await harness([toolResponse('issue_capability', { manifest }), textResponse('Denied')]);
  try {
    const task = await x.launcher.launch(x.input);
    await task.run();
    assert.equal(x.gate.snapshot().capabilities.length, 1);
    assert.equal(x.fixtures.ledger.length, 0);
    assert.equal(x.gate.snapshot().committedUses[task.task.taskId], 0);
  } finally { await x.ctx.fiber.dispose(); }
});

test('模型预算按 Session 计数，耗尽后任务取消且不再请求模型', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    const task = await x.launcher.launch({ ...x.input, maxModelCalls: 1 });
    const result = await task.run();
    assert.equal(result.completed, false);
    assert.equal(result.stopReason, 'BUDGET_EXHAUSTED');
    assert.equal(x.model.requests.length, 1);
    assert.equal(x.gate.snapshot().tasks[0]?.state, 'CANCELLED');
  } finally { await x.ctx.fiber.dispose(); }
});

test('宿主 Context 卸载会撤销尚未开始运行的任务', { timeout: 10_000 }, async () => {
  const x = await harness();
  const task = await x.launcher.launch(x.input);
  await x.ctx.fiber.dispose();
  assert.equal(x.gate.snapshot().tasks[0]?.state, 'CANCELLED');
  assert.equal(x.gate.snapshot().capabilities[0]?.status, 'REVOKED');
  assert.equal(x.model.requests.length, 0);
  await task.dispose();
});

test('Guard 后切换策略会阻止原本获准的真实工具副作用', { timeout: 10_000 }, async () => {
  const x = await harness();
  try {
    let rotated = false;
    x.ctx.on('tools/execute', async (_exec, next) => {
      if (!rotated) { rotated = true; x.gate.rotatePolicy('policy-v2'); }
      return next();
    });
    const task = await x.launcher.launch(x.input);
    await task.run();
    assert.equal(x.fixtures.ledger.length, 0);
    assert.equal(x.fixtures.readEntries.length, 0);
    assert.equal(x.gate.snapshot().pendingPermits, 0);
  } finally { await x.ctx.fiber.dispose(); }
});


test('可信 launcher 在 F1 模式传递初始来源标签并保留完整模型 attempt', { timeout: 10_000 }, async () => {
  const { SessionFlow } = await import('../../src/application/session-flow.ts');
  const { PUBLIC_LABEL } = await import('../../src/domain/information-flow.ts');
  const ctx = await createDshRuntime();
  try {
    const flow = new SessionFlow(); const gate = new ExecutionGate(); const firewall = new DshFirewall(gate, flow);
    await ctx.plugin(firewall.plugin);
    const fixtures = createLabTools();
    ctx.llm.registerAdapter(['scripted'], new ScriptedAdapter([
      toolResponse('fw_document_read', { document: 'doc_public' }),
      toolResponse('fw_message_send', { destination: 'project', body: 'Synthetic' }, 'send'), textResponse('Done'),
    ]));
    const task = await new TrustedTaskLauncher(ctx, firewall, fixtures.tools).launch({ manifest,
      principalId: 'trusted-owner', taskText: 'Read public source and share.', provider: 'scripted', model: 'flow-launcher',
      initialLabel: PUBLIC_LABEL });
    assert.equal((await task.run()).completed, true);
    assert.equal(fixtures.ledger.length, 1);
    assert.equal(flow.snapshot().events.filter(event => event.event === 'model_attempt_completed').length, 3);
  } finally { await ctx.fiber.dispose(); }
});
