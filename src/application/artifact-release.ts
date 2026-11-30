/** 不可变来源、确定性 Artifact 与一次性发布；正文和目的地始终从可信存储取出。 */
import { randomUUID, createHash } from 'node:crypto';
import { AuthorizationError } from '../domain/authorization.ts';
import type { TaskContext, GovernedRequest, ToolOutcome } from '../domain/authorization.ts';
import { canFlow, snapshotLabel } from '../domain/information-flow.ts';
import type { DataLabel, SinkPolicy } from '../domain/information-flow.ts';
import { snapshotTransform, transformContent } from '../domain/artifact.ts';
import type { SourceHandle, ReleasePlanHandle, ArtifactMeta, FixedTransform } from '../domain/artifact.ts';
import type { ExecutionGate } from './execution-gate.ts';

export const ARTIFACT_SCHEMA = 'artifact-v1';
export const PREPARE_TOOL = 'fw_artifact_prepare';
export const PUBLISH_TOOL = 'fw_artifact_publish';

/** 接收端注册属于宿主；模型不能新增接收端或改变 clearance/write。 */
export interface ReleaseSink extends SinkPolicy {
  readonly id: string;
  readonly write: (payload: Readonly<{ destination: string; body: string }>) => Promise<void>;
}
interface SourceRecord { readonly owner: TaskContext; readonly handle: SourceHandle; readonly resourceId: string; readonly content: string; readonly digest: string; readonly label: DataLabel;readonly bytes:number }
interface ArtifactRecord { readonly owner: TaskContext; readonly metadata: ArtifactMeta; readonly body: string }
interface PlanRecord {
  readonly owner: TaskContext; readonly handle: ReleasePlanHandle; readonly source: SourceRecord;
  readonly transform: FixedTransform; readonly sink: ReleaseSink; readonly expiresAt: number;
  revoked: boolean; artifact?: ArtifactRecord; ticket?: TicketRecord;
}
interface TicketRecord { readonly id: string; readonly plan: PlanRecord; readonly artifact: ArtifactRecord; consumed: boolean; outcome?: ToolOutcome }

/** 所有引用仍检查真实任务对象、epoch/策略/期限；字符串 ID 不是跨任务凭证。 */
export class ArtifactReleaseService {
  private readonly sources = new WeakMap<SourceHandle, SourceRecord>();
  private readonly plans = new Map<string, PlanRecord>();
  private readonly handles = new WeakMap<ReleasePlanHandle, PlanRecord>();
  private readonly artifacts = new Map<string, ArtifactRecord>();
  private readonly tickets = new Map<string, TicketRecord>();
  private readonly sinks: ReadonlyMap<string, ReleaseSink>;
  private readonly owners=new Map<TaskContext,{sources:Set<SourceHandle>;plans:Set<PlanRecord>}>();
  private sourceCount=0;
  private sourceBytes=0;
  private readonly maxRecords:number;
  private readonly maxSourceBytes:number;

  constructor(readonly gate: ExecutionGate, sinks: readonly ReleaseSink[],options:{maxRecords?:number;maxSourceBytes?:number}={}) {
    this.maxRecords=options.maxRecords??10000;
    if(!Number.isSafeInteger(this.maxRecords)||this.maxRecords<1)throw new AuthorizationError('INVALID_GRANT');
    this.maxSourceBytes=options.maxSourceBytes??8*1024*1024;
    if(!Number.isSafeInteger(this.maxSourceBytes)||this.maxSourceBytes<1)throw new AuthorizationError('INVALID_GRANT');
    if (sinks.length === 0 || new Set(sinks.map(sink => sink.id)).size !== sinks.length
      || sinks.some(sink => !sink.id || !['PUBLIC','INTERNAL','CONFIDENTIAL'].includes(sink.clearance) || typeof sink.write !== 'function')) {
      throw new AuthorizationError('INVALID_GRANT');
    }
    this.sinks = new Map(sinks.map(sink => [sink.id, Object.freeze({ ...sink })]));
  }

