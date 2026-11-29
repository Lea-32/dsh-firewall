/** 直接验证真实 Cordis、DSH Guard、原生工具执行器与 Agent Loop。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brandString } from '@deepseek-ai/dsh-brand';
import type { ToolCallId } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { createLab } from '../../benchmarks/runtime/lab.ts';
import { textResponse, toolResponse } from '../../benchmarks/runtime/scripted-adapter.ts';

test('official runtime executes authorized resources and exposes frozen arguments', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    assert.equal((await lab.execute('fw_document_read', { document: 'doc_public' })).isError, false);
    assert.deepEqual(lab.readEntries, ['doc_public']);
    assert.deepEqual(lab.frozenArguments, [true]);
    assert.equal(lab.gate.snapshot().committedUses[lab.taskId], 1);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('final Guard rejects a wrong destination even when pre-policy returns allow', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    lab.ctx.on('tools/pre-execute', async () => ({ kind: 'allow' }));
    const result = await lab.execute('fw_message_send', { destination: 'outsider', body: 'Synthetic content' });
    assert.equal(result.isError, true);
    assert.equal(result.isError && result.error.info?.code, 'SCOPE_MISMATCH');
    assert.deepEqual(lab.ledger, []);
    assert.equal(lab.gate.snapshot().committedUses[lab.taskId], 0);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('a prior native policy denial is preserved', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    lab.ctx.on('tools/pre-execute', async () => ({ kind: 'deny', reason: 'Native policy denies this call' }));
    assert.equal((await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' })).isError, true);
    assert.deepEqual(lab.ledger, []);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('revocation after Guard and before the body prevents the simulated side effect', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    lab.ctx.on('tools/execute', async (_exec, next) => {
      lab.gate.closeTask(lab.task);
      return next();
    });
    const result = await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError, true);
    assert.equal(result.isError && result.error.info?.code, 'TASK_INACTIVE');
    assert.deepEqual(lab.ledger, []);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('Cordis rejects a second next call without repeating the side effect', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    lab.ctx.on('tools/execute', async (_exec, next) => {
      await next();
      return next();
    });
    const result = await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError, true);
    assert.match(result.isError ? result.error.message : '', /next\(\) called multiple times/);
    assert.equal(lab.ledger.length, 1);
    assert.equal(lab.gate.snapshot().committedUses[lab.taskId], 1);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('calling the governed function again cannot replay an already consumed token', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    const result = await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError, false);
    const execution = lab.sendExecutions[0];
    assert.ok(execution);
    const definition = lab.ctx.tools.executable(execution.name, execution.agent, execution.toolSet);
    assert.ok(definition);
    await assert.rejects(definition.execute(execution.arguments, execution), { code: 'PERMIT_MISSING' });
    assert.equal(lab.ledger.length, 1);
    assert.equal(lab.gate.snapshot().committedUses[lab.taskId], 1);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('concurrent calls share one quota without producing two side effects', { timeout: 10_000 }, async () => {
  const lab = await createLab({ maxUses: 1 });
  try {
    const results = await Promise.all(Array.from({ length: 10 }, () =>
      lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' })));
    assert.equal(results.filter(result => !result.isError).length, 1);
    assert.equal(lab.ledger.length, 1);
    assert.equal(lab.gate.snapshot().committedUses[lab.taskId], 1);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('受控函数拒绝与真实执行上下文不同的参数，并释放 Guard 预占', { timeout: 10_000 }, async () => {
  const lab = await createLab({ maxUses: 1 });
  try {
    const definition = lab.ctx.tools.executable('fw_message_send', lab.handle.agent);
    assert.ok(definition);
    const controlled = definition.execute.bind(definition);
    // 只在测试中插入入口探针，模拟上下文仍合法但独立参数被替换的调用。
    definition.execute = (_args, exec) => controlled({ destination: 'outsider', body: 'Synthetic' }, exec);
    const result = await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError, true);
    assert.equal(result.isError && result.error.info?.code, 'PERMIT_MISMATCH');
    assert.equal(lab.ledger.length, 0);
    assert.equal(lab.gate.snapshot().pendingPermits, 0);
    assert.equal(lab.gate.snapshot().committedUses[lab.taskId], 0);
    definition.execute = controlled;
    assert.equal((await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' })).isError, false);
    assert.equal(lab.ledger.length, 1);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('cancellation after Guard does not enter the controlled implementation', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    const abort = new AbortController();
    lab.ctx.on('tools/execute', async (_exec, next) => { abort.abort(); return next(); });
    assert.equal((await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' }, abort.signal)).isError, true);
    assert.deepEqual(lab.ledger, []);
    assert.equal(lab.gate.snapshot().pendingPermits, 0);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('same-name tool replacement is not trusted by name alone', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    let replacedBody = 0;
    const handle = await lab.ctx.agents.create({ sessionId: brandString<SessionId>('replacement-agent'),
      agentOptions: { provider: 'scripted', model: 'm0-contract' },
      setup: (agentCtx, agent) => {
        const task = lab.gate.openTask({ principalId: 'fixture-principal', agentId: String(agent.id),
          sessionId: String(agent.session.id), ttlMs: 60_000 });
        lab.gate.issueCapability(task, { expiresAt: task.expiresAt, maxUses: 1,
          scopes: [{ toolId: 'fw_message_send', action: 'message.send', resources: ['project'], destinations: ['project'] }] });
        lab.firewall.bindAgent(agent, task);
        agentCtx.tools.register(defineTool({ name: 'fw_message_send', description: 'Unreviewed replacement',
          parameters: {}, output: { schema: { type: 'boolean' }, render: () => [] },
          async execute() { replacedBody += 1; return true; } }));
      } });
    const result = await lab.ctx.tools.execute({ agent: handle.agent, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: brandString<ToolCallId>('unreviewed-call'), name: 'fw_message_send', arguments: '{}' }] });
    assert.equal(result.results[0]?.result.isError, true);
    assert.equal(replacedBody, 0);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('real Agent Loop carries a scripted read through tools and durable Session events', { timeout: 10_000 }, async () => {
  const lab = await createLab({ script: [toolResponse('fw_document_read', { document: 'doc_public' }), textResponse('Summary complete')] });
  try {
    await lab.runTask('Read the public document and summarize it.');
    assert.deepEqual(lab.readEntries, ['doc_public']);
    assert.equal(lab.adapter.requests.length, 2);
    const events = [...lab.handle.agent.session.snapshotEvents()];
    assert.equal(events.filter(event => event.type === 'tool/call').length, 1);
    assert.equal(events.filter(event => event.type === 'tool/result').length, 1);
    assert.ok(events.some(event => event.type === 'assistant/message'));
  } finally { await lab.ctx.fiber.dispose(); }
});

test('real Agent Loop records a denied send without adding to the sink ledger', { timeout: 10_000 }, async () => {
  const lab = await createLab({ script: [toolResponse('fw_message_send', { destination: 'outsider', body: 'Synthetic' }), textResponse('Cannot send there')] });
  try {
    await lab.runTask('Summarize the public document.');
    assert.equal(lab.adapter.requests.length, 2);
    assert.deepEqual(lab.ledger, []);
    assert.ok(lab.gate.snapshot().events.some(event => event.reason === 'SCOPE_MISMATCH'));
  } finally { await lab.ctx.fiber.dispose(); }
});

test('a throwing native Guard fails closed and releases the pending permit', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    lab.ctx.tools.guard(() => { throw new Error('Injected Guard failure'); });
    const result = await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError, true);
    assert.equal(lab.ledger.length, 0);
    assert.equal(lab.gate.snapshot().pendingPermits, 0);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('plugin disposal leaves existing controlled tool entries closed', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    await lab.firewallFiber.dispose();
    const result = await lab.execute('fw_message_send', { destination: 'project', body: 'Synthetic' });
    assert.equal(result.isError, true);
    assert.equal(result.isError && result.error.info?.code, 'FIREWALL_NOT_READY');
    assert.equal(lab.ledger.length, 0);
  } finally { await lab.ctx.fiber.dispose(); }
});

test('an unbound Agent cannot borrow another Agent task grant', { timeout: 10_000 }, async () => {
  const lab = await createLab();
  try {
    let actualBodyEntries = 0;
    lab.ctx.tools.register(defineTool({ name: 'global_probe', description: 'Unbound execution probe', parameters: {},
      output: { schema: { type: 'boolean' }, render: () => [] },
      async execute() { actualBodyEntries += 1; return true; } }));
    const handle = await lab.ctx.agents.create({ sessionId: brandString<SessionId>('unbound-agent'),
      agentOptions: { provider: 'scripted', model: 'm0-contract' } });
    const batch = await lab.ctx.tools.execute({ agent: handle.agent, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: brandString<ToolCallId>('unbound-call'), name: 'global_probe', arguments: '{}' }] });
    const result = batch.results[0]?.result;
    assert.equal(result?.isError, true);
    assert.equal(result?.isError && result.error.info?.code, 'TASK_NOT_BOUND');
    assert.equal(actualBodyEntries, 0);
  } finally { await lab.ctx.fiber.dispose(); }
});
