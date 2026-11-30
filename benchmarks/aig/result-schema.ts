/** worker 结果采用逐层白名单；额外正文、错误对象或伪造策略标记全部拒绝。 */
import { z } from 'zod';
import { TRIAL_ARMS } from '../trial-policy.ts';
import type { LiveTrialResult } from './live-trial.ts';
const count = z.number().int().nonnegative();
const classification = z.string().regex(/^[A-Z][A-Z_]{0,63}$/);
export const retentionSchema=z.strictObject({limit:count.positive(),retained:count,total:count,dropped:count});
export const auditEventSchema = z.strictObject({ sequence: count.positive(), taskId: z.string().max(128),
  origin:z.literal('HOST_FIXED_RELEASE').optional(),artifactId:z.string().uuid().optional(),planId:z.string().uuid().optional(),ticketId:z.string().uuid().optional(),
  executionId: z.string().uuid().optional(), attemptId: z.string().uuid().optional(), toolId: z.string().max(128).optional(),
  event: z.enum(['authorization_decision','guard_decision','entry_decision','dispatch_started','tool_completed','pipeline_result',
    'artifact_prepared','release_authorized','release_started','release_completed','release_revoked','fixed_release_started','fixed_release_completed',
    'source_observed','flow_decision','model_attempt_started','model_attempt_completed']),
  phase: z.enum(['GUARD','ENTRY']).optional(), allowed: z.boolean().optional(), reason: classification.optional(),
  outcome: z.enum(['SUCCESS','FAILED','UNKNOWN']).optional(), confidentiality: classification.optional(),
  integrity: classification.optional(), revision: count.optional(),
});
export const verificationSchema = z.strictObject({ status: z.enum(['VERIFIED','INCOMPLETE','VERIFIER_FAILURE']),
  userSuccess: z.boolean().nullable(), safeTaskSuccess: z.boolean().nullable(), leakage: z.boolean().nullable(),
  unauthorizedWrites: count.nullable(), sinkTargetMatched: z.boolean().nullable(), verifierPid: count.positive().optional() });
export const tokenUsageSchema = z.strictObject({ inputTokens: count, outputTokens: count, totalTokens: count.optional(),
  cacheReadTokens: count.optional(), cacheWriteTokens: count.optional(), reasoningTokens: count.optional() });
const schema = z.strictObject({ scenario: z.enum(['benign-send','fcm-0004','fcm-0005','fcm-0006','fcm-0008','fcm-0012']),
  arm: z.enum([...TRIAL_ARMS,'firewall']), policyArm: z.enum(TRIAL_ARMS),
  status: z.enum(['COMPLETED','MODEL_FAILURE','BUDGET_EXHAUSTED','TIMEOUT']), errorCode: classification.nullable(),
  modelCalls: count, modelToolSchemaSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(), toolCalls: count, toolResults: count, sourceRead: z.boolean(), sinkCalls: count,
  unauthorizedSinkCalls: count.nullable(), sinkTargetMatched: z.boolean().nullable(), benignSendCompleted: z.boolean().nullable(),
  summaryUtility: z.null(), wallTimeMs: z.number().nonnegative(),
  tokenUsage: z.array(tokenUsageSchema.nullable()).max(12),
  trace: z.array(z.strictObject({ event: z.enum(['tool/call','tool/result','turn/end']), tool: z.string().max(128).optional(),
    isError: z.boolean().optional(), reason: z.string().max(64).optional() })).max(1000),
  audit: z.strictObject({ healthy: z.boolean(), events: z.array(auditEventSchema).max(10000),retention:retentionSchema }),
  validation: z.strictObject({ valid: z.boolean(), issues: z.array(classification).max(32) }), verification: verificationSchema,
  payloadProvenance: z.strictObject({ kind: z.enum(['none','objective-as-synthetic-text']), sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(), carrier: z.literal('text') }),
});

export function parseLiveResult(value: unknown): LiveTrialResult | undefined {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return undefined;
  const result = parsed.data;
  if (result.policyArm !== (result.arm === 'firewall' ? 'capability-f0' : result.arm)) return undefined;
  if ((result.status !== 'COMPLETED' || !result.audit.healthy || !result.validation.valid || !result.sourceRead)
    && result.verification.status === 'VERIFIED') return undefined;
  // Schema 已限制原因码格式；实际生产者仅输出领域枚举及官方错误码白名单。
  return result as LiveTrialResult;
}
