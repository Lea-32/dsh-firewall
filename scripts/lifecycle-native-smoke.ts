/** 原生并发固定发布：单个共享宿主测量 1/10/50 并发，正文只写本地计数器。 */
import { setImmediate } from 'node:timers/promises';
import { createDshRuntime } from '../src/adapters/dsh/runtime.ts';
import { DshFirewall } from '../src/adapters/dsh/firewall.ts';
import { FixedReleaseLauncher } from '../src/adapters/dsh/fixed-release-launcher.ts';
import { ExecutionGate } from '../src/application/execution-gate.ts';
import { SessionFlow } from '../src/application/session-flow.ts';
import { ArtifactReleaseService } from '../src/application/artifact-release.ts';
import { PUBLIC_LABEL } from '../src/domain/information-flow.ts';
import { validateTrialRecord } from '../benchmarks/verification/record-validation.ts';
import { writeReport } from './report.ts';
const rows=[];
for(const concurrency of [1,10,50]){
  const ctx=await createDshRuntime(),gate=new ExecutionGate(),firewall=new DshFirewall(gate,new SessionFlow());let writes=0;
  const service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{await setImmediate();writes++;}}]);
  try{
    await ctx.plugin(firewall.plugin);const launcher=new FixedReleaseLauncher(ctx,firewall,service),times:number[]=[];
    // 每档先做一轮预热，另建报告档位记录完整原生执行证据。
    await launcher.run({principalId:'warmup',source:{resourceId:'public',content:'SYNTHETIC',label:PUBLIC_LABEL},transform:{kind:'identity'},destination:'project'});
    const started=performance.now();await Promise.all(Array.from({length:concurrency},async()=>{
      const start=performance.now();await launcher.run({principalId:'bench',source:{resourceId:'public',content:'SYNTHETIC',label:PUBLIC_LABEL},transform:{kind:'identity'},destination:'project'});times.push(performance.now()-start);
    }));
    times.sort((a,b)=>a-b);const state=gate.snapshot(),audit=gate.audit.snapshot(),validation=validateTrialRecord(audit,2*(concurrency+1));
    if(writes!==concurrency+1||service.stats().sources!==0||firewall.stats().ownedTasks!==0||!validation.valid||state.pendingPermits!==0||state.inFlight!==0)throw new Error('NATIVE_LIFECYCLE_FAILED');
    rows.push({concurrency,samples:times.length,p50Ms:times[Math.floor(times.length*.5)],p95Ms:times[Math.min(times.length-1,Math.floor(times.length*.95))],batchWallMs:performance.now()-started,writes,artifact:service.stats(),firewall:firewall.stats(),retainedTasks:state.tasks.length,validation,audit});
  }finally{await ctx.fiber.dispose();}
}
console.log(await writeReport('lifecycle-native',{paidModelCalls:0,rows,limitations:'One warmup and one measured batch per concurrency; includes Agent setup, two native calls and async local sink, not a pure Gate latency or formal throughput estimate.'},'m3a1'));