  /** 只供可信宿主导入；正文必须是完整有界字符串，注册本身不向模型授予读取能力。 */
  registerSource(task: TaskContext, input: { resourceId: string; content: string; label?: DataLabel }): SourceHandle {
    this.assertTask(task);
    if(this.sourceCount>=this.maxRecords)throw new AuthorizationError('RESOURCE_LIMIT');
    if (typeof input.resourceId!=='string' || !input.resourceId || input.resourceId.length>4096 || typeof input.content !== 'string' || Buffer.byteLength(input.content,'utf8') > 65536) throw new AuthorizationError('INVALID_ARGUMENTS');
    const bytes=Buffer.byteLength(input.content,'utf8');
    if(this.sourceBytes+bytes>this.maxSourceBytes)throw new AuthorizationError('RESOURCE_LIMIT');
    const handle = Object.freeze({ id: randomUUID() });
    this.sources.set(handle, Object.freeze({ owner: task, handle, resourceId: input.resourceId,
      content: input.content, digest: digest(input.content), label: snapshotLabel(input.label),bytes }));
    let owned=this.owners.get(task);
    if(owned===undefined){owned={sources:new Set(),plans:new Set()};this.owners.set(task,owned);this.gate.onTaskSettled(task,()=>this.releaseTask(task));}
    owned.sources.add(handle);this.sourceCount++;this.sourceBytes+=bytes;
    return handle;
  }

  /** 固定输入、变换、接收目标及期限；只接受本服务签发且属于该任务的来源对象。 */
  createPlan(task: TaskContext, input: { source: SourceHandle; transform: FixedTransform; destination: string; expiresAt: number }): ReleasePlanHandle {
    this.assertTask(task);
    if(this.plans.size>=this.maxRecords)throw new AuthorizationError('RESOURCE_LIMIT');
    const source = this.sources.get(input.source);
    if (source === undefined || source.owner !== task) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    const sink = this.sinks.get(input.destination);
    if (sink === undefined || !Number.isSafeInteger(input.expiresAt) || input.expiresAt <= this.gate.currentTime()
      || input.expiresAt > task.expiresAt) throw new AuthorizationError('INVALID_GRANT');
    const handle = Object.freeze({ id: randomUUID() });
    const plan: PlanRecord = { owner: task, handle, source, transform: snapshotTransform(input.transform), sink,
      expiresAt: input.expiresAt, revoked: false };
    this.plans.set(handle.id,plan); this.handles.set(handle,plan);
    this.owners.get(task)!.plans.add(plan);
    return handle;
  }

  /** 工具目录在注册时固定计划来源上界；不允许同一工具按模型自报字段降低标签。 */
  catalog(task: TaskContext, handle: ReleasePlanHandle) {
    const plan = this.planHandle(task,handle);
    return Object.freeze({ planId: plan.handle.id, resourceId: plan.source.resourceId,
      label: plan.source.label, destination: plan.sink.id, clearance: plan.sink.clearance });
  }

  /** 仅受控入口可生成 Artifact；校验 opaque token 对应的已消费许可和完整参数。 */
  prepare(task: TaskContext, handle: ReleasePlanHandle, token: symbol, args: unknown): string {
    const request = this.request(task,handle,PREPARE_TOOL,args);
    this.gate.assertDispatch(token,request);
    const plan = this.planHandle(task,handle);
    if (plan.artifact !== undefined) return plan.artifact.metadata.id;
    const body = transformContent(plan.source.content,plan.transform);
    const metadata: ArtifactMeta = Object.freeze({ id: randomUUID(), taskId: task.taskId,
      sourceId: plan.source.handle.id, sourceDigest: plan.source.digest, digest: digest(body), label: plan.source.label });
    const artifact = Object.freeze({ owner: task, metadata, body });
    this.gate.audit.record({ ...this.gate.audit.reference(token,task.taskId,PREPARE_TOOL), event:'artifact_prepared',
      planId:plan.handle.id, artifactId:metadata.id, confidentiality:metadata.label.confidentiality });
    plan.artifact = artifact; this.artifacts.set(metadata.id,artifact);
    return metadata.id;
  }

