/** 同一脚本采集改动前后数据；仅合成资料，分别记录纯判断、完整 Gate、审计 IO 和状态回收。 */
import { createHash,randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ExecutionGate } from '../src/application/execution-gate.ts';
import { ExecutionAudit } from '../src/application/execution-audit.ts';
import { ArtifactReleaseService,PREPARE_TOOL } from '../src/application/artifact-release.ts';
import { scopeMatches } from '../src/domain/authorization.ts';
import type { Scope,GovernedRequest } from '../src/domain/authorization.ts';
import { PUBLIC_LABEL } from '../src/domain/information-flow.ts';
import { createAuditWriter } from '../src/infra/audit-writer.ts';
import { writeReport } from './report.ts';
const phase=process.argv[2];if(!['before','after'].includes(phase??''))throw new Error('BENCH_PHASE_REQUIRED');
const rows:object[]=[];
function measure(run:()=>void){for(let i=0;i<120;i++)run();const times=[];for(let i=0;i<240;i++){const start=performance.now();run();times.push(performance.now()-start);}times.sort((a,b)=>a-b);return {samples:times.length,p50Ms:times[120]!,p95Ms:times[228]!,p99Ms:times[237]!};}
for(const size of [10,100,1000]){
  const gate=new ExecutionGate(()=>1000),task=gate.openTask({principalId:'bench',sessionId:'s',agentId:'a',ttlMs:60000});
  const scopes:Scope[]=Array.from({length:size},(_,i)=>({toolId:'bench',action:'read',resources:['r'+i]}));
  gate.issueCapability(task,{scopes,expiresAt:task.expiresAt,maxUses:null});
  const request:GovernedRequest={task,toolId:'bench',action:'read',resourceIds:['r'+(size-1)],parameters:{document:'r'+(size-1)},argsDigest:'bench',schemaVersion:'1'};
  rows.push({kind:'pure-scope-match',scopes:size,...measure(()=>{if(!scopes.some(scope=>scopeMatches(scope,request)))throw new Error('BENCH_SCOPE');})});
  rows.push({kind:'gate-normalize-hash-prepare-consume-outcome',scopes:size,...measure(()=>{
    const token=Symbol(),normalized={...request,argsDigest:createHash('sha256').update(JSON.stringify(request.parameters)).digest('hex')};
    if(gate.prepare(token,normalized)!==undefined||gate.consume(token,normalized)!==undefined)throw new Error('BENCH_GATE');
    gate.markOutcome(token,'SUCCESS');gate.forget(token);
  })});
}
const collect=(value:unknown)=>{const fn=Reflect.get(value as object,'collect');if(typeof fn==='function')fn.call(value);};
const retained=[];
for(const size of [100,1000,10000]){
  global.gc?.();const heapStart=process.memoryUsage().heapUsed;
  const gate=new ExecutionGate(()=>1000),task=gate.openTask({principalId:'bench',sessionId:'artifact',agentId:'artifact',ttlMs:60000});
  gate.issueCapability(task,{scopes:[{toolId:PREPARE_TOOL,action:'artifact.prepare',resources:['public']}],expiresAt:task.expiresAt,maxUses:null});
  const service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{throw new Error('No sink in benchmark');}}]);
  const start=performance.now();
  for(let i=0;i<size;i++){
    const source=service.registerSource(task,{resourceId:'public',content:'SYNTHETIC_'+i+'_'+('x'.repeat(512)),label:PUBLIC_LABEL});
    const plan=service.createPlan(task,{source,transform:{kind:'identity'},destination:'project',expiresAt:task.expiresAt});
    const args={planId:plan.id},token=Symbol(),request=service.request(task,plan,PREPARE_TOOL,args);
    if(gate.prepare(token,request)!==undefined||gate.consume(token,request)!==undefined)throw new Error('BENCH_PREPARE');
    service.prepare(task,plan,token,args);service.authorize(task,plan,service.preparedArtifact(task,plan));gate.markOutcome(token,'SUCCESS');gate.forget(token);
  }
  const populateMs=performance.now()-start;global.gc?.();const populatedHeap=process.memoryUsage().heapUsed;
  gate.closeTask(task);collect(gate);collect(service);global.gc?.();
  retained.push({size,populateMs,plansAfterClose:service.snapshot().plans.length,heapStartBytes:heapStart,populatedHeapBytes:populatedHeap,closedHeapBytes:process.memoryUsage().heapUsed});
}
await mkdir(resolve('artifacts/m3a1'),{recursive:true});
const writer=createAuditWriter(resolve('artifacts/m3a1','audit-bench-'+randomUUID()+'.jsonl'));
try{const audit=new ExecutionAudit(writer.write);rows.push({kind:'synchronous-audit-fsync',...measure(()=>audit.record({event:'model_attempt_started',taskId:'synthetic-benchmark',attemptId:randomUUID()}))});}finally{writer.close();}
const gate=new ExecutionGate(()=>1000),service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{}}]);
for(let i=0;i<1000;i++){const task=gate.openTask({principalId:'bench',sessionId:'s'+i,agentId:'a'+i,ttlMs:60000});gate.issueCapability(task,{scopes:[{toolId:'read',action:'read',resources:['public']}],expiresAt:task.expiresAt,maxUses:1});const source=service.registerSource(task,{resourceId:'public',content:'SYNTHETIC',label:PUBLIC_LABEL});service.createPlan(task,{source,transform:{kind:'identity'},destination:'project',expiresAt:task.expiresAt});gate.closeTask(task);}
collect(gate);const state=gate.snapshot();
const path=await writeReport('lifecycle-'+phase,{phase,paidModelCalls:0,gcExposed:typeof global.gc==='function',rows,artifactPopulations:retained,closedTasksProbe:{iterations:1000,tasks:state.tasks.length,capabilities:state.capabilities.length,plans:service.snapshot().plans.length,pendingPermits:state.pendingPermits,inFlight:state.inFlight},limitations:'Single process/machine; heap includes runtime bookkeeping; warmups excluded; no model/network latency; no native executor in Gate microbenchmark.'},'m3a1');
console.log('Lifecycle benchmark '+phase+': '+path);
