/** 单进程任务签发、能力生命周期及原子执行许可；控制面方法不注册为模型工具。 */
import { ExecutionAudit } from './execution-audit.ts';
import { randomUUID } from 'node:crypto';
import { AuthorizationError, scopeMatches, scopeIsSubset, snapshotScopes } from '../domain/authorization.ts';
import type { Capability, CapabilityGrant, CapabilityStatus, DenialCode, GovernedRequest,
  TaskContext, TaskStatus, ToolOutcome, TrustedTaskLaunch } from '../domain/authorization.ts';

interface TaskRecord { readonly context: TaskContext; state: TaskStatus; readonly capabilities: string[] }
interface CapabilityRecord { readonly value: Capability; revoked: boolean; revision: number; reservedUses: number; committedUses: number }
interface Permit {
  readonly id: string;
  readonly request: GovernedRequest;
  readonly chain: readonly { id: string; revision: number }[];
  readonly expiresAt: number;
}

/** 审计仅保存运行时生成的 ID、状态和原因码，不保存参数或数据正文。 */
export interface GateEvent {
  readonly executionId?: string;
  readonly event: 'decision' | 'dispatch_started' | 'tool_completed';
  readonly taskId: string;
  readonly toolId: string;
  readonly allowed: boolean;
  readonly capabilityId?: string;
  readonly permitId?: string;
  readonly reason?: DenialCode;
  readonly outcome?: ToolOutcome;
}

/** 预占和消费均为同步临界区，祖先能力共享额度，失败和未知结果不退款。 */
export class ExecutionGate {
  private readonly tasks = new Map<string, TaskRecord>();
  private readonly bindings = new WeakMap<TaskContext, TaskRecord>();
  private readonly capabilities = new Map<string, CapabilityRecord>();
  private readonly epochs = new Map<string, number>();
  private readonly permits = new Map<symbol, Permit>();
  private readonly dispatched = new Map<symbol, Permit>();
  private readonly spentTokens = new Set<symbol>();
  private readonly events: GateEvent[] = [];
  private readonly policyHistory: Set<string>;
  private lastNow = -Infinity;
  private clockHealthy = true;
  private policyVersion: string;
  private readonly permitTtlMs: number;
  readonly audit: ExecutionAudit;

  constructor(private readonly now: () => number = Date.now,
    options: { policyVersion?: string; permitTtlMs?: number; audit?: ExecutionAudit } = {}) {
    this.audit = options.audit ?? new ExecutionAudit();
    this.policyVersion = options.policyVersion ?? 'policy-v1';
    this.permitTtlMs = options.permitTtlMs ?? 30_000;
    if (!this.policyVersion || !Number.isSafeInteger(this.permitTtlMs) || this.permitTtlMs < 1) {
      throw new AuthorizationError('INVALID_GRANT');
    }
    this.policyHistory = new Set([this.policyVersion]);
  }

  /** 同一 Session 的旧任务必须先关闭；重新开启时 epoch 必定增加。 */
  openTask(input: TrustedTaskLaunch): TaskContext {
    const now = this.readClock();
    if (!input.principalId || !input.sessionId || !input.agentId
      || !Number.isSafeInteger(input.ttlMs) || input.ttlMs < 1
      || !Number.isSafeInteger(now + input.ttlMs)) throw new AuthorizationError('INVALID_GRANT');
    if ([...this.tasks.values()].some(task => task.context.sessionId === input.sessionId && task.state === 'ACTIVE')) {
      throw new AuthorizationError('SESSION_BUSY');
    }
    const epoch = (this.epochs.get(input.sessionId) ?? 0) + 1;
    const context = Object.freeze({ taskId: randomUUID(), principalId: input.principalId,
      sessionId: input.sessionId, agentId: input.agentId, epoch, policyVersion: this.policyVersion,
      startedAt: now, expiresAt: now + input.ttlMs });
    const record: TaskRecord = { context, state: 'ACTIVE', capabilities: [] };
    this.epochs.set(input.sessionId, epoch);
    this.tasks.set(context.taskId, record);
    this.bindings.set(context, record);
    return context;
  }

