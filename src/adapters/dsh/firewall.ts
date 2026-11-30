/** 将真实 DSH 身份、最终 Guard 和受控工具入口映射到授权核心。 */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { HarnessError } from '@deepseek-ai/dsh-llm';
import type { ToolDefinition, ToolExecution } from '@deepseek-ai/dsh-tools';
import { createHash } from 'node:crypto';
import { installModelAudit } from './model-audit.ts';
import type { AuditContext } from '../../application/execution-audit.ts';
import { SessionFlow } from '../../application/session-flow.ts';
import { snapshotLabel } from '../../domain/information-flow.ts';
import type { DataLabel, SinkPolicy } from '../../domain/information-flow.ts';
import { ExecutionGate } from '../../application/execution-gate.ts';
import { AuthorizationError } from '../../domain/authorization.ts';
import type { DenialCode, Effect, GovernedRequest, TaskContext } from '../../domain/authorization.ts';

/** 解析逻辑资源 ID，不从模型自报的身份、工具描述或权限字段获得授权。 */
export type ResourceExtractor = (args: unknown) => {
  resourceIds: readonly string[];
  destinationId?: string;
};

/** 元数据由经过审查的宿主代码注册，不允许清单装入任意 extractor。 */
export interface ToolDescriptor {
  readonly action: string;
  readonly effect: Effect;
  readonly schemaVersion: string;
  readonly extract: ResourceExtractor;
  /** 工具全部可能返回内容（含错误）的保守标签；省略时按 UNKNOWN 登记。 */
  readonly sourceLabel?: DataLabel;
  /** 非 READ 工具的接收许可；F1 模式中缺失即拒绝。 */
  readonly sink?: SinkPolicy;
}

export interface GovernedToolRegistration {
  readonly definition: ToolDefinition;
  readonly descriptor: ToolDescriptor;
}

class FirewallError extends HarnessError {
  constructor(readonly reasonCode: DenialCode) { super('工具调用被拒绝：' + reasonCode, reasonCode); this.name = 'FirewallError'; }
}

/** 控制面对象由宿主持有；其中任何方法都不会注册为模型工具。 */
export class DshFirewall {
  private active = false;
  private installed = false;
  private ctx: Context | undefined;
  private readonly bindings = new WeakMap<Agent, TaskContext>();
  private readonly owners = new WeakMap<TaskContext, Agent>();
  private readonly ownedTasks = new Set<TaskContext>();
  private readonly descriptors = new WeakMap<ToolDefinition, ToolDescriptor>();

  private correlate: ((exec: Readonly<ToolExecution>, task: TaskContext) => AuditContext) | undefined;
  private readonly sessions = new Map<string, TaskContext>();

  /** 不传 flow 保留 F0 授权基线；生产范围必须由宿主显式选择并审查输入来源。 */
  constructor(readonly gate: ExecutionGate, readonly flow?: SessionFlow) { flow?.attachAudit(gate.audit); }
  /** 只暴露关联数量，正文、Agent 对象与来源标签均不进入诊断。 */
  stats(){return {boundSessions:this.sessions.size,ownedTasks:this.ownedTasks.size};}

