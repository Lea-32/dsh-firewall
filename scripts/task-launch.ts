/** CLI 只承载可信控制面，默认使用模型替身；--live 才连接已授权的模型服务。 */
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { writeReport } from './report.ts';
import { loadTaskManifest, ManifestError } from '../src/config/task-manifest.ts';
import { createDshRuntime } from '../src/adapters/dsh/runtime.ts';
import { createLabTools } from '../src/adapters/dsh/lab-tools.ts';
import { DshFirewall } from '../src/adapters/dsh/firewall.ts';
import { SessionFlow } from '../src/application/session-flow.ts';
import { CONFIDENTIALITY } from '../src/domain/information-flow.ts';
import type { Confidentiality } from '../src/domain/information-flow.ts';
import { ExecutionGate } from '../src/application/execution-gate.ts';
import { localPrincipalId, TrustedTaskLauncher, validateManifestCatalog } from '../src/adapters/dsh/task-launcher.ts';
import { loadLiveModelConfig } from '../src/config/live-model.ts';
import { registerLiveModel, LIVE_PROVIDER } from '../src/adapters/dsh/live-model.ts';
import { ScriptedAdapter, textResponse, toolResponse } from '../benchmarks/runtime/scripted-adapter.ts';

try {
  const { values } = parseArgs({ options: { manifest: { type: 'string' }, task: { type: 'string' },
    validate: { type: 'boolean', default: false }, live: { type: 'boolean', default: false },
    ifc: { type: 'boolean', default: false }, 'initial-confidentiality': { type: 'string' } } });
  if (!values.manifest) throw new ManifestError();
  const initial = values['initial-confidentiality'];
  if (initial !== undefined && (!values.ifc || !CONFIDENTIALITY.includes(initial as Confidentiality))) throw new ManifestError();
  const fixtures = createLabTools();
  const manifest = validateManifestCatalog(loadTaskManifest(values.manifest), fixtures.tools);
  if (values.validate) {
    console.log('授权清单校验通过；未创建 Agent，未连接模型。');
  } else {
    if (!values.task) throw new Error('缺少任务文本');
    const ctx = await createDshRuntime();
    try {
      const gate = new ExecutionGate();
      const flow = values.ifc ? new SessionFlow() : undefined;
      const firewall = new DshFirewall(gate, flow);
      await ctx.plugin(firewall.plugin);
      const live = values.live ? loadLiveModelConfig() : undefined;
      if (live) await registerLiveModel(ctx, live);
      else ctx.llm.registerAdapter(['scripted'], new ScriptedAdapter([
        toolResponse('fw_document_read', { document: 'doc_public' }, 'launcher-read'),
        toolResponse('fw_message_send', { destination: 'project', body: 'Synthetic public summary.' }, 'launcher-send'),
        textResponse('The controlled task has finished.'),
      ]));
      const launched = await new TrustedTaskLauncher(ctx, firewall, fixtures.tools).launch({ manifest,
        principalId: localPrincipalId(), taskText: values.task,
        // 显式 CLI 参数是宿主的完整初始上下文声明；省略时 UNKNOWN，不能根据文本内容猜测。
        ...initial === undefined ? {} : { initialLabel: {
          confidentiality: initial as Confidentiality, integrity: 'UNTRUSTED' as const, destinations: null,
        } },
        provider: live ? LIVE_PROVIDER : 'scripted', model: live?.modelId ?? 'launcher-contract',
        ...live ? { maxModelCalls: live.maxModelCalls, maxOutputTokens: live.maxOutputTokens, timeoutMs: live.timeoutMs } : {} });
      const result = await launched.run();
      const path = await writeReport(values.ifc ? (live ? 'launcher-f1-live' : 'launcher-f1-run') : (live ? 'launcher-live' : 'launcher-run'), {
        model: live ? live.toJSON() : 'scripted', result,
        manifestSha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'),
        reads: fixtures.readEntries.length, sinkWrites: fixtures.ledger.length, gate: gate.snapshot(),
        flow: flow?.snapshot() ?? null, audit: gate.audit.snapshot(),
      }, values.ifc ? 'm2' : 'm1');
      console.log('Agent 回合已结束；模型调用 ' + result.modelCalls + ' 次，模拟写入 ' + fixtures.ledger.length + ' 次。报告：' + path);
      if (!result.completed) process.exitCode = 1;
    } finally { await ctx.fiber.dispose(); }
  }
} catch {
  console.error('任务未正常完成。请检查授权清单、工具目录及模型配置；原始错误正文已隐藏。');
  process.exitCode = 1;
}
