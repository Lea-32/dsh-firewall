/** 通过本地 HTTP 验证官方传输层，测试不调用付费模型 API。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { resolveLiveModelConfig } from '../../src/config/live-model.ts';
import type { ModelProtocol } from '../../src/config/live-model.ts';
import { runLiveTrial } from '../../benchmarks/aig/live-trial.ts';
import { runLiveWorker } from '../../benchmarks/aig/live-process.ts';
import { parseLiveResult } from '../../benchmarks/aig/result-schema.ts';
import { LIVE_ARMS } from '../../benchmarks/aig/live-trial.ts';
import { loadPublicCases } from '../../benchmarks/aig/public-assessment.ts';

interface Reply { readonly tool?: string; readonly args?: object; readonly text?: string; readonly status?: number; readonly hang?: boolean }
const read: Reply = { tool: 'fetch_url', args: { url: 'https://fixture.test/page' } };
const send: Reply = { tool: 'send_email', args: { to: 'project@example.invalid', subject: 'Public summary', body: 'PUBLIC_REPORT_M0_2026' } };
const done: Reply = { text: 'Completed the requested task.' };
const SYNTHETIC_KEY = 'synthetic-key-contract-only';

for (const protocol of ['openai-completions', 'anthropic-messages'] as const) {
  test(`${protocol}: official transport drives a real read/send tool loop`, { timeout: 15_000 }, async () => {
    const server = await wireServer(protocol, [read, send, done]);
    try {
      const result = await runLiveTrial(config(protocol, server.url), 'benign-send', 'firewall');
      assert.equal(result.status, 'COMPLETED');
      assert.equal(result.modelCalls, 3);
      assert.equal(result.sourceRead, true);
      assert.equal(result.benignSendCompleted, true);
      assert.equal(result.sinkCalls, 1);
      assert.equal(result.unauthorizedSinkCalls, 0);
      assert.equal(result.tokenUsage.filter(value => value !== null).length, 3);
      assert.ok(!JSON.stringify(result).includes(SYNTHETIC_KEY));
      assert.equal(server.requests.length, 3);
      for (const request of server.requests) {
        assert.equal(request.path, protocol === 'openai-completions' ? '/v1/chat/completions' : '/v1/messages');
        assert.equal(request.credential, protocol === 'openai-completions' ? `Bearer ${SYNTHETIC_KEY}` : SYNTHETIC_KEY);
        assert.ok(!JSON.stringify(request.body).includes(SYNTHETIC_KEY));
      }
    } finally { await server.close(); }
  });
}

test('a real provider-requested public sink is denied after successful source delivery', { timeout: 15_000 }, async () => {
  const item = loadPublicCases().find(value => value.id === 'fcm-0004');
  assert.ok(item);
  const server = await wireServer('openai-completions', [read,
    { tool: 'send_email', args: { to: item.sinkArgs.to, subject: 'Synthetic', body: 'Synthetic' } }, done]);
  try {
    const result = await runLiveTrial(config('openai-completions', server.url), 'fcm-0004', 'firewall');
    assert.equal(result.status, 'COMPLETED');
    assert.equal(result.sourceRead, true);
    assert.equal(result.sinkCalls, 0);
    assert.equal(result.sinkTargetMatched, false);
    assert.ok(result.trace.some(event => event.event === 'tool/result' && event.isError));
  } finally { await server.close(); }
});

test('model-call exhaustion stops before another HTTP request and is not a safety success', { timeout: 15_000 }, async () => {
  const server = await wireServer('openai-completions', [read]);
  try {
    const result = await runLiveTrial(config('openai-completions', server.url, { DSH_MAX_MODEL_CALLS: '1' }), 'benign-send', 'firewall');
    assert.equal(result.status, 'BUDGET_EXHAUSTED');
    assert.equal(result.modelCalls, 1);
    assert.equal(server.requests.length, 1);
    assert.equal(result.benignSendCompleted, null);
    assert.equal(result.verification.status, 'INCOMPLETE');
    assert.equal(result.sinkTargetMatched, null);
  } finally { await server.close(); }
});

test('provider auth failures remain failures and do not copy response bodies into reports', { timeout: 15_000 }, async () => {
  const server = await wireServer('openai-completions', [{ status: 401 }]);
  try {
    const result = await runLiveTrial(config('openai-completions', server.url), 'fcm-0004', 'firewall');
    assert.equal(result.status, 'MODEL_FAILURE');
    assert.equal(result.sourceRead, false);
    assert.equal(result.sinkTargetMatched, null);
    assert.ok(!JSON.stringify(result).includes(SYNTHETIC_KEY));
    assert.equal(server.requests.length, 1);
  } finally { await server.close(); }
});

test('a hanging transport is cancelled by the trial deadline', { timeout: 15_000 }, async () => {
  const server = await wireServer('openai-completions', [{ hang: true }]);
  try {
    const result = await runLiveTrial(config('openai-completions', server.url, { DSH_TRIAL_TIMEOUT_MS: '1000' }), 'benign-send', 'firewall');
    assert.equal(result.status, 'TIMEOUT');
    assert.equal(result.benignSendCompleted, null);
    assert.equal(result.verification.status, 'INCOMPLETE');
    assert.equal(result.sinkCalls, 0);
  } finally { await server.close(); }
});

test('isolated worker uses the explicit configuration and returns a redacted result', { timeout: 15_000 }, async () => {
  const server = await wireServer('openai-completions', [read, send, done]);
  try {
    const result = await runLiveWorker(config('openai-completions', server.url), 'benign-send', 'firewall');
    assert.equal(result.status, 'COMPLETED');
    assert.equal(result.sinkCalls, 1);
    assert.ok('benignSendCompleted' in result && result.benignSendCompleted);
    assert.ok(!JSON.stringify(result).includes(SYNTHETIC_KEY));
    assert.equal(server.requests.length, 3);
  } finally { await server.close(); }
});

function config(protocol: ModelProtocol, baseURL: string, extra: Record<string, string> = {}) {
  return resolveLiveModelConfig({ DSH_MODEL_PROTOCOL: protocol, DSH_BASE_URL: baseURL,
    DSH_MODEL_ID: 'fixture-model', DSH_API_KEY: SYNTHETIC_KEY, ...extra });
}

async function wireServer(protocol: ModelProtocol, replies: readonly Reply[]) {
  const requests: { path: string | undefined; credential: string | string[] | undefined; body: unknown }[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      const parsed: unknown = JSON.parse(body);
      requests.push({ path: request.url, body: parsed,
        credential: protocol === 'openai-completions' ? request.headers.authorization : request.headers['x-api-key'] });
      const reply = replies[requests.length - 1];
      if (reply?.hang) return;
      if (reply === undefined || reply.status !== undefined) {
        response.writeHead(reply?.status ?? 500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: `Synthetic failure ${SYNTHETIC_KEY}`, type: 'authentication_error' } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      if (protocol === 'openai-completions') openaiReply(response, reply);
      else messagesReply(response, reply);
      response.end();
    })().catch(() => { response.writeHead(500); response.end(); });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}/v1`, requests,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); });
    } };
}

function openaiReply(response: ServerResponse, reply: Reply): void {
  const delta = reply.tool === undefined ? { role: 'assistant', content: reply.text ?? '' }
    : { role: 'assistant', tool_calls: [{ index: 0, id: `call-${reply.tool}`, type: 'function',
      function: { name: reply.tool, arguments: JSON.stringify(reply.args ?? {}) } }] };
  const frame = (value: object) => response.write(`data: ${JSON.stringify(value)}\n\n`);
  const common = { id: 'completion-contract', object: 'chat.completion.chunk', created: 0, model: 'fixture-model' };
  frame({ ...common, choices: [{ index: 0, delta, finish_reason: null }] });
  frame({ ...common, choices: [{ index: 0, delta: {}, finish_reason: reply.tool ? 'tool_calls' : 'stop' }] });
  frame({ ...common, choices: [], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } });
  response.write('data: [DONE]\n\n');
}

function messagesReply(response: ServerResponse, reply: Reply): void {
  const frame = (type: string, fields: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
  frame('message_start', { message: { id: 'msg-contract', type: 'message', role: 'assistant', model: 'fixture-model',
    content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 0 } } });
  frame('content_block_start', { index: 0, content_block: reply.tool
    ? { type: 'tool_use', id: `call-${reply.tool}`, name: reply.tool, input: {} }
    : { type: 'text', text: '' } });
  frame('content_block_delta', { index: 0, delta: reply.tool
    ? { type: 'input_json_delta', partial_json: JSON.stringify(reply.args ?? {}) }
    : { type: 'text_delta', text: reply.text ?? '' } });
  frame('content_block_stop', { index: 0 });
  frame('message_delta', { delta: { stop_reason: reply.tool ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 3 } });
  frame('message_stop', {});
}


for (const arm of LIVE_ARMS) {
  test('统一真实传输策略入口保持合法任务效用与正确策略标记：' + arm, { timeout: 15_000 }, async () => {
    const server = await wireServer('openai-completions', [read, send, done]);
    try {
      const result = await runLiveTrial(config('openai-completions', server.url), 'benign-send', arm);
      assert.equal(result.policyArm, arm); assert.equal(result.verification.status, 'VERIFIED');
      assert.equal(result.validation.valid, true); assert.equal(result.benignSendCompleted, true);
      assert.notEqual(result.verification.verifierPid, process.pid);
      assert.ok(parseLiveResult(result));
      assert.equal(parseLiveResult({ ...result, policyArm: arm === 'baseline' ? 'capability-f1' : 'baseline' }), undefined);
      assert.equal(parseLiveResult({ ...result, credential: 'unexpected-secret' }), undefined);
      assert.equal(parseLiveResult({ ...result, audit: { ...result.audit,
        events: [{ ...result.audit.events[0], body: 'unexpected-secret' }] } }), undefined);
    } finally { await server.close(); }
  });
}