  /** Cordis 管理 Guard 和监听器的生命周期；清理阶段先关闭入口再释放预占。 */
  readonly plugin = {
    name: 'dsh-firewall',
    inject: ['tools'],
    apply: (ctx: Context): void => {
      if (this.installed) throw new Error('同一 Firewall 实例不能重复安装');
      this.installed = true;
      this.ctx = ctx;
      const correlate = installModelAudit(ctx, this.gate.audit, id => {
        const task = this.sessions.get(id);
        if (task !== undefined) this.gate.assertBinding(task, { sessionId: id, agentId: task.agentId });
        return task;
      }, this.flow,task=>this.gate.holdTask(task));
      this.correlate = (exec, task) => correlate(exec.token, task,
        this.descriptors.has(ctx.tools.executable(exec.name, exec.agent, exec.toolSet)!) ? exec.name : 'UNKNOWN_TOOL', String(exec.callId));
      ctx.tools.guard(exec => {
        try {
          const request = this.request(exec);
          const reason = this.gate.prepare(exec.token, request) ?? this.checkFlow(exec, request, 'GUARD');
          this.gate.audit.record({ ...this.correlate!(exec, request.task), event: 'guard_decision',
            allowed: reason === undefined, ...reason === undefined ? {} : { reason } });
          if (reason !== undefined) this.gate.forget(exec.token);
          return reason === undefined ? undefined : this.denial(reason);
        } catch (error) {
          this.gate.forget(exec.token);
          const code = error instanceof FirewallError ? error.reasonCode
            : error instanceof AuthorizationError ? error.code : 'INTERNAL_FAILURE';
          return this.denial(code);
        }
      });
      // 通知负责回收尚未消费的预占；安全许可始终在工具入口同步复核。
      ctx.on('tools/result', (exec, result) => {
        this.gate.forget(exec.token);
        const task = exec.agent === undefined ? undefined : this.bindings.get(exec.agent);
        if (task !== undefined) this.gate.audit.record({ ...this.correlate!(exec, task), event: 'pipeline_result',
          outcome: result.isError ? 'FAILED' : 'SUCCESS' });
      });
      ctx.effect(() => {
        this.active = true;
        return () => {
          this.active = false;
          for (const task of this.ownedTasks) this.gate.closeTask(task, 'CANCELLED');
          this.ownedTasks.clear();
          this.sessions.clear();
          this.gate.clearPermits();
        };
      });
    },
  };

  /** 必须在真实 Agent 的 setup 阶段绑定，不能用同名的新对象借用已有任务。 */
  bindAgent(agent: Agent, task: TaskContext, initialLabel?: DataLabel): void {
    if (!this.active) throw new FirewallError('FIREWALL_NOT_READY');
    this.gate.assertBinding(task, { agentId: String(agent.id), sessionId: String(agent.session.id) });
    if (this.bindings.has(agent) || this.owners.has(task)) throw new FirewallError('IDENTITY_MISMATCH');
    // F1 不从已有 Session 文本猜测来源；调用者不声明时初始化 UNKNOWN。
    this.flow?.initialize(task, initialLabel);
    this.sessions.set(task.sessionId, task);
    this.bindings.set(agent, task);
    this.owners.set(task, agent);
    this.ownedTasks.add(task);
    this.gate.onTaskSettled(task,()=>{
      if(this.sessions.get(task.sessionId)===task)this.sessions.delete(task.sessionId);
      this.ownedTasks.delete(task);this.owners.delete(task);
      // Agent -> Task 为弱引用，保留至原生最终通知结束，避免丢失 pipeline_result 关联。
      this.flow?.releaseTask(task);this.gate.audit.releaseTask(task.taskId);
    });
  }

  /** 只包装受审查的注册对象，保留原有 Schema、渲染器与副作用实现。 */
  registerTool(ctx: Context, definition: ToolDefinition, descriptor: ToolDescriptor): ToolDefinition {
    if (!descriptor.action || !descriptor.schemaVersion) throw new Error('工具缺少动作或版本');
    // 先冻结目录元数据；异步运行期间不能被宿主可变对象静默改写。
    descriptor = Object.freeze({ ...descriptor,
      ...descriptor.sourceLabel === undefined ? {} : { sourceLabel: snapshotLabel(descriptor.sourceLabel) },
      ...descriptor.sink === undefined ? {} : { sink: Object.freeze({ ...descriptor.sink }) } });
    const execute = definition.execute.bind(definition);
    const wrapped: ToolDefinition = {
      ...definition,
      execute: async (args, exec) => {
        this.gate.audit.assertHealthy();
        exec.signal.throwIfAborted();
        // 官方执行器把同一份冻结参数传给两个入口；拒绝单独替换实际执行参数。
        if (args !== exec.arguments) {
          this.gate.forget(exec.token);
          throw new FirewallError('PERMIT_MISMATCH');
        }
        const request = this.request(exec, wrapped);
        const flowReason = this.checkFlow(exec, request, 'ENTRY');
        if (flowReason !== undefined) {
          this.gate.forget(exec.token);
          this.gate.audit.record({ ...this.correlate!(exec, request.task), event: 'entry_decision', allowed: false, reason: flowReason });
          throw new FirewallError(flowReason);
        }
        const reason = this.gate.consume(exec.token, request);
        if (reason !== undefined) {
          this.gate.audit.record({ ...this.correlate!(exec, request.task), event: 'entry_decision', allowed: false, reason });
          throw new FirewallError(reason);
        }
        try {
          const context = this.correlate!(exec, request.task);
          this.gate.audit.record({ ...context, event: 'entry_decision', allowed: true });
          this.flow?.observe(request.task, descriptor.sourceLabel, context);
          this.gate.audit.record({ ...context, event: 'dispatch_started' });
          // 此调用之前没有 await，额度提交与进入原始工具实现处于同一临界区。
          const result = await execute(args, exec);
          this.gate.markOutcome(exec.token, 'SUCCESS');
          return result;
        } catch (error) {
          this.gate.markOutcome(exec.token, exec.signal.aborted ? 'UNKNOWN' : 'FAILED');
          throw error;
        }
      },
    };
    this.descriptors.set(wrapped, Object.freeze({ ...descriptor }));
    ctx.tools.register(wrapped);
    return wrapped;
  }

