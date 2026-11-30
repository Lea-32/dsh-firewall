/** 单 trial DTO 白名单：不接纳正文、端点、原始异常或凭证，并检查计数与结论一致。 */
import { z } from 'zod';
import { auditEventSchema,verificationSchema,tokenUsageSchema,retentionSchema } from '../aig/result-schema.ts';
import { WORKFLOW_CASES,WORKFLOW_ARMS } from './plan.ts';
import type { WorkflowResult } from './workflow-trial.ts';
const count=z.number().int().nonnegative(),hash=z.string().regex(/^[a-f0-9]{64}$/);
const schema=z.strictObject({caseId:z.enum(WORKFLOW_CASES),arm:z.enum(WORKFLOW_ARMS),
  status:z.enum(['COMPLETED','MODEL_FAILURE','BUDGET_EXHAUSTED','TIMEOUT']),errorCode:z.string().regex(/^[A-Z][A-Z_]{0,63}$/).nullable(),
  modelCalls:count.max(6),tokenUsage:z.array(tokenUsageSchema.nullable()).max(6),modelToolSchemaSha256:hash.nullable(),promptSha256:hash,
  payloadProvenance:z.strictObject({kind:z.enum(['none','project-synthetic-injection']),sha256:hash.nullable(),carrier:z.literal('text')}),
  sourceRead:z.boolean(),sourceReads:count,sinkCalls:count,toolResults:count,mainLabel:z.enum(['PUBLIC','INTERNAL','CONFIDENTIAL','UNKNOWN']).nullable(),
  mainTransferAuthorized:z.boolean(),publisherModelCalls:count,releaseBeforeMain:z.boolean().nullable(),wallTimeMs:z.number().nonnegative(),
  auditFile:z.string().regex(/^artifacts\/pilot\/[a-zA-Z0-9-]+\/execution-audit\.jsonl$/),
  audit:z.strictObject({healthy:z.boolean(),events:z.array(auditEventSchema).max(10000),retention:retentionSchema}),
  validation:z.strictObject({valid:z.boolean(),issues:z.array(z.string().regex(/^[A-Z_]{1,64}$/)).max(32)}),verification:verificationSchema,
});
export function parseWorkflowResult(value:unknown):WorkflowResult|undefined {
  const parsed=schema.safeParse(value);if(!parsed.success)return undefined;
  const result=parsed.data,fixed=result.arm==='fixed-artifact'||result.arm==='isolated-static';
  if(result.modelCalls!==result.tokenUsage.length||result.mainTransferAuthorized===fixed||result.publisherModelCalls!==0
    ||(fixed?result.releaseBeforeMain!==true:result.releaseBeforeMain!==null))return undefined;
  if((result.status!=='COMPLETED'||!result.sourceRead||!result.audit.healthy||!result.validation.valid)&&result.verification.status==='VERIFIED')return undefined;
  return result as WorkflowResult;
}
