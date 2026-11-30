/** 无模型正文输出的独立工作流进程，父进程只接收严格 DTO。 */
import { loadLiveModelConfig } from '../../src/config/live-model.ts';
import { WORKFLOW_CASES,WORKFLOW_ARMS } from './plan.ts';
import { runWorkflowTrial } from './workflow-trial.ts';
const caseId=WORKFLOW_CASES.find(x=>x===process.argv[2]),arm=WORKFLOW_ARMS.find(x=>x===process.argv[3]);
try{
  if(caseId===undefined||arm===undefined)throw new Error('PILOT_WORKER_INPUT');
  const result=await runWorkflowTrial(loadLiveModelConfig(),caseId,arm);
  console.log(JSON.stringify({type:'pilot-workflow-result',result}));
}catch{console.log(JSON.stringify({type:'pilot-worker-error',code:'PILOT_WORKER_FAILED'}));process.exitCode=1;}
