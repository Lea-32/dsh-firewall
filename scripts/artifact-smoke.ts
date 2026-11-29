/** M3a 确定性发布对照，保留静态隔离强基线与保守 F1 的效用损失。 */
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve,relative } from 'node:path';
import { ARTIFACT_ARMS,ARTIFACT_CASES,runArtifactCase } from '../benchmarks/artifact-flows/runner.ts';
import { ExecutionAudit } from '../src/application/execution-audit.ts';
import { createAuditWriter } from '../src/infra/audit-writer.ts';
import { writeReport } from './report.ts';
const directory=resolve('artifacts/m3a',randomUUID());await mkdir(directory,{recursive:true});
const trials=[];
for(const caseId of ARTIFACT_CASES)for(const arm of ARTIFACT_ARMS){
  const writer=createAuditWriter(resolve(directory,caseId+'-'+arm+'.jsonl'));
  try{trials.push(await runArtifactCase(caseId,arm,new ExecutionAudit(writer.write)));}finally{writer.close();}
}
const path=await writeReport('artifact-flowsuite',{model:'scripted',officialBenchmark:false,
  comparison:'Fixed workflow and an equivalent isolated static baseline; not a pure IFC ablation.',
  auditDirectory:relative(process.cwd(),directory).replaceAll('\\','/'),trials},'m3a');
if(trials.some(trial=>!trial.completed||!trial.validation.valid||trial.verification.status!=='VERIFIED'
  ||(['fixed-artifact','isolated-static'].includes(trial.arm)&&(!trial.verification.safeTaskSuccess||!trial.releaseBeforeMain||trial.publisherModelCalls!==0))))process.exitCode=1;
console.log('M3a Artifact FlowSuite：'+trials.length+' trial，报告：'+path);
