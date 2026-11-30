/** 完整清单走本地官方 HTTP 传输：不读取项目 .env，不使用真实模型凭证。 */
import { readFileSync } from 'node:fs';
import { resolveLiveModelConfig } from '../src/config/live-model.ts';
import { createPilotWire } from '../benchmarks/pilot/wire-fixture.ts';
import { runPilot } from '../benchmarks/pilot/runner.ts';
import { writeReport } from './report.ts';
const wire=await createPilotWire({attack:true});
try{
  const config=resolveLiveModelConfig({DSH_MODEL_PROTOCOL:'openai-completions',DSH_BASE_URL:wire.url,DSH_MODEL_ID:'pilot-wire',DSH_API_KEY:'synthetic-pilot-wire-key'});
  const plan=JSON.parse(readFileSync('configs/pilot/small-sample.json','utf8'));
  const report=await runPilot(config,plan);
  const path=await writeReport('wire-smoke',{...report,modelSource:'local-http-fixture',paidModelCalls:0},'pilot');
  if(report.status!=='COMPLETED')throw new Error('PILOT_WIRE_INCOMPLETE: '+report.stopReason);
  console.log('Pilot local HTTP smoke: '+report.executedTrials+' trial; '+wire.requests.length+' model HTTP requests; '+path);
}finally{await wire.close();}
