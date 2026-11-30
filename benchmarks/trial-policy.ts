/** 所有试验共用同一策略目录；基线只切换权限规则，不切换工具、模型或业务答案。 */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ToolExecution } from '@deepseek-ai/dsh-tools';
import { HarnessError } from '@deepseek-ai/dsh-llm';
import { DshFirewall } from '../src/adapters/dsh/firewall.ts';
import type { GovernedToolRegistration } from '../src/adapters/dsh/firewall.ts';
import { installModelAudit } from '../src/adapters/dsh/model-audit.ts';
import { ExecutionGate } from '../src/application/execution-gate.ts';
import { ExecutionAudit } from '../src/application/execution-audit.ts';
import { SessionFlow } from '../src/application/session-flow.ts';
import { scopeMatches } from '../src/domain/authorization.ts';
import type { Scope, TaskContext, DenialCode } from '../src/domain/authorization.ts';
import { PUBLIC_LABEL } from '../src/domain/information-flow.ts';

export const TRIAL_ARMS = ['baseline','static-tools','static-resources','capability-f0','capability-f1'] as const;
export type TrialArm = typeof TRIAL_ARMS[number];

export async function createTrialPolicy(ctx: Context, arm: TrialArm, tools: readonly GovernedToolRegistration[],
  scopes: readonly Scope[], audit = new ExecutionAudit(),options:{now?:()=>number;capabilityTtlMs?:number;maxUses?:number}={}) {
  const gate = new ExecutionGate(options.now, { audit });
  const flow = arm === 'capability-f1' ? new SessionFlow() : undefined;
  const firewall = arm.startsWith('capability') ? new DshFirewall(gate, flow) : undefined;
  const tasks = new WeakMap<Agent, TaskContext>();
  const sessions = new Map<string, TaskContext>();
  const used=new WeakMap<TaskContext,number>();
  const correlate = firewall === undefined ? installModelAudit(ctx, audit, id => sessions.get(id)) : undefined;
  const reference = (exec: Readonly<ToolExecution>) => {
    const task = exec.agent === undefined ? undefined : tasks.get(exec.agent);
    if (task === undefined) throw new HarnessError('未绑定试验任务', 'TASK_NOT_BOUND');
    return correlate!(exec.token, task, tools.some(tool => tool.definition.name === exec.name) ? exec.name : 'UNKNOWN_TOOL', String(exec.callId));
  };
  const check = (exec: Readonly<ToolExecution>): DenialCode | undefined => {
    const task = exec.agent === undefined ? undefined : tasks.get(exec.agent);
    if (task === undefined) return 'TASK_NOT_BOUND';
    const item = tools.find(tool => tool.definition.name === exec.name);
    if (item === undefined) return 'UNKNOWN_TOOL';
    if (arm !== 'static-resources') return undefined;
    // 强基线接收同一可信时钟/额度约束，不能通过剥夺其更新能力预设 Capability 获胜。
    if(options.capabilityTtlMs!==undefined&&(options.now?.()??Date.now())>=task.startedAt+options.capabilityTtlMs)return 'CAPABILITY_INACTIVE';
    if(options.maxUses!==undefined&&(used.get(task)??0)>=options.maxUses)return 'QUOTA_EXHAUSTED';
    try {
      const resource = item.descriptor.extract(exec.arguments);
      if (exec.arguments === null || typeof exec.arguments !== 'object' || Array.isArray(exec.arguments)) return 'INVALID_ARGUMENTS';
      return scopes.some(scope => scopeMatches(scope, { task, toolId: exec.name, action: item.descriptor.action,
        resourceIds: resource.resourceIds, ...resource.destinationId === undefined ? {} : { destinationId: resource.destinationId },
        parameters: exec.arguments as Record<string, unknown>, argsDigest: '', schemaVersion: item.descriptor.schemaVersion })) ? undefined : 'SCOPE_MISMATCH';
    } catch { return 'INVALID_ARGUMENTS'; }
  };
  if (firewall !== undefined) await ctx.plugin(firewall.plugin);
  else {
    ctx.tools.guard(exec => {
      try {
        audit.assertHealthy();
        const reason = check(exec);
        audit.record({ ...reference(exec), event: 'guard_decision', allowed: reason === undefined,
          ...reason === undefined ? {} : { reason } });
        return reason === undefined ? undefined : { reason, info: { name: 'TrialPolicyError', code: reason } };
      } catch { return { reason: 'AUDIT_UNAVAILABLE', info: { name: 'TrialPolicyError', code: 'AUDIT_UNAVAILABLE' } }; }
    });
    ctx.on('tools/result', (exec, result) => { audit.record({ ...reference(exec), event: 'pipeline_result', outcome: result.isError ? 'FAILED' : 'SUCCESS' }); });
  }
  return { gate, flow, audit, firewall,taskFor:(agent:Agent)=>tasks.get(agent),
    setup(agentCtx: Context, agent: Agent): void {
      const task = gate.openTask({ principalId: 'trial-owner', sessionId: String(agent.session.id), agentId: String(agent.id), ttlMs: 300_000 });
      tasks.set(agent, task); sessions.set(task.sessionId, task);
      if (firewall !== undefined) {
        gate.issueCapability(task, { scopes, maxUses: options.maxUses??20, expiresAt: Math.min(task.expiresAt,task.startedAt+(options.capabilityTtlMs??300000)) });
        firewall.bindAgent(agent, task, { ...PUBLIC_LABEL, integrity: 'UNTRUSTED' });
      }
      for (const item of tools) {
        if (firewall !== undefined) { firewall.registerTool(agentCtx, item.definition, item.descriptor); continue; }
        const execute = item.definition.execute.bind(item.definition);
        agentCtx.tools.register({ ...item.definition, execute: async (args, exec) => {
          audit.assertHealthy(); exec.signal.throwIfAborted();
          const reason = args !== exec.arguments ? 'PERMIT_MISMATCH' : check(exec);
          const context = reference(exec);
          audit.record({ ...context, event: 'entry_decision', allowed: reason === undefined, ...reason === undefined ? {} : { reason } });
          if (reason !== undefined) throw new HarnessError('静态策略拒绝', reason);
          const task=tasks.get(exec.agent!)!;used.set(task,(used.get(task)??0)+1);
          audit.record({ ...context, event: 'dispatch_started' });
          try {
            const result = await execute(args, exec);
            audit.record({ ...context, event: 'tool_completed', outcome: 'SUCCESS' });
            return result;
          } catch (error) {
            if (audit.isHealthy) audit.record({ ...context, event: 'tool_completed', outcome: exec.signal.aborted ? 'UNKNOWN' : 'FAILED' });
            throw error;
          }
        } });
      }
    },
    close(): void { for (const task of sessions.values()) gate.closeTask(task); },
  };
}
