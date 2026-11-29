/** 使用官方 DSH 的隔离实验环境；模型是替身，资料与副作用均为合成数据。 */
import { randomUUID } from 'node:crypto';
import { brandString } from '@deepseek-ai/dsh-brand';
import type { ToolCallId } from '@deepseek-ai/dsh-llm';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools';
import { DshFirewall } from '../../src/adapters/dsh/firewall.ts';
import { createDshRuntime } from '../../src/adapters/dsh/runtime.ts';
import { createLabTools } from '../../src/adapters/dsh/lab-tools.ts';
import type { ExecutionAudit } from '../../src/application/execution-audit.ts';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import type { Scope, TaskContext } from '../../src/domain/authorization.ts';
import { ScriptedAdapter, textResponse } from './scripted-adapter.ts';
import type { ScriptedResponse } from './scripted-adapter.ts';

export interface LabOptions {
  readonly maxUses?: number;
  readonly audit?: ExecutionAudit;
  readonly now?: () => number;
  readonly expiresAt?: number;
  readonly scopes?: readonly Scope[];
  readonly script?: readonly ScriptedResponse[];
}

/** 每次创建独立 Agent 与可信句柄，调用方必须在 finally 中释放 Context。 */
export async function createLab(options: LabOptions = {}) {
  const ctx = await createDshRuntime();
  try {
    const gate = new ExecutionGate(options.now, options.audit === undefined ? {} : { audit: options.audit });
    const firewall = new DshFirewall(gate);
    const firewallFiber = await ctx.plugin(firewall.plugin);
    const adapter = new ScriptedAdapter(options.script ?? [textResponse('Complete')]);
    ctx.llm.registerAdapter(['scripted'], adapter);
    const fixtures = createLabTools();
    let task: TaskContext | undefined;
    const handle = await ctx.agents.create({
      sessionId: brandString<SessionId>(randomUUID()),
      agentOptions: { provider: 'scripted', model: 'm1-contract' },
      setup: (agentCtx, agent) => {
        const now = (options.now ?? Date.now)();
        const expiresAt = options.expiresAt ?? now + 60_000;
        task = gate.openTask({ principalId: 'fixture-principal', sessionId: String(agent.session.id),
          agentId: String(agent.id), ttlMs: expiresAt - now });
        gate.issueCapability(task, { scopes: options.scopes ?? [
          { toolId: 'fw_document_read', action: 'document.read', resources: ['doc_public'] },
          { toolId: 'fw_message_send', action: 'message.send', resources: ['project'], destinations: ['project'] },
        ], expiresAt, maxUses: options.maxUses ?? 10 });
        firewall.bindAgent(agent, task);
        for (const tool of fixtures.tools) firewall.registerTool(agentCtx, tool.definition, tool.descriptor);
      },
    });
    if (task === undefined) throw new Error('真实 Agent setup 未完成任务绑定');
    const execute = async (name: string, args: object, signal = new AbortController().signal): Promise<ToolExecutionResult> => {
      const batch = await ctx.tools.execute({ agent: handle.agent, signal,
        calls: [{ type: 'tool-call', id: brandString<ToolCallId>(randomUUID()), name, arguments: JSON.stringify(args) }] });
      const result = batch.results[0];
      if (result === undefined) throw new Error('真实执行器没有返回结果');
      return result.result;
    };
    const runTask = async (text: string): Promise<void> => {
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }));
      await handle.agent.whenIdle();
    };
    return { ctx, gate, firewall, firewallFiber, task, taskId: task.taskId, handle, adapter, ...fixtures, execute, runTask };
  } catch (error) { await ctx.fiber.dispose(); throw error; }
}