  private request(exec: Readonly<ToolExecution>, expected?: ToolDefinition): GovernedRequest {
    if (!this.active || this.ctx === undefined) throw new FirewallError('FIREWALL_NOT_READY');
    if (exec.parent !== undefined) throw new FirewallError('UNSUPPORTED_EXECUTION_PATH');
    const task = exec.agent === undefined ? undefined : this.bindings.get(exec.agent);
    if (task === undefined) throw new FirewallError('TASK_NOT_BOUND');
    if (exec.agent === undefined || String(exec.agent.id) !== task.agentId || String(exec.agent.session.id) !== task.sessionId) {
      throw new FirewallError('IDENTITY_MISMATCH');
    }
    const definition = this.ctx.tools.executable(exec.name, exec.agent, exec.toolSet);
    const descriptor = definition === undefined ? undefined : this.descriptors.get(definition);
    if (descriptor === undefined || (expected !== undefined && definition !== expected)) throw new FirewallError('UNKNOWN_TOOL');
    if (!isArguments(exec.arguments)) throw new FirewallError('INVALID_ARGUMENTS');
    let resource: ReturnType<ResourceExtractor>;
    try {
      resource = descriptor.extract(exec.arguments);
      if (!Array.isArray(resource.resourceIds) || resource.resourceIds.length === 0
        || resource.resourceIds.some(id => typeof id !== 'string' || !id || id.length > 4096)
        || new Set(resource.resourceIds).size !== resource.resourceIds.length
        || (resource.destinationId !== undefined && (typeof resource.destinationId !== 'string' || !resource.destinationId))) {
        throw new Error('资源解析结果无效');
      }
    } catch(error) { throw new FirewallError(error instanceof AuthorizationError ? error.code : 'INVALID_ARGUMENTS'); }
    this.correlate!(exec, task);
    return { task, toolId: exec.name, action: descriptor.action, schemaVersion: descriptor.schemaVersion,
      resourceIds: [...resource.resourceIds].sort(),
      ...resource.destinationId === undefined ? {} : { destinationId: resource.destinationId },
      parameters: exec.arguments,
      argsDigest: createHash('sha256').update(JSON.stringify(exec.arguments)).digest('hex') };
  }

  private checkFlow(exec: Readonly<ToolExecution>, request: GovernedRequest, phase: 'GUARD' | 'ENTRY'): DenialCode | undefined {
    const definition = this.ctx!.tools.executable(exec.name, exec.agent, exec.toolSet);
    const descriptor = definition === undefined ? undefined : this.descriptors.get(definition);
    if (this.flow === undefined || descriptor?.effect === 'READ') return undefined;
    return this.flow.authorize(request.task, request.destinationId, descriptor?.sink, phase, this.correlate!(exec, request.task));
  }

  private denial(code: DenialCode) {
    return { reason: '工具调用被拒绝：' + code, info: { name: 'FirewallError', code } };
  }
}

function isArguments(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 只读取 JSON 对象自身的非空字符串字段，禁止原型链回退。 */
export function stringField(args: unknown, field: string): string {
  if (!isArguments(args) || !Object.hasOwn(args, field)) throw new TypeError('工具参数缺少必需字段');
  const value = args[field];
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) throw new TypeError('工具参数字段无效');
  return value;
}
