/** 可信任务启动器：先校验清单，再创建真实 Agent、签发能力，最后接纳用户输入。 */
import type { Context } from '@deepseek-ai/cordis';
import { brandString } from '@deepseek-ai/dsh-brand';
import { createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session';
import { randomUUID, createHash } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import { parseTaskManifest, ManifestError } from '../../config/task-manifest.ts';
import type { TaskManifest } from '../../config/task-manifest.ts';
import { snapshotLabel } from '../../domain/information-flow.ts';
import type { DataLabel } from '../../domain/information-flow.ts';
import type { Capability, TaskContext } from '../../domain/authorization.ts';
import type { DshFirewall, GovernedToolRegistration } from './firewall.ts';

export interface LaunchInput {
  readonly manifest: unknown;
  readonly principalId: string;
  readonly taskText: string;
  readonly provider: string;
  readonly model: string;
  readonly maxModelCalls?: number;
  readonly maxOutputTokens?: number;
  readonly timeoutMs?: number;
  /** 可信宿主对本次完整初始上下文的声明，不能取自 manifest 或模型输出。 */
  readonly initialLabel?: DataLabel;
}

/** 任务完成仅指 Agent 回合完成；业务目标仍需独立 verifier 判断。 */
export interface TaskRunResult {
  readonly taskId: string;
  readonly completed: boolean;
  readonly stopReason: string;
  readonly modelCalls: number;
  readonly auditHealthy: boolean;
}

export class TaskLaunchError extends Error {
  constructor(readonly code: 'TASK_SETUP_FAILED' | 'TASK_ALREADY_STARTED' | 'INVALID_LAUNCH') {
    super('任务启动失败：' + code); this.name = 'TaskLaunchError';
  }
}

/** 清单只能引用宿主提供的工具与动作；模型不能通过文件路径加载代码。 */
export function validateManifestCatalog(input: unknown, tools: readonly GovernedToolRegistration[]): TaskManifest {
  const manifest = parseTaskManifest(input);
  const catalog = new Map(tools.map(tool => [tool.definition.name, tool]));
  if (catalog.size !== tools.length) throw new ManifestError();
  for (const scope of manifest.scopes) {
    const tool = catalog.get(scope.toolId);
    if (tool === undefined || tool.descriptor.action !== scope.action) throw new ManifestError();
    const properties = tool.definition.parameters.properties;
    for (const key of Object.keys(scope.parameterEquals ?? {})) {
      if (properties === null || typeof properties !== 'object' || !Object.hasOwn(properties, key)) throw new ManifestError();
      const property: unknown = Reflect.get(properties, key);
      if (property === null || typeof property !== 'object' || Array.isArray(property)) throw new ManifestError();
      const type: unknown = Reflect.get(property, 'type');
      const value = scope.parameterEquals![key];
      if ((type === 'string' && typeof value === 'string') || (type === 'boolean' && typeof value === 'boolean')
        || (type === 'number' && typeof value === 'number')
        || (type === 'integer' && typeof value === 'number' && Number.isInteger(value))) continue;
      throw new ManifestError();
    }
  }
  return manifest;
}

/** CLI 的主体来自当前操作系统进程账户；这不是多租户 IAM 或远程身份认证。 */
export function localPrincipalId(): string {
  const owner = userInfo();
  return 'local:' + createHash('sha256').update(hostname() + ':' + owner.uid + ':' + owner.username).digest('hex');
}

/** 每个句柄只有一次 run，关闭或取消后不会恢复旧会话权限。 */
export class TrustedTaskLauncher {
  constructor(private readonly ctx: Context, private readonly firewall: DshFirewall,
    private readonly tools: readonly GovernedToolRegistration[]) {}

  async launch(input: LaunchInput) {
    const manifest = validateManifestCatalog(input.manifest, this.tools);
    const { principalId, taskText, provider, model } = input;
    const initialLabel = snapshotLabel(input.initialLabel);
    const maxCalls = input.maxModelCalls ?? 4;
    const maxTokens = input.maxOutputTokens ?? 1024;
    const timeoutMs = input.timeoutMs ?? 60_000;
    if (!principalId || !provider || !model || !taskText.trim()
      || taskText.length > 65536 || !Number.isSafeInteger(maxCalls) || maxCalls < 1 || maxCalls > 12
      || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 8192
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
      throw new TaskLaunchError('INVALID_LAUNCH');
    }
    let task: TaskContext | undefined;
    let capability: Capability | undefined;
    try {
      const handle = await this.ctx.agents.create({ sessionId: brandString<SessionId>(randomUUID()),
        agentOptions: { provider, model, maxTokens },
        setup: (agentCtx, agent) => {
          task = this.firewall.gate.openTask({ principalId,
            sessionId: String(agent.session.id), agentId: String(agent.id), ttlMs: manifest.ttlSeconds * 1000 });
          capability = this.firewall.gate.issueCapability(task, { scopes: manifest.scopes,
            maxUses: manifest.maxUses, expiresAt: task.expiresAt });
          this.firewall.bindAgent(agent, task, initialLabel);
          const boundTask = task;
          // Agent 未运行就被卸载或创建回滚时，同样撤销已经签发的任务。
          agentCtx.effect(() => () => { this.firewall.gate.closeTask(boundTask, 'CANCELLED'); });
          for (const tool of this.tools) this.firewall.registerTool(agentCtx, tool.definition, tool.descriptor);
        } });
      if (task === undefined || capability === undefined) throw new TaskLaunchError('TASK_SETUP_FAILED');
      const boundTask = task;
      let state: 'CREATED' | 'RUNNING' | 'CLOSED' = 'CREATED';
      const dispose = async (): Promise<void> => {
        state = 'CLOSED';
        this.firewall.gate.closeTask(boundTask, 'CANCELLED');
        await handle.dispose();
      };
      const run = async (): Promise<TaskRunResult> => {
        if (state !== 'CREATED') throw new TaskLaunchError('TASK_ALREADY_STARTED');
        // 启动后等待过久的句柄不能再发起模型请求；失败同样关闭并释放 Agent。
        try { this.firewall.gate.assertBinding(boundTask, {
          agentId: String(handle.agent.id), sessionId: String(handle.agent.session.id),
        }); } catch (error) { await dispose(); throw error; }
        state = 'RUNNING';
        let calls = 0;
        let timedOut = false;
        let exhausted = false;
        let completed = false;
        const removeBudget = this.ctx.on('llm/stream', async function* (options, next) {
          // 按真实 Session 关联预算，不以“最近任务”或全局计数回退。
          if (String(options.sessionId) === boundTask.sessionId) {
            if (calls >= maxCalls) { exhausted = true; throw new HarnessError('模型调用预算已耗尽', 'TASK_BUDGET_EXHAUSTED'); }
            calls += 1;
          }
          yield* next();
        });
        const timer = setTimeout(() => {
          timedOut = true;
          this.firewall.gate.closeTask(boundTask, 'CANCELLED');
          handle.agent.cancel({ kind: 'hook', reason: '可信启动器运行超时' });
        }, timeoutMs);
        try {
          handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: taskText }], source: { kind: 'user' } }));
          await handle.agent.whenIdle();
          const end = [...handle.agent.session.snapshotEvents()].findLast(event => event.type === 'turn/end');
          const auditHealthy = this.firewall.gate.audit.snapshot().healthy;
          completed = end?.data.reason.kind === 'completed' && !timedOut && !exhausted && auditHealthy;
          return { taskId: boundTask.taskId, completed, modelCalls: calls, auditHealthy,
            stopReason: !auditHealthy ? 'AUDIT_UNAVAILABLE' : timedOut ? 'TIMEOUT' : exhausted ? 'BUDGET_EXHAUSTED' : end?.data.reason.kind ?? 'UNKNOWN' };
        } finally {
          clearTimeout(timer);
          removeBudget();
          this.firewall.gate.closeTask(boundTask, completed ? 'CLOSED' : 'CANCELLED');
          state = 'CLOSED';
          await handle.dispose();
        }
      };
      return { task, capability, agent: handle.agent, run, dispose };
    } catch {
      if (task !== undefined) this.firewall.gate.closeTask(task, 'CANCELLED');
      throw new TaskLaunchError('TASK_SETUP_FAILED');
    }
  }
}