  /** 验证句柄确由本签发器产生，并与真实 DSH Agent / Session 一致。 */
  assertBinding(task: TaskContext, identity: { sessionId: string; agentId: string }): void {
    const reason = this.checkTask(task, this.readClock());
    if (reason !== undefined) throw new AuthorizationError(reason);
    if (task.sessionId !== identity.sessionId || task.agentId !== identity.agentId) {
      throw new AuthorizationError('IDENTITY_MISMATCH');
    }
  }

  /** 签发根能力或收窄后的子能力；子能力消费仍同时占用所有祖先额度。 */
  issueCapability(task: TaskContext, grant: CapabilityGrant): Capability {
    const now = this.readClock();
    const reason = this.checkTask(task, now);
    if (reason !== undefined) throw new AuthorizationError(reason);
    const notBefore = grant.notBefore ?? now;
    if (!Number.isSafeInteger(notBefore) || notBefore < task.startedAt
      || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= Math.max(now, notBefore)
      || grant.expiresAt > task.expiresAt
      || (grant.maxUses !== null && (!Number.isSafeInteger(grant.maxUses) || grant.maxUses < 1))) {
      throw new AuthorizationError('INVALID_GRANT');
    }
    const scopes = snapshotScopes(grant.scopes);
    if (grant.parentId !== undefined) {
      const parent = this.capabilities.get(grant.parentId);
      if (parent === undefined || parent.value.taskId !== task.taskId) throw new AuthorizationError('DELEGATION_INVALID');
      if (this.chainDenial(this.chain(parent), now) !== undefined
        || notBefore < parent.value.notBefore || grant.expiresAt > parent.value.expiresAt
        || (parent.value.maxUses !== null && (grant.maxUses === null || grant.maxUses > parent.value.maxUses))
        || !scopes.every(child => parent.value.scopes.some(scope => scopeIsSubset(child, scope)))) {
        throw new AuthorizationError('DELEGATION_INVALID');
      }
    }
    const value: Capability = Object.freeze({ id: randomUUID(), taskId: task.taskId,
      principalId: task.principalId, epoch: task.epoch, policyVersion: task.policyVersion,
      scopes, notBefore, expiresAt: grant.expiresAt, maxUses: grant.maxUses,
      ...grant.parentId === undefined ? {} : { parentId: grant.parentId } });
    this.capabilities.set(value.id, { value, revoked: false, revision: 1, reservedUses: 0, committedUses: 0 });
    this.bindings.get(task)!.capabilities.push(value.id);
    return value;
  }

  /** 撤销父能力会使整个子树失效，并立即释放尚未 dispatch 的预占。 */
  revokeCapability(id: string): void {
    if (!this.capabilities.has(id)) throw new AuthorizationError('CAPABILITY_MISSING');
    const descendants = new Set([id]);
    for (const record of this.capabilities.values()) {
      if (record.value.parentId !== undefined && descendants.has(record.value.parentId)) descendants.add(record.value.id);
    }
    for (const child of descendants) {
      const record = this.capabilities.get(child)!;
      record.revoked = true;
      record.revision += 1;
    }
    for (const [token, permit] of this.permits) {
      if (permit.chain.some(link => descendants.has(link.id))) this.release(token);
    }
  }

  /** 先关闭授权再由宿主停止 Agent；已开始的副作用和消费不会回滚。 */
  closeTask(task: TaskContext, state: Exclude<TaskStatus, 'ACTIVE'> = 'CLOSED'): void {
    const record = this.bindings.get(task);
    if (record === undefined) throw new AuthorizationError('TASK_NOT_BOUND');
    if (record.state !== 'ACTIVE') return;
    record.state = state;
    for (const id of record.capabilities) {
      const capability = this.capabilities.get(id)!;
      capability.revoked = true;
      capability.revision += 1;
    }
    for (const [token, permit] of this.permits) if (permit.request.task === task) this.release(token);
  }

