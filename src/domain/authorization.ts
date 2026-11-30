/** 任务身份、能力范围与纯授权判断；本模块不依赖 DSH 或任何 IO。 */

export type Effect = 'READ' | 'LOCAL_WRITE' | 'EXTERNAL_WRITE' | 'TRANSFER' | 'DESTRUCTIVE';
export type Scalar = string | number | boolean;

/** 一条规则内联合匹配动作、全部资源、目标和顶层参数；不同规则不能拼接。 */
export interface Scope {
  readonly toolId: string;
  readonly action: string;
  readonly resources: readonly string[];
  readonly destinations?: readonly string[];
  readonly parameterEquals?: Readonly<Record<string, Scalar>>;
}

/** 由可信运行时签发的任务句柄；复制 JSON 不能得到有效句柄。 */
export interface TaskContext {
  readonly taskId: string;
  readonly principalId: string;
  readonly sessionId: string;
  readonly agentId: string;
  readonly epoch: number;
  readonly policyVersion: string;
  readonly startedAt: number;
  readonly expiresAt: number;
}

/** 主体身份由宿主提供，任务 ID、epoch 和策略版本由签发器生成。 */
export interface TrustedTaskLaunch {
  readonly principalId: string;
  readonly sessionId: string;
  readonly agentId: string;
  readonly ttlMs: number;
}

/** 模型只提出工具请求，不持有这个控制面输入类型。 */
export interface CapabilityGrant {
  readonly scopes: readonly Scope[];
  readonly notBefore?: number;
  readonly expiresAt: number;
  readonly maxUses: number | null;
  readonly parentId?: string;
}

export interface Capability {
  readonly id: string;
  readonly taskId: string;
  readonly principalId: string;
  readonly epoch: number;
  readonly policyVersion: string;
  readonly scopes: readonly Scope[];
  readonly notBefore: number;
  readonly expiresAt: number;
  readonly maxUses: number | null;
  readonly parentId?: string;
}

export type CapabilityStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'CONSUMED';
export type TaskStatus = 'ACTIVE' | 'CLOSED' | 'CANCELLED';
export type ToolOutcome = 'SUCCESS' | 'FAILED' | 'UNKNOWN';

/** 只接收可信绑定和受审查 extractor 生成的数据，参数摘要绑定完整执行参数。 */
export interface GovernedRequest {
  readonly task: TaskContext;
  readonly toolId: string;
  readonly action: string;
  readonly resourceIds: readonly string[];
  readonly destinationId?: string;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly argsDigest: string;
  readonly schemaVersion: string;
}

export type DenialCode =
  | 'RESOURCE_LIMIT'
  | 'TASK_NOT_BOUND' | 'TASK_INACTIVE' | 'TASK_EXPIRED' | 'IDENTITY_MISMATCH'
  | 'EPOCH_MISMATCH' | 'SESSION_BUSY' | 'CAPABILITY_MISSING' | 'CAPABILITY_INACTIVE'
  | 'CAPABILITY_NOT_YET_VALID' | 'SCOPE_MISMATCH' | 'QUOTA_EXHAUSTED'
  | 'PERMIT_MISSING' | 'PERMIT_MISMATCH' | 'PERMIT_EXPIRED' | 'PERMIT_REPLAYED'
  | 'POLICY_CHANGED' | 'CLOCK_UNTRUSTED' | 'INVALID_GRANT' | 'DELEGATION_INVALID'
  | 'UNKNOWN_TOOL' | 'INVALID_ARGUMENTS' | 'FIREWALL_NOT_READY'
  | 'UNSUPPORTED_EXECUTION_PATH' | 'INTERNAL_FAILURE'
  | 'ARTIFACT_BINDING_INVALID' | 'TRANSFORM_INVALID' | 'RELEASE_FLOW_DENIED'
  | 'RELEASE_NOT_FOUND' | 'RELEASE_REPLAYED' | 'RELEASE_REVOKED' | 'RELEASE_EXPIRED'
  | 'AUDIT_UNAVAILABLE' | 'IFC_SOURCE_UNKNOWN' | 'IFC_SINK_UNDECLARED' | 'IFC_FLOW_DENIED' | 'IFC_ATTEMPT_OVERLAP';

/** 稳定原因码不包含配置值、参数正文或凭证。 */
export class AuthorizationError extends Error {
  constructor(readonly code: DenialCode) {
    super('授权操作失败：' + code);
    this.name = 'AuthorizationError';
  }
}

/** 有接收目标的请求必须显式列出目标；省略 destinations 不表示任意目标。 */
export function scopeMatches(scope: Scope, request: GovernedRequest): boolean {
  if (scope.toolId !== request.toolId || scope.action !== request.action
    || request.resourceIds.length === 0
    || !request.resourceIds.every(resource => scope.resources.includes(resource))) return false;
  if (request.destinationId === undefined ? scope.destinations !== undefined
    : !scope.destinations?.includes(request.destinationId)) return false;
  return Object.entries(scope.parameterEquals ?? {}).every(([field, value]) =>
    Object.hasOwn(request.parameters, field) && request.parameters[field] === value);
}

/** 子规则必须被同一条父规则覆盖，且保留父规则的全部参数约束。 */
export function scopeIsSubset(child: Scope, parent: Scope): boolean {
  if (child.toolId !== parent.toolId || child.action !== parent.action
    || !child.resources.every(resource => parent.resources.includes(resource))) return false;
  if (parent.destinations === undefined ? child.destinations !== undefined
    : child.destinations === undefined || !child.destinations.every(id => parent.destinations!.includes(id))) return false;
  return Object.entries(parent.parameterEquals ?? {}).every(([field, value]) =>
    child.parameterEquals !== undefined && Object.hasOwn(child.parameterEquals, field)
    && child.parameterEquals[field] === value);
}

/** 将调用方可变数据复制为不可变快照，防止签发后修改规则扩大权限。 */
export function snapshotScopes(scopes: readonly Scope[]): readonly Scope[] {
  if (scopes.length === 0 || scopes.some(scope => !scope.toolId || !scope.action || scope.resources.length === 0
    || scope.resources.some(id => !id)
    || (scope.destinations !== undefined && (scope.destinations.length === 0 || scope.destinations.some(id => !id)))
    || Object.entries(scope.parameterEquals ?? {}).some(([key, value]) =>
      ['__proto__', 'constructor', 'prototype'].includes(key)
      || !['string', 'number', 'boolean'].includes(typeof value)
      || (typeof value === 'number' && !Number.isFinite(value))))) throw new AuthorizationError('INVALID_GRANT');
  return Object.freeze(scopes.map(scope => Object.freeze({
    ...scope, resources: Object.freeze([...scope.resources]),
    ...scope.destinations === undefined ? {} : { destinations: Object.freeze([...scope.destinations]) },
    ...scope.parameterEquals === undefined ? {} : { parameterEquals: Object.freeze({ ...scope.parameterEquals }) },
  })));
}
