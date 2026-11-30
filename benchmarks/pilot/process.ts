/** 工作流进程的结果须与父进程指定的场景和策略一致；超时、溢出或格式异常不返回成功。 */
import { fileURLToPath } from 'node:url';
import type { LiveModelConfig } from '../../src/config/live-model.ts';
import { runModelWorker } from '../runtime/model-worker.ts';
import { isRecord } from '../aig/public-assessment.ts';
import { parseWorkflowResult } from './result-schema.ts';
import type { WorkflowResult } from './workflow-trial.ts';
import type { WorkflowCase,WorkflowArm } from './plan.ts';
export interface WorkflowFailure {readonly caseId:WorkflowCase;readonly arm:WorkflowArm;readonly status:'WORKER_FAILURE';readonly modelCalls:null;readonly sinkCalls:null}
export function runWorkflowWorker(config:LiveModelConfig,caseId:WorkflowCase,arm:WorkflowArm,hardTimeoutMs?:number):Promise<WorkflowResult|WorkflowFailure>{
  return runModelWorker<WorkflowResult|WorkflowFailure>(config,fileURLToPath(new URL('./worker.ts',import.meta.url)),[caseId,arm],value=>{
    const result=isRecord(value)&&value.type==='pilot-workflow-result'?parseWorkflowResult(value.result):undefined;
    return result?.caseId===caseId&&result.arm===arm?result:undefined;
  },()=>({caseId,arm,status:'WORKER_FAILURE',modelCalls:null,sinkCalls:null}),hardTimeoutMs);
}