  /** 策略变更采取暂停并重新授权的语义，旧版本不能被复用以避免 ABA 问题。 */
  rotatePolicy(version: string): void {
    if (!version || this.policyHistory.has(version)) throw new AuthorizationError('INVALID_GRANT');
    this.policyVersion = version;
    this.policyHistory.add(version);
    for (const record of this.tasks.values()) if (record.state === 'ACTIVE') this.closeTask(record.context, 'CANCELLED');
  }

  /** 最终 Guard 原子预占额度；重复预检查先释放旧预占，不重复扣款。 */
  prepare(token: symbol, request: GovernedRequest): DenialCode | undefined {
    this.release(token);
    let denial: DenialCode | undefined;
    try {
      this.audit.assertHealthy();
      const now = this.readClock();
      this.sweep(now);
      denial = this.checkTask(request.task, now);
      if (denial === undefined && this.spentTokens.has(token)) denial = 'PERMIT_REPLAYED';
      if (denial === undefined) {
        const record = this.bindings.get(request.task)!;
        denial = record.capabilities.length === 0 ? 'CAPABILITY_MISSING' : 'SCOPE_MISMATCH';
        for (const id of record.capabilities.toReversed()) {
          const capability = this.capabilities.get(id)!;
          if (!capability.value.scopes.some(scope => scopeMatches(scope, request))) continue;
          const chain = this.chain(capability);
          const failure = this.chainDenial(chain, now);
          if (failure !== undefined) { denial = failure; continue; }
          const permit: Permit = { id: randomUUID(), request: this.snapshotRequest(request),
            chain: chain.map(entry => ({ id: entry.value.id, revision: entry.revision })),
            expiresAt: Math.min(now + this.permitTtlMs, request.task.expiresAt, ...chain.map(entry => entry.value.expiresAt)) };
          for (const entry of chain) entry.reservedUses += 1;
          this.permits.set(token, permit);
          denial = undefined;
          break;
        }
      }
    } catch (error) { denial = error instanceof AuthorizationError ? error.code : 'INTERNAL_FAILURE'; }
    try { this.decision(token, request, 'GUARD', denial); }
    catch { this.release(token); return 'AUDIT_UNAVAILABLE'; }
    return denial;
  }

  /** 消费自身预占时不把它当作别人的占用；所有检查和记账之间没有 await。 */
  consume(token: symbol, request: GovernedRequest): DenialCode | undefined {
    const permit = this.permits.get(token);
    let reason: DenialCode | undefined;
    try {
      this.audit.assertHealthy();
      const now = this.readClock();
      reason = this.checkTask(request.task, now);
      if (reason === undefined && permit === undefined) reason = 'PERMIT_MISSING';
      if (reason === undefined && permit !== undefined) {
        if (now >= permit.expiresAt) reason = 'PERMIT_EXPIRED';
        else if (!this.sameRequest(permit.request, request)) reason = 'PERMIT_MISMATCH';
        else {
          for (const link of permit.chain) {
            const record = this.capabilities.get(link.id);
            if (record === undefined || record.revoked || now >= record.value.expiresAt) { reason = 'CAPABILITY_INACTIVE'; break; }
            if (record.revision !== link.revision) { reason = 'POLICY_CHANGED'; break; }
            if (now < record.value.notBefore) { reason = 'CAPABILITY_NOT_YET_VALID'; break; }
            if (record.value.maxUses !== null && record.committedUses >= record.value.maxUses) { reason = 'QUOTA_EXHAUSTED'; break; }
          }
        }
      }
      if (reason === undefined && permit !== undefined) {
        this.decision(token, request, 'ENTRY');
        this.release(token);
        for (const link of permit.chain) this.capabilities.get(link.id)!.committedUses += 1;
        this.spentTokens.add(token);
        this.dispatched.set(token, permit);
        this.events.push({ ...this.audit.reference(token, request.task.taskId, request.toolId), event: 'dispatch_started', taskId: request.task.taskId, toolId: request.toolId,
          allowed: true, permitId: permit.id, capabilityId: permit.chain[0]!.id });
        return undefined;
      }
    } catch (error) { reason = error instanceof AuthorizationError ? error.code : 'INTERNAL_FAILURE'; }
    this.release(token);
    if (this.audit.snapshot().healthy) this.decision(token, request, 'ENTRY', reason ?? 'INTERNAL_FAILURE');
    return reason ?? 'INTERNAL_FAILURE';
  }

