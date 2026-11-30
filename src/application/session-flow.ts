/** F1 的单进程权威状态：任务标签只升不降，attempt 使用独立不可变快照。 */
import type { ExecutionAudit, AuditContext } from './execution-audit.ts';
import { randomUUID } from 'node:crypto';
import { EventWindow } from './event-window.ts';
import { AuthorizationError } from '../domain/authorization.ts';
import type { DenialCode, TaskContext } from '../domain/authorization.ts';
import { canFlow, joinLabels, snapshotLabel, UNKNOWN_LABEL } from '../domain/information-flow.ts';
import type { DataLabel, SinkPolicy } from '../domain/information-flow.ts';

interface FlowRecord { label: DataLabel; revision: number; active?: ModelAttempt;retired?:boolean }
/** attempt 对象身份是内部句柄；不把模型自报的 ID 当作可信关联。 */
export interface ModelAttempt { readonly id: string; readonly label: DataLabel }

/** 审计不含正文、参数、资源 ID、接收目标或可逆正文摘要。 */
export interface FlowEvent {
  readonly origin?: 'HOST_FIXED_RELEASE';
  readonly executionId?: string;
  readonly toolId?: string;
  readonly sequence: number;
  readonly taskId: string;
  readonly event: 'source_observed' | 'model_attempt_started' | 'model_attempt_completed' | 'flow_decision';
  readonly confidentiality: DataLabel['confidentiality'];
  readonly integrity: DataLabel['integrity'];
  readonly revision: number;
  readonly attemptId?: string;
  readonly phase?: 'GUARD' | 'ENTRY';
  readonly reason?: DenialCode;
}

export class SessionFlow {
  private readonly records = new WeakMap<TaskContext, FlowRecord>();
  private readonly events: EventWindow<FlowEvent>;
  private audit: ExecutionAudit | undefined;
  constructor(options:{eventLimit?:number}={}){this.events=new EventWindow(options.eventLimit);}
  /** 已有 attempt 先写完闭合事件再释放标签，取消不能提前改变其来源快照。 */
  releaseTask(task:TaskContext):void{const record=this.records.get(task);if(record===undefined)return;if(record.active!==undefined)record.retired=true;else this.records.delete(task);}

  /** 同一 Flow 只能归属一个审计流，避免多个 Firewall 交叉关联。 */
  attachAudit(audit: ExecutionAudit): void {
    if (this.audit !== undefined && this.audit !== audit) throw new AuthorizationError('IDENTITY_MISMATCH');
    this.audit = audit;
  }

  /** 仅接受一次可信启动标签；未声明的初始上下文保持 UNKNOWN。 */
  initialize(task: TaskContext, initial?: DataLabel): void {
    if (this.records.has(task)) throw new AuthorizationError('IDENTITY_MISMATCH');
    this.records.set(task, { label: snapshotLabel(initial), revision: 0 });
  }

  /** 工具进入实现前登记可能接触的数据；失败也不降低标签，覆盖异常消息与并发窗口。 */
  observe(task: TaskContext, source?: DataLabel, context?: AuditContext): void {
    const record = this.record(task);
    record.label = joinLabels([record.label, source ?? UNKNOWN_LABEL]);
    record.revision += 1;
    this.emit(task, record, 'source_observed', context);
  }

  /** 每个任务同时只允许一个模型流；不同任务的快照相互独立。 */
  beginAttempt(task: TaskContext): ModelAttempt {
    const record = this.record(task);
    if (record.active !== undefined) throw new AuthorizationError('IFC_ATTEMPT_OVERLAP');
    const attempt = Object.freeze({ id: randomUUID(), label: record.label });
    record.active = attempt;
    this.emit(task, record, 'model_attempt_started', { attemptId: attempt.id });
    return attempt;
  }

  /** 输出至少继承该次输入快照与期间新标签；失败/取消同样保留污染，不作降级。 */
  endAttempt(task: TaskContext, attempt: ModelAttempt): void {
    const record = this.record(task);
    if (record.active !== attempt) throw new AuthorizationError('IDENTITY_MISMATCH');
    record.label = joinLabels([record.label, attempt.label]);
    delete record.active;
    this.emit(task, record, 'model_attempt_completed', { attemptId: attempt.id });
    if(record.retired)this.records.delete(task);
  }

  /** Guard 与入口都检查当前 F1 标签；Capability 允许不能覆盖信息流拒绝。 */
  authorize(task: TaskContext, destination: string | undefined, sink: SinkPolicy | undefined,
    phase: 'GUARD' | 'ENTRY', context?: AuditContext): DenialCode | undefined {
    const record = this.record(task);
    const reason = sink === undefined ? 'IFC_SINK_UNDECLARED'
      : record.label.confidentiality === 'UNKNOWN' ? 'IFC_SOURCE_UNKNOWN'
      : canFlow(record.label, destination, sink) ? undefined : 'IFC_FLOW_DENIED';
    this.emit(task, record, 'flow_decision', { ...context, phase, ...reason === undefined ? {} : { reason } });
    return reason;
  }

  /** 控制面可读取冻结标签；审计快照只输出分类，不输出目标值。 */
  label(task: TaskContext): DataLabel { return this.record(task).label; }
  snapshot() { return { mode: 'F1' as const, events: this.events.snapshot().map(event => ({ ...event })),retention:this.events.stats() }; }

  private record(task: TaskContext): FlowRecord {
    const value = this.records.get(task);
    if (value === undefined) throw new AuthorizationError('TASK_NOT_BOUND');
    return value;
  }

  private emit(task: TaskContext, record: FlowRecord, event: FlowEvent['event'],
    extra: Partial<Pick<FlowEvent, 'attemptId' | 'phase' | 'reason' | 'executionId' | 'toolId' | 'origin'>> = {}): void {
    this.audit?.record({ taskId: task.taskId, event, confidentiality: record.label.confidentiality,
      integrity: record.label.integrity, revision: record.revision, ...extra });
    this.events.push(Object.freeze({ sequence: this.events.total + 1, taskId: task.taskId, event,
      confidentiality: record.label.confidentiality, integrity: record.label.integrity, revision: record.revision, ...extra }));
  }
}
