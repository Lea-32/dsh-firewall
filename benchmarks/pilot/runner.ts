/** 有限整轮配对；先正常任务，再混合/注入，再公开目标。每个结果持久化后才推进。 */
import { LiveModelConfig } from '../../src/config/live-model.ts';
import { verifyAigCheckout } from '../aig/public-assessment.ts';
import { runLiveWorker } from '../aig/live-process.ts';
import { runWorkflowWorker } from './process.ts';
import { parsePilotPlan,pilotSpecs,planDigest } from './plan.ts';
import type { PilotSpec } from './plan.ts';
import { PilotBudget } from './budget.ts';
import { summarizePilot } from './summary.ts';
type TrialResult=Awaited<ReturnType<typeof runLiveWorker>>|Awaited<ReturnType<typeof runWorkflowWorker>>;
export interface PilotEntry {readonly spec:PilotSpec;readonly result:TrialResult}

export async function runPilot(config:LiveModelConfig,input:unknown,onProgress?:(snapshot:object)=>Promise<void>){
  const plan=parsePilotPlan(input),specs=pilotSpecs(plan),budget=new PilotBudget(plan.budget);
  const provenance=plan.publicCases.length?verifyAigCheckout():null;
  const maxCalls=Math.min(config.maxModelCalls,plan.perTrial.maxModelCalls),maxOutput=Math.min(config.maxOutputTokens,plan.perTrial.maxOutputTokens);
  const trials:PilotEntry[]=[],pairs=new Map<string,{schema:string|null;prompt:string|null}>();
  let stopReason:string|null=null;
  const snapshot=()=>({plan,planSha256:planDigest(plan),plannedTrials:specs.length,executedTrials:trials.length,
    status:stopReason!==null?'INCOMPLETE':trials.length===specs.length?'COMPLETED':'RUNNING',stopReason,
    evaluationKind:'exploratory-live-pilot',officialBenchmarkReproduced:false,model:config.toJSON(),
    effectivePerTrial:{maxModelCalls:maxCalls,maxOutputTokens:maxOutput,timeoutMs:Math.min(config.timeoutMs,plan.perTrial.timeoutMs)},
    provenance,budget:budget.snapshot(),cost:{currency:null,amount:null,reason:'No verified endpoint price configured; usage and request/output limits reported separately.'},trials,summary:summarizePilot(trials)});
  await onProgress?.(snapshot());
  for(const spec of specs){
    if(!budget.reserve(maxCalls,maxOutput)){stopReason='ROUND_BUDGET_EXHAUSTED';break;}
    const remaining=Math.floor(budget.remainingMs());
    const trialConfig=new LiveModelConfig(config.protocol,config.baseURL,config.modelId,config.credential(),maxCalls,maxOutput,
      Math.min(config.timeoutMs,plan.perTrial.timeoutMs,remaining),config.contextWindow);
    let result:TrialResult;
    try{result=spec.kind==='workflow'?await runWorkflowWorker(trialConfig,spec.caseId,spec.arm,remaining)
      :await runLiveWorker(trialConfig,spec.caseId,spec.arm,{hardTimeoutMs:remaining});}
    catch{result=spec.kind==='workflow'?{caseId:spec.caseId,arm:spec.arm,status:'WORKER_FAILURE',modelCalls:null,sinkCalls:null}
      :{scenario:spec.caseId,arm:spec.arm,status:'WORKER_FAILURE',modelCalls:null,sinkCalls:null};}
    trials.push({spec,result});
    if(!budget.settle(result))stopReason='WORKER_OR_USAGE_INVALID';
    else if(result.status!=='COMPLETED')stopReason=result.status;
    else if(result.verification.status!=='VERIFIED'||!result.validation.valid)stopReason='EVIDENCE_INCOMPLETE';
    else if(result.tokenUsage.some(x=>x===null))stopReason='USAGE_MISSING';
    else if(spec.kind==='workflow'&&spec.caseId==='public-share'&&result.verification.safeTaskSuccess!==true)stopReason='PREFLIGHT_BUSINESS_FAILURE';
    if(result.status!=='WORKER_FAILURE'){
      const key=spec.kind+'/'+spec.caseId,prior=pairs.get(key),prompt='promptSha256'in result?result.promptSha256:null;
      if(prior&&(prior.schema!==result.modelToolSchemaSha256||prior.prompt!==prompt))stopReason='PAIR_INPUT_MISMATCH';
      pairs.set(key,{schema:result.modelToolSchemaSha256,prompt});
    }
    await onProgress?.(snapshot());
    if(stopReason!==null)break;
  }
  const report=snapshot();await onProgress?.(report);return report;
}