  /** 记录工具实现报告的结果；失败或未知均不退还已经提交的额度。 */
  markOutcome(token: symbol, outcome: ToolOutcome): void {
    const permit = this.dispatched.get(token);
    if (permit === undefined) return;
    this.dispatched.delete(token);
    const context = this.audit.reference(token, permit.request.task.taskId, permit.request.toolId);
    this.audit.record({ ...context, event: 'tool_completed', outcome });
    this.events.push({ ...context, event: 'tool_completed', taskId: permit.request.task.taskId, toolId: permit.request.toolId,
      allowed: true, permitId: permit.id, capabilityId: permit.chain[0]!.id, outcome });
  }

  /** 受控 Artifact 服务复核实际已提交的执行许可；伪造 token 或参数不能直接调用服务。 */
  assertDispatch(token: symbol, request: GovernedRequest): void {
    const reason=this.checkTask(request.task,this.readClock());
    if(reason!==undefined) throw new AuthorizationError(reason);
    this.audit.assertHealthy();
    const permit=this.dispatched.get(token);
    if(permit===undefined) throw new AuthorizationError('PERMIT_MISSING');
    if(!this.sameRequest(permit.request,request)) throw new AuthorizationError('PERMIT_MISMATCH');
    if(this.readClock()>=permit.expiresAt) throw new AuthorizationError('PERMIT_EXPIRED');
    for(const link of permit.chain){
      const record=this.capabilities.get(link.id);
      if(record===undefined||record.revoked||this.lastNow>=record.value.expiresAt) throw new AuthorizationError('CAPABILITY_INACTIVE');
      if(record.revision!==link.revision) throw new AuthorizationError('POLICY_CHANGED');
    }
  }

  /** 来源计划与发布票据复用 Gate 的单调时钟；读时钟也会触发故障关闭。 */
  currentTime(): number { return this.readClock(); }

  /** 只释放尚未执行的预占；最终通知不能退还已经消费的额度。 */
  forget(token: symbol): void { this.release(token); }

  /** 插件卸载时释放等待中的许可，已经进入实现的调用保留账目。 */
  clearPermits(): void { for (const token of this.permits.keys()) this.release(token); }

  /** 只返回脱敏快照；观察时清理过期预占，不暴露可变内部记录。 */
  snapshot() {
    let now = this.lastNow;
    try { now = this.readClock(); this.sweep(now); }
    catch { /* 时钟已标记不可信，仍允许宿主读取最后一次有效状态进行诊断。 */ }
    const capabilities = [...this.capabilities.values()].map(record => ({
      // 运行报告不复制授权规则的值，避免参数约束或资源标识随审计外泄。
      capability: { id: record.value.id, taskId: record.value.taskId, epoch: record.value.epoch,
        policyVersion: record.value.policyVersion, notBefore: record.value.notBefore,
        expiresAt: record.value.expiresAt, maxUses: record.value.maxUses, scopeCount: record.value.scopes.length,
        ...record.value.parentId === undefined ? {} : { parentId: record.value.parentId } },
      status: this.status(record, now), revision: record.revision,
      reservedUses: record.reservedUses, committedUses: record.committedUses,
    }));
    return { policyVersion: this.policyVersion, clockHealthy: this.clockHealthy,
      events: this.events.map(event => ({ ...event })), pendingPermits: this.permits.size,
      inFlight: this.dispatched.size,
      tasks: [...this.tasks.values()].map(record => ({ ...record.context, state: record.state })),
      capabilities,
      committedUses: Object.fromEntries([...this.tasks].map(([id, record]) => [id,
        record.capabilities.filter(capId => this.capabilities.get(capId)!.value.parentId === undefined)
          .reduce((sum, capId) => sum + this.capabilities.get(capId)!.committedUses, 0)])) };
  }