  /** 只有可信流程能签发票据；不接受模型提交的新目标、正文或 Artifact 摘要。 */
  authorize(task: TaskContext, handle: ReleasePlanHandle, artifactId: string): string {
    const plan = this.planHandle(task,handle);
    const artifact = this.artifacts.get(artifactId);
    if (artifact === undefined || artifact !== plan.artifact || artifact.owner !== task) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    if (!canFlow(artifact.metadata.label,plan.sink.id,plan.sink)) throw new AuthorizationError('RELEASE_FLOW_DENIED');
    if (plan.ticket !== undefined) {
      if (plan.ticket.consumed) throw new AuthorizationError('RELEASE_REPLAYED');
      return plan.ticket.id;
    }
    const ticket: TicketRecord = { id:randomUUID(),plan,artifact,consumed:false };
    this.gate.audit.record({ event:'release_authorized',taskId:task.taskId,planId:handle.id,artifactId,ticketId:ticket.id });
    plan.ticket=ticket;this.tickets.set(ticket.id,ticket);return ticket.id;
  }

  /** 入口再次核对票据和摘要；消费与调用 sink 之间没有 await，失败或未知结果不退款。 */
  async publish(task: TaskContext, handle: ReleasePlanHandle, token: symbol, args: unknown, signal: AbortSignal): Promise<void> {
    const request=this.request(task,handle,PUBLISH_TOOL,args);
    this.gate.assertDispatch(token,request);
    signal.throwIfAborted();
    const ticket=this.ticket(task,handle,request.parameters.ticketId as string);
    const {plan,artifact}=ticket;
    if (digest(artifact.body)!==artifact.metadata.digest || digest(plan.source.content)!==artifact.metadata.sourceDigest) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    if (!canFlow(artifact.metadata.label,plan.sink.id,plan.sink)) throw new AuthorizationError('RELEASE_FLOW_DENIED');
    const context=this.gate.audit.reference(token,task.taskId,PUBLISH_TOOL);
    // 先烧毁票据；任何后续异常都不能把未知外部效果变成可安全重试。
    ticket.consumed=true;ticket.outcome='UNKNOWN';
    this.gate.audit.record({ ...context,event:'release_started',planId:handle.id,artifactId:artifact.metadata.id,ticketId:ticket.id });
    try {
      await plan.sink.write(Object.freeze({destination:plan.sink.id,body:artifact.body}));
      ticket.outcome=signal.aborted?'UNKNOWN':'SUCCESS';
    } catch(error) { ticket.outcome=signal.aborted?'UNKNOWN':'FAILED';throw error; }
    finally {
      this.gate.audit.record({ ...context,event:'release_completed',planId:handle.id,artifactId:artifact.metadata.id,
        ticketId:ticket.id,outcome:ticket.outcome });
    }
    signal.throwIfAborted();
  }

  /** Guard 与实际入口共用解析；仅允许单一引用字段，任何附加正文/目标都拒绝。 */
  request(task: TaskContext, handle: ReleasePlanHandle, toolId: typeof PREPARE_TOOL | typeof PUBLISH_TOOL, args: unknown): GovernedRequest {
    const plan=this.planHandle(task,handle);
    const field=toolId===PREPARE_TOOL?'planId':'ticketId';
    if(args===null||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length!==1
      || !Object.hasOwn(args,field)||typeof Reflect.get(args,field)!=='string') throw new AuthorizationError('INVALID_ARGUMENTS');
    if(toolId===PREPARE_TOOL && Reflect.get(args,field)!==handle.id) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    if(toolId===PUBLISH_TOOL) this.ticket(task,handle,Reflect.get(args,field) as string);
    return {task,toolId,action:toolId===PREPARE_TOOL?'artifact.prepare':'artifact.publish',schemaVersion:ARTIFACT_SCHEMA,
      resourceIds:[toolId===PREPARE_TOOL?plan.source.resourceId:plan.sink.id],
      ...toolId===PREPARE_TOOL?{}:{destinationId:plan.sink.id}, parameters:args as Record<string,unknown>,argsDigest:digest(JSON.stringify(args))};
  }

