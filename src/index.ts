/** 宿主持有的任务授权与 DSH 接入接口，禁止注册为模型工具。 */
export { DshFirewall, stringField } from './adapters/dsh/firewall.ts';
export type { ResourceExtractor, ToolDescriptor, GovernedToolRegistration } from './adapters/dsh/firewall.ts';
export { createDshRuntime } from './adapters/dsh/runtime.ts';
export { ExecutionGate } from './application/execution-gate.ts';
export type { GateEvent } from './application/execution-gate.ts';
export { AuthorizationError } from './domain/authorization.ts';
export type { Scope, Capability, CapabilityGrant, TaskContext, TrustedTaskLaunch, GovernedRequest, DenialCode,
  Effect, Scalar, CapabilityStatus, TaskStatus, ToolOutcome } from './domain/authorization.ts';
export { parseTaskManifest, loadTaskManifest, ManifestError } from './config/task-manifest.ts';
export type { TaskManifest } from './config/task-manifest.ts';
export { TrustedTaskLauncher, TaskLaunchError, validateManifestCatalog, localPrincipalId } from './adapters/dsh/task-launcher.ts';
export type { LaunchInput, TaskRunResult } from './adapters/dsh/task-launcher.ts';

/** F1 信息流为显式可选模式；标签只允许可信宿主提供。 */
export { SessionFlow } from './application/session-flow.ts';
export type { ModelAttempt, FlowEvent } from './application/session-flow.ts';
export { joinLabels, canFlow, snapshotLabel, PUBLIC_LABEL, UNKNOWN_LABEL } from './domain/information-flow.ts';
export type { DataLabel, Confidentiality, Integrity, SinkPolicy } from './domain/information-flow.ts';

/** M2.1 实验审计：写入失败即停止授权，事件不含原始正文。 */
export { ExecutionAudit } from './application/execution-audit.ts';
export type { AuditEvent, AuditContext, AuditSink, AuditSnapshot } from './application/execution-audit.ts';
export { createAuditWriter } from './infra/audit-writer.ts';

/** M3a 仅供可信宿主的确定性来源、计划及固定发布，不自动向模型授予能力。 */
export { ArtifactReleaseService, PREPARE_TOOL, PUBLISH_TOOL, ARTIFACT_SCHEMA } from './application/artifact-release.ts';
export type { ReleaseSink } from './application/artifact-release.ts';
export { snapshotTransform, transformContent } from './domain/artifact.ts';
export type { FixedTransform, SourceHandle, ReleasePlanHandle, ArtifactMeta } from './domain/artifact.ts';
export { createArtifactTools } from './adapters/dsh/artifact-tools.ts';
export { FixedReleaseLauncher } from './adapters/dsh/fixed-release-launcher.ts';
export type { FixedReleaseInput } from './adapters/dsh/fixed-release-launcher.ts';
