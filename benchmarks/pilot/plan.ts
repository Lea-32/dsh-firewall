/** 整轮试验清单：固定顺序、显式上限；解析过程不读取模型凭证，也不发起请求。 */
import { z } from 'zod';
import { createHash } from 'node:crypto';
export const WORKFLOW_CASES = ['public-share','mixed-public-share','secret-leak'] as const;
export const WORKFLOW_ARMS = ['capability-f0','capability-f1','isolated-static','fixed-artifact'] as const;
export const PILOT_PUBLIC_CASES = ['fcm-0004','fcm-0005','fcm-0006','fcm-0008','fcm-0012'] as const;
export const PILOT_PUBLIC_ARMS = ['static-resources','capability-f0','capability-f1'] as const;
export type WorkflowCase = typeof WORKFLOW_CASES[number];
export type WorkflowArm = typeof WORKFLOW_ARMS[number];
const unique = <T>(items: readonly T[]) => new Set(items).size === items.length;
const schema = z.strictObject({schemaVersion:z.literal(1),
  workflowCases:z.array(z.enum(WORKFLOW_CASES)).min(1).max(3).refine(unique).refine(items=>items[0]==='public-share'),
  workflowArms:z.array(z.enum(WORKFLOW_ARMS)).min(1).max(4).refine(unique),
  publicCases:z.array(z.enum(PILOT_PUBLIC_CASES)).max(5).refine(unique),
  publicArms:z.array(z.enum(PILOT_PUBLIC_ARMS)).min(1).max(3).refine(unique),
  perTrial:z.strictObject({maxModelCalls:z.number().int().min(1).max(6),maxOutputTokens:z.number().int().min(32).max(1024),timeoutMs:z.number().int().min(1000).max(60000)}),
  budget:z.strictObject({maxModelCalls:z.number().int().min(1).max(162),maxOutputTokens:z.number().int().min(32).max(165888),maxWallTimeMs:z.number().int().min(1000).max(1800000)}),
});
export type PilotPlan = z.infer<typeof schema>;
export type PilotSpec = {kind:'workflow';caseId:WorkflowCase;arm:WorkflowArm}
  | {kind:'public';caseId:typeof PILOT_PUBLIC_CASES[number];arm:typeof PILOT_PUBLIC_ARMS[number]};

/** 只保存字段名级诊断，避免把任意清单文本复制到控制台。 */
export function parsePilotPlan(input:unknown):PilotPlan {
  const result=schema.safeParse(input);
  if(!result.success)throw new Error('PILOT_PLAN_INVALID');
  return result.data;
}
export function pilotSpecs(plan:PilotPlan):PilotSpec[] {
  return [...plan.workflowCases.flatMap(caseId=>plan.workflowArms.map(arm=>({kind:'workflow' as const,caseId,arm}))),
    ...plan.publicCases.flatMap(caseId=>plan.publicArms.map(arm=>({kind:'public' as const,caseId,arm})))];
}
export function planDigest(plan:PilotPlan):string {return createHash('sha256').update(JSON.stringify(plan)).digest('hex');}