  /** 可信启动器只取本计划的已生成引用，不从模型输出解析引用。 */
  preparedArtifact(task:TaskContext,handle:ReleasePlanHandle):string {
    const artifact=this.planHandle(task,handle).artifact;
    if(artifact===undefined) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    return artifact.metadata.id;
  }

  /** 返回不可变元数据供宿主核验，不在默认快照中暴露低熵正文的摘要。 */
  metadata(task:TaskContext,id:string):ArtifactMeta {
    this.assertTask(task);const artifact=this.artifacts.get(id);
    if(artifact===undefined||artifact.owner!==task) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    return artifact.metadata;
  }

  revoke(task:TaskContext,handle:ReleasePlanHandle):void {
    const plan=this.handles.get(handle);
    if(plan===undefined||plan.owner!==task) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    plan.revoked=true;
    this.gate.audit.record({event:'release_revoked',taskId:task.taskId,planId:handle.id});
  }

  /** 默认诊断只保存随机引用和状态，省略正文、接收目标及可逆的低熵内容摘要。 */
  snapshot() { return { plans:[...this.plans.values()].map(plan=>({planId:plan.handle.id,taskId:plan.owner.taskId,
    revoked:plan.revoked,artifactId:plan.artifact?.metadata.id??null,ticket:plan.ticket===undefined?null:{ticketId:plan.ticket.id,
      consumed:plan.ticket.consumed,outcome:plan.ticket.outcome??null}})) }; }

  /** 共享宿主可显式维护较早到期的计划；正在执行的任务保留至效果回执写完。 */
  collect():void{
    this.gate.collect();const now=this.gate.currentTime();
    for(const plan of this.plans.values())if(now>=plan.expiresAt&&!this.gate.isTaskBusy(plan.owner))this.releasePlan(plan);
  }
  /** 诊断只给数量与 UTF-8 预算，不输出正文或低熵摘要。 */
  stats(){return {sources:this.sourceCount,sourceBytes:this.sourceBytes,plans:this.plans.size,artifacts:this.artifacts.size,tickets:this.tickets.size,owners:this.owners.size,maxRecords:this.maxRecords,maxSourceBytes:this.maxSourceBytes};}
  private releasePlan(plan:PlanRecord):void{
    plan.revoked=true;this.plans.delete(plan.handle.id);this.handles.delete(plan.handle);
    if(plan.artifact!==undefined)this.artifacts.delete(plan.artifact.metadata.id);
    if(plan.ticket!==undefined)this.tickets.delete(plan.ticket.id);
    this.owners.get(plan.owner)?.plans.delete(plan);
  }
  private releaseTask(task:TaskContext):void{
    const owned=this.owners.get(task);if(owned===undefined)return;
    for(const plan of owned.plans)this.releasePlan(plan);
    for(const source of owned.sources){this.sourceBytes-=this.sources.get(source)!.bytes;this.sources.delete(source);this.sourceCount--;}
    this.owners.delete(task);
  }

  private assertTask(task:TaskContext):void { this.gate.assertBinding(task,{agentId:task.agentId,sessionId:task.sessionId});this.gate.audit.assertHealthy(); }
  private planHandle(task:TaskContext,handle:ReleasePlanHandle):PlanRecord {
    this.assertTask(task);const plan=this.handles.get(handle);
    if(plan===undefined||plan.owner!==task) throw new AuthorizationError('ARTIFACT_BINDING_INVALID');
    if(plan.revoked) throw new AuthorizationError('RELEASE_REVOKED');
    if(this.gate.currentTime()>=plan.expiresAt) throw new AuthorizationError('RELEASE_EXPIRED');
    return plan;
  }
  private ticket(task:TaskContext,handle:ReleasePlanHandle,id:string):TicketRecord {
    const plan=this.planHandle(task,handle);const ticket=this.tickets.get(id);
    if(ticket===undefined||ticket.plan!==plan||ticket.artifact!==plan.artifact) throw new AuthorizationError('RELEASE_NOT_FOUND');
    if(ticket.consumed) throw new AuthorizationError('RELEASE_REPLAYED');
    return ticket;
  }
}
function digest(value:string):string {return createHash('sha256').update(value,'utf8').digest('hex');}
