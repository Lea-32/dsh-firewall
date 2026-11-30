/** 单进程执行证据：以运行时随机 ID 关联授权、信息流、模型调用和真实工具入口。 */
import { randomUUID } from 'node:crypto';
import { AuthorizationError } from '../domain/authorization.ts';
import { EventWindow } from './event-window.ts';
import type { DenialCode, ToolOutcome } from '../domain/authorization.ts';

export interface AuditContext {
  readonly taskId: string;
  readonly executionId?: string;
  readonly attemptId?: string;
  readonly toolId?: string;
  readonly origin?: 'HOST_FIXED_RELEASE';
}

/** 只允许固定元数据；模型 callId、参数、原始异常及来源正文不进入该结构。 */
export interface AuditEvent extends AuditContext {
  readonly sequence: number;
  readonly event: 'authorization_decision' | 'guard_decision' | 'entry_decision'
    | 'dispatch_started' | 'tool_completed' | 'pipeline_result'
    | 'artifact_prepared' | 'release_authorized' | 'release_started' | 'release_completed' | 'release_revoked'
    | 'fixed_release_started' | 'fixed_release_completed'
    | 'source_observed' | 'flow_decision' | 'model_attempt_started' | 'model_attempt_completed';
  readonly artifactId?: string;
  readonly planId?: string;
  readonly ticketId?: string;
  readonly phase?: 'GUARD' | 'ENTRY';
  readonly allowed?: boolean;
  readonly reason?: DenialCode;
  readonly outcome?: ToolOutcome;
  readonly confidentiality?: string;
  readonly integrity?: string;
  readonly revision?: number;
}

export type AuditSink = (event: Readonly<AuditEvent>) => void;

/** 写入失败后永久标记不完整；关键路径必须拒绝，已经发生的效果不能回滚。 */
export class ExecutionAudit {
  private healthy = true;
  private readonly events: EventWindow<AuditEvent>;
  private readonly hostTasks = new Set<string>();
  private readonly executions = new WeakMap<symbol, AuditContext>();

  constructor(private readonly sink?: AuditSink,options:{eventLimit?:number}={}) {this.events=new EventWindow(options.eventLimit);}

  /** 健康检查不复制历史；清理异常也必须使后续执行失败关闭。 */
  get isHealthy():boolean{return this.healthy;}
  fail():void{this.healthy=false;}
  releaseTask(taskId:string):void{this.hostTasks.delete(taskId);}

  assertHealthy(): void {
    if (!this.healthy) throw new AuthorizationError('AUDIT_UNAVAILABLE');
  }

  /** 由可信启动器声明专属无模型发布任务；此标记仅用于审计，不替代任务与能力授权。 */
  beginFixedRelease(taskId:string,planId:string):void {
    if(this.hostTasks.has(taskId)) throw new AuthorizationError('IDENTITY_MISMATCH');
    this.record({event:'fixed_release_started',taskId,planId});this.hostTasks.add(taskId);
  }
  isFixedReleaseTask(taskId:string):boolean {return this.hostTasks.has(taskId);}

  /** token 来自 native executor；模型字符串 ID 仅在适配层用作关联线索。 */
  reference(token: symbol, taskId: string, toolId: string, attemptId?: string): AuditContext {
    if(Symbol.keyFor(token)!==undefined)throw new AuthorizationError('INVALID_ARGUMENTS');
    const prior = this.executions.get(token);
    if (prior !== undefined) {
      if (prior.taskId !== taskId || prior.toolId !== toolId) throw new AuthorizationError('IDENTITY_MISMATCH');
      return prior;
    }
    const context = Object.freeze({ taskId, toolId, ...this.hostTasks.has(taskId)?{origin:'HOST_FIXED_RELEASE' as const}:{}, executionId: randomUUID(),
      ...attemptId === undefined ? {} : { attemptId } });
    this.executions.set(token, context);
    return context;
  }

  /** 先同步落盘再接纳事件，保证入口检查不会越过尚未持久化的允许记录。 */
  record(event: Omit<AuditEvent, 'sequence'>): void {
    this.assertHealthy();
    const allowed = ['taskId','executionId','attemptId','toolId','event','phase','allowed','reason','outcome','confidentiality','integrity','revision','artifactId','planId','ticketId','origin'];
    if (Object.keys(event).some(key => !allowed.includes(key))) {
      this.healthy = false;
      throw new AuthorizationError('AUDIT_UNAVAILABLE');
    }
    const value = Object.freeze({ ...event, sequence: this.events.total + 1 });
    try { this.sink?.(value); }
    catch { this.healthy = false; throw new AuthorizationError('AUDIT_UNAVAILABLE'); }
    this.events.push(value);
  }

  snapshot() { return { healthy: this.healthy, events: this.events.snapshot().map(event => ({ ...event })),retention:this.events.stats() }; }
}
export type AuditSnapshot=ReturnType<ExecutionAudit['snapshot']>;
