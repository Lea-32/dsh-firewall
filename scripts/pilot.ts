/** 显式区分只看计划与实际联网；清单先冻结，逐 trial 检查点不覆盖历史运行。 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { parsePilotPlan,pilotSpecs,planDigest } from '../benchmarks/pilot/plan.ts';
import { runPilot } from '../benchmarks/pilot/runner.ts';
import { loadLiveModelConfig,ModelConfigError } from '../src/config/live-model.ts';
import { writeReport } from './report.ts';
try{
  const args=process.argv.slice(2);
  if(args.length!==1||!['--plan','--run'].includes(args[0]!))throw new Error('PILOT_ARGUMENTS_INVALID');
  const plan=parsePilotPlan(JSON.parse(readFileSync('configs/pilot/small-sample.json','utf8')));
  if(args[0]==='--plan')console.log(JSON.stringify({networkRequestMade:false,planSha256:planDigest(plan),plannedTrials:pilotSpecs(plan).length,plan},null,2));
  else{
    const config=loadLiveModelConfig(),name='live-'+randomUUID();let executed=0;
    const report=await runPilot(config,plan,async snapshot=>{
      await writeReport(name,snapshot,'pilot');
      const current=snapshot as {executedTrials:number};
      if(current.executedTrials>executed){executed=current.executedTrials;console.log('Pilot checkpoint: '+executed+' trial completed; artifacts/pilot/'+name+'.json');}
    });
    console.log('Pilot '+report.status+'; stop='+report.stopReason+'; calls='+report.budget.chargedModelCalls);
    if(report.status!=='COMPLETED')process.exitCode=1;
  }
}catch(error){
  console.error(error instanceof ModelConfigError?'PILOT_MODEL_CONFIG_INVALID: '+error.fields.join(', '):'PILOT_FAILED: details suppressed; inspect the last redacted checkpoint.');
  process.exitCode=1;
}