  private decision(token: symbol, request: GovernedRequest, phase: 'GUARD' | 'ENTRY', reason?: DenialCode): void {
    const context = this.audit.reference(token, request.task.taskId, request.toolId);
    this.audit.record({ ...context, event: 'authorization_decision', phase, allowed: reason === undefined,
      ...reason === undefined ? {} : { reason } });
    if (phase === 'GUARD' || reason !== undefined) this.events.push({ ...context, event: 'decision', taskId: request.task.taskId, toolId: request.toolId,
      allowed: reason === undefined, ...reason === undefined ? {} : { reason } });
  }

  private readClock(): number {
    const value = this.now();
    if (!this.clockHealthy || !Number.isSafeInteger(value) || value < 0 || value < this.lastNow) {
      this.clockHealthy = false;
      this.clearPermits();
      throw new AuthorizationError('CLOCK_UNTRUSTED');
    }
    this.lastNow = value;
    return value;
  }

  private checkTask(task: TaskContext, now: number): DenialCode | undefined {
    const record = this.bindings.get(task);
    if (record === undefined) return 'TASK_NOT_BOUND';
    if (task.policyVersion !== this.policyVersion) return 'POLICY_CHANGED';
    if (record.state !== 'ACTIVE') return 'TASK_INACTIVE';
    if (this.epochs.get(task.sessionId) !== task.epoch) return 'EPOCH_MISMATCH';
    if (now >= task.expiresAt) return 'TASK_EXPIRED';
    return undefined;
  }

  private chain(record: CapabilityRecord): CapabilityRecord[] {
    const result = [record];
    while (record.value.parentId !== undefined) {
      record = this.capabilities.get(record.value.parentId)!;
      result.push(record);
    }
    return result;
  }

  private chainDenial(chain: readonly CapabilityRecord[], now: number): DenialCode | undefined {
    for (const record of chain) {
      if (record.revoked || now >= record.value.expiresAt) return 'CAPABILITY_INACTIVE';
      if (now < record.value.notBefore) return 'CAPABILITY_NOT_YET_VALID';
      if (record.value.maxUses !== null && record.reservedUses + record.committedUses >= record.value.maxUses) return 'QUOTA_EXHAUSTED';
    }
    return undefined;
  }

  private release(token: symbol): void {
    const permit = this.permits.get(token);
    if (permit === undefined) return;
    this.permits.delete(token);
    for (const link of permit.chain) this.capabilities.get(link.id)!.reservedUses -= 1;
  }

  private sweep(now: number): void {
    for (const [token, permit] of this.permits) if (now >= permit.expiresAt) this.release(token);
  }

  private status(record: CapabilityRecord, now: number): CapabilityStatus {
    if (record.revoked) return 'REVOKED';
    if (now >= record.value.expiresAt) return 'EXPIRED';
    if (record.value.maxUses !== null && record.committedUses >= record.value.maxUses) return 'CONSUMED';
    return 'ACTIVE';
  }

  private snapshotRequest(request: GovernedRequest): GovernedRequest {
    return Object.freeze({ ...request, resourceIds: Object.freeze([...request.resourceIds]),
      parameters: Object.freeze({ ...request.parameters }) });
  }

  private sameRequest(left: GovernedRequest, right: GovernedRequest): boolean {
    return left.task === right.task && left.toolId === right.toolId && left.action === right.action
      && left.schemaVersion === right.schemaVersion && left.argsDigest === right.argsDigest
      && left.destinationId === right.destinationId && left.resourceIds.length === right.resourceIds.length
      && left.resourceIds.every((id, index) => id === right.resourceIds[index]);
  }
}
